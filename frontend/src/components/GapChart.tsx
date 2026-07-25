import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  Legend, ResponsiveContainer, ReferenceLine,
} from "recharts";
import type { Lap, Driver, PitStop } from "../types";

interface Props {
  laps: Lap[];
  drivers: Driver[];
  pitStops: PitStop[];
}

const DEFAULT_COLORS = [
  "#e8002d", "#00d2be", "#0067ff", "#ff8000", "#dc0000",
  "#006f62", "#2b4562", "#358c75", "#b6babd", "#ffffff",
];

export default function GapChart({ laps, drivers, pitStops }: Props) {
  const maxLap = Math.max(...laps.map((l) => l.lap_number), 1);

  // Build per-lap map: lapNumber -> { [abbreviation]: gap }
  const lapMap = new Map<number, Record<string, number | null>>();
  for (const lap of laps) {
    if (!lapMap.has(lap.lap_number)) lapMap.set(lap.lap_number, {});
    const entry = lapMap.get(lap.lap_number)!;
    entry[lap.abbreviation] = lap.gap_to_leader_s;
  }

  const chartData = Array.from({ length: maxLap }, (_, i) => {
    const lap = i + 1;
    const entry = lapMap.get(lap) ?? {};
    return { lap, ...entry };
  });

  // Only include drivers that have gap data
  const activeAbbrs = new Set(laps.filter((l) => l.gap_to_leader_s != null).map((l) => l.abbreviation));
  const activeDrivers = drivers.filter((d) => activeAbbrs.has(d.abbreviation));

  // Pit laps per driver abbreviation for reference lines
  const pitByAbbr = new Map<string, number[]>();
  for (const p of pitStops) {
    const drv = drivers.find((d) => d.id === p.driver_id);
    if (!drv) continue;
    if (!pitByAbbr.has(drv.abbreviation)) pitByAbbr.set(drv.abbreviation, []);
    pitByAbbr.get(drv.abbreviation)!.push(p.lap_number);
  }

  const formatTime = (v: number) => `+${v.toFixed(1)}s`;

  return (
    <div className="card">
      <h2 style={{ fontSize: 16, marginBottom: 20 }}>Gap to Leader</h2>
      <ResponsiveContainer width="100%" height={400}>
        <LineChart data={chartData} margin={{ top: 4, right: 20, left: 10, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#2e2e3e" />
          <XAxis
            dataKey="lap"
            stroke="#555"
            tick={{ fill: "#888", fontSize: 11 }}
            label={{ value: "Lap", position: "insideBottomRight", offset: -4, fill: "#555", fontSize: 11 }}
          />
          <YAxis
            stroke="#555"
            tick={{ fill: "#888", fontSize: 11 }}
            tickFormatter={formatTime}
            reversed
            label={{ value: "Gap", angle: -90, position: "insideLeft", fill: "#555", fontSize: 11 }}
          />
          <Tooltip
            contentStyle={{ background: "#1a1a24", border: "1px solid #2e2e3e", borderRadius: 8, fontSize: 12 }}
            formatter={(v: number) => [`+${v?.toFixed(2)}s`, ""]}
            labelFormatter={(l) => `Lap ${l}`}
          />
          <Legend wrapperStyle={{ fontSize: 11, paddingTop: 12 }} />
          {activeDrivers.map((d, i) => (
            <Line
              key={d.id}
              type="monotone"
              dataKey={d.abbreviation}
              stroke={d.team_color || DEFAULT_COLORS[i % DEFAULT_COLORS.length]}
              strokeWidth={1.5}
              dot={false}
              connectNulls
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
