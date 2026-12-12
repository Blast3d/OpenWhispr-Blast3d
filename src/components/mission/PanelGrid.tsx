import * as React from "react";

type Panel = { id: string; title: string; node: React.ReactNode; width: number; height: number };
type Layout = {
  order: string[];
  w: Record<string, number>;
  h: Record<string, number>;
  hidden: string[];
};
type Store = { key: string; current: unknown; presets: Record<string, unknown>; active: string };
type Drag = { id: string; over: string | null; after: boolean };

const NARROW = 740,
  GAP = 12,
  MIN_H = 155,
  MAX_H = 4000;
const MOVE_KEYS: Record<string, number> = {
  ArrowLeft: -1,
  ArrowUp: -1,
  ArrowRight: 1,
  ArrowDown: 1,
};
const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const own = (o: Record<string, unknown>, k: string): unknown => (has(o, k) ? o[k] : undefined);
const num = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const clampW = (n: unknown, fb: number) => (num(n) ? Math.min(12, Math.max(3, Math.round(n))) : fb);
const clampH = (n: unknown, fb: number) =>
  num(n) && n > 0 ? Math.min(MAX_H, Math.max(MIN_H, Math.round(n))) : fb;

function defaults(panels: Panel[]): Layout {
  const w: Record<string, number> = {},
    h: Record<string, number> = {};
  panels.forEach((p, i) => {
    w[p.id] = clampW(p.width, i % 2 ? 4 : 8);
    h[p.id] = clampH(p.height, 320);
  });
  return { order: panels.map((p) => p.id), w, h, hidden: [] };
}

// Merge untrusted stored data with the current panel set; anything malformed falls back to defaults.
function normalize(raw: unknown, panels: Panel[]): Layout {
  const d = defaults(panels);
  if (!isObj(raw)) return d;
  const ids = new Set(d.order),
    seen = new Set<string>(),
    order: string[] = [];
  for (const x of Array.isArray(raw.order) ? raw.order : []) {
    if (typeof x === "string" && ids.has(x) && !seen.has(x)) {
      seen.add(x);
      order.push(x);
    }
  }
  for (const id of d.order) if (!seen.has(id)) order.push(id);
  const rw = isObj(raw.w) ? raw.w : {},
    rh = isObj(raw.h) ? raw.h : {};
  const w: Record<string, number> = {},
    h: Record<string, number> = {};
  for (const id of d.order) {
    w[id] = clampW(own(rw, id), d.w[id] ?? 4);
    h[id] = clampH(own(rh, id), d.h[id] ?? 320);
  }
  const hidden = Array.isArray(raw.hidden)
    ? [...new Set(raw.hidden.filter((x): x is string => typeof x === "string" && ids.has(x)))]
    : [];
  return { order, w, h, hidden };
}

function readStore(key: string): Store {
  const empty: Store = { key, current: null, presets: {}, active: "" };
  if (typeof window === "undefined") return empty;
  try {
    const s: unknown = JSON.parse(window.localStorage.getItem(key) ?? "null");
    if (!isObj(s) || s.v !== 1) return empty;
    const presets = isObj(s.presets)
      ? Object.fromEntries(
          Object.entries(s.presets).filter(([k, v]) => k.trim() !== "" && isObj(v))
        )
      : {};
    const active = typeof s.active === "string" && has(presets, s.active) ? s.active : "";
    return { key, current: s.current, presets, active };
  } catch {
    return empty;
  }
}

const STYLES = `
.pg{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--mc-fg);background:transparent}
.pg-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:12px;font-size:12.5px;color:var(--mc-muted)}
.pg-bar button,.pg-bar select,.pg-bar input,.pg-head button{font:inherit;color:var(--mc-fg);background:transparent;border:1px solid var(--mc-line);border-radius:8px;height:28px;padding:0 10px}
.pg-bar input{width:150px}.pg-spacer{flex:1}
.pg button{cursor:pointer}.pg button:hover,.pg select:hover{border-color:var(--mc-muted)}
.pg :focus-visible{outline:2px solid var(--mc-accent);outline-offset:2px}
.pg-bar [aria-pressed=true]{border-color:var(--mc-accent);color:var(--mc-accent)}
.pg-grid{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:${GAP}px}
.pg[data-narrow] .pg-grid{grid-template-columns:minmax(0,1fr)}
.pg-pane{position:relative;display:flex;flex-direction:column;min-width:0;background:var(--mc-card);border:1px solid var(--mc-line);border-radius:14px;overflow:hidden;transition:opacity .15s}
.pg-body{flex:1;min-height:0;overflow:auto}
.pg-head{display:flex;align-items:center;gap:8px;padding:6px 8px;border-bottom:1px solid var(--mc-line);font-size:12.5px}
.pg-head button{height:24px;padding:0 8px}
.pg-title{flex:1;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pg-size{color:var(--mc-muted);font-variant-numeric:tabular-nums}
.pg .pg-grip{cursor:grab;touch-action:none;letter-spacing:-1px}
.pg-drag{opacity:.45}.pg-busy{user-select:none}.pg-busy .pg-body{pointer-events:none}
.pg-over::after{content:"";position:absolute;top:8px;bottom:8px;width:3px;border-radius:2px;background:var(--mc-accent)}
.pg-over.b::after{left:2px}.pg-over.a::after{right:2px}
.pg[data-narrow] .pg-over::after{top:auto;bottom:auto;left:8px;right:8px;width:auto;height:3px}
.pg[data-narrow] .pg-over.b::after{top:2px}.pg[data-narrow] .pg-over.a::after{bottom:2px}
.pg .pg-resize{position:absolute;right:2px;bottom:2px;width:18px;height:18px;padding:0;border:0;background:transparent;cursor:nwse-resize;touch-action:none}
.pg[data-narrow] .pg-resize{cursor:ns-resize}
.pg-resize::before{content:"";position:absolute;right:4px;bottom:4px;width:8px;height:8px;border-right:2px solid var(--mc-muted);border-bottom:2px solid var(--mc-muted);border-bottom-right-radius:3px}
.pg-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.pg-empty{grid-column:1/-1;padding:32px;text-align:center;color:var(--mc-muted);border:1px dashed var(--mc-line);border-radius:14px}
@media (prefers-reduced-motion:reduce){.pg-pane{transition:none}}`;

export default function PanelGrid({ panels, storageKey }: { panels: Panel[]; storageKey: string }) {
  const [store, setStore] = React.useState(() => readStore(storageKey));
  if (store.key !== storageKey) setStore(readStore(storageKey));
  const [edit, setEdit] = React.useState(false);
  const [name, setName] = React.useState(store.active);
  const [msg, setMsg] = React.useState("");
  const [drag, setDrag] = React.useState<Drag | null>(null);
  const [resizing, setResizing] = React.useState(false);
  const [cw, setCw] = React.useState(0);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const rs = React.useRef<{
    id: string;
    x: number;
    y: number;
    w: number;
    h: number;
    col: number;
  } | null>(null);
  const focusId = React.useRef<string | null>(null);
  const latest = React.useRef(store);
  const dirty = React.useRef(false);
  const hintId = React.useId();

  const layout = React.useMemo(() => normalize(store.current, panels), [store, panels]);
  const byId = React.useMemo(() => new Map(panels.map((p) => [p.id, p])), [panels]);
  const hiddenSet = new Set(layout.hidden);
  const visible = layout.order.filter((id) => !hiddenSet.has(id));
  const narrow = cw > 0 && cw < NARROW;
  const W = (id: string) => layout.w[id] ?? 4;
  const H = (id: string) => layout.h[id] ?? 320;
  const title = (id: string) => byId.get(id)?.title ?? id;
  const modified =
    store.active !== "" &&
    JSON.stringify(normalize(own(store.presets, store.active), panels)) !== JSON.stringify(layout);

  // Debounced persistence, flushed on unmount so the last change is not lost.
  const flush = React.useCallback(() => {
    if (!dirty.current) return;
    dirty.current = false;
    const s = latest.current;
    try {
      window.localStorage.setItem(
        s.key,
        JSON.stringify({ v: 1, current: s.current, presets: s.presets, active: s.active })
      );
    } catch {
      /* storage full or unavailable: keep working in memory */
    }
  }, []);
  React.useEffect(() => {
    latest.current = store;
    dirty.current = true;
    const t = window.setTimeout(flush, 250);
    return () => window.clearTimeout(t);
  }, [store, flush]);
  React.useEffect(() => flush, [flush]);

  React.useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    setCw(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const e = entries[0];
      if (e) setCw(e.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  React.useEffect(() => {
    const id = focusId.current;
    if (!id) return;
    focusId.current = null;
    rootRef.current?.querySelector<HTMLElement>(`[data-pg-grip="${CSS.escape(id)}"]`)?.focus();
  });

  const update = (fn: (l: Layout) => Layout) =>
    setStore((s) => ({ ...s, current: fn(normalize(s.current, panels)) }));
  const setSize = (id: string, w: number, h: number) => {
    if (w !== W(id) || h !== H(id))
      update((l) => ({ ...l, w: { ...l.w, [id]: w }, h: { ...l.h, [id]: h } }));
  };
  const move = (id: string, target: string, after: boolean) =>
    update((l) => {
      const o = l.order.filter((x) => x !== id),
        i = o.indexOf(target);
      if (i < 0) return l;
      o.splice(after ? i + 1 : i, 0, id);
      return { ...l, order: o };
    });
  const hide = (id: string) => {
    update((l) => ({ ...l, hidden: [...l.hidden, id] }));
    setMsg(`${title(id)} hidden`);
  };
  const restore = (id: string) => {
    if (!id) return;
    update((l) => ({ ...l, hidden: l.hidden.filter((x) => x !== id) }));
    setMsg(`${title(id)} restored`);
  };
  const shift = (id: string, d: number) => {
    const i = visible.indexOf(id),
      t = visible[i + d];
    if (i < 0 || t === undefined) return;
    move(id, t, d > 0);
    focusId.current = id;
    setMsg(`${title(id)} moved to position ${i + d + 1} of ${visible.length}`);
  };

  const choose = (n: string) => {
    setName(n);
    setStore((s) => ({
      ...s,
      active: n,
      current: n ? (own(s.presets, n) ?? s.current) : s.current,
    }));
  };
  const savePreset = () => {
    const n = name.trim().slice(0, 40);
    if (!n) return;
    setStore((s) => ({
      ...s,
      active: n,
      presets: { ...s.presets, [n]: normalize(s.current, panels) },
    }));
    setMsg(`Saved layout ${n}`);
  };
  const deletePreset = () => {
    setStore((s) => {
      const p = { ...s.presets };
      delete p[s.active];
      return { ...s, presets: p, active: "" };
    });
    setName("");
  };
  const reset = () => {
    setStore((s) => ({ ...s, current: defaults(panels), active: "" }));
    setName("");
    setMsg("Layout reset");
  };

  const gripDown = (id: string) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ id, over: null, after: false });
  };
  const gripMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const el = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest<HTMLElement>("[data-pg-id]");
    const id = el && rootRef.current?.contains(el) ? (el.dataset.pgId ?? null) : null;
    if (!el || !id || id === drag.id) {
      if (drag.over) setDrag({ ...drag, over: null });
      return;
    }
    const r = el.getBoundingClientRect();
    const after = narrow ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2;
    if (id !== drag.over || after !== drag.after) setDrag({ id: drag.id, over: id, after });
  };
  const gripUp = () => {
    if (drag?.over) {
      move(drag.id, drag.over, drag.after);
      setMsg(`${title(drag.id)} docked`);
    }
    setDrag(null);
  };
  const gripKey = (id: string) => (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && drag) {
      setDrag(null);
      return;
    }
    const d = MOVE_KEYS[e.key];
    if (!d) return;
    e.preventDefault();
    shift(id, d);
  };

  const resizeDown = (id: string) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    rs.current = {
      id,
      x: e.clientX,
      y: e.clientY,
      w: W(id),
      h: H(id),
      col: Math.max(1, (cw - GAP * 11) / 12 + GAP),
    };
    setResizing(true);
  };
  const resizeMove = (e: React.PointerEvent) => {
    const s = rs.current;
    if (!s) return;
    const w = narrow ? s.w : clampW(s.w + Math.round((e.clientX - s.x) / s.col), s.w);
    setSize(s.id, w, clampH(s.h + e.clientY - s.y, s.h));
  };
  const resizeEnd = () => {
    rs.current = null;
    setResizing(false);
  };
  const resizeKey = (id: string) => (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 80 : 20;
    let w = W(id),
      h = H(id);
    if (e.key === "ArrowLeft" && !narrow) w -= 1;
    else if (e.key === "ArrowRight" && !narrow) w += 1;
    else if (e.key === "ArrowUp") h -= step;
    else if (e.key === "ArrowDown") h += step;
    else return;
    e.preventDefault();
    w = clampW(w, W(id));
    h = clampH(h, H(id));
    setSize(id, w, h);
    setMsg(`${title(id)}: ${narrow ? "" : `${w} of 12 columns, `}${h} pixels tall`);
  };

  const names = Object.keys(store.presets).sort((a, b) => a.localeCompare(b));
  return (
    <div
      ref={rootRef}
      className={`pg${drag || resizing ? " pg-busy" : ""}`}
      data-narrow={narrow ? "" : undefined}
    >
      <style href="panel-grid-styles" precedence="default">
        {STYLES}
      </style>
      <div className="pg-bar" role="toolbar" aria-label="Panel layout">
        <select
          aria-label="Saved layout"
          value={store.active}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">Custom layout</option>
          {names.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        {modified && <span>Modified</span>}
        {layout.hidden.length > 0 && (
          <select
            aria-label="Restore hidden panel"
            value=""
            onChange={(e) => restore(e.target.value)}
          >
            <option value="">Hidden ({layout.hidden.length})</option>
            {layout.hidden.map((id) => (
              <option key={id} value={id}>
                {title(id)}
              </option>
            ))}
          </select>
        )}
        {edit && (
          <>
            <input
              dir="auto"
              aria-label="Layout name"
              placeholder="Layout name"
              maxLength={40}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") savePreset();
              }}
            />
            <button type="button" onClick={savePreset} disabled={!name.trim()}>
              Save
            </button>
            {store.active && (
              <button type="button" onClick={deletePreset}>
                Delete
              </button>
            )}
            <button type="button" onClick={reset}>
              Reset
            </button>
            {narrow && <span>Single column</span>}
          </>
        )}
        <span className="pg-spacer" />
        <button
          type="button"
          aria-pressed={edit}
          onClick={() => {
            setEdit((v) => !v);
            setDrag(null);
          }}
        >
          {edit ? "Done" : "Edit layout"}
        </button>
        <span className="pg-sr" aria-live="polite">
          {msg}
        </span>
        <span className="pg-sr" id={hintId}>
          Arrow keys move the panel or change its size. Hold Shift for larger height steps.
        </span>
      </div>
      <div className="pg-grid">
        {visible.length === 0 && (
          <div className="pg-empty">All panels are hidden. Restore one from the menu above.</div>
        )}
        {visible.map((id) => {
          const p = byId.get(id);
          if (!p) return null;
          const over = drag?.over === id ? (drag.after ? " pg-over a" : " pg-over b") : "";
          return (
            <section
              key={id}
              data-pg-id={id}
              aria-label={p.title}
              className={`pg-pane${drag?.id === id ? " pg-drag" : ""}${over}`}
              style={{ gridColumn: narrow ? "1 / -1" : `span ${W(id)}`, height: H(id) }}
            >
              {edit && (
                <header className="pg-head">
                  <button
                    type="button"
                    className="pg-grip"
                    data-pg-grip={id}
                    aria-label={`Move ${p.title}`}
                    aria-describedby={hintId}
                    onPointerDown={gripDown(id)}
                    onPointerMove={gripMove}
                    onPointerUp={gripUp}
                    onPointerCancel={() => setDrag(null)}
                    onKeyDown={gripKey(id)}
                  >
                    ⠿
                  </button>
                  <span className="pg-title">{p.title}</span>
                  <span className="pg-size">
                    {narrow ? "" : `${W(id)}/12 · `}
                    {H(id)}px
                  </span>
                  <button type="button" aria-label={`Hide ${p.title}`} onClick={() => hide(id)}>
                    Hide
                  </button>
                </header>
              )}
              <div className="pg-body">{p.node}</div>
              {edit && (
                <button
                  type="button"
                  className="pg-resize"
                  aria-label={`Resize ${p.title}`}
                  aria-describedby={hintId}
                  onPointerDown={resizeDown(id)}
                  onPointerMove={resizeMove}
                  onPointerUp={resizeEnd}
                  onPointerCancel={resizeEnd}
                  onLostPointerCapture={resizeEnd}
                  onKeyDown={resizeKey(id)}
                />
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
