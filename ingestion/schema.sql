-- Run once to initialize the database

CREATE TABLE IF NOT EXISTS races (
    id SERIAL PRIMARY KEY,
    year INTEGER NOT NULL,
    round INTEGER NOT NULL,
    name TEXT NOT NULL,
    circuit_name TEXT NOT NULL,
    circuit_key TEXT NOT NULL,
    race_date DATE,
    UNIQUE(year, round)
);

CREATE TABLE IF NOT EXISTS drivers (
    id SERIAL PRIMARY KEY,
    race_id INTEGER REFERENCES races(id) ON DELETE CASCADE,
    driver_number INTEGER NOT NULL,
    abbreviation TEXT NOT NULL,
    full_name TEXT NOT NULL,
    team_name TEXT NOT NULL,
    team_color TEXT,
    UNIQUE(race_id, driver_number)
);

CREATE TABLE IF NOT EXISTS laps (
    id SERIAL PRIMARY KEY,
    race_id INTEGER REFERENCES races(id) ON DELETE CASCADE,
    driver_id INTEGER REFERENCES drivers(id) ON DELETE CASCADE,
    lap_number INTEGER NOT NULL,
    lap_time_s FLOAT,
    sector1_s FLOAT,
    sector2_s FLOAT,
    sector3_s FLOAT,
    compound TEXT,
    tyre_life INTEGER,
    position INTEGER,
    gap_to_leader_s FLOAT,
    is_pit_out_lap BOOLEAN DEFAULT FALSE,
    track_status TEXT,
    UNIQUE(race_id, driver_id, lap_number)
);

CREATE TABLE IF NOT EXISTS pit_stops (
    id SERIAL PRIMARY KEY,
    race_id INTEGER REFERENCES races(id) ON DELETE CASCADE,
    driver_id INTEGER REFERENCES drivers(id) ON DELETE CASCADE,
    lap_number INTEGER NOT NULL,
    stop_duration_s FLOAT,
    UNIQUE(race_id, driver_id, lap_number)
);

-- Sampled car positions for replay (one row per driver per lap at ~10 evenly-spaced time points)
CREATE TABLE IF NOT EXISTS positions (
    id SERIAL PRIMARY KEY,
    race_id INTEGER REFERENCES races(id) ON DELETE CASCADE,
    driver_id INTEGER REFERENCES drivers(id) ON DELETE CASCADE,
    lap_number INTEGER NOT NULL,
    sample_index INTEGER NOT NULL,   -- 0–9 within the lap
    x FLOAT NOT NULL,
    y FLOAT NOT NULL,
    UNIQUE(race_id, driver_id, lap_number, sample_index)
);

-- Circuit outline coordinates (ordered points tracing the track)
CREATE TABLE IF NOT EXISTS track_outline (
    id SERIAL PRIMARY KEY,
    circuit_key TEXT NOT NULL,
    seq INTEGER NOT NULL,
    x FLOAT NOT NULL,
    y FLOAT NOT NULL,
    UNIQUE(circuit_key, seq)
);

CREATE INDEX IF NOT EXISTS idx_laps_race_driver ON laps(race_id, driver_id);
CREATE INDEX IF NOT EXISTS idx_positions_race_lap ON positions(race_id, lap_number);

-- Weather columns added as safe migrations (no-op if already present)
ALTER TABLE races ADD COLUMN IF NOT EXISTS air_temp_c    REAL;
ALTER TABLE races ADD COLUMN IF NOT EXISTS track_temp_c  REAL;
ALTER TABLE races ADD COLUMN IF NOT EXISTS humidity_pct  REAL;
ALTER TABLE races ADD COLUMN IF NOT EXISTS wind_speed_kmh REAL;
ALTER TABLE races ADD COLUMN IF NOT EXISTS wind_dir      TEXT;
ALTER TABLE races ADD COLUMN IF NOT EXISTS rainfall      BOOLEAN;
