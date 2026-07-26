import type { Lap, PitStop, Driver, UndercutEvent } from "../types";

interface Props {
  laps: Lap[];
  pitStops: PitStop[];
  drivers: Driver[];
  undercutEvents: UndercutEvent[];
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

export default function TireStrategy({ laps, pitStops, drivers, undercutEvents }: Props) {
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
  const W = 800 - LABEL_W - 16;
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

          {/* Undercut/overcut diamond markers on aggressor rows */}
          {undercutEvents.map((ev, idx) => {
            const rowIdx = driverOrder.findIndex(d => d.id === ev.aggressorId);
            if (rowIdx < 0) return null;
            const x   = LABEL_W + (ev.aggressorPitLap / maxLap) * W;
            const y   = rowIdx * ROW_H + 4;
            const by  = y + (ROW_H - BAR_H) / 2;
            const cy  = by + BAR_H / 2;
            const col = ev.success ? "#00d2be" : "rgba(255,135,0,0.8)";
            return (
              <polygon
                key={idx}
                points={`${x},${cy - 7} ${x + 5},${cy} ${x},${cy + 7} ${x - 5},${cy}`}
                fill={col}
                stroke="rgba(0,0,0,0.6)"
                strokeWidth={0.5}
              />
            );
          })}
        </svg>
      </div>

      {/* ── Strategy Insights panel ── */}
      <div style={{ marginTop: 28, borderTop: "1px solid var(--border)", paddingTop: 20 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 14 }}>
          <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", color: "var(--text-muted)" }}>
            STRATEGY INSIGHTS
          </span>
          <span style={{ fontSize: 11, color: "var(--text-dim)" }}>
            {undercutEvents.length === 0
              ? "No events detected"
              : `${undercutEvents.length} event${undercutEvents.length > 1 ? "s" : ""} · undercut/overcut attempts within 3-lap window, SC-free`}
          </span>
        </div>

        {undercutEvents.length === 0 ? null : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {undercutEvents.map((ev, i) => (
              <div key={i} style={{
                display: "flex", alignItems: "center", gap: 12,
                padding: "8px 14px",
                background: ev.success ? "rgba(0,210,190,0.05)" : "rgba(255,255,255,0.02)",
                border: `1px solid ${ev.success ? "rgba(0,210,190,0.18)" : "var(--border-sub)"}`,
                borderRadius: 8,
              }}>
                <span style={{ fontSize: 10, color: "var(--text-muted)", width: 44, flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>
                  Lap {ev.firstPitLap}
                </span>

                <span style={{
                  fontSize: 9, fontWeight: 800, letterSpacing: "0.07em",
                  padding: "2px 7px", borderRadius: 4, flexShrink: 0,
                  background: ev.type === "undercut" ? "rgba(0,210,190,0.14)" : "rgba(255,135,0,0.14)",
                  color: ev.type === "undercut" ? "#00d2be" : "#ff8700",
                }}>
                  {ev.type.toUpperCase()}
                </span>

                <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1 }}>
                  <div style={{ width: 8, height: 8, borderRadius: "50%", background: ev.aggressorColor ?? "#888", flexShrink: 0 }} />
                  <span style={{ fontSize: 12, fontWeight: 700 }}>{ev.aggressorAbbr}</span>
                  <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                    {ev.type === "undercut" ? "pitted L" + ev.aggressorPitLap + ", undercut" : "stayed out, overcut"}
                  </span>
                  <div style={{ width: 8, height: 8, borderRadius: "50%", background: ev.targetColor ?? "#888", flexShrink: 0 }} />
                  <span style={{ fontSize: 12, fontWeight: 700 }}>{ev.targetAbbr}</span>
                  {ev.type === "overcut" && (
                    <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      {"(pitted L" + ev.targetPitLap + ")"}
                    </span>
                  )}
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                  <span style={{ fontSize: 11, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
                    P{ev.posBefore.aggressor} → P{ev.posAfter.aggressor}
                  </span>
                  <span style={{
                    fontSize: 11, fontWeight: 700,
                    color: ev.success ? "#00d2be" : "var(--text-dim)",
                  }}>
                    {ev.success ? "✓ gained" : "✗ failed"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
