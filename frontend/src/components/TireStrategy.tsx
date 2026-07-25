import type { Lap, PitStop, Driver } from "../types";

interface Props {
  laps: Lap[];
  pitStops: PitStop[];
  drivers: Driver[];
}

const COMPOUND_COLORS: Record<string, string> = {
  SOFT: "#e8002d",
  MEDIUM: "#f5c842",
  HARD: "#e8e8e8",
  INTERMEDIATE: "#39b54a",
  WET: "#0066cc",
  UNKNOWN: "#555",
};

const COMPOUND_ABBR: Record<string, string> = {
  SOFT: "S",
  MEDIUM: "M",
  HARD: "H",
  INTERMEDIATE: "I",
  WET: "W",
};

interface Stint {
  compound: string;
  startLap: number;
  endLap: number;
}

function getStints(driverLaps: Lap[]): Stint[] {
  if (!driverLaps.length) return [];
  const sorted = [...driverLaps].sort((a, b) => a.lap_number - b.lap_number);
  const stints: Stint[] = [];
  let cur: Stint = {
    compound: sorted[0].compound ?? "UNKNOWN",
    startLap: sorted[0].lap_number,
    endLap: sorted[0].lap_number,
  };
  for (const lap of sorted.slice(1)) {
    const compound = lap.compound ?? "UNKNOWN";
    if (compound !== cur.compound) {
      stints.push(cur);
      cur = { compound, startLap: lap.lap_number, endLap: lap.lap_number };
    } else {
      cur.endLap = lap.lap_number;
    }
  }
  stints.push(cur);
  return stints;
}

export default function TireStrategy({ laps, pitStops, drivers }: Props) {
  const maxLap = Math.max(...laps.map((l) => l.lap_number), 1);

  // Group laps by driver
  const byDriver = new Map<number, Lap[]>();
  for (const lap of laps) {
    if (!byDriver.has(lap.driver_id)) byDriver.set(lap.driver_id, []);
    byDriver.get(lap.driver_id)!.push(lap);
  }

  // Sort drivers by finishing position (last lap position)
  const driverOrder = drivers
    .map((d) => {
      const dLaps = byDriver.get(d.id) ?? [];
      const lastLap = dLaps.sort((a, b) => b.lap_number - a.lap_number)[0];
      return { driver: d, finalPosition: lastLap?.position ?? 99 };
    })
    .sort((a, b) => a.finalPosition - b.finalPosition)
    .map((x) => x.driver);

  const pitMap = new Map<number, Set<number>>();
  for (const p of pitStops) {
    if (!pitMap.has(p.driver_id)) pitMap.set(p.driver_id, new Set());
    pitMap.get(p.driver_id)!.add(p.lap_number);
  }

  const ROW_H = 28;
  const LABEL_W = 52;
  const BAR_H = 16;
  const svgH = driverOrder.length * ROW_H + 40;
  const svgW = "100%";

  return (
    <div className="card">
      <h2 style={{ fontSize: 16, marginBottom: 16 }}>Tire Strategy</h2>

      {/* Legend */}
      <div style={{ display: "flex", gap: 16, marginBottom: 16, flexWrap: "wrap" }}>
        {Object.entries(COMPOUND_COLORS).filter(([k]) => k !== "UNKNOWN").map(([c, color]) => (
          <div key={c} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
            <div style={{ width: 14, height: 14, borderRadius: 3, background: color, flexShrink: 0 }} />
            <span style={{ color: "var(--text-muted)" }}>{c[0] + c.slice(1).toLowerCase()}</span>
          </div>
        ))}
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
          <div style={{ width: 2, height: 14, background: "#888", flexShrink: 0 }} />
          <span style={{ color: "var(--text-muted)" }}>Pit stop</span>
        </div>
      </div>

      <div style={{ overflowX: "auto" }}>
        <svg width={svgW} viewBox={`0 0 800 ${svgH}`} style={{ minWidth: 600, display: "block" }}>
          {/* Lap axis */}
          {Array.from({ length: Math.ceil(maxLap / 10) }, (_, i) => (i + 1) * 10).filter(n => n <= maxLap).map((n) => (
            <g key={n}>
              <line
                x1={LABEL_W + ((n / maxLap) * (800 - LABEL_W - 16))}
                y1={0}
                x2={LABEL_W + ((n / maxLap) * (800 - LABEL_W - 16))}
                y2={svgH - 24}
                stroke="#2e2e3e"
                strokeWidth={1}
              />
              <text
                x={LABEL_W + ((n / maxLap) * (800 - LABEL_W - 16))}
                y={svgH - 8}
                textAnchor="middle"
                fill="#555"
                fontSize={10}
              >
                {n}
              </text>
            </g>
          ))}

          {driverOrder.map((driver, i) => {
            const dLaps = byDriver.get(driver.id) ?? [];
            const stints = getStints(dLaps);
            const pits = pitMap.get(driver.id) ?? new Set();
            const y = i * ROW_H + 4;
            const barY = y + (ROW_H - BAR_H) / 2;
            const W = 800 - LABEL_W - 16;

            return (
              <g key={driver.id}>
                <text x={LABEL_W - 6} y={y + ROW_H / 2 + 4} textAnchor="end" fill={driver.team_color ?? "#888"} fontSize={11} fontWeight={700}>
                  {driver.abbreviation}
                </text>

                {stints.map((stint, si) => {
                  const x1 = LABEL_W + ((stint.startLap - 1) / maxLap) * W;
                  const x2 = LABEL_W + (stint.endLap / maxLap) * W;
                  const color = COMPOUND_COLORS[stint.compound] ?? COMPOUND_COLORS.UNKNOWN;
                  const abbr = COMPOUND_ABBR[stint.compound] ?? "?";
                  return (
                    <g key={si}>
                      <rect x={x1} y={barY} width={Math.max(x2 - x1, 2)} height={BAR_H} fill={color} rx={2} opacity={0.9} />
                      {x2 - x1 > 20 && (
                        <text x={(x1 + x2) / 2} y={barY + BAR_H / 2 + 4} textAnchor="middle" fill="#000" fontSize={9} fontWeight={700}>
                          {abbr}
                        </text>
                      )}
                    </g>
                  );
                })}

                {Array.from(pits).map((lap) => {
                  const x = LABEL_W + (lap / maxLap) * W;
                  return (
                    <line key={lap} x1={x} y1={barY - 2} x2={x} y2={barY + BAR_H + 2} stroke="#fff" strokeWidth={2} opacity={0.7} />
                  );
                })}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
