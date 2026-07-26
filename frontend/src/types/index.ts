export interface Race {
  id: number;
  year: number;
  round: number;
  name: string;
  circuit_name: string;
  circuit_key: string;
  race_date: string | null;
  air_temp_c: number | null;
  track_temp_c: number | null;
  humidity_pct: number | null;
  wind_speed_kmh: number | null;
  wind_dir: string | null;
  rainfall: boolean | null;
}

export interface Driver {
  id: number;
  driver_number: number;
  abbreviation: string;
  full_name: string;
  team_name: string;
  team_color: string | null;
}

export interface Lap {
  lap_number: number;
  lap_time_s: number | null;
  sector1_s: number | null;
  sector2_s: number | null;
  sector3_s: number | null;
  compound: string | null;
  tyre_life: number | null;
  position: number | null;
  gap_to_leader_s: number | null;
  is_pit_out_lap: boolean;
  track_status: string | null;
  abbreviation: string;
  full_name: string;
  team_name: string;
  team_color: string | null;
  driver_number: number;
  driver_id: number;
}

export interface PitStop {
  lap_number: number;
  stop_duration_s: number | null;
  abbreviation: string;
  driver_number: number;
  driver_id: number;
}

export interface TrackOutlinePoint { x: number; y: number }

export interface TrackData {
  circuit_key: string;
  outline: TrackOutlinePoint[];
}

export interface ReplayPoint {
  sample_index: number;
  x: number;
  y: number;
  abbreviation: string;
  team_color: string | null;
  driver_number: number;
  driver_id: number;
}

export interface AskResult {
  answer: string | null;
  query_description: string | null;
  rows: Record<string, string | number | null>[];
  clarification: string | null;
}

export interface UndercutEvent {
  type: "undercut" | "overcut";
  success: boolean;
  aggressorId: number;
  aggressorAbbr: string;
  aggressorColor: string | null;
  aggressorPitLap: number;
  targetId: number;
  targetAbbr: string;
  targetColor: string | null;
  targetPitLap: number;
  firstPitLap: number;
  posBefore: { aggressor: number; target: number };
  posAfter: { aggressor: number; target: number };
}

export interface PitStopSimResult {
  actual_pit_lap: number;
  hypothetical_pit_lap: number;
  lap_delta: number;
  deg_rate_s_per_lap: number;
  window_cost_s: number;
  post_pit_gain_s: number;
  remaining_laps_after_hyp_pit: number;
  total_time_delta_s: number;
  interpretation: string;
  affected_laps: {
    lap_number: number;
    actual_lap_time_s: number | null;
    hypothetical_lap_time_s: number | null;
    delta_s: number | null;
    tyre_life: number | null;
    safety_car: boolean;
  }[];
}
