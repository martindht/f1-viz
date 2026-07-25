import { useState } from "react";
import RaceSelector from "./components/RaceSelector";
import TrackMap from "./components/TrackMap";
import TireStrategy from "./components/TireStrategy";
import GapChart from "./components/GapChart";
import PitStopSimulator from "./components/PitStopSimulator";
import { useRaceData } from "./hooks/useRaceData";
import type { Race } from "./types";

type Tab = "track" | "strategy" | "gap" | "pitstop";

const TABS: { id: Tab; label: string }[] = [
  { id: "track", label: "Track Replay" },
  { id: "strategy", label: "Tire Strategy" },
  { id: "gap", label: "Gap to Leader" },
  { id: "pitstop", label: "Pit Stop What-If" },
];

export default function App() {
  const [selectedRace, setSelectedRace] = useState<Race | null>(null);
  const [tab, setTab] = useState<Tab>("track");

  const { drivers, laps, pitStops, track, loading, error } = useRaceData(selectedRace?.id ?? null);

  const totalLaps = laps.length ? Math.max(...laps.map((l) => l.lap_number)) : 0;

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      {/* Header */}
      <header style={{
        borderBottom: "1px solid var(--border)",
        padding: "14px 32px",
        display: "flex",
        alignItems: "center",
        gap: 24,
        flexWrap: "wrap",
      }}>
        <div>
          <span style={{ fontWeight: 900, fontSize: 20, letterSpacing: "-0.03em", color: "var(--accent)" }}>F1</span>
          <span style={{ fontWeight: 700, fontSize: 20, letterSpacing: "-0.03em" }}> Viz</span>
        </div>
        <RaceSelector onSelect={setSelectedRace} selectedRaceId={selectedRace?.id ?? null} />
        {selectedRace && (
          <div style={{ marginLeft: "auto", fontSize: 12, color: "var(--text-muted)" }}>
            {selectedRace.name} · {selectedRace.year}
          </div>
        )}
      </header>

      <main style={{ flex: 1, padding: "24px 32px", maxWidth: 1100, margin: "0 auto", width: "100%" }}>
        {!selectedRace && (
          <div style={{ textAlign: "center", padding: "80px 0", color: "var(--text-muted)" }}>
            <div style={{ fontSize: 48, marginBottom: 16 }}>🏎</div>
            <div style={{ fontSize: 20, fontWeight: 700, color: "var(--text)", marginBottom: 8 }}>
              Select a race to begin
            </div>
            <div>Choose a season and race from the header to load data.</div>
          </div>
        )}

        {selectedRace && loading && (
          <div style={{ textAlign: "center", padding: "80px 0", color: "var(--text-muted)" }}>
            Loading race data…
          </div>
        )}

        {selectedRace && error && (
          <div style={{ textAlign: "center", padding: "40px 0", color: "var(--accent)" }}>
            Error: {error}
          </div>
        )}

        {selectedRace && !loading && !error && laps.length > 0 && (
          <>
            <div className="tab-bar">
              {TABS.map((t) => (
                <button key={t.id} className={`tab ${tab === t.id ? "active" : ""}`} onClick={() => setTab(t.id)}>
                  {t.label}
                </button>
              ))}
            </div>

            {tab === "track" && (
              <TrackMap raceId={selectedRace.id} track={track} totalLaps={totalLaps} />
            )}
            {tab === "strategy" && (
              <TireStrategy laps={laps} pitStops={pitStops} drivers={drivers} />
            )}
            {tab === "gap" && (
              <GapChart laps={laps} drivers={drivers} pitStops={pitStops} />
            )}
            {tab === "pitstop" && (
              <PitStopSimulator
                raceId={selectedRace.id}
                drivers={drivers}
                laps={laps}
                pitStops={pitStops}
              />
            )}
          </>
        )}

        {selectedRace && !loading && !error && laps.length === 0 && (
          <div style={{ textAlign: "center", padding: "60px 0", color: "var(--text-muted)" }}>
            No lap data found for this race. Run the ingestion script first.
          </div>
        )}
      </main>
    </div>
  );
}
