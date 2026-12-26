import * as React from "react";
import { usePanelActivity } from "./useMission";

type OrbitTask = {
  id: string;
  title: string;
  worker: string;
  model: string;
  status: string;
  elapsed: number | null;
  progress: string;
};
type OrbitNode = { task: OrbitTask; x: number; y: number; color: string; working: boolean };
type Layout = {
  wide: boolean;
  sideW: number;
  stageW: number;
  stageH: number;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  coreR: number;
  btnW: number;
  btnH: number;
  compact: boolean;
  nodes: OrbitNode[];
};

const COLORS: Record<string, string> = {
  working: "#45ffd9",
  review: "#7cc4ff",
  blocked: "#ffbe55",
  timeout: "#ff985c",
  stale: "#b7c7d5",
  rejected: "#ceafff",
  done: "#63e6a8",
  failed: "#ff6e7f",
  queued: "#8da6bd",
};
const SPHERE_PTS = Array.from({ length: 144 }, (_, i) => {
  const y = 1 - ((i + 0.5) / 144) * 2;
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  const a = i * 2.399963229728653;
  return [Math.cos(a) * r, y, Math.sin(a) * r] as const;
});

const statusKey = (s: string) => s.trim().toLowerCase();
const statusColor = (s: string) => COLORS[statusKey(s)] ?? "#9db4c8";

function formatElapsed(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec) || sec < 0) return "—";
  const s = Math.floor(sec);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
}

function computeLayout(w: number, h: number, orbitTasks: OrbitTask[], hasMore: boolean): Layout {
  const wide = hasMore && w >= 540;
  const sideW = wide ? Math.max(168, Math.min(220, Math.round(w * 0.27))) : 0;
  const stageW = Math.max(220, w - sideW);
  const stageH = Math.max(200, h - (hasMore && !wide ? 50 : 0));
  const compact = stageW < 400 || stageH < 295;
  const btnW = compact
    ? Math.max(84, Math.min(114, Math.floor((stageW - 14) * 0.335)))
    : Math.max(118, Math.min(156, Math.floor(stageW * 0.24)));
  const btnH = compact ? 36 : 42;
  const padX = compact ? 6 : 12;
  const padY = compact ? 6 : 10;
  const n = orbitTasks.length;
  const rx = n
    ? Math.max(40, Math.min(stageW / 2 - padX - btnW / 2, stageH * 0.92, 275))
    : Math.min(stageW * 0.36, 220);
  const ry = n
    ? Math.max(40, Math.min(stageH / 2 - padY - btnH / 2, Math.max(125, rx * 1.45), 195))
    : Math.min(stageH * 0.34, 145);
  const diag = Math.hypot(Math.max(0, rx * 0.866 - btnW / 2), Math.max(0, ry * 0.5 - btnH / 2));
  const coreR = n
    ? Math.max(
        28,
        Math.min(76, diag * 0.74, (ry - btnH / 2) * 0.64, Math.min(stageW, stageH) * 0.24)
      )
    : Math.max(44, Math.min(82, Math.min(stageW, stageH) * 0.24));
  const cx = stageW / 2;
  const cy = stageH / 2;
  const angles =
    n === 1
      ? [-Math.PI / 2]
      : n === 2
        ? stageW >= 420
          ? [Math.PI, 0]
          : [-Math.PI / 2, Math.PI / 2]
        : n === 4
          ? [-2.356194, -0.785398, 0.785398, 2.356194]
          : Array.from({ length: n }, (_, i) => -Math.PI / 2 + (i * Math.PI * 2) / Math.max(1, n));
  const nodes = orbitTasks.map((task, i) => {
    const a = angles[i] ?? 0;
    return {
      task,
      x: cx + Math.cos(a) * rx,
      y: cy + Math.sin(a) * ry,
      color: statusColor(task.status),
      working: statusKey(task.status) === "working",
    };
  });
  return { wide, sideW, stageW, stageH, cx, cy, rx, ry, coreR, btnW, btnH, compact, nodes };
}

function drawScene(
  canvas: HTMLCanvasElement,
  layout: Layout,
  selectedId: string | null,
  t: number
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { stageW, stageH, cx, cy, rx, ry, coreR, nodes } = layout;
  const dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2);
  const pw = Math.max(1, Math.round(stageW * dpr));
  const ph = Math.max(1, Math.round(stageH * dpr));
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#061622";
  ctx.fillRect(0, 0, stageW, stageH);

  const amb = ctx.createRadialGradient(cx, cy, coreR * 0.25, cx, cy, Math.max(rx, ry) * 1.25);
  amb.addColorStop(0, "rgba(56,255,224,0.20)");
  amb.addColorStop(0.45, "rgba(15,138,154,0.09)");
  amb.addColorStop(1, "rgba(6,22,34,0)");
  ctx.fillStyle = amb;
  ctx.fillRect(0, 0, stageW, stageH);

  ctx.save();
  ctx.lineWidth = 1;
  const rings: Array<[number, number, number, string, number[]]> = [
    [rx, ry, 0, "rgba(104,247,222,0.20)", []],
    [rx * 0.94, ry * 0.78, 0.17, "rgba(84,226,214,0.09)", []],
    [rx * 0.66, ry * 0.66, -0.1, "rgba(130,255,236,0.11)", [3, 7]],
  ];
  for (const [erx, ery, rot, col, dash] of rings) {
    ctx.setLineDash(dash);
    ctx.strokeStyle = col;
    ctx.beginPath();
    ctx.ellipse(cx, cy, erx, ery, rot, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  for (let g = 0; g < 2; g++) {
    const a = t * (g ? -0.34 : 0.46) + g * 3.1;
    ctx.fillStyle = g ? "rgba(124,214,255,0.55)" : "rgba(116,255,234,0.72)";
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry, g ? 1.7 : 2.1, 0, Math.PI * 2);
    ctx.fill();
  }

  nodes.forEach((n, i) => {
    const sel = n.task.id === selectedId;
    const dx = n.x - cx,
      dy = n.y - cy,
      dist = Math.hypot(dx, dy) || 1;
    const sx = cx + (dx / dist) * (coreR * 1.08),
      sy = cy + (dy / dist) * (coreR * 1.08);
    ctx.save();
    ctx.strokeStyle = n.color;
    ctx.globalAlpha = sel ? 0.62 : n.working ? 0.28 : 0.14;
    ctx.lineWidth = sel ? 1.6 : 1;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(n.x, n.y);
    ctx.stroke();
    if (n.working) {
      const p = (t * 0.62 + i * 0.21) % 1;
      ctx.globalAlpha = 0.85 * Math.sin(p * Math.PI);
      ctx.fillStyle = n.color;
      ctx.beginPath();
      ctx.arc(sx + (n.x - sx) * p, sy + (n.y - sy) * p, sel ? 2.6 : 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  });

  const traceBlob = (rad: number, amp: number, ph: number, spd: number) => {
    ctx.beginPath();
    for (let i = 0; i <= 56; i++) {
      const a = (i / 56) * Math.PI * 2;
      const w =
        1 +
        amp *
          (Math.sin(a * 3 + t * spd + ph) * 0.52 +
            Math.cos(a * 5 - t * spd * 1.35 - ph) * 0.3 +
            Math.sin(a * 2 - t * 0.7 + ph) * 0.18);
      const x = cx + Math.cos(a) * rad * w,
        y = cy + Math.sin(a) * rad * w;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  };

  const halo = ctx.createRadialGradient(cx, cy, coreR * 0.55, cx, cy, coreR * 1.9);
  halo.addColorStop(0, "rgba(92,255,232,0.44)");
  halo.addColorStop(0.55, "rgba(22,198,186,0.15)");
  halo.addColorStop(1, "rgba(6,22,34,0)");
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, coreR * 1.9, 0, Math.PI * 2);
  ctx.fill();

  const core = ctx.createRadialGradient(
    cx - coreR * 0.26,
    cy - coreR * 0.28,
    coreR * 0.08,
    cx,
    cy,
    coreR * 1.12
  );
  core.addColorStop(0, "#f4fffd");
  core.addColorStop(0.24, "#84ffec");
  core.addColorStop(0.58, "#1ccdb9");
  core.addColorStop(0.88, "#0b7182");
  core.addColorStop(1, "rgba(10,96,114,0.35)");
  traceBlob(coreR, 0.065, 0, 1.35);
  ctx.fillStyle = core;
  ctx.fill();
  ctx.strokeStyle = "rgba(196,255,245,0.62)";
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const inner = ctx.createRadialGradient(
    cx + coreR * 0.14,
    cy + coreR * 0.12,
    2,
    cx,
    cy,
    coreR * 0.92
  );
  inner.addColorStop(0, "rgba(220,255,248,0.52)");
  inner.addColorStop(0.5, "rgba(64,245,218,0.18)");
  inner.addColorStop(1, "rgba(0,0,0,0)");
  traceBlob(coreR * 0.84, 0.085, 2.1, -1.6);
  ctx.fillStyle = inner;
  ctx.fill();

  const cosY = Math.cos(t * 0.42),
    sinY = Math.sin(t * 0.42);
  const rxA = 0.28 + Math.sin(t * 0.55) * 0.12,
    cosX = Math.cos(rxA),
    sinX = Math.sin(rxA);
  const pScale = Math.max(0.7, Math.min(1.25, coreR / 50));
  for (const [px, py, pz] of SPHERE_PTS) {
    const wave =
      1 +
      0.085 * Math.sin(px * 3.8 + t * 1.9) * Math.cos(py * 3.4 - t * 1.4) +
      0.045 * Math.sin(pz * 4.5 + t * 2.2);
    const x1 = px * cosY - pz * sinY,
      z1 = px * sinY + pz * cosY;
    const y2 = py * cosX - z1 * sinX,
      z2 = py * sinX + z1 * cosX;
    const d = (z2 + 1) * 0.5;
    ctx.fillStyle =
      d > 0.64
        ? `rgba(224,255,248,${(0.35 + d * 0.58).toFixed(2)})`
        : `rgba(62,232,214,${(0.12 + d * 0.36).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(
      cx + x1 * coreR * 1.07 * wave,
      cy + y2 * coreR * 1.07 * wave,
      (0.65 + d * 1.5) * pScale,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }
  for (let i = 0; i < 14; i++) {
    const a = i * 0.4488 + t * (i % 2 ? 0.36 : -0.28);
    const rr = coreR * (1.16 + 0.14 * Math.sin(t * 1.4 + i * 1.7));
    ctx.fillStyle = `rgba(145,255,238,${(0.28 + 0.22 * Math.sin(t * 2 + i)).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 1.15 * pScale, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export default function ActivityOrbit({
  tasks,
  lead,
}: {
  tasks: Array<{
    id: string;
    title: string;
    worker: string;
    model: string;
    status: string;
    elapsed: number | null;
    progress: string;
  }>;
  lead: string;
}) {
  const scope = "ao_" + React.useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const rootRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const phaseRef = React.useRef(1.2);
  const [size, setSize] = React.useState({ w: 320, h: 340 });
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [reduced, setReduced] = React.useState(false);
  const mode = usePanelActivity();
  const [inView, setInView] = React.useState(true);
  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  const orbitTasks = React.useMemo(() => tasks.slice(0, 6), [tasks]);
  const moreTasks = React.useMemo(() => tasks.slice(6), [tasks]);
  const layout = React.useMemo(
    () => computeLayout(size.w, size.h, orbitTasks, moreTasks.length > 0),
    [size.w, size.h, orbitTasks, moreTasks.length]
  );
  const selected = React.useMemo(
    () => (selectedId ? (tasks.find((t) => t.id === selectedId) ?? null) : null),
    [tasks, selectedId]
  );
  const drawRef = React.useRef({ layout, selectedId });

  React.useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const sync = (w: number, h: number) => {
      const rw = Math.round(w),
        rh = Math.round(h);
      if (rw > 0 && rh > 0) setSize((p) => (p.w === rw && p.h === rh ? p : { w: rw, h: rh }));
    };
    const r0 = el.getBoundingClientRect();
    sync(r0.width, r0.height);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((es) => {
      const r = es[0]?.contentRect;
      if (r) sync(r.width, r.height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  React.useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  React.useEffect(() => {
    if (!selectedId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId]);

  React.useEffect(() => {
    drawRef.current = { layout, selectedId };
    if (reduced && inView && mode !== "hidden" && canvasRef.current)
      drawScene(canvasRef.current, layout, selectedId, phaseRef.current);
  }, [reduced, layout, selectedId, inView, mode]);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || reduced || !inView || mode === "hidden") return;
    const interval = 1000 / (mode === "mirror" ? 30 : 60);
    let raf = 0, last = performance.now(), due = last;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now < due - 0.5) return;
      due = Math.max(due + interval, now);
      phaseRef.current += Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      drawScene(canvas, drawRef.current.layout, drawRef.current.selectedId, phaseRef.current);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reduced, inView, mode]);

  const css = React.useMemo(
    () => `
.${scope}{width:100%;height:100%;min-width:0;min-height:0;position:relative;overflow:hidden;display:flex;background:#061622;color:#e8fbf8;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.${scope},.${scope} *{box-sizing:border-box}
.${scope} .ao-stage{position:relative;flex:1 1 auto;min-width:0;min-height:0;overflow:hidden}
.${scope} canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.${scope} .ao-lead{position:absolute;transform:translate(-50%,-50%);display:flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;background:rgba(5,20,32,.74);backdrop-filter:blur(4px);border:1px solid rgba(164,255,240,.52);box-shadow:0 0 18px rgba(45,255,218,.26);font-size:11px;font-weight:700;line-height:1.2;color:#f2fffd;pointer-events:none;z-index:2}
.${scope} .ao-lead span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.${scope} .ao-sat{position:absolute;transform:translate(-50%,-50%);display:flex;flex-direction:column;justify-content:center;gap:2px;padding:4px 8px;border-radius:10px;border:1px solid rgba(108,244,224,.24);background:rgba(7,26,41,.85);backdrop-filter:blur(6px);color:#ecfbf9;text-align:left;cursor:pointer;z-index:3;transition:transform .16s ease,background .16s ease,box-shadow .16s ease}
.${scope} .ao-sat.ao-c{padding:3px 6px;gap:1px}
.${scope} .ao-sat:hover,.${scope} .ao-sat[aria-pressed="true"]{background:rgba(11,42,62,.95);box-shadow:0 0 16px rgba(69,255,217,.22);transform:translate(-50%,-50%) scale(1.03)}
.${scope} button:focus-visible{outline:2px solid #78ffeb;outline-offset:2px}
.${scope} .ao-r{display:flex;align-items:center;gap:5px;min-width:0;width:100%}
.${scope} .ao-c .ao-r{gap:3px}
.${scope} .ao-w{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;font-weight:600;line-height:1.15}
.${scope} .ao-s{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:9.5px;line-height:1.15;color:#a8ccd6}
.${scope} .ao-t{flex:0 0 auto;font-size:9.5px;line-height:1.15;font-variant-numeric:tabular-nums;color:#8ec5d1}
.${scope} .ao-d{width:7px;height:7px;border-radius:50%;flex:0 0 auto}
.${scope} .ao-p{animation:${scope}_p 1.8s ease-in-out infinite}
@keyframes ${scope}_p{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.48;transform:scale(.82)}}
@media (prefers-reduced-motion:reduce){.${scope} .ao-p{animation:none}.${scope} .ao-sat,.${scope} .ao-sat:hover,.${scope} .ao-sat[aria-pressed="true"]{transition:none;transform:translate(-50%,-50%)}}
.${scope} .ao-empty{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);padding:4px 11px;border-radius:999px;background:rgba(8,29,45,.8);border:1px solid rgba(114,244,224,.22);font-size:11px;color:#9fc6d1;white-space:nowrap;z-index:2}
.${scope} .ao-mw{flex:0 0 auto;display:flex;flex-direction:column;border-left:1px solid rgba(104,247,222,.15);background:rgba(7,24,38,.82);min-height:0}
.${scope} .ao-mh{padding:8px 10px 6px;font-size:10px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#7fb7c4;flex:0 0 auto}
.${scope} .ao-ml{flex:1 1 auto;overflow-y:auto;display:flex;flex-direction:column;gap:5px;padding:0 8px 8px;scrollbar-width:thin;scrollbar-color:rgba(104,247,222,.28) transparent}
.${scope} .ao-mb{height:50px;flex:0 0 auto;display:flex;align-items:center;gap:6px;padding:0 8px;border-top:1px solid rgba(104,247,222,.15);background:rgba(7,24,38,.88);overflow-x:auto;scrollbar-width:thin;scrollbar-color:rgba(104,247,222,.28) transparent}
.${scope} .ao-mbtn{display:flex;flex-direction:column;gap:2px;padding:5px 8px;border-radius:8px;border:1px solid rgba(108,244,224,.18);background:rgba(9,31,48,.78);color:#e8fbf8;text-align:left;cursor:pointer;flex:0 0 auto;min-width:0}
.${scope} .ao-mw .ao-mbtn{width:100%}
.${scope} .ao-mb .ao-mbtn{max-width:128px;padding:4px 8px}
.${scope} .ao-mbtn:hover,.${scope} .ao-mbtn[aria-pressed="true"]{background:rgba(13,46,68,.95);border-color:rgba(116,255,234,.58)}
.${scope} .ao-card{position:absolute;left:50%;bottom:8px;transform:translateX(-50%);width:min(336px,calc(100% - 16px));max-height:calc(100% - 16px);overflow-y:auto;padding:10px 12px;border-radius:12px;background:rgba(5,19,31,.95);backdrop-filter:blur(10px);border:1px solid rgba(100,247,224,.38);box-shadow:0 12px 30px rgba(0,0,0,.55);z-index:6;display:flex;flex-direction:column;gap:6px}
.${scope} .ao-x{border:0;background:rgba(255,255,255,.09);color:#d7f5f2;width:22px;height:22px;border-radius:6px;cursor:pointer;flex:0 0 auto;font-size:14px;line-height:1;display:grid;place-items:center}
.${scope} .ao-pill{font-size:9.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;padding:2px 6px;border-radius:999px;border:1px solid currentColor;flex:0 0 auto}
.${scope} .ao-meta{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 10px;font-size:10.5px;color:#99c2ce}
.${scope} .ao-meta b{color:#e8fbf8;font-weight:600;word-break:break-word}
.${scope} .ao-prog{font-size:11px;line-height:1.35;color:#cde8ee;padding-top:4px;border-top:1px solid rgba(104,247,222,.14);overflow-wrap:anywhere}`,
    [scope]
  );

  const toggle = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedId((c) => (c === id ? null : id));
  };
  const leadText = lead.trim() || "—";

  return (
    <div
      ref={rootRef}
      className={scope}
      style={{ flexDirection: layout.wide ? "row" : "column" }}
      role="region"
      aria-label={lead.trim() ? `${lead} live operations` : "Live operations"}
    >
      <style>{css}</style>
      <div className="ao-stage" onClick={() => setSelectedId(null)}>
        <canvas ref={canvasRef} aria-hidden="true" />
        <div
          className="ao-lead"
          style={{
            left: layout.cx,
            top: layout.cy,
            maxWidth: Math.max(78, Math.min(144, Math.round(layout.coreR * 2.15))),
          }}
          title={leadText}
          aria-label={`Lead: ${leadText}`}
        >
          <span
            className="ao-d"
            aria-hidden="true"
            style={{ width: 5, height: 5, background: "#8affed", boxShadow: "0 0 8px #54ffe4" }}
          />
          <span>{leadText}</span>
        </div>
        {layout.nodes.map((n) => {
          const isSel = selectedId === n.task.id;
          const elapsed = formatElapsed(n.task.elapsed);
          return (
            <button
              key={n.task.id}
              type="button"
              className={layout.compact ? "ao-sat ao-c" : "ao-sat"}
              aria-pressed={isSel}
              title={`${n.task.worker} — ${n.task.status} · ${n.task.title}`}
              aria-label={`${n.task.worker}: ${n.task.title}, ${n.task.status}, ${elapsed}`}
              style={{
                left: n.x,
                top: n.y,
                width: layout.btnW,
                height: layout.btnH,
                borderColor: isSel ? n.color : undefined,
              }}
              onClick={(e) => toggle(n.task.id, e)}
            >
              <span className="ao-r">
                <span
                  className={n.working ? "ao-d ao-p" : "ao-d"}
                  aria-hidden="true"
                  style={{ background: n.color, boxShadow: `0 0 8px ${n.color}` }}
                />
                <span className="ao-w">{n.task.worker || "—"}</span>
                {!layout.compact && n.task.elapsed !== null && (
                  <span className="ao-t">{elapsed}</span>
                )}
              </span>
              <span className="ao-r">
                <span className="ao-s" style={layout.compact ? { color: n.color } : undefined}>
                  {n.task.status.trim() || "unknown"}
                  {!layout.compact && n.task.title && ` · ${n.task.title}`}
                </span>
                {layout.compact && n.task.elapsed !== null && (
                  <span className="ao-t">{elapsed}</span>
                )}
              </span>
            </button>
          );
        })}
        {tasks.length === 0 && (
          <div className="ao-empty" role="status">
            No active tasks
          </div>
        )}
        {selected && (
          <div
            className="ao-card"
            role="region"
            aria-label="Selected worker details"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ao-r">
              <span
                className="ao-d"
                aria-hidden="true"
                style={{
                  background: statusColor(selected.status),
                  boxShadow: `0 0 8px ${statusColor(selected.status)}`,
                }}
              />
              <span className="ao-w" style={{ fontSize: 12.5 }}>
                {selected.worker || "—"}
              </span>
              <span className="ao-pill" style={{ color: statusColor(selected.status) }}>
                {selected.status.trim() || "unknown"}
              </span>
              <button
                type="button"
                className="ao-x"
                aria-label="Close worker details"
                onClick={() => setSelectedId(null)}
              >
                ×
              </button>
            </div>
            <div
              style={{ fontSize: 12, fontWeight: 500, color: "#e6fcf8", overflowWrap: "anywhere" }}
            >
              {selected.title || "—"}
            </div>
            <div className="ao-meta">
              <span>
                Model: <b>{selected.model || "—"}</b>
              </span>
              <span>
                {selected.status === "stale" ? "Last known" : "Elapsed"}{" "}
                <b>{formatElapsed(selected.elapsed)}</b>
              </span>
            </div>
            <div className="ao-prog">{selected.progress || "—"}</div>
          </div>
        )}
      </div>
      {moreTasks.length > 0 && (
        <div
          className={layout.wide ? "ao-mw" : "ao-mb"}
          style={layout.wide ? { width: layout.sideW } : undefined}
          role="region"
          aria-label={`Remaining tasks (${moreTasks.length})`}
        >
          <div
            className={layout.wide ? "ao-mh" : "ao-t"}
            style={layout.wide ? undefined : { fontWeight: 700, paddingRight: 2 }}
          >
            {layout.wide ? `Remaining (${moreTasks.length})` : `+${moreTasks.length}`}
          </div>
          <div
            className={layout.wide ? "ao-ml" : "ao-r"}
            style={layout.wide ? undefined : { gap: 6, width: "auto" }}
          >
            {moreTasks.map((t) => {
              const col = statusColor(t.status);
              const isSel = selectedId === t.id;
              const elapsed = formatElapsed(t.elapsed);
              return (
                <button
                  key={t.id}
                  type="button"
                  className="ao-mbtn"
                  aria-pressed={isSel}
                  title={`${t.worker} — ${t.status} · ${t.title}`}
                  aria-label={`${t.worker}: ${t.title}, ${t.status}, ${elapsed}`}
                  style={{ borderColor: isSel ? col : undefined }}
                  onClick={(e) => toggle(t.id, e)}
                >
                  <span className="ao-r">
                    <span
                      className={statusKey(t.status) === "working" ? "ao-d ao-p" : "ao-d"}
                      aria-hidden="true"
                      style={{ background: col, boxShadow: `0 0 7px ${col}` }}
                    />
                    <span className="ao-w">{t.worker || "—"}</span>
                    {layout.wide && t.elapsed !== null && <span className="ao-t">{elapsed}</span>}
                  </span>
                  <span className="ao-s" style={layout.wide ? undefined : { color: col }}>
                    {t.status.trim() || "unknown"}
                    {layout.wide && t.title && ` · ${t.title}`}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
