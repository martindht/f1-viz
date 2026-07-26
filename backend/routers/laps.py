from fastapi import APIRouter, Depends, HTTPException
from database import get_db, query

router = APIRouter(prefix="/races/{race_id}", tags=["laps"])


@router.get("/drivers")
def get_drivers(race_id: int, db=Depends(get_db)):
    return query(db,
        """
        SELECT id, driver_number, abbreviation, full_name, team_name, team_color
        FROM drivers WHERE race_id = :rid ORDER BY driver_number
        """,
        {"rid": race_id},
    )


@router.get("/laps")
def get_laps(race_id: int, db=Depends(get_db)):
    """All laps with driver info — used for tire strategy and gap chart."""
    return query(db,
        """
        SELECT
            l.lap_number,
            l.lap_time_s,
            l.sector1_s, l.sector2_s, l.sector3_s,
            l.compound, l.tyre_life, l.position,
            l.gap_to_leader_s, l.is_pit_out_lap, l.track_status,
            d.abbreviation, d.full_name, d.team_name, d.team_color,
            d.driver_number, d.id AS driver_id
        FROM laps l
        JOIN drivers d ON d.id = l.driver_id
        WHERE l.race_id = :rid
        ORDER BY l.lap_number, l.position NULLS LAST
        """,
        {"rid": race_id},
    )


@router.get("/pit-stops")
def get_pit_stops(race_id: int, db=Depends(get_db)):
    return query(db,
        """
        SELECT p.lap_number, p.stop_duration_s,
               d.abbreviation, d.driver_number, d.id AS driver_id
        FROM pit_stops p
        JOIN drivers d ON d.id = p.driver_id
        WHERE p.race_id = :rid
        ORDER BY p.lap_number
        """,
        {"rid": race_id},
    )


@router.get("/track")
def get_track(race_id: int, db=Depends(get_db)):
    """Circuit outline for this race."""
    rows = query(db,
        "SELECT circuit_key FROM races WHERE id = :rid", {"rid": race_id}
    )
    if not rows:
        raise HTTPException(404, "Race not found")
    circuit_key = rows[0]["circuit_key"]
    outline = query(db,
        "SELECT x, y FROM track_outline WHERE circuit_key = :ck ORDER BY seq",
        {"ck": circuit_key},
    )
    return {"circuit_key": circuit_key, "outline": outline}


@router.get("/replay/{lap_number}")
def get_replay(race_id: int, lap_number: int, db=Depends(get_db)):
    """Sampled car positions for a single lap — used for animated replay."""
    return query(db,
        """
        SELECT p.sample_index, p.x, p.y,
               d.abbreviation, d.team_color, d.driver_number, d.id AS driver_id
        FROM positions p
        JOIN drivers d ON d.id = p.driver_id
        WHERE p.race_id = :rid AND p.lap_number = :lap
        ORDER BY p.driver_id, p.sample_index
        """,
        {"rid": race_id, "lap": lap_number},
    )


@router.get("/pitstop-sim")
def pitstop_sim(race_id: int, driver_id: int, actual_pit_lap: int, hypothetical_pit_lap: int, db=Depends(get_db)):
    """
    Compute the lap-time delta for moving a driver's pit stop from actual_pit_lap
    to hypothetical_pit_lap. Pure arithmetic over real recorded lap times — no model.

    Logic:
      For each lap between min(actual, hyp) and max(actual, hyp):
        - Look up the recorded lap_time_s for this driver on that lap.
        - Note the tyre_life at that lap under the actual strategy.
        - Under the hypothetical strategy the driver would instead be running
          tires that are (lap_delta) laps older/younger.
        - We estimate the pace delta by interpolating the driver's own pace
          curve between fresh-tire laps and end-of-stint laps.
      Sum the per-lap deltas to get total race time delta.
    """
    laps = query(db,
        """
        SELECT lap_number, lap_time_s, tyre_life, compound, gap_to_leader_s, track_status
        FROM laps
        WHERE race_id = :rid AND driver_id = :did
        ORDER BY lap_number
        """,
        {"rid": race_id, "did": driver_id},
    )

    if not laps:
        raise HTTPException(404, "No laps found for driver in this race")

    lap_map = {r["lap_number"]: r for r in laps}

    # Find the pit lap + tyre life at that lap to know stint structure
    # Stint before pit: tyre_life counts up from 1
    # Lap delta: positive means pitting later, negative means pitting earlier
    lap_delta = hypothetical_pit_lap - actual_pit_lap

    # Gather all laps in the affected window
    lo = min(actual_pit_lap, hypothetical_pit_lap)
    hi = max(actual_pit_lap, hypothetical_pit_lap)

    affected = [lap_map[n] for n in range(lo, hi + 1) if n in lap_map]

    if not affected:
        return {"lap_delta": lap_delta, "total_time_delta_s": 0.0, "affected_laps": []}

    # Degradation rate: fit lap_time ~ tyre_life on GREEN FLAG laps only.
    # SC/VSC laps are 30-50% slower than racing pace and completely trash a linear fit.
    # track_status is a multi-char string (one digit per marshal sector), e.g. "41".
    # A lap is green if every sector digit is 1 or 2.
    def is_racing_lap(status: str) -> bool:
        return all(c in {"1", "2"} for c in (status or "1"))

    valid = [
        (r["tyre_life"], r["lap_time_s"]) for r in laps
        if r["tyre_life"] and r["lap_time_s"]
        and r["tyre_life"] > 1
        and is_racing_lap(r.get("track_status") or "1")
    ]

    deg_rate = 0.0
    if len(valid) >= 4:
        import numpy as np
        ages = [v[0] for v in valid]
        times = [v[1] for v in valid]
        # Clip outliers: remove laps outside 3 IQR of lap time (pit-out spikes etc.)
        arr = np.array(times)
        q1, q3 = np.percentile(arr, 25), np.percentile(arr, 75)
        iqr = q3 - q1
        mask = (arr >= q1 - 3 * iqr) & (arr <= q3 + 3 * iqr)
        ages_clean = [a for a, m in zip(ages, mask) if m]
        times_clean = [t for t, m in zip(times, mask) if m]
        if len(ages_clean) >= 4:
            try:
                coeffs = np.polyfit(ages_clean, times_clean, 1)
                deg_rate = float(coeffs[0])
                # Sanity: real F1 deg is typically 0.03–0.15 s/lap. Cap it.
                deg_rate = max(-0.5, min(0.5, deg_rate))
            except Exception:
                pass

    total_laps_row = query(db, "SELECT MAX(lap_number) AS n FROM laps WHERE race_id = :rid", {"rid": race_id})
    total_laps = (total_laps_row[0]["n"] or 60) if total_laps_row else 60

    # ── Net effect model ────────────────────────────────────────────────────────
    #
    # Pitting lap_delta laps later (lap_delta > 0) has two opposing effects:
    #
    #  COST: in the |lap_delta| laps between actual_pit and hypothetical_pit the
    #        driver runs on tyres that are |lap_delta| laps older than they would
    #        have been on the actual strategy.  Each of those laps they lose
    #        deg_rate × |lap_delta| seconds.
    #        window_cost = deg_rate × lap_delta² (always positive)
    #
    #  GAIN: after the hypothetical pit the driver has tyres that are |lap_delta|
    #        laps fresher for the remainder of the race.  For each of those
    #        remaining laps they gain deg_rate × |lap_delta| seconds.
    #        post_pit_gain = deg_rate × |lap_delta| × remaining_laps (always positive)
    #
    #  NET (positive = slower overall = bad):
    #        net = window_cost − post_pit_gain
    #            = deg_rate × |lap_delta| × (|lap_delta| − remaining_laps)
    #
    # Intuition: pitting later is good when remaining_laps > |lap_delta|
    # (you recoup the cost on fresh rubber).  It's bad when you've left it so late
    # there aren't enough laps left to benefit.
    #
    # Same sign convention for pitting earlier (lap_delta < 0): symmetric.

    abs_delta = abs(lap_delta)
    remaining_laps = max(0, total_laps - hypothetical_pit_lap)

    window_cost = deg_rate * abs_delta * abs_delta        # always >= 0
    post_pit_gain = deg_rate * abs_delta * remaining_laps  # always >= 0

    # Sign: if lap_delta > 0 (later) window_cost hurts, post_pit_gain helps
    #       if lap_delta < 0 (earlier) flip signs
    sign = 1 if lap_delta > 0 else -1
    net_delta = sign * (window_cost - post_pit_gain)

    # Per-lap breakdown for the affected window (informational only)
    per_lap_cost = deg_rate * abs_delta * sign   # time lost/gained per lap in window
    result_laps = []
    for r in affected:
        lap_time = r["lap_time_s"]
        is_sc = not is_racing_lap(r.get("track_status") or "1")
        delta = per_lap_cost if lap_time and not is_sc else None
        result_laps.append({
            "lap_number": r["lap_number"],
            "actual_lap_time_s": lap_time,
            "hypothetical_lap_time_s": (lap_time + per_lap_cost) if lap_time and not is_sc else None,
            "delta_s": delta,
            "tyre_life": r["tyre_life"],
            "safety_car": is_sc,
        })

    direction = "later" if lap_delta > 0 else "earlier"
    verdict = "faster" if net_delta < 0 else "slower"

    return {
        "actual_pit_lap": actual_pit_lap,
        "hypothetical_pit_lap": hypothetical_pit_lap,
        "lap_delta": lap_delta,
        "deg_rate_s_per_lap": round(deg_rate, 4),
        "window_cost_s": round(window_cost, 3),
        "post_pit_gain_s": round(post_pit_gain, 3),
        "remaining_laps_after_hyp_pit": remaining_laps,
        "total_time_delta_s": round(net_delta, 3),
        "interpretation": (
            f"Pitting {abs_delta} laps {direction} costs {window_cost:.2f}s in the window "
            f"but saves {post_pit_gain:.2f}s on fresher tyres over {remaining_laps} remaining laps. "
            f"Net: {net_delta:+.2f}s ({verdict})."
        ),
        "affected_laps": result_laps,
    }
