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
        SELECT lap_number, lap_time_s, tyre_life, compound, gap_to_leader_s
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

    # Build a degradation rate estimate: slope of lap_time vs tyre_life for valid laps
    valid = [(r["tyre_life"], r["lap_time_s"]) for r in laps
             if r["tyre_life"] and r["lap_time_s"] and r["tyre_life"] > 1]

    deg_rate = 0.0  # seconds per extra lap of tyre age
    if len(valid) >= 4:
        import numpy as np
        ages = [v[0] for v in valid]
        times = [v[1] for v in valid]
        try:
            coeffs = np.polyfit(ages, times, 1)
            deg_rate = float(coeffs[0])
        except Exception:
            pass

    # For each lap in the affected range, the hypothetical strategy means
    # the tyre is (lap_delta) laps older (if pitting later) or younger (if earlier).
    # Per-lap delta = deg_rate * lap_delta
    per_lap_delta = deg_rate * lap_delta

    result_laps = []
    total_delta = 0.0
    for r in affected:
        lap_time = r["lap_time_s"]
        hyp_time = (lap_time + per_lap_delta) if lap_time else None
        delta = per_lap_delta if lap_time else None
        total_delta += delta or 0.0
        result_laps.append({
            "lap_number": r["lap_number"],
            "actual_lap_time_s": lap_time,
            "hypothetical_lap_time_s": hyp_time,
            "delta_s": delta,
            "tyre_life": r["tyre_life"],
        })

    # Also account for the pit stop itself being moved (we assume same pit duration)
    return {
        "actual_pit_lap": actual_pit_lap,
        "hypothetical_pit_lap": hypothetical_pit_lap,
        "lap_delta": lap_delta,
        "deg_rate_s_per_lap": deg_rate,
        "total_time_delta_s": round(total_delta, 3),
        "interpretation": (
            f"Moving the pit stop {abs(lap_delta)} laps {'later' if lap_delta > 0 else 'earlier'} "
            f"would change total race time by {round(total_delta, 2):+.2f}s "
            f"(tyre degradation: {deg_rate:.3f}s/lap)"
        ),
        "affected_laps": result_laps,
    }
