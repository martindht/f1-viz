import { useRef, useEffect, useState, useCallback, useMemo } from "react";
import { api } from "../api/client";
import type { TrackData, ReplayPoint, Lap, Driver, Race, PitStop, UndercutEvent } from "../types";

interface Props {
  raceId: number;
  track: TrackData | null;
  totalLaps: number;
  lapTrackStatus: Record<number, string>;
  laps: Lap[];
  drivers: Driver[];
  pitStops: PitStop[];
  undercutEvents: UndercutEvent[];
  weather: Race | null;
}

const W = 760;
const H = 480;
const PAD = 52;
const N_SAMPLES = 20;
const SPEEDS = [1, 2, 4, 8] as const;
type Speed = typeof SPEEDS[number];

const STATUS_META: Record<string, { label: string; color: string }> = {
  "2": { label: "YELLOW",     color: "#f5c040" },
  "4": { label: "SAFETY CAR", color: "#f5c040" },
  "5": { label: "RED FLAG",   color: "#e8002d" },
  "6": { label: "VSC",        color: "#ff8700" },
  "7": { label: "VSC ENDING", color: "#ff8700" },
};

const COMPOUND_COLORS: Record<string, string> = {
  SOFT: "#e8002d", MEDIUM: "#f5c040", HARD: "#c8c8c8",
  INTERMEDIATE: "#39b54a", WET: "#0077cc",
};

// ── geometry ──────────────────────────────────────────────────────────────────

function pcaAngle(pts: { x: number; y: number }[]) {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  let cxx = 0, cxy = 0, cyy = 0;
  for (const { x, y } of pts) {
    cxx += (x - cx) ** 2; cxy += (x - cx) * (y - cy); cyy += (y - cy) ** 2;
  }
  return 0.5 * Math.atan2(2 * cxy / pts.length, (cxx - cyy) / pts.length);
}

function rotatePts(pts: { x: number; y: number }[], a: number) {
  const c = Math.cos(-a), s = Math.sin(-a);
  return pts.map(({ x, y }) => ({ x: x * c - y * s, y: x * s + y * c }));
}

function fitCanvas(pts: { x: number; y: number }[], w: number, h: number, pad: number) {
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const scale = Math.min((w - pad * 2) / (maxX - minX || 1), (h - pad * 2) / (maxY - minY || 1));
  const ox = (w - (maxX - minX) * scale) / 2 - minX * scale;
  const oy = (h - (maxY - minY) * scale) / 2 - minY * scale;
  return { pts: pts.map(p => ({ x: p.x * scale + ox, y: p.y * scale + oy })), scale, ox, oy };
}

function hexRgb(hex: string) {
  const h = (hex || "#888").replace("#", "").padEnd(6, "0");
  return `${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)}`;
}

function lerp(a: number, b: number, t: number) { return a + (b - a) * t; }

function fmtLap(s: number) {
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, "0")}`;
}

// ── component ─────────────────────────────────────────────────────────────────

export default function TrackMap({ raceId, track, totalLaps, lapTrackStatus, laps, drivers, pitStops, undercutEvents, weather }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef   = useRef<HTMLDivElement>(null);
  const animRef   = useRef<number>(0);

  const samplePosRef  = useRef(0);
  const lastTsRef     = useRef(0);
  const lastKnownRef  = useRef<Map<number, { x: number; y: number; color: string; abbr: string }>>(new Map());

  // Refs for animation loop (avoids stale closures without restarting the loop)
  const playingRef    = useRef(false);
  const speedRef      = useRef<Speed>(1);
  const showNamesRef  = useRef(false);
  const currentLapRef = useRef(1);
  const totalLapsRef  = useRef(totalLaps);
  const replayDataRef = useRef<Map<number, ReplayPoint[]>>(new Map());
  const lapsRef       = useRef(laps);

  const [currentLap, setCurrentLap] = useState(1);
  const [playing,    setPlaying]    = useState(false);
  const [speed,      setSpeed]      = useState<Speed>(1);
  const [showNames,  setShowNames]  = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [replayData,  setReplayData]  = useState<Map<number, ReplayPoint[]>>(new Map());
  const [loadingLap,  setLoadingLap]  = useState(false);

  useEffect(() => { playingRef.current    = playing;    }, [playing]);
  useEffect(() => { speedRef.current      = speed;      }, [speed]);
  useEffect(() => { showNamesRef.current  = showNames;  }, [showNames]);
  useEffect(() => { currentLapRef.current = currentLap; }, [currentLap]);
  useEffect(() => { totalLapsRef.current  = totalLaps;  }, [totalLaps]);
  useEffect(() => { replayDataRef.current = replayData; }, [replayData]);
  useEffect(() => { lapsRef.current       = laps;       }, [laps]);

  const geo = useMemo(() => {
    if (!track?.outline.length) return null;
    const flipped = track.outline.map(p => ({ x: p.x, y: -p.y }));
    const angle   = pcaAngle(flipped);
    const rotated = rotatePts(flipped, angle);
    const { pts, scale, ox, oy } = fitCanvas(rotated, W, H, PAD);
    return { pts, angle, scale, ox, oy, s1: Math.floor(pts.length / 3), s2: Math.floor(2 * pts.length / 3) };
  }, [track]);

  const toCanvas = useCallback((raw: { x: number; y: number }) => {
    if (!geo) return { x: 0, y: 0 };
    const c = Math.cos(-geo.angle), s = Math.sin(-geo.angle);
    return {
      x: (raw.x * c - (-raw.y) * s) * geo.scale + geo.ox,
      y: (raw.x * s + (-raw.y) * c) * geo.scale + geo.oy,
    };
  }, [geo]);

  // Position at lap 1 per driver (for change arrows)
  const startPositions = useMemo(() => {
    const map = new Map<number, number>();
    for (const l of laps) {
      if (l.lap_number === 1 && l.position != null && !map.has(l.driver_id))
        map.set(l.driver_id, l.position);
    }
    return map;
  }, [laps]);

  // Leaderboard with gap-ahead / gap-behind / posChange / inBattle / hasFastestLap
  const leaderboard = useMemo(() => {
    const lapByDriver = new Map(
      laps.filter(l => l.lap_number === currentLap).map(l => [l.driver_id, l])
    );

    // Fastest lap of the race so far
    let flDriverId: number | null = null;
    let flBest = Infinity;
    for (const l of laps) {
      if (l.lap_number <= currentLap && l.lap_time_s != null && l.lap_time_s < flBest) {
        flBest = l.lap_time_s;
        flDriverId = l.driver_id;
      }
    }

    const sorted = [...drivers]
      .map(d => ({ driver: d, lap: lapByDriver.get(d.id) ?? null }))
      .sort((a, b) => (a.lap?.position ?? 999) - (b.lap?.position ?? 999));

    return sorted.map((entry, i) => {
      const myGap   = entry.lap?.gap_to_leader_s ?? null;
      const prevGap = sorted[i - 1]?.lap?.gap_to_leader_s ?? null;
      const nextGap = sorted[i + 1]?.lap?.gap_to_leader_s ?? null;
      const gapAhead  = i === 0 ? null : (myGap != null && prevGap != null ? myGap - prevGap : null);
      const gapBehind = myGap != null && nextGap != null ? nextGap - myGap : null;

      const startPos  = startPositions.get(entry.driver.id) ?? null;
      const curPos    = entry.lap?.position ?? null;
      const posChange = startPos != null && curPos != null ? startPos - curPos : null;

      const inBattle = (gapAhead != null && gapAhead < 1.0) || (gapBehind != null && gapBehind < 1.0);
      const hasFastestLap = entry.driver.id === flDriverId;

      return { ...entry, gapAhead, gapBehind, posChange, inBattle, hasFastestLap };
    });
  }, [laps, drivers, currentLap, startPositions]);

  useEffect(() => {
    if (!raceId || replayData.has(currentLap)) return;
    setLoadingLap(true);
    api.replay(raceId, currentLap)
      .then(pts => setReplayData(prev => new Map(prev).set(currentLap, pts)))
      .finally(() => setLoadingLap(false));
  }, [raceId, currentLap]);

  useEffect(() => {
    if (!playing || !raceId) return;
    const next = currentLap < totalLaps ? currentLap + 1 : 1;
    if (!replayData.has(next))
      api.replay(raceId, next).then(pts => setReplayData(prev => new Map(prev).set(next, pts)));
  }, [playing, currentLap]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      switch (e.key) {
        case " ":
          e.preventDefault();
          setPlaying(p => !p);
          break;
        case "ArrowRight":
          e.preventDefault();
          setCurrentLap(l => { const n = Math.min(totalLapsRef.current, l + 1); currentLapRef.current = n; return n; });
          samplePosRef.current = 0;
          break;
        case "ArrowLeft":
          e.preventDefault();
          setCurrentLap(l => { const n = Math.max(1, l - 1); currentLapRef.current = n; return n; });
          samplePosRef.current = 0;
          break;
        case "n": case "N":
          setShowNames(s => !s);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ── draw loop ──────────────────────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !geo) return;
    const cv  = canvas as HTMLCanvasElement;
    const ctx = cv.getContext("2d")!;
    const { pts: outline, s1, s2 } = geo;

    const T = {
      bg: "#08080e", asp1: "#18182a", asp2: "#222236", edge: "rgba(255,255,255,0.04)",
      s1: "rgba(232,0,45,0.42)", s2: "rgba(0,210,190,0.36)", s3: "rgba(255,135,0,0.4)",
    };

    function stroke(pts: { x: number; y: number }[], color: string, lw: number) {
      if (pts.length < 2) return;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.strokeStyle = color; ctx.lineWidth = lw;
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.stroke();
    }

    function frame(ts: number) {
      const delta = lastTsRef.current ? Math.min(ts - lastTsRef.current, 100) : 16;
      lastTsRef.current = ts;

      // HiDPI
      const dpr = window.devicePixelRatio || 1;
      const wrap = wrapRef.current;
      const cw   = wrap ? wrap.clientWidth : W;
      const ch   = Math.round(cw * (H / W));
      if (cv.width !== cw * dpr || cv.height !== ch * dpr) {
        cv.width  = cw * dpr; cv.height = ch * dpr;
        cv.style.width = `${cw}px`; cv.style.height = `${ch}px`;
      }
      ctx.setTransform(dpr * (cw / W), 0, 0, dpr * (ch / H), 0, 0);

      // Advance
      if (playingRef.current) {
        samplePosRef.current += (delta / 70) * speedRef.current * 0.1;
        if (samplePosRef.current >= N_SAMPLES) {
          samplePosRef.current -= N_SAMPLES;
          const next = currentLapRef.current < totalLapsRef.current ? currentLapRef.current + 1 : 1;
          currentLapRef.current = next;
          setCurrentLap(next);
        }
      }

      const sPos = samplePosRef.current;

      // Background + track
      ctx.fillStyle = T.bg;
      ctx.fillRect(0, 0, W, H);

      if (outline.length > 1) {
        stroke(outline, T.asp1, 26);
        stroke(outline, T.asp2, 19);
        stroke(outline.slice(0, s1),  T.s1, 7);
        stroke(outline.slice(s1, s2), T.s2, 7);
        stroke(outline.slice(s2),     T.s3, 7);
        stroke(outline, T.edge, 2);

        // Start/finish line — perpendicular to track at outline[0]
        const sf   = outline[0];
        const sfFwd = outline[1];
        const sfBwd = outline[outline.length - 1];
        const tdx  = sfFwd.x - sfBwd.x, tdy = sfFwd.y - sfBwd.y;
        const tlen = Math.sqrt(tdx * tdx + tdy * tdy) || 1;
        const nx = -tdy / tlen, ny = tdx / tlen; // perpendicular
        const hl = 14; // half-length in canvas units
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(sf.x + nx * hl, sf.y + ny * hl);
        ctx.lineTo(sf.x - nx * hl, sf.y - ny * hl);
        ctx.strokeStyle = "#fff"; ctx.lineWidth = 2.5;
        ctx.lineCap = "butt"; ctx.stroke();
        ctx.font = "bold 8px 'Inter',monospace";
        ctx.fillStyle = "rgba(255,255,255,0.7)";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText("S/F", sf.x + nx * (hl + 8), sf.y + ny * (hl + 8));
        ctx.restore();
      }

      // Cars
      const lapNum    = currentLapRef.current;
      const lapPts    = replayDataRef.current.get(lapNum) ?? [];
      const byDriver  = new Map<number, ReplayPoint[]>();
      for (const p of lapPts) {
        if (!byDriver.has(p.driver_id)) byDriver.set(p.driver_id, []);
        byDriver.get(p.driver_id)!.push(p);
      }

      const lapRows    = lapsRef.current.filter(l => l.lap_number === lapNum);
      const lapInfoMap = new Map(lapRows.map(l => [l.driver_id, l]));
      const topLap     = lapRows.filter(l => (l.position ?? 99) <= 3 && l.lap_time_s != null)
                                .sort((a, b) => (a.position ?? 99) - (b.position ?? 99))[0];
      const refTime    = topLap?.lap_time_s ?? 90;

      // Battle detection: cars within 1s of each other
      const sortedByPos = [...lapRows]
        .filter(l => l.position != null && l.gap_to_leader_s != null)
        .sort((a, b) => (a.position ?? 99) - (b.position ?? 99));
      const battleIds = new Set<number>();
      for (let bi = 1; bi < sortedByPos.length; bi++) {
        const gap = (sortedByPos[bi].gap_to_leader_s ?? 0) - (sortedByPos[bi - 1].gap_to_leader_s ?? 0);
        if (gap < 1.0) {
          battleIds.add(sortedByPos[bi].driver_id);
          battleIds.add(sortedByPos[bi - 1].driver_id);
        }
      }

      for (const [dId, dPts] of byDriver) {
        const info   = lapInfoMap.get(dId);
        const gap    = info?.gap_to_leader_s ?? 0;
        const offset = (gap / refTime) * N_SAMPLES;
        const adj    = ((sPos - offset) % N_SAMPLES + N_SAMPLES) % N_SAMPLES;
        const a1     = Math.floor(adj) % N_SAMPLES;
        const a2     = (a1 + 1) % N_SAMPLES;
        const af     = adj - Math.floor(adj);

        const byIdx = new Map(dPts.map(p => [p.sample_index, p]));
        const pt1   = byIdx.get(a1);
        const pt2   = byIdx.get(a2);
        if (!pt1) continue;

        const rawX = pt2 ? lerp(pt1.x, pt2.x, af) : pt1.x;
        const rawY = pt2 ? lerp(pt1.y, pt2.y, af) : pt1.y;
        const { x, y } = toCanvas({ x: rawX, y: rawY });

        const color    = pt1.team_color?.startsWith("#") ? pt1.team_color : "#888";
        const inBattle = battleIds.has(dId);

        // Update last-known position for this driver
        lastKnownRef.current.set(dId, { x: rawX, y: rawY, color, abbr: pt1.abbreviation });

        // Glow + dot
        ctx.shadowBlur  = inBattle ? 26 : 14;
        ctx.shadowColor = inBattle ? "#f5c040" : color;
        ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2);
        ctx.fillStyle = color; ctx.fill();
        ctx.shadowBlur = 0;

        ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2);
        ctx.strokeStyle = inBattle ? "#f5c040" : "rgba(255,255,255,0.6)";
        ctx.lineWidth = inBattle ? 2 : 1.5; ctx.stroke();

        const pos = info?.position;
        if (pos != null) {
          ctx.font = `bold ${pos >= 10 ? 6 : 7}px 'Inter',monospace`;
          ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillText(`${pos}`, x, y + 0.5);
        }

        if (showNamesRef.current && pt1.abbreviation) {
          ctx.font = `bold 8px 'Inter',monospace`;
          ctx.fillStyle = color;
          ctx.textAlign = "center"; ctx.textBaseline = "bottom";
          ctx.fillText(pt1.abbreviation, x, y - 10);
        }
      }

      // Frozen DNF dots — drivers with a last-known pos but no data this lap
      const activeIds = new Set(byDriver.keys());
      for (const [dId, last] of lastKnownRef.current) {
        if (activeIds.has(dId)) continue;
        const { x, y } = toCanvas({ x: last.x, y: last.y });
        ctx.globalAlpha = 0.22;
        ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2);
        ctx.fillStyle = last.color; ctx.fill();
        ctx.globalAlpha = 0.4;
        ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(255,255,255,0.3)"; ctx.lineWidth = 1; ctx.stroke();
        ctx.globalAlpha = 0.45;
        ctx.font = "bold 7px 'Inter',monospace";
        ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText("✕", x, y + 0.5);
        ctx.globalAlpha = 1;
      }

      animRef.current = requestAnimationFrame(frame);
    }

    animRef.current = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(animRef.current);
  }, [geo, toCanvas]);

  const handleScrub = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setPlaying(false);
    samplePosRef.current = 0;
    lastKnownRef.current = new Map(); // reset frozen positions when scrubbing
    const n = Number(e.target.value);
    currentLapRef.current = n;
    setCurrentLap(n);
  }, []);

  const cycleSpeed = useCallback(() => {
    setSpeed(s => {
      const next = SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length];
      speedRef.current = next;
      return next;
    });
  }, []);

  const toggleDriver = useCallback((id: number) => {
    setSelectedIds(prev => {
      if (prev.includes(id)) return prev.filter(x => x !== id);
      if (prev.length < 3)   return [...prev, id];
      return [...prev.slice(1), id]; // drop oldest, add newest
    });
  }, []);

  const status       = lapTrackStatus[currentLap];
  const statusMeta   = STATUS_META[status];
  const carCount     = (replayData.get(currentLap) ?? []).reduce((s, p) => s.add(p.driver_id), new Set<number>()).size;
  const selectedRows = leaderboard.filter(r => selectedIds.includes(r.driver.id));

  return (
    <div style={{
      background: "#08080e",
      borderRadius: 12,
      overflow: "hidden",
      border: "1px solid rgba(255,255,255,0.07)",
      display: "flex",
      flexDirection: "column",
    }}>

      {/* ── top bar ── */}
      <div style={{
        display: "flex", alignItems: "center",
        padding: "10px 16px", borderBottom: "1px solid rgba(255,255,255,0.06)", flexShrink: 0,
      }}>
        {/* Left */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, flex: 1 }}>
          <span style={{ fontWeight: 700, fontSize: 14 }}>Track Replay</span>
          {loadingLap && <span style={{ fontSize: 11, color: "var(--text-muted)" }}>loading…</span>}
        </div>

        {/* Center — SC/VSC/Red Flag chip (always occupies space, invisible when inactive) */}
        <div style={{ flex: 1, display: "flex", justifyContent: "center" }}>
          {statusMeta ? (
            <div className="sc-banner" style={{
              display: "flex", alignItems: "center", gap: 7,
              padding: "4px 12px",
              borderRadius: 20,
              background: `${statusMeta.color}20`,
              border: `1px solid ${statusMeta.color}55`,
            }}>
              <div style={{ width: 6, height: 6, borderRadius: "50%", background: statusMeta.color, flexShrink: 0 }} />
              <span style={{ fontSize: 11, fontWeight: 900, letterSpacing: "0.12em", color: statusMeta.color }}>
                {statusMeta.label}
              </span>
            </div>
          ) : (
            <div style={{ height: 26 }} />
          )}
        </div>

        {/* Right — controls */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, justifyContent: "flex-end" }}>
          {carCount > 0 && <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{carCount} cars</span>}
          <span style={{ fontSize: 12, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums", minWidth: 70 }}>
            Lap {currentLap} / {totalLaps}
          </span>
          <button onClick={cycleSpeed} style={{ width: 48, padding: "5px 0", fontSize: 12 }}>{speed}×</button>
          <button
            onClick={() => setShowNames(s => !s)}
            style={{
              padding: "5px 10px", fontSize: 11,
              background: showNames ? "var(--accent)" : "rgba(255,255,255,0.06)",
              color: showNames ? "#fff" : "var(--text-muted)",
              border: `1px solid ${showNames ? "var(--accent)" : "rgba(255,255,255,0.1)"}`,
            }}
          >Names</button>
          <button onClick={() => setPlaying(p => !p)} style={{ width: 70, padding: "5px 0", fontSize: 12 }}>
            {playing ? "Pause" : "Play"}
          </button>
        </div>
      </div>

      {/* ── main row: telemetry | canvas | leaderboard ── */}
      <div style={{ display: "flex", flex: 1, minHeight: 0 }}>

        {/* Left panel — always 196px so canvas width never changes */}
        <div style={{
          width: 196, flexShrink: 0,
          borderRight: "1px solid rgba(255,255,255,0.06)",
          overflowY: "auto",
          display: "flex", flexDirection: "column",
          background: "rgba(0,0,0,0.2)",
        }}>

          {/* Weather — always pinned at top */}
          <div style={{ padding: "12px 14px", borderBottom: "1px solid rgba(255,255,255,0.06)", flexShrink: 0 }}>
            <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: "0.1em", color: "var(--text-muted)", marginBottom: 10 }}>
              CONDITIONS
            </div>
            {weather?.track_temp_c != null ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {[
                  { label: "Track", val: `${weather.track_temp_c.toFixed(1)}°C`, color: "#ff8700" },
                  { label: "Air",   val: weather.air_temp_c != null ? `${weather.air_temp_c.toFixed(1)}°C` : "—" },
                  { label: "Hum",   val: weather.humidity_pct != null ? `${Math.round(weather.humidity_pct)}%` : "—" },
                  { label: "Wind",  val: weather.wind_speed_kmh != null
                      ? `${weather.wind_speed_kmh.toFixed(1)}${weather.wind_dir ? ` ${weather.wind_dir}` : ""}`
                      : "—" },
                  { label: "Rain",  val: weather.rainfall == null ? "—" : weather.rainfall ? "WET" : "DRY",
                    color: weather.rainfall ? "#0077cc" : "#00d26a" },
                ].map(({ label, val, color }) => (
                  <div key={label} style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                    <span style={{ fontSize: 10, color: "var(--text-muted)" }}>{label}</span>
                    <span style={{ fontSize: 11, fontWeight: 700, color: color ?? "var(--text)", fontVariantNumeric: "tabular-nums" }}>{val}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ fontSize: 10, color: "rgba(255,255,255,0.18)" }}>Re-ingest to load</div>
            )}
          </div>

          {/* Telemetry cards — scroll below weather */}
          {selectedRows.length === 0 ? (
            <div style={{ padding: "10px 14px", fontSize: 9, color: "rgba(255,255,255,0.18)", lineHeight: 1.7 }}>
              Click a driver in the leaderboard to see telemetry
            </div>
          ) : (
            <>
              {selectedRows.map(({ driver: d, lap, gapAhead, gapBehind }) => {
                const compound  = lap?.compound ?? "";
                const compColor = COMPOUND_COLORS[compound] ?? "#555";
                const tyreAge = lap?.tyre_life;
                return (
                  <div key={d.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.06)", padding: "12px 14px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                      <div style={{ width: 4, height: 22, borderRadius: 2, background: d.team_color ?? "#555", flexShrink: 0 }} />
                      <div style={{ flex: 1 }}>
                        <div style={{ fontWeight: 800, fontSize: 15 }}>{d.abbreviation}</div>
                        <div style={{ fontSize: 9, color: "var(--text-muted)", marginTop: 1 }}>{d.team_name}</div>
                      </div>
                      <button
                        onClick={() => toggleDriver(d.id)}
                        style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", fontSize: 18, lineHeight: 1, padding: "0 2px" }}
                      >×</button>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px 10px" }}>
                      {[
                        { label: "POS",      val: lap?.position != null ? `P${lap.position}` : "—" },
                        { label: "LAP TIME", val: lap?.lap_time_s != null ? fmtLap(lap.lap_time_s) : "—", mono: true },
                        { label: "TYRE",     val: compound || "—", color: compound ? compColor : undefined },
                        { label: "TYRE AGE", val: tyreAge != null ? `${tyreAge} laps` : "—" },
                      ].map(({ label, val, mono, color }) => (
                        <div key={label}>
                          <div style={{ fontSize: 8, color: "var(--text-muted)", letterSpacing: "0.08em", marginBottom: 1 }}>{label}</div>
                          <div style={{ fontSize: 12, fontWeight: 700, fontVariantNumeric: mono ? "tabular-nums" : "normal", color: color ?? "var(--text)" }}>{val}</div>
                        </div>
                      ))}
                    </div>
                    <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 5 }}>
                      <div style={{ display: "flex", justifyContent: "space-between" }}>
                        <span style={{ fontSize: 9, color: "#00d26a", letterSpacing: "0.06em" }}>▲ AHEAD</span>
                        <span style={{ fontSize: 11, fontWeight: 700, color: "#00d26a", fontVariantNumeric: "tabular-nums" }}>
                          {gapAhead != null ? `${gapAhead.toFixed(2)}s` : "LEADER"}
                        </span>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between" }}>
                        <span style={{ fontSize: 9, color: "var(--accent)", letterSpacing: "0.06em" }}>▼ BEHIND</span>
                        <span style={{ fontSize: 11, fontWeight: 700, color: "var(--accent)", fontVariantNumeric: "tabular-nums" }}>
                          {gapBehind != null ? `${gapBehind.toFixed(2)}s` : "—"}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
              <div style={{ padding: "8px 14px", fontSize: 9, color: "rgba(255,255,255,0.2)" }}>
                Click driver again to dismiss
              </div>
            </>
          )}
        </div>

        {/* Center: canvas */}
        <div ref={wrapRef} style={{ flex: 1, minWidth: 0 }}>
          <canvas ref={canvasRef} style={{ display: "block", width: "100%" }} />
        </div>

        {/* Right: leaderboard */}
        <div style={{
          width: 252, flexShrink: 0,
          background: "rgba(0,0,0,0.4)",
          borderLeft: "1px solid rgba(255,255,255,0.06)",
          display: "flex", flexDirection: "column",
        }}>
          <div style={{
            display: "grid", gridTemplateColumns: "22px 3px 1fr 28px 22px 40px",
            gap: "0 6px", alignItems: "center",
            padding: "7px 12px", borderBottom: "1px solid rgba(255,255,255,0.06)",
            fontSize: 9, fontWeight: 700, letterSpacing: "0.1em", color: "var(--text-muted)",
          }}>
            <span>#</span><span /><span>DRIVER</span>
            <span style={{ textAlign: "center" }}>Δ</span>
            <span style={{ textAlign: "center" }}>TYR</span>
            <span style={{ textAlign: "right" }}>GAP</span>
          </div>

          <div style={{ overflowY: "auto", flex: 1 }}>
            {leaderboard.map(({ driver: d, lap, posChange, inBattle, hasFastestLap }, i) => {
              const dnf        = lap === null;
              const compound   = lap?.compound ?? "";
              const compColor  = COMPOUND_COLORS[compound] ?? "#444";
              const isLeader   = i === 0 && !dnf;
              const isSelected = selectedIds.includes(d.id);
              return (
                <div
                  key={d.id}
                  onClick={() => !dnf && toggleDriver(d.id)}
                  style={{
                    display: "grid", gridTemplateColumns: "22px 3px 1fr 28px 22px 40px",
                    gap: "0 6px", alignItems: "center",
                    padding: "5px 12px", height: 32, boxSizing: "border-box",
                    borderBottom: "1px solid rgba(255,255,255,0.04)",
                    background: isSelected
                      ? `${d.team_color ?? "#888"}28`
                      : inBattle && !isSelected
                        ? "rgba(245,192,64,0.07)"
                        : isLeader ? "rgba(232,0,45,0.08)" : "transparent",
                    boxShadow: inBattle ? "inset 2px 0 0 #f5c040" : "none",
                    opacity: dnf ? 0.3 : 1,
                    cursor: dnf ? "default" : "pointer",
                    transition: "background 0.12s",
                  }}
                >
                  <span style={{ fontSize: 11, fontWeight: 700, fontVariantNumeric: "tabular-nums", color: isLeader ? "var(--accent)" : "var(--text-muted)" }}>
                    {dnf ? "—" : (lap?.position ?? i + 1)}
                  </span>
                  <div style={{ width: 3, height: 18, borderRadius: 2, background: d.team_color ?? "#555" }} />

                  {/* Driver name + FL chip */}
                  <div style={{ display: "flex", alignItems: "center", gap: 4, overflow: "hidden" }}>
                    <span style={{ fontSize: 12, fontWeight: 650, overflow: "hidden", whiteSpace: "nowrap", flexShrink: 1 }}>
                      {d.abbreviation}
                      {dnf && <span style={{ fontSize: 9, color: "var(--text-muted)", marginLeft: 3 }}>DNF</span>}
                    </span>
                    {hasFastestLap && !dnf && (
                      <span className="fl-chip" style={{
                        fontSize: 8, fontWeight: 900, letterSpacing: "0.05em",
                        color: "#c084fc", background: "rgba(192,132,252,0.18)",
                        border: "1px solid rgba(192,132,252,0.4)",
                        borderRadius: 3, padding: "1px 4px", flexShrink: 0,
                      }}>FL</span>
                    )}
                  </div>

                  {/* Position change */}
                  <span style={{
                    fontSize: 10, fontWeight: 700, textAlign: "center", fontVariantNumeric: "tabular-nums",
                    color: posChange == null || posChange === 0
                      ? "transparent"
                      : posChange > 0 ? "#00d26a" : "var(--accent)",
                  }}>
                    {posChange == null || posChange === 0
                      ? "—"
                      : posChange > 0 ? `▲${posChange}` : `▼${Math.abs(posChange)}`}
                  </span>

                  {/* Tyre dot */}
                  <div style={{
                    width: 18, height: 18, borderRadius: "50%",
                    background: dnf ? "#1c1c24" : compColor,
                    display: "flex", alignItems: "center", justifyContent: "center",
                    flexShrink: 0, margin: "0 auto",
                    boxShadow: dnf ? "none" : `0 0 5px ${compColor}55`,
                  }}>
                    {!dnf && compound && (
                      <span style={{ fontSize: 8, fontWeight: 800, color: compound === "HARD" ? "#111" : "#fff" }}>
                        {compound[0]}
                      </span>
                    )}
                  </div>

                  <span style={{ fontSize: 11, textAlign: "right", fontVariantNumeric: "tabular-nums", color: isLeader ? "var(--text)" : "var(--text-muted)" }}>
                    {dnf
                      ? <span style={{ fontSize: 9 }}>DNF</span>
                      : isLeader
                        ? <span style={{ color: "var(--accent)", fontWeight: 700 }}>LEAD</span>
                        : lap?.gap_to_leader_s != null ? `+${lap.gap_to_leader_s.toFixed(1)}` : "—"}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* ── scrubber + legend ── */}
      <div style={{ padding: "10px 16px 12px", borderTop: "1px solid rgba(255,255,255,0.06)", flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
          <span style={{ fontSize: 11, color: "var(--text-muted)", width: 14 }}>1</span>
          <div style={{ flex: 1, position: "relative", paddingTop: 10 }}>
            {/* SC/VSC/Red Flag status bar */}
            <div style={{
              position: "absolute", top: 0, left: 0, right: 0,
              height: 4, borderRadius: 2, background: "rgba(255,255,255,0.06)",
            }}>
              {Array.from({ length: totalLaps }, (_, i) => i + 1).map(lap => {
                const s = lapTrackStatus[lap];
                const c = s === "5" ? "#e8002d" : (s === "4" || s === "6" || s === "7") ? "#f5c040" : null;
                return c ? (
                  <div key={lap} style={{
                    position: "absolute", left: `${((lap - 1) / totalLaps) * 100}%`,
                    width: `${(1 / totalLaps) * 100}%`, height: "100%", background: c,
                  }} />
                ) : null;
              })}
            </div>

            {/* Pit stop tick marks */}
            {pitStops.map((ps, i) => (
              <div key={i} style={{
                position: "absolute",
                left: `${((ps.lap_number - 1) / (totalLaps || 1)) * 100}%`,
                top: -3,
                width: 1.5,
                height: 10,
                background: "rgba(255,255,255,0.28)",
                borderRadius: 1,
                pointerEvents: "none",
              }} />
            ))}

            {/* Undercut/overcut event markers — taller, colored */}
            {undercutEvents.map((ev, i) => (
              <div key={`uc-${i}`} style={{
                position: "absolute",
                left: `${((ev.firstPitLap - 1) / (totalLaps || 1)) * 100}%`,
                top: -6,
                width: 2,
                height: 16,
                background: ev.success ? "#00d2be" : "rgba(255,135,0,0.55)",
                borderRadius: 1,
                pointerEvents: "none",
              }} />
            ))}

            <input type="range" min={1} max={totalLaps || 1} value={currentLap} onChange={handleScrub} />
          </div>
          <span style={{ fontSize: 11, color: "var(--text-muted)", width: 24, textAlign: "right" }}>{totalLaps}</span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          {[
            { label: "Sector 1", color: "var(--s1)" },
            { label: "Sector 2", color: "var(--s2)" },
            { label: "Sector 3", color: "var(--s3)" },
          ].map(s => (
            <div key={s.label} style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <div style={{ width: 18, height: 4, borderRadius: 2, background: s.color, opacity: 0.8 }} />
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{s.label}</span>
            </div>
          ))}
          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <div style={{ width: 14, height: 4, borderRadius: 2, background: "#f5c040" }} />
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>SC / VSC</span>
          </div>
          <span style={{ marginLeft: "auto", fontSize: 10, color: "rgba(255,255,255,0.22)", letterSpacing: "0.03em" }}>
            Space · ←→ lap · N names · click driver for telemetry
          </span>
        </div>
      </div>
    </div>
  );
}
