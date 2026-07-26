import { useState, useMemo } from "react";
import RaceSelector from "./components/RaceSelector";
import TrackMap from "./components/TrackMap";
import TireStrategy from "./components/TireStrategy";
import GapChart from "./components/GapChart";
import PitStopSimulator from "./components/PitStopSimulator";
import AskRace from "./components/AskRace";
import { useRaceData } from "./hooks/useRaceData";
import { useUndercutDetection } from "./hooks/useUndercutDetection";
import type { Race } from "./types";

type Tab = "track" | "strategy" | "gap" | "pitstop" | "ask";

const TABS: { id: Tab; label: string }[] = [
  { id: "track",    label: "Track Replay"     },
  { id: "strategy", label: "Tire Strategy"    },
  { id: "gap",      label: "Gap to Leader"    },
  { id: "pitstop",  label: "Pit Stop What-If" },
  { id: "ask",      label: "Ask the Race"     },
];

export default function App() {
  const [selectedRace, setSelectedRace] = useState<Race | null>(null);
  const [tab, setTab] = useState<Tab>("track");

  const { drivers, laps, pitStops, track, loading, error } = useRaceData(selectedRace?.id ?? null);
  const undercutEvents = useUndercutDetection(laps, pitStops);

  const totalLaps = laps.length ? Math.max(...laps.map(l => l.lap_number)) : 0;

  const lapTrackStatus = useMemo(() => {
    const priority: Record<string, number> = { "5":4, "4":3, "6":2, "7":2, "2":1, "1":0 };
    const worst = (s: string) =>
      (s || "1").split("").reduce((b, c) => ((priority[c]??0) > (priority[b]??0) ? c : b), "1");
    const map: Record<number, string> = {};
    for (const lap of laps) {
      const w = worst(lap.track_status ?? "1");
      const prev = map[lap.lap_number];
      if (!prev || (priority[w]??0) > (priority[prev]??0)) map[lap.lap_number] = w;
    }
    return map;
  }, [laps]);

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      {/* ── header ── */}
      <header style={{
        borderBottom: "1px solid var(--border)",
        padding: "0 28px",
        height: 52,
        display: "flex",
        alignItems: "center",
        gap: 20,
        background: "var(--surface)",
        position: "sticky",
        top: 0,
        zIndex: 10,
      }}>
        {/* logo */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <div style={{
            background: "var(--accent)",
            color: "#fff",
            fontWeight: 900,
            fontSize: 12,
            letterSpacing: "0.1em",
            padding: "4px 7px",
            borderRadius: 5,
          }}>F1</div>
          <span style={{ fontWeight: 700, fontSize: 14, letterSpacing: "-0.01em", color: "var(--text)" }}>
            Viz
          </span>
        </div>

        <div style={{ width: 1, height: 20, background: "var(--border)", flexShrink: 0 }} />

        <RaceSelector
          onSelect={r => { setSelectedRace(r); setTab("track"); }}
          selectedRaceId={selectedRace?.id ?? null}
        />

        {selectedRace && (
          <span style={{ fontSize: 11, color: "var(--text-muted)", marginLeft: 4, letterSpacing: "0.02em" }}>
            {selectedRace.circuit_name} · {selectedRace.year}
          </span>
        )}

        <div style={{ flex: 1 }} />

        {selectedRace && !loading && !error && laps.length > 0 && (
          <div className="tab-bar" style={{ marginBottom: 0 }}>
            {TABS.map(t => (
              <button key={t.id} className={`tab ${tab === t.id ? "active" : ""}`} onClick={() => setTab(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* ── main ── */}
      <main style={{ flex: 1 }}>

        {/* Centered states */}
        {!selectedRace && (
          <div style={{ textAlign: "center", padding: "100px 0" }}>
            <div style={{
              width: 56, height: 56, borderRadius: 14,
              background: "var(--accent-dim)",
              border: "1px solid var(--accent-glow)",
              display: "flex", alignItems: "center", justifyContent: "center",
              margin: "0 auto 18px",
              fontSize: 24,
            }}>🏎</div>
            <div style={{ fontSize: 20, fontWeight: 700, marginBottom: 8 }}>Select a race to begin</div>
            <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
              Pick a season and race from the header.
            </div>
          </div>
        )}

        {selectedRace && loading && (
          <div style={{ textAlign: "center", padding: "100px 0", color: "var(--text-muted)" }}>
            Loading…
          </div>
        )}

        {selectedRace && error && (
          <div style={{ textAlign: "center", padding: "40px 0", color: "var(--accent)" }}>
            {error}
          </div>
        )}

        {selectedRace && !loading && !error && laps.length > 0 && (
          <>
            {/* Track tab: full viewport width, small side padding */}
            {tab === "track" && (
              <div style={{ padding: "16px 20px" }}>
                <TrackMap
                  raceId={selectedRace.id}
                  track={track}
                  totalLaps={totalLaps}
                  lapTrackStatus={lapTrackStatus}
                  laps={laps}
                  drivers={drivers}
                  pitStops={pitStops}
                  undercutEvents={undercutEvents}
                  weather={selectedRace}
                />
              </div>
            )}

            {/* Other tabs: constrained to readable width */}
            {tab !== "track" && (
              <div style={{ maxWidth: 1120, margin: "0 auto", padding: "16px 28px 28px" }}>
                {tab === "strategy" && <TireStrategy laps={laps} pitStops={pitStops} drivers={drivers} undercutEvents={undercutEvents} />}
                {tab === "gap"      && <GapChart laps={laps} drivers={drivers} pitStops={pitStops} />}
                {tab === "pitstop"  && (
                  <PitStopSimulator raceId={selectedRace.id} drivers={drivers} laps={laps} pitStops={pitStops} />
                )}
                {tab === "ask" && (
                  <AskRace raceId={selectedRace.id} raceName={selectedRace.name} />
                )}
              </div>
            )}
          </>
        )}

        {selectedRace && !loading && !error && laps.length === 0 && (
          <div style={{ textAlign: "center", padding: "80px 0", color: "var(--text-muted)" }}>
            No lap data found. Run the ingestion script for this race.
          </div>
        )}
      </main>
    </div>
  );
}
