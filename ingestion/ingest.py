#!/usr/bin/env python3
"""
Ingest a full F1 race weekend into Postgres using FastF1.

Usage:
    python ingest.py --year 2024 --round 1
    python ingest.py --year 2024 --all          # ingest entire season
    python ingest.py --seasons 2023 2024 --all  # ingest multiple seasons
"""

import argparse
import logging
import os

logging.getLogger("fastf1.core").setLevel(logging.ERROR)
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
    session.load(telemetry=True, laps=True, weather=True, messages=False)

    event = session.event
    race_name = event["EventName"]
    circuit_name = event["Location"]
    circuit_key = event["OfficialEventName"].lower().replace(" ", "_")[:60]
    race_date = str(event["EventDate"].date()) if pd.notna(event["EventDate"]) else None

    cur = conn.cursor()

    # Weather: median values across the session
    air_temp = track_temp = humidity = wind_speed = wind_dir = rainfall = None
    try:
        wd = session.weather_data
        if wd is not None and len(wd) > 0:
            air_temp   = safe_float(wd["AirTemp"].median())   if "AirTemp"   in wd.columns else None
            track_temp = safe_float(wd["TrackTemp"].median()) if "TrackTemp" in wd.columns else None
            humidity   = safe_float(wd["Humidity"].median())  if "Humidity"  in wd.columns else None
            wind_speed = safe_float(wd["WindSpeed"].median()) if "WindSpeed" in wd.columns else None
            if "WindDirection" in wd.columns:
                deg = float(wd["WindDirection"].median())
                dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
                wind_dir = dirs[round(deg / 45) % 8]
            rainfall = bool(wd["Rainfall"].any()) if "Rainfall" in wd.columns else False
    except Exception as e:
        print(f"  Weather skipped: {e}")

    # Upsert race
    cur.execute(
        """
        INSERT INTO races (year, round, name, circuit_name, circuit_key, race_date,
                           air_temp_c, track_temp_c, humidity_pct, wind_speed_kmh, wind_dir, rainfall)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (year, round) DO UPDATE SET
            name = EXCLUDED.name,
            circuit_name = EXCLUDED.circuit_name,
            circuit_key = EXCLUDED.circuit_key,
            race_date = EXCLUDED.race_date,
            air_temp_c = EXCLUDED.air_temp_c,
            track_temp_c = EXCLUDED.track_temp_c,
            humidity_pct = EXCLUDED.humidity_pct,
            wind_speed_kmh = EXCLUDED.wind_speed_kmh,
            wind_dir = EXCLUDED.wind_dir,
            rainfall = EXCLUDED.rainfall
        RETURNING id
        """,
        (year, round_number, race_name, circuit_name, circuit_key, race_date,
         air_temp, track_temp, humidity, wind_speed, wind_dir, rainfall),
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

    # Gap to leader = difference in session-time when each driver COMPLETED a given lap.
    # FastF1's "Time" column is the session timestamp at lap completion (not the lap duration).
    # The leader is whoever completed lap N earliest. Everyone else's gap = their Time - leader's Time.
    # This matches what the F1 timing tower actually shows.
    leader_completion: dict[int, float] = {}  # lap_num -> leader's session completion time (s)
    for _, row in laps_df.iterrows():
        lap_num = int(row["LapNumber"]) if pd.notna(row.get("LapNumber")) else None
        if not lap_num:
            continue
        v = row.get("Time")
        if v is None or (isinstance(v, float) and math.isnan(v)):
            continue
        t = v.total_seconds() if hasattr(v, "total_seconds") else None
        if t and (lap_num not in leader_completion or t < leader_completion[lap_num]):
            leader_completion[lap_num] = t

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
        v = row.get("Time")
        if v is not None and not (isinstance(v, float) and math.isnan(v)):
            session_t = v.total_seconds() if hasattr(v, "total_seconds") else None
            if session_t and lap_num in leader_completion:
                gap = safe_float(session_t - leader_completion[lap_num])

        compound = str(row.get("Compound", "") or "").upper() or None
        tyre_life = int(row["TyreLife"]) if pd.notna(row.get("TyreLife")) else None
        position = int(row["Position"]) if pd.notna(row.get("Position")) else None
        is_pit_out = bool(row.get("PitOutTime") and pd.notna(row.get("PitOutTime")))
        track_status = str(row.get("TrackStatus", "") or "")

        lap_rows.append((race_id, driver_id, lap_num, lap_time_s, s1, s2, s3,
                         compound, tyre_life, position, gap, is_pit_out, track_status or None))

        # PitInTime is set on the lap that ends in the pits.
        # PitOutTime is set on the following (out) lap — so they're never on the same row.
        if pd.notna(row.get("PitInTime")):
            pit_rows.append((race_id, driver_id, lap_num, None))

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

    # Car positions — slice session.pos_data (session-level, reliable for all drivers)
    # by each lap's [LapStartTime, Time] window, then downsample to N_SAMPLES points.
    N_SAMPLES = 20
    pos_rows = []

    for drv, driver_id in driver_id_map.items():
        try:
            pos_df = session.pos_data.get(drv)
            if pos_df is None or "X" not in pos_df.columns or "Y" not in pos_df.columns:
                continue
            if "SessionTime" not in pos_df.columns:
                continue
            drv_laps = session.laps.pick_drivers(drv)
            for _, lap_row in drv_laps.iterrows():
                lap_num = int(lap_row["LapNumber"]) if pd.notna(lap_row.get("LapNumber")) else None
                if lap_num is None:
                    continue
                t_start = lap_row.get("LapStartTime")
                t_end = lap_row.get("Time")
                if t_start is None or t_end is None:
                    continue
                if not hasattr(t_start, "total_seconds") or not hasattr(t_end, "total_seconds"):
                    continue
                lap_pos = pos_df[
                    (pos_df["SessionTime"] >= t_start) &
                    (pos_df["SessionTime"] <= t_end)
                ][["X", "Y"]].dropna()
                if len(lap_pos) < 2:
                    continue
                indices = np.linspace(0, len(lap_pos) - 1, N_SAMPLES, dtype=int)
                sampled = lap_pos.iloc[indices]
                for i, (_, r) in enumerate(sampled.iterrows()):
                    pos_rows.append((race_id, driver_id, lap_num, i, float(r["X"]), float(r["Y"])))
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
