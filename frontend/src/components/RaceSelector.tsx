import { useState, useEffect } from "react";
import { api } from "../api/client";
import type { Race } from "../types";

interface Props {
  onSelect: (race: Race) => void;
  selectedRaceId: number | null;
}

export default function RaceSelector({ onSelect, selectedRaceId }: Props) {
  const [seasons, setSeasons] = useState<number[]>([]);
  const [year, setYear] = useState<number | null>(null);
  const [races, setRaces] = useState<Race[]>([]);

  useEffect(() => {
    api.seasons().then((s) => {
      setSeasons(s);
      if (s.length) setYear(s[0]);
    });
  }, []);

  useEffect(() => {
    if (!year) return;
    api.races(year).then(setRaces);
  }, [year]);

  return (
    <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
      <div>
        <label style={{ fontSize: 11, color: "var(--text-muted)", display: "block", marginBottom: 4 }}>
          SEASON
        </label>
        <select value={year ?? ""} onChange={(e) => setYear(Number(e.target.value))}>
          {seasons.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>

      <div>
        <label style={{ fontSize: 11, color: "var(--text-muted)", display: "block", marginBottom: 4 }}>
          RACE
        </label>
        <select
          value={selectedRaceId ?? ""}
          onChange={(e) => {
            const r = races.find((x) => x.id === Number(e.target.value));
            if (r) onSelect(r);
          }}
          disabled={!races.length}
          style={{ minWidth: 220 }}
        >
          <option value="">— Select a race —</option>
          {races.map((r) => (
            <option key={r.id} value={r.id}>
              R{r.round} · {r.name}
            </option>
          ))}
        </select>
      </div>

      {selectedRaceId && races.length > 0 && (
        <div style={{ marginTop: 18, fontSize: 12, color: "var(--text-muted)" }}>
          {races.find((r) => r.id === selectedRaceId)?.circuit_name}
        </div>
      )}
    </div>
  );
}
