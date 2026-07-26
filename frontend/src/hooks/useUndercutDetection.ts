import { useMemo } from "react";
import type { Lap, PitStop, UndercutEvent } from "../types";

const SC_STATUSES = new Set(["4", "5", "6", "7"]);

export function useUndercutDetection(laps: Lap[], pitStops: PitStop[]): UndercutEvent[] {
  return useMemo(() => {
    if (!laps.length || !pitStops.length) return [];

    // pos lookup: lap -> driverId -> position
    const posMap = new Map<number, Map<number, number>>();
    // worst track status per lap
    const statusMap = new Map<number, string>();
    const colorMap = new Map<number, string | null>();
    const priority: Record<string, number> = { "5": 4, "4": 3, "6": 2, "7": 2, "2": 1, "1": 0 };

    for (const l of laps) {
      if (!posMap.has(l.lap_number)) posMap.set(l.lap_number, new Map());
      if (l.position != null) posMap.get(l.lap_number)!.set(l.driver_id, l.position);

      if (l.team_color && !colorMap.has(l.driver_id)) colorMap.set(l.driver_id, l.team_color);

      if (l.track_status) {
        const prev = statusMap.get(l.lap_number) ?? "1";
        const next = (priority[l.track_status] ?? 0) > (priority[prev] ?? 0) ? l.track_status : prev;
        statusMap.set(l.lap_number, next);
      }
    }

    // pits per driver: driverId -> [{lap, abbr}]
    const pitsByDriver = new Map<number, Array<{ lap: number; abbr: string }>>();
    for (const ps of pitStops) {
      if (!pitsByDriver.has(ps.driver_id)) pitsByDriver.set(ps.driver_id, []);
      pitsByDriver.get(ps.driver_id)!.push({ lap: ps.lap_number, abbr: ps.abbreviation });
    }

    const driverIds = [...pitsByDriver.keys()];
    const events: UndercutEvent[] = [];

    for (let i = 0; i < driverIds.length; i++) {
      for (let j = i + 1; j < driverIds.length; j++) {
        const idA = driverIds[i];
        const idB = driverIds[j];

        for (const pitA of pitsByDriver.get(idA)!) {
          for (const pitB of pitsByDriver.get(idB)!) {
            const diff = Math.abs(pitA.lap - pitB.lap);
            // window: 1–3 laps apart (0 = same lap = not a strategy duel)
            if (diff < 1 || diff > 3) continue;

            const firstPitLap  = Math.min(pitA.lap, pitB.lap);
            const secondPitLap = Math.max(pitA.lap, pitB.lap);
            const firstId      = pitA.lap <= pitB.lap ? idA : idB;
            const secondId     = pitA.lap <= pitB.lap ? idB : idA;
            const firstAbbr    = pitA.lap <= pitB.lap ? pitA.abbr : pitB.abbr;
            const secondAbbr   = pitA.lap <= pitB.lap ? pitB.abbr : pitA.abbr;

            // Guard: SC/VSC/Red Flag anywhere in the window (includes outlap)
            let scInWindow = false;
            for (let lap = firstPitLap - 1; lap <= secondPitLap + 3; lap++) {
              if (SC_STATUSES.has(statusMap.get(lap) ?? "1")) { scInWindow = true; break; }
            }
            if (scInWindow) continue;

            // Positions just before the first pit
            const preLap    = firstPitLap - 1;
            const preFirst  = posMap.get(preLap)?.get(firstId);
            const preSecond = posMap.get(preLap)?.get(secondId);
            if (preFirst == null || preSecond == null || preFirst === preSecond) continue;

            // Guard: must be racing within 5 positions of each other
            if (Math.abs(preFirst - preSecond) > 5) continue;

            // Positions 2 laps after the second pit (outlap settle buffer)
            const postLap    = secondPitLap + 2;
            const postFirst  = posMap.get(postLap)?.get(firstId);
            const postSecond = posMap.get(postLap)?.get(secondId);
            if (postFirst == null || postSecond == null) continue;

            if (preFirst > preSecond) {
              // firstPitter was behind → attempted undercut
              events.push({
                type: "undercut",
                success: postFirst < postSecond,
                aggressorId: firstId,
                aggressorAbbr: firstAbbr,
                aggressorColor: colorMap.get(firstId) ?? null,
                aggressorPitLap: firstPitLap,
                targetId: secondId,
                targetAbbr: secondAbbr,
                targetColor: colorMap.get(secondId) ?? null,
                targetPitLap: secondPitLap,
                firstPitLap,
                posBefore: { aggressor: preFirst, target: preSecond },
                posAfter:  { aggressor: postFirst, target: postSecond },
              });
            } else {
              // firstPitter was ahead → secondPitter stayed out, attempted overcut
              events.push({
                type: "overcut",
                success: postSecond < postFirst,
                aggressorId: secondId,
                aggressorAbbr: secondAbbr,
                aggressorColor: colorMap.get(secondId) ?? null,
                aggressorPitLap: secondPitLap,
                targetId: firstId,
                targetAbbr: firstAbbr,
                targetColor: colorMap.get(firstId) ?? null,
                targetPitLap: firstPitLap,
                firstPitLap,
                posBefore: { aggressor: preSecond, target: preFirst },
                posAfter:  { aggressor: postSecond, target: postFirst },
              });
            }
          }
        }
      }
    }

    return events.sort((a, b) => a.firstPitLap - b.firstPitLap);
  }, [laps, pitStops]);
}
