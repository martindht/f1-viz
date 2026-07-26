import { useState, useEffect } from "react";
import { api } from "../api/client";
import type { Driver, Lap, PitStop, PitStopSimResult } from "../types";

interface Props {
  raceId: number;
  drivers: Driver[];
  laps: Lap[];
  pitStops: PitStop[];
}

export default function PitStopSimulator({ raceId, drivers, laps, pitStops }: Props) {
  const [selectedDriverId, setSelectedDriverId] = useState<number | null>(null);
  const [hypotheticalLap, setHypotheticalLap] = useState<number>(1);
  const [result, setResult] = useState<PitStopSimResult | null>(null);
  const [loading, setLoading] = useState(false);

  const totalLaps = Math.max(...laps.map((l) => l.lap_number), 1);

  // Find actual pit stops for selected driver
  const driverPitStops = selectedDriverId
    ? pitStops.filter((p) => p.driver_id === selectedDriverId)
    : [];
  const actualPitLap = driverPitStops.length ? driverPitStops[0].lap_number : null;

  // Reset hyp lap when driver changes
  useEffect(() => {
    if (actualPitLap) setHypotheticalLap(actualPitLap);
  }, [actualPitLap]);

  // Auto-run whenever inputs change (debounced)
  useEffect(() => {
    if (!selectedDriverId || !actualPitLap) return;
    const timer = setTimeout(() => {
      setLoading(true);
      api
        .pitStopSim(raceId, selectedDriverId, actualPitLap, hypotheticalLap)
        .then(setResult)
        .catch(() => setResult(null))
        .finally(() => setLoading(false));
    }, 350);
    return () => clearTimeout(timer);
  }, [raceId, selectedDriverId, actualPitLap, hypotheticalLap]);

  const driver = drivers.find((d) => d.id === selectedDriverId);
  const delta = result?.total_time_delta_s ?? null;

  // Drivers that have at least one pit stop
  const driversWithPit = drivers.filter((d) => pitStops.some((p) => p.driver_id === d.id));

  return (
    <div className="card">
      <h2 style={{ fontSize: 16, marginBottom: 6 }}>Pit Stop What-If</h2>
      <p className="muted" style={{ marginBottom: 20 }}>
        Drag the slider to move a driver's pit stop and see the estimated race time impact using their actual recorded pace.
      </p>

      {/* Driver selector */}
      <div style={{ marginBottom: 20 }}>
        <label style={{ fontSize: 11, color: "var(--text-muted)", display: "block", marginBottom: 6 }}>
          DRIVER
        </label>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {driversWithPit.map((d) => (
            <button
              key={d.id}
              onClick={() => setSelectedDriverId(d.id)}
              style={{
                background: selectedDriverId === d.id ? (d.team_color || "var(--accent)") : "var(--surface2)",
                color: selectedDriverId === d.id ? "#fff" : "var(--text-muted)",
                fontWeight: selectedDriverId === d.id ? 700 : 400,
                border: `1px solid ${selectedDriverId === d.id ? (d.team_color || "var(--accent)") : "var(--border)"}`,
              }}
            >
              {d.abbreviation}
            </button>
          ))}
        </div>
      </div>

      {selectedDriverId && actualPitLap && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24, marginBottom: 24 }}>
            <div className="card" style={{ padding: "16px 20px" }}>
              <div className="muted" style={{ marginBottom: 4 }}>Actual pit lap</div>
              <div style={{ fontSize: 32, fontWeight: 800, color: "var(--text)" }}>{actualPitLap}</div>
              <div className="muted">{driver?.full_name}</div>
            </div>
            <div className="card" style={{ padding: "16px 20px", borderColor: hypotheticalLap !== actualPitLap ? "var(--accent)" : "var(--border)" }}>
              <div className="muted" style={{ marginBottom: 4 }}>Hypothetical pit lap</div>
              <div style={{ fontSize: 32, fontWeight: 800, color: hypotheticalLap !== actualPitLap ? "var(--accent)" : "var(--text)" }}>
                {hypotheticalLap}
              </div>
              <div className="muted">
                {hypotheticalLap === actualPitLap
                  ? "Same as actual"
                  : hypotheticalLap > actualPitLap
                  ? `${hypotheticalLap - actualPitLap} laps later`
                  : `${actualPitLap - hypotheticalLap} laps earlier`}
              </div>
            </div>
          </div>

          <div style={{ marginBottom: 24 }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
              <span className="muted">Move pit stop to lap:</span>
              <span style={{ fontWeight: 700, color: "var(--text)" }}>Lap {hypotheticalLap}</span>
            </div>
            <input
              type="range"
              min={2}
              max={totalLaps - 2}
              value={hypotheticalLap}
              onChange={(e) => setHypotheticalLap(Number(e.target.value))}
              style={{ width: "100%" }}
            />
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span className="muted">Lap 2</span>
              <span className="muted">Lap {totalLaps - 2}</span>
            </div>
          </div>

          {/* Result panel */}
          {loading && <div className="muted" style={{ padding: "12px 0" }}>Computing…</div>}

          {!loading && result && hypotheticalLap !== actualPitLap && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>

              {/* Net result */}
              <div style={{
                background: delta! < 0 ? "rgba(0,210,110,0.07)" : delta! > 0 ? "rgba(232,0,45,0.07)" : "var(--surface2)",
                border: `1px solid ${delta! < 0 ? "#00d26a44" : delta! > 0 ? "#e8002d44" : "var(--border)"}`,
                borderRadius: 10, padding: "18px 22px", textAlign: "center",
              }}>
                <div style={{ fontSize: 11, color: "var(--text-muted)", letterSpacing: "0.06em", marginBottom: 6 }}>
                  NET RACE TIME CHANGE
                </div>
                <div style={{
                  fontSize: 52, fontWeight: 900, letterSpacing: "-0.04em",
                  color: delta! < 0 ? "#00d26a" : delta! > 0 ? "var(--accent)" : "var(--text)",
                }}>
                  {delta! > 0 ? "+" : ""}{delta!.toFixed(2)}s
                </div>
                <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 6 }}>
                  {delta! < 0 ? "faster overall" : delta! > 0 ? "slower overall" : "no change"}
                </div>
              </div>

              {/* Cost vs gain breakdown */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
                <div className="card" style={{ padding: "12px 14px" }}>
                  <div style={{ fontSize: 10, color: "var(--text-muted)", letterSpacing: "0.06em", marginBottom: 4 }}>
                    WINDOW COST
                  </div>
                  <div style={{ fontSize: 22, fontWeight: 800, color: "var(--accent)" }}>
                    +{result.window_cost_s.toFixed(2)}s
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                    {Math.abs(result.lap_delta)} laps on older tyres
                  </div>
                </div>
                <div className="card" style={{ padding: "12px 14px" }}>
                  <div style={{ fontSize: 10, color: "var(--text-muted)", letterSpacing: "0.06em", marginBottom: 4 }}>
                    POST-PIT GAIN
                  </div>
                  <div style={{ fontSize: 22, fontWeight: 800, color: "#00d26a" }}>
                    −{result.post_pit_gain_s.toFixed(2)}s
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                    over {result.remaining_laps_after_hyp_pit} remaining laps
                  </div>
                </div>
                <div className="card" style={{ padding: "12px 14px" }}>
                  <div style={{ fontSize: 10, color: "var(--text-muted)", letterSpacing: "0.06em", marginBottom: 4 }}>
                    DEG RATE
                  </div>
                  <div style={{ fontSize: 22, fontWeight: 800 }}>
                    {result.deg_rate_s_per_lap.toFixed(3)}s
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                    per lap of tyre age
                  </div>
                </div>
              </div>

              <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.6, padding: "2px 0" }}>
                {result.interpretation}
              </div>

              {/* Per-lap breakdown */}
              <details>
                <summary style={{ cursor: "pointer", fontSize: 11, color: "var(--text-muted)", marginBottom: 8 }}>
                  Per-lap window breakdown
                </summary>
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                    <thead>
                      <tr style={{ color: "var(--text-muted)", borderBottom: "1px solid var(--border)" }}>
                        {["Lap", "Actual (s)", "Hypothetical (s)", "Δ (s)", "Tyre age", ""].map(h => (
                          <th key={h} style={{ textAlign: "left", padding: "5px 10px", fontWeight: 600 }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result.affected_laps.map(r => (
                        <tr key={r.lap_number} style={{
                          borderBottom: "1px solid var(--border-sub)",
                          opacity: r.safety_car ? 0.4 : 1,
                        }}>
                          <td style={{ padding: "5px 10px", fontVariantNumeric: "tabular-nums" }}>{r.lap_number}</td>
                          <td style={{ padding: "5px 10px", fontVariantNumeric: "tabular-nums" }}>{r.actual_lap_time_s?.toFixed(3) ?? "—"}</td>
                          <td style={{ padding: "5px 10px", fontVariantNumeric: "tabular-nums" }}>{r.hypothetical_lap_time_s?.toFixed(3) ?? "—"}</td>
                          <td style={{
                            padding: "5px 10px", fontWeight: 600, fontVariantNumeric: "tabular-nums",
                            color: (r.delta_s ?? 0) < 0 ? "#00d26a" : (r.delta_s ?? 0) > 0 ? "var(--accent)" : "inherit",
                          }}>
                            {r.delta_s != null ? `${r.delta_s > 0 ? "+" : ""}${r.delta_s.toFixed(3)}` : "—"}
                          </td>
                          <td style={{ padding: "5px 10px", color: "var(--text-muted)" }}>{r.tyre_life ?? "—"}</td>
                          <td style={{ padding: "5px 10px", color: "var(--text-muted)", fontSize: 10 }}>
                            {r.safety_car ? "SC" : ""}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </div>
          )}

          {!loading && result && hypotheticalLap === actualPitLap && (
            <div className="muted" style={{ textAlign: "center", padding: 24 }}>
              Move the slider to simulate a different pit lap.
            </div>
          )}
        </>
      )}

      {!selectedDriverId && (
        <div className="muted" style={{ textAlign: "center", padding: 40 }}>
          Select a driver above to begin.
        </div>
      )}

      {selectedDriverId && !actualPitLap && (
        <div className="muted" style={{ textAlign: "center", padding: 40 }}>
          No pit stop recorded for this driver.
        </div>
      )}
    </div>
  );
}
