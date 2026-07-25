import { useRef, useEffect, useState, useCallback } from "react";
import { api } from "../api/client";
import type { TrackData, ReplayPoint } from "../types";

interface Props {
  raceId: number;
  track: TrackData | null;
  totalLaps: number;
}

const CANVAS_W = 800;
const CANVAS_H = 500;
const N_SAMPLES = 20;

function normalise(points: { x: number; y: number }[], w: number, h: number, pad = 40) {
  if (!points.length) return { pts: [], scale: 1, ox: 0, oy: 0 };
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const scale = Math.min((w - pad * 2) / (maxX - minX || 1), (h - pad * 2) / (maxY - minY || 1));
  const ox = (w - (maxX - minX) * scale) / 2 - minX * scale;
  const oy = (h - (maxY - minY) * scale) / 2 - minY * scale;
  return { pts: points.map((p) => ({ x: p.x * scale + ox, y: p.y * scale + oy })), scale, ox, oy };
}

function transformPoint(p: { x: number; y: number }, scale: number, ox: number, oy: number) {
  return { x: p.x * scale + ox, y: p.y * scale + oy };
}

export default function TrackMap({ raceId, track, totalLaps }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animRef = useRef<number>(0);
  const [currentLap, setCurrentLap] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [replayData, setReplayData] = useState<Map<number, ReplayPoint[]>>(new Map());
  const [loadingLap, setLoadingLap] = useState(false);

  // Pre-fetch current lap's positions
  useEffect(() => {
    if (!raceId || !currentLap) return;
    if (replayData.has(currentLap)) return;
    setLoadingLap(true);
    api.replay(raceId, currentLap).then((pts) => {
      setReplayData((prev) => new Map(prev).set(currentLap, pts));
      setLoadingLap(false);
    });
  }, [raceId, currentLap]);

  // Draw loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !track) return;
    const ctx = canvas.getContext("2d")!;

    // Normalise track outline
    const { pts: outlinePts, scale, ox, oy } = normalise(track.outline, CANVAS_W, CANVAS_H);

    let sampleIdx = 0;
    let lastTime = 0;
    const FRAME_MS = 80; // ~12fps per lap step

    function draw(ts: number) {
      if (ts - lastTime < FRAME_MS) {
        animRef.current = requestAnimationFrame(draw);
        return;
      }
      lastTime = ts;

      ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

      // Background
      ctx.fillStyle = "#0f0f13";
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      // Track outline
      if (outlinePts.length > 1) {
        ctx.beginPath();
        ctx.moveTo(outlinePts[0].x, outlinePts[0].y);
        for (let i = 1; i < outlinePts.length; i++) {
          ctx.lineTo(outlinePts[i].x, outlinePts[i].y);
        }
        ctx.closePath();
        ctx.strokeStyle = "#2e2e3e";
        ctx.lineWidth = 12;
        ctx.stroke();
        ctx.strokeStyle = "#3a3a50";
        ctx.lineWidth = 8;
        ctx.stroke();
      }

      // Cars
      const pts = replayData.get(currentLap) ?? [];
      const byDriver = new Map<number, ReplayPoint[]>();
      for (const p of pts) {
        if (!byDriver.has(p.driver_id)) byDriver.set(p.driver_id, []);
        byDriver.get(p.driver_id)!.push(p);
      }

      const idx = sampleIdx % N_SAMPLES;
      for (const [, drivPts] of byDriver) {
        const sorted = drivPts.sort((a, b) => a.sample_index - b.sample_index);
        const pt = sorted[Math.min(idx, sorted.length - 1)];
        if (!pt) continue;
        const { x, y } = transformPoint(pt, scale, ox, oy);
        const color = pt.team_color || "#888";

        // Dot
        ctx.beginPath();
        ctx.arc(x, y, 6, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Label
        ctx.font = "bold 9px monospace";
        ctx.fillStyle = "#fff";
        ctx.textAlign = "center";
        ctx.fillText(pt.abbreviation, x, y - 10);
      }

      if (playing) {
        sampleIdx++;
        if (sampleIdx >= N_SAMPLES) {
          sampleIdx = 0;
          setCurrentLap((l) => (l < totalLaps ? l + 1 : 1));
        }
        animRef.current = requestAnimationFrame(draw);
      }
    }

    animRef.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(animRef.current);
  }, [track, replayData, currentLap, playing, totalLaps]);

  const handleScrub = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setPlaying(false);
    setCurrentLap(Number(e.target.value));
  }, []);

  return (
    <div className="card" style={{ padding: "20px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <h2 style={{ fontSize: 16 }}>Track Replay</h2>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {loadingLap && <span className="muted">Loading lap {currentLap}…</span>}
          <span className="muted">Lap {currentLap} / {totalLaps}</span>
          <button onClick={() => setPlaying((p) => !p)} style={{ width: 80 }}>
            {playing ? "Pause" : "Play"}
          </button>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        width={CANVAS_W}
        height={CANVAS_H}
        style={{ width: "100%", borderRadius: 8, display: "block", background: "#0f0f13" }}
      />

      <div style={{ marginTop: 16, display: "flex", alignItems: "center", gap: 12 }}>
        <span className="muted" style={{ whiteSpace: "nowrap" }}>Lap</span>
        <input
          type="range"
          min={1}
          max={totalLaps || 1}
          value={currentLap}
          onChange={handleScrub}
          style={{ flex: 1 }}
        />
        <span className="muted" style={{ whiteSpace: "nowrap" }}>{totalLaps}</span>
      </div>
    </div>
  );
}
