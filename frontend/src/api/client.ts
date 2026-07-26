import type { Race, Driver, Lap, PitStop, TrackData, ReplayPoint, PitStopSimResult, AskResult } from "../types";

const BASE = "/api";

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`API error ${res.status}: ${path}`);
  return res.json();
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(text || `API error ${res.status}`);
  }
  return res.json();
}

export const api = {
  seasons: () => get<number[]>("/races/seasons"),
  races: (year: number) => get<Race[]>(`/races?year=${year}`),
  race: (id: number) => get<Race>(`/races/${id}`),
  drivers: (raceId: number) => get<Driver[]>(`/races/${raceId}/drivers`),
  laps: (raceId: number) => get<Lap[]>(`/races/${raceId}/laps`),
  pitStops: (raceId: number) => get<PitStop[]>(`/races/${raceId}/pit-stops`),
  track: (raceId: number) => get<TrackData>(`/races/${raceId}/track`),
  replay: (raceId: number, lap: number) => get<ReplayPoint[]>(`/races/${raceId}/replay/${lap}`),
  pitStopSim: (
    raceId: number,
    driverId: number,
    actualPitLap: number,
    hypotheticalPitLap: number
  ) =>
    get<PitStopSimResult>(
      `/races/${raceId}/pitstop-sim?driver_id=${driverId}&actual_pit_lap=${actualPitLap}&hypothetical_pit_lap=${hypotheticalPitLap}`
    ),
  ask: (raceId: number, question: string) =>
    post<AskResult>(`/races/${raceId}/ask`, { question }),
};
