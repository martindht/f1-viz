import { useState, useEffect } from "react";
import { api } from "../api/client";
import type { Race, Driver, Lap, PitStop, TrackData } from "../types";

export function useRaceData(raceId: number | null) {
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [laps, setLaps] = useState<Lap[]>([]);
  const [pitStops, setPitStops] = useState<PitStop[]>([]);
  const [track, setTrack] = useState<TrackData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!raceId) return;
    setLoading(true);
    setError(null);
    Promise.all([
      api.drivers(raceId),
      api.laps(raceId),
      api.pitStops(raceId),
      api.track(raceId),
    ])
      .then(([d, l, p, t]) => {
        setDrivers(d);
        setLaps(l);
        setPitStops(p);
        setTrack(t);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [raceId]);

  return { drivers, laps, pitStops, track, loading, error };
}
