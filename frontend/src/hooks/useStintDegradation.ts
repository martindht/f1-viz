import { useMemo } from "react";
import type { Lap } from "../types";

export interface StintDeg {
  driverId: number;
  abbreviation: string;
  teamColor: string | null;
  compound: string;
  startLap: number;
  endLap: number;
  lapCount: number;
  degRate: number;     // s/lap — positive = slower over time
  basePace: number;    // predicted lap time at tyre_life=1 (intercept + slope)
  r2: number;          // regression fit quality 0–1
}

const SC_STATUSES = new Set(["4", "5", "6", "7"]);

function linreg(xs: number[], ys: number[]): { slope: number; intercept: number; r2: number } | null {
  const n = xs.length;
  if (n < 4) return null;

  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    sx  += xs[i]; sy  += ys[i];
    sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i];
  }
  const denom = n * sxx - sx * sx;
  if (Math.abs(denom) < 1e-10) return null;

  const slope     = (n * sxy - sx * sy) / denom;
  const intercept = (sy - slope * sx) / n;

  const yMean = sy / n;
  let ssTot = 0, ssRes = 0;
  for (let i = 0; i < n; i++) {
    ssTot += (ys[i] - yMean) ** 2;
    ssRes += (ys[i] - (slope * xs[i] + intercept)) ** 2;
  }
  const r2 = ssTot < 1e-10 ? 0 : Math.max(0, 1 - ssRes / ssTot);

  return { slope, intercept, r2 };
}

export function useStintDegradation(laps: Lap[]): StintDeg[] {
  return useMemo(() => {
    if (!laps.length) return [];

    // Group by driver
    const byDriver = new Map<number, Lap[]>();
    for (const l of laps) {
      if (!byDriver.has(l.driver_id)) byDriver.set(l.driver_id, []);
      byDriver.get(l.driver_id)!.push(l);
    }

    const results: StintDeg[] = [];

    for (const [driverId, driverLaps] of byDriver) {
      const sorted = [...driverLaps].sort((a, b) => a.lap_number - b.lap_number);
      const abbr   = sorted[0].abbreviation;
      const color  = sorted[0].team_color ?? null;

      // Split stints on pit out laps (same logic as TireStrategy getStints)
      const stints: Lap[][] = [];
      let cur: Lap[] = [sorted[0]];
      for (const lap of sorted.slice(1)) {
        if (lap.is_pit_out_lap) { stints.push(cur); cur = [lap]; }
        else cur.push(lap);
      }
      if (cur.length) stints.push(cur);

      for (const stint of stints) {
        // Dominant compound for this stint
        const counts = new Map<string, number>();
        for (const l of stint) {
          const c = l.compound ?? "UNKNOWN";
          counts.set(c, (counts.get(c) ?? 0) + 1);
        }
        const compound = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
        if (compound === "UNKNOWN") continue;

        // Clean laps: not pit out, no SC, has time + tyre_life
        const clean = stint.filter(l =>
          !l.is_pit_out_lap &&
          l.lap_time_s != null &&
          l.tyre_life  != null &&
          l.tyre_life  > 0 &&
          !SC_STATUSES.has(l.track_status ?? "1")
        );
        if (clean.length < 4) continue;

        // Remove outliers: >2.5 std devs from median (safety car, incidents, etc.)
        const times  = clean.map(l => l.lap_time_s!).sort((a, b) => a - b);
        const median = times[Math.floor(times.length / 2)];
        const mean   = times.reduce((s, t) => s + t, 0) / times.length;
        const std    = Math.sqrt(times.reduce((s, t) => s + (t - mean) ** 2, 0) / times.length);
        const clean2 = clean.filter(l => Math.abs(l.lap_time_s! - median) <= 2.5 * std);
        if (clean2.length < 4) continue;

        const xs = clean2.map(l => l.tyre_life!);
        const ys = clean2.map(l => l.lap_time_s!);

        const reg = linreg(xs, ys);
        if (!reg) continue;

        // basePace: predicted time on the first lap of the stint (tyre_life = min xs)
        const minAge  = Math.min(...xs);
        const basePace = reg.intercept + reg.slope * minAge;

        results.push({
          driverId,
          abbreviation: abbr,
          teamColor: color,
          compound,
          startLap: stint[0].lap_number,
          endLap: stint[stint.length - 1].lap_number,
          lapCount: clean2.length,
          degRate: reg.slope,
          basePace,
          r2: reg.r2,
        });
      }
    }

    return results.sort((a, b) => a.degRate - b.degRate);
  }, [laps]);
}
