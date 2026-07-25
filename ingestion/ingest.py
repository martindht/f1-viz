#!/usr/bin/env python3
"""
Ingest a full F1 race weekend into Postgres using FastF1.

Usage:
    python ingest.py --year 2024 --round 1
    python ingest.py --year 2024 --all          # ingest entire season
    python ingest.py --seasons 2023 2024 --all  # ingest multiple seasons
"""

import argparse
import os
import sys
import math
import numpy as np
import pandas as pd
import psycopg2
import psycopg2.extras
import fastf1
from dotenv import load_dotenv

load_dotenv()

fastf1.Cache.enable_cache(os.path.join(os.path.dirname(__file__), "cache"))

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://f1user:f1pass@localhost:5432/f1viz")


def get_conn():
    return psycopg2.connect(DATABASE_URL)


def apply_schema(conn):
    schema_path = os.path.join(os.path.dirname(__file__), "schema.sql")
    with open(schema_path) as f:
        conn.cursor().execute(f.read())
    conn.commit()


def safe_float(val):
    if val is None or (isinstance(val, float) and math.isnan(val)):
        return None
    try:
        v = float(val)
        return None if math.isnan(v) or math.isinf(v) else v
    except (TypeError, ValueError):
        return None


def ingest_race(conn, year: int, round_number: int):
    print(f"\n=== Ingesting {year} Round {round_number} ===")

    session = fastf1.get_session(year, round_number, "R")
    session.load(telemetry=True, laps=True, weather=False, messages=False)

    event = session.event
    race_name = event["EventName"]
    circuit_name = event["Location"]
    circuit_key = event["OfficialEventName"].lower().replace(" ", "_")[:60]
    race_date = str(event["EventDate"].date()) if pd.notna(event["EventDate"]) else None

    cur = conn.cursor()

    # Upsert race
    cur.execute(
        """
        INSERT INTO races (year, round, name, circuit_name, circuit_key, race_date)
        VALUES (%s, %s, %s, %s, %s, %s)
        ON CONFLICT (year, round) DO UPDATE SET
            name = EXCLUDED.name,
            circuit_name = EXCLUDED.circuit_name,
            circuit_key = EXCLUDED.circuit_key,
            race_date = EXCLUDED.race_date
        RETURNING id
        """,
        (year, round_number, race_name, circuit_name, circuit_key, race_date),
    )
    race_id = cur.fetchone()[0]
    print(f"  Race: {race_name} ({circuit_name}) — id={race_id}")

    # Drivers
    driver_id_map = {}
    for drv in session.drivers:
        try:
            info = session.get_driver(drv)
        except Exception:
            continue
        full_name = info.get("FullName") or f"Driver {drv}"
        abbr = info.get("Abbreviation") or drv
        team = info.get("TeamName") or "Unknown"
        color = info.get("TeamColor") or None
        if color and not color.startswith("#"):
            color = f"#{color}"
        driver_num = int(drv)
        cur.execute(
            """
            INSERT INTO drivers (race_id, driver_number, abbreviation, full_name, team_name, team_color)
            VALUES (%s, %s, %s, %s, %s, %s)
            ON CONFLICT (race_id, driver_number) DO UPDATE SET
                full_name = EXCLUDED.full_name,
                team_name = EXCLUDED.team_name,
                team_color = EXCLUDED.team_color
            RETURNING id
            """,
            (race_id, driver_num, abbr, full_name, team, color),
        )
        driver_id_map[drv] = cur.fetchone()[0]

    print(f"  Drivers: {len(driver_id_map)}")

    # Laps
    laps_df = session.laps.copy()
    laps_df = laps_df[laps_df["IsAccurate"] | laps_df["LapNumber"].notna()]

    # Compute gap to leader per lap
    leader_times: dict[int, float] = {}
    for _, row in laps_df.iterrows():
        lap_num = int(row["LapNumber"]) if pd.notna(row["LapNumber"]) else None
        if lap_num and pd.notna(row.get("LapTime")):
            lt = row["LapTime"].total_seconds() if hasattr(row["LapTime"], "total_seconds") else None
            if lt and (lap_num not in leader_times or lt < leader_times[lap_num]):
                leader_times[lap_num] = lt

    lap_rows = []
    pit_rows = []
    seen_laps: set[tuple] = set()

    for _, row in laps_df.iterrows():
        drv = str(int(row["DriverNumber"])) if pd.notna(row.get("DriverNumber")) else None
        if drv not in driver_id_map:
            continue
        driver_id = driver_id_map[drv]
        lap_num = int(row["LapNumber"]) if pd.notna(row.get("LapNumber")) else None
        if lap_num is None:
            continue

        key = (race_id, driver_id, lap_num)
        if key in seen_laps:
            continue
        seen_laps.add(key)

        def td_to_s(col):
            v = row.get(col)
            if v is None or (isinstance(v, float) and math.isnan(v)):
                return None
            if hasattr(v, "total_seconds"):
                s = v.total_seconds()
                return None if math.isnan(s) else s
            return safe_float(v)

        lap_time_s = td_to_s("LapTime")
        s1 = td_to_s("Sector1Time")
        s2 = td_to_s("Sector2Time")
        s3 = td_to_s("Sector3Time")

        gap = None
        if lap_time_s and lap_num in leader_times:
            gap = safe_float(lap_time_s - leader_times[lap_num])

        compound = str(row.get("Compound", "") or "").upper() or None
        tyre_life = int(row["TyreLife"]) if pd.notna(row.get("TyreLife")) else None
        position = int(row["Position"]) if pd.notna(row.get("Position")) else None
        is_pit_out = bool(row.get("PitOutTime") and pd.notna(row.get("PitOutTime")))
        track_status = str(row.get("TrackStatus", "") or "")

        lap_rows.append((race_id, driver_id, lap_num, lap_time_s, s1, s2, s3,
                         compound, tyre_life, position, gap, is_pit_out, track_status or None))

        # Pit stop on this lap?
        if pd.notna(row.get("PitInTime")) and pd.notna(row.get("PitOutTime")):
            pit_duration = (row["PitOutTime"] - row["PitInTime"]).total_seconds()
            if 0 < pit_duration < 120:
                pit_rows.append((race_id, driver_id, lap_num, safe_float(pit_duration)))

    psycopg2.extras.execute_values(
        cur,
        """
        INSERT INTO laps
            (race_id, driver_id, lap_number, lap_time_s, sector1_s, sector2_s, sector3_s,
             compound, tyre_life, position, gap_to_leader_s, is_pit_out_lap, track_status)
        VALUES %s
        ON CONFLICT (race_id, driver_id, lap_number) DO UPDATE SET
            lap_time_s = EXCLUDED.lap_time_s,
            sector1_s = EXCLUDED.sector1_s,
            sector2_s = EXCLUDED.sector2_s,
            sector3_s = EXCLUDED.sector3_s,
            compound = EXCLUDED.compound,
            tyre_life = EXCLUDED.tyre_life,
            position = EXCLUDED.position,
            gap_to_leader_s = EXCLUDED.gap_to_leader_s,
            is_pit_out_lap = EXCLUDED.is_pit_out_lap,
            track_status = EXCLUDED.track_status
        """,
        lap_rows,
    )
    print(f"  Laps: {len(lap_rows)}")

    if pit_rows:
        psycopg2.extras.execute_values(
            cur,
            """
            INSERT INTO pit_stops (race_id, driver_id, lap_number, stop_duration_s)
            VALUES %s
            ON CONFLICT (race_id, driver_id, lap_number) DO UPDATE SET
                stop_duration_s = EXCLUDED.stop_duration_s
            """,
            pit_rows,
        )
    print(f"  Pit stops: {len(pit_rows)}")

    # Track outline — extract from fastest lap telemetry
    cur.execute("SELECT COUNT(*) FROM track_outline WHERE circuit_key = %s", (circuit_key,))
    if cur.fetchone()[0] == 0:
        try:
            fastest = session.laps.pick_fastest()
            tel = fastest.get_telemetry()
            if "X" in tel.columns and "Y" in tel.columns:
                xs = tel["X"].dropna().tolist()
                ys = tel["Y"].dropna().tolist()
                # Downsample to ~500 points
                step = max(1, len(xs) // 500)
                xs, ys = xs[::step], ys[::step]
                outline_rows = [(circuit_key, i, float(x), float(y)) for i, (x, y) in enumerate(zip(xs, ys))]
                psycopg2.extras.execute_values(
                    cur,
                    "INSERT INTO track_outline (circuit_key, seq, x, y) VALUES %s ON CONFLICT DO NOTHING",
                    outline_rows,
                )
                print(f"  Track outline: {len(outline_rows)} points")
        except Exception as e:
            print(f"  Track outline skipped: {e}")

    # Car positions — sample telemetry at N_SAMPLES evenly-spaced points per lap per driver
    N_SAMPLES = 20
    pos_rows = []

    for drv, driver_id in driver_id_map.items():
        try:
            drv_laps = session.laps.pick_drivers(drv)
            for _, lap_row in drv_laps.iterrows():
                lap_num = int(lap_row["LapNumber"]) if pd.notna(lap_row.get("LapNumber")) else None
                if lap_num is None:
                    continue
                try:
                    tel = lap_row.get_telemetry()
                    if tel is None or "X" not in tel.columns:
                        continue
                    tel = tel[["X", "Y"]].dropna()
                    if len(tel) < 2:
                        continue
                    indices = np.linspace(0, len(tel) - 1, N_SAMPLES, dtype=int)
                    sampled = tel.iloc[indices]
                    for i, (_, r) in enumerate(sampled.iterrows()):
                        pos_rows.append((race_id, driver_id, lap_num, i, float(r["X"]), float(r["Y"])))
                except Exception:
                    continue
        except Exception:
            continue

    if pos_rows:
        psycopg2.extras.execute_values(
            cur,
            """
            INSERT INTO positions (race_id, driver_id, lap_number, sample_index, x, y)
            VALUES %s
            ON CONFLICT (race_id, driver_id, lap_number, sample_index) DO UPDATE SET
                x = EXCLUDED.x, y = EXCLUDED.y
            """,
            pos_rows,
            page_size=2000,
        )
        print(f"  Positions: {len(pos_rows)} samples")

    conn.commit()
    print(f"  Done: {year} Round {round_number}")


def main():
    parser = argparse.ArgumentParser(description="Ingest F1 data into Postgres")
    parser.add_argument("--year", type=int, help="Season year")
    parser.add_argument("--round", type=int, dest="round_num", help="Round number")
    parser.add_argument("--all", action="store_true", help="Ingest all rounds in a season")
    parser.add_argument("--seasons", nargs="+", type=int, help="Multiple seasons (use with --all)")
    args = parser.parse_args()

    conn = get_conn()
    apply_schema(conn)

    years = args.seasons if args.seasons else ([args.year] if args.year else [])

    if not years:
        parser.error("Provide --year or --seasons")

    for year in years:
        if args.all:
            schedule = fastf1.get_event_schedule(year, include_testing=False)
            rounds = schedule["RoundNumber"].tolist()
            for rnd in rounds:
                try:
                    ingest_race(conn, year, int(rnd))
                except Exception as e:
                    print(f"  FAILED round {rnd}: {e}", file=sys.stderr)
        elif args.round_num:
            ingest_race(conn, year, args.round_num)
        else:
            parser.error("Provide --round N or --all")

    conn.close()
    print("\nIngestion complete.")


if __name__ == "__main__":
    main()
