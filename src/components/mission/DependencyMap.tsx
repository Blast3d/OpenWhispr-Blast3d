import * as React from "react";
import { taskOrder, taskRank } from "./taskStatus";

type Task = {
  id: string;
  title: string;
  worker: string;
  model: string;
  status: string;
  elapsed: number | null;
  progress: string;
  dependencies: string[];
};
type Note = { from: string; to: string };
const W = 168,
  H = 74,
  GX = 56,
  GY = 14,
  PAD = 16,
  HEAD = 26,
  MAX_NODES = 60,
  MAX_EDGES = 240,
  MAX_LIST = 200;

const fmtElapsed = (s: number | null) => {
  if (s == null || !Number.isFinite(s)) return "unknown";
  const t = Math.max(0, Math.round(s)),
    m = Math.floor(t / 60);
  return m ? `${m}m ${t % 60}s (${t}s)` : `${t}s`;
};

function useNotes(run: string) {
  const key = `mc-depmap-notes:${run}`;
  const [notes, setNotes] = React.useState<Note[]>(() => {
    try {
      const v: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
      if (!Array.isArray(v)) return [];
      const seen = new Set<string>();
      return v.filter(
        (n): n is Note =>
          !!n &&
          typeof n.from === "string" &&
          typeof n.to === "string" &&
          n.from !== n.to &&
          !seen.has(n.from + "\u0000" + n.to) &&
          !!seen.add(n.from + "\u0000" + n.to)
      );
    } catch {
      return [];
    }
  });
  React.useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(notes));
    } catch {
      /* storage unavailable */
    }
  }, [key, notes]);
  return [notes, setNotes] as const;
}

function analyse(tasks: Task[]) {
  const byId = new Map<string, Task>();
  for (const t of tasks) if (t && typeof t.id === "string" && !byId.has(t.id)) byId.set(t.id, t);
  const ids = [...byId.keys()];
  const prereq = new Map<string, string[]>(),
    dependents = new Map<string, string[]>(),
    missing = new Map<string, string[]>();
  for (const id of ids) {
    prereq.set(id, []);
    dependents.set(id, []);
    missing.set(id, []);
  }
  for (const t of byId.values()) {
    const seen = new Set<string>();
    for (const d of Array.isArray(t.dependencies) ? t.dependencies : []) {
      if (typeof d !== "string" || d === t.id || seen.has(d)) continue;
      seen.add(d);
      if (byId.has(d)) {
        prereq.get(t.id)!.push(d);
        dependents.get(d)!.push(t.id);
      } else missing.get(t.id)!.push(d);
    }
  }
  // Kahn's algorithm: iterative, so cycles and deep chains cannot overflow the stack.
  const indeg = new Map(ids.map((i) => [i, prereq.get(i)!.length] as const));
  const layer = new Map<string, number>(),
    queue = ids.filter((i) => indeg.get(i) === 0),
    order: string[] = [];
  for (const i of queue) layer.set(i, 0);
  for (let q = 0; q < queue.length; q++) {
    const id = queue[q];
    order.push(id);
    for (const c of dependents.get(id)!) {
      layer.set(c, Math.max(layer.get(c) ?? 0, layer.get(id)! + 1));
      const n = indeg.get(c)! - 1;
      indeg.set(c, n);
      if (n === 0) queue.push(c);
    }
  }
  const resolved = new Set(order),
    unresolved = new Set(ids.filter((i) => !resolved.has(i)));
  const maxLayer = Math.max(0, ...order.map((i) => layer.get(i)!));
  const col = new Map(
    ids.map(
      (i) => [i, unresolved.has(i) ? maxLayer + (order.length ? 1 : 0) : layer.get(i)!] as const
    )
  );
  const down = new Map<string, number>(),
    next = new Map<string, string>();
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    if (byId.get(id)!.status === "done") {
      down.set(id, 0);
      continue;
    }
    let best = 0,
      nx = "";
    for (const c of dependents.get(id)!) {
      const d = down.get(c);
      if (d !== undefined && d > best) {
        best = d;
        nx = c;
      }
    }
    down.set(id, 1 + best);
    if (nx) next.set(id, nx);
  }
  const chainOf = (id: string) => {
    const out: string[] = [],
      seen = new Set<string>();
    for (
      let c: string | undefined = id;
      c && !seen.has(c) && (down.get(c) ?? 0) > 0;
      c = next.get(c)
    ) {
      seen.add(c);
      out.push(c);
    }
    return out;
  };
  let top = "";
  for (const id of order) if ((down.get(id) ?? 0) > (down.get(top) ?? 0)) top = id;
  return { byId, ids, prereq, dependents, missing, unresolved, col, down, chainOf, top };
}

export default function DependencyMap({ tasks, run }: { tasks: Task[]; run: string }) {
  const a = React.useMemo(() => analyse(Array.isArray(tasks) ? tasks : []), [tasks]);
  const [sel, setSel] = React.useState<string | null>(null);
  const [pick, setPick] = React.useState("");
  const [notes, setNotes] = useNotes(run);
  const [stamp, setStamp] = React.useState<Date | null>(null);
  React.useEffect(() => {
    setStamp(new Date());
  }, [tasks]);
  const refs = React.useRef(new Map<string, HTMLButtonElement>());
  const marker = "mcdm-arrow-" + React.useId().replace(/[^a-zA-Z0-9_-]/g, "");

  const layout = React.useMemo(() => {
    const sorted = [...a.ids].sort(
      (x, y) =>
        a.col.get(x)! - a.col.get(y)! ||
        taskRank(a.byId.get(x)!.status) - taskRank(a.byId.get(y)!.status) ||
        x.localeCompare(y)
    );
    const shown = sorted.slice(0, MAX_NODES),
      pos = new Map<string, { x: number; y: number }>(),
      rows = new Map<number, number>();
    for (const id of shown) {
      const c = a.col.get(id)!,
        r = rows.get(c) ?? 0;
      rows.set(c, r + 1);
      pos.set(id, { x: PAD + c * (W + GX), y: PAD + HEAD + r * (H + GY) });
    }
    const cols = Math.max(1, ...[...rows.keys()].map((c) => c + 1)),
      maxRows = Math.max(1, ...rows.values());
    return {
      sorted,
      shown,
      pos,
      rows,
      w: PAD * 2 + cols * (W + GX) - GX,
      h: PAD * 2 + HEAD + maxRows * (H + GY) - GY,
    };
  }, [a]);

  const waitingOn = (id: string) =>
    a.byId.get(id)!.status === "done"
      ? []
      : a.prereq.get(id)!.filter((p) => a.byId.get(p)!.status !== "done");
  const selTask = sel ? a.byId.get(sel) : undefined;
  const selChain = sel && selTask ? a.chainOf(sel) : [];
  const related = new Set<string>(
    sel ? [sel, ...selChain, ...(a.prereq.get(sel) ?? []), ...(a.dependents.get(sel) ?? [])] : []
  );
  const chainEdge = new Set(selChain.slice(1).map((c, i) => selChain[i] + ">" + c));
  const edges: Array<Note & { note: boolean }> = [];
  for (const id of layout.shown)
    for (const p of a.prereq.get(id)!)
      if (layout.pos.has(p)) edges.push({ from: p, to: id, note: false });
  for (const n of notes)
    if (layout.pos.has(n.from) && layout.pos.has(n.to) && !a.prereq.get(n.to)?.includes(n.from))
      edges.push({ ...n, note: true });
  const working = a.ids.filter((i) => a.byId.get(i)!.status === "working");
  const missingCount = a.ids.reduce((s, i) => s + a.missing.get(i)!.length, 0);
  const topChain = a.top ? a.chainOf(a.top) : [];
  const name = (id: string) => a.byId.get(id)?.title || id;

  const addNote = () => {
    if (!sel || !pick || pick === sel || a.prereq.get(sel)?.includes(pick)) return;
    setNotes((ns) =>
      ns.some((n) => n.from === pick && n.to === sel) ? ns : [...ns, { from: pick, to: sel }]
    );
    setPick("");
  };
  const onKey = (e: React.KeyboardEvent, id: string) => {
    const i = layout.shown.indexOf(id),
      step =
        e.key === "ArrowDown" || e.key === "ArrowRight"
          ? 1
          : e.key === "ArrowUp" || e.key === "ArrowLeft"
            ? -1
            : 0;
    if (e.key === "Escape") {
      setSel(null);
      return;
    }
    if (!step) return;
    e.preventDefault();
    const t = layout.shown[(i + step + layout.shown.length) % layout.shown.length];
    refs.current.get(t)?.focus();
  };
  const card = (id: string, style?: React.CSSProperties) => {
    const t = a.byId.get(id)!,
      w = waitingOn(id),
      m = a.missing.get(id)!;
    const hint = a.unresolved.has(id)
      ? "cycle or after cycle"
      : t.status === "blocked"
        ? "reported blocked"
        : w.length
          ? `waiting on ${w.length} (inferred)`
          : m.length
            ? `${m.length} unknown prereq`
            : (a.down.get(id) ?? 0) > 1
              ? `blocks ${a.down.get(id)! - 1} downstream`
              : "";
    return (
      <button
        key={id}
        type="button"
        ref={(el) => {
          if (el) refs.current.set(id, el);
          else refs.current.delete(id);
        }}
        className={`mcdm-node s-${taskOrder.includes(t.status) ? t.status : "other"}${sel && !related.has(id) ? " dim" : ""}`}
        style={style}
        aria-pressed={sel === id}
        onClick={() => setSel(sel === id ? null : id)}
        onKeyDown={(e) => onKey(e, id)}
        aria-label={`${t.title || id}, ${t.status}, worker ${t.worker || "unknown"}${hint ? ", " + hint : ""}`}
      >
        <span className="mcdm-t">{t.title || id}</span>
        <span className="mcdm-m">
          {t.status} · {t.worker || "unassigned"}
        </span>
        {hint && <span className="mcdm-h">{hint}</span>}
      </button>
    );
  };

  if (!a.ids.length)
    return (
      <section className="mcdm">
        <style>{CSS}</style>
        <div className="mcdm-insp">
          <strong>No assignments reported for run {run || "(unnamed)"} yet.</strong>
          <p className="mcdm-mu">
            The map fills in as active work reports tasks. Dependencies are only drawn when
            reported; nothing is guessed.
          </p>
        </div>
      </section>
    );

  return (
    <section className="mcdm" aria-label={`Assignment dependency map for run ${run}`}>
      <style>{CSS}</style>
      <div className="mcdm-top mcdm-mu">
        <span>
          <strong className="mcdm-fg">{a.ids.length}</strong> tasks
        </span>
        <span>
          <strong className="mcdm-fg">{working.length}</strong> working in parallel
        </span>
        {a.unresolved.size > 0 && <span>{a.unresolved.size} in or after a dependency cycle</span>}
        {missingCount > 0 && <span>{missingCount} prerequisite reference(s) not in this run</span>}
        <span>Data changed {stamp ? stamp.toLocaleTimeString() : "—"}</span>
      </div>
      <div className="mcdm-body">
        <div className="mcdm-canvas">
          <div className="mcdm-stage" style={{ width: layout.w, height: layout.h }}>
            {[...layout.rows.keys()].map((c) => (
              <div
                key={c}
                className="mcdm-col mcdm-mu"
                style={{ left: PAD + c * (W + GX), top: PAD - 4 }}
              >
                {c === Math.max(...a.ids.map((i) => a.col.get(i)!)) && a.unresolved.size
                  ? "Unordered (cycle)"
                  : `Stage ${c + 1}`}{" "}
                · {layout.rows.get(c)} parallel
              </div>
            ))}
            <svg width={layout.w} height={layout.h} aria-hidden="true" className="mcdm-svg">
              <defs>
                <marker
                  id={marker}
                  viewBox="0 0 8 8"
                  refX="7"
                  refY="4"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto"
                >
                  <path d="M0 0L8 4L0 8z" fill="var(--mc-line)" />
                </marker>
              </defs>
              {edges.slice(0, MAX_EDGES).map((e) => {
                const s = layout.pos.get(e.from)!,
                  t = layout.pos.get(e.to)!,
                  x1 = s.x + W,
                  y1 = s.y + H / 2,
                  x2 = t.x,
                  y2 = t.y + H / 2,
                  dx = Math.max(36, Math.abs(x2 - x1) / 2);
                const hot =
                  chainEdge.has(e.from + ">" + e.to) || (!!sel && (e.to === sel || e.from === sel));
                return (
                  <path
                    key={e.from + ">" + e.to + (e.note ? "*" : "")}
                    d={`M${x1} ${y1}C${x1 + dx} ${y1},${x2 - dx} ${y2},${x2} ${y2}`}
                    fill="none"
                    stroke={hot ? "var(--mc-accent)" : "var(--mc-line)"}
                    strokeWidth={hot ? 2.5 : 1.5}
                    strokeDasharray={e.note ? "5 4" : undefined}
                    opacity={sel && !hot ? 0.35 : 1}
                    markerEnd={`url(#${marker})`}
                  />
                );
              })}
            </svg>
            {layout.shown.map((id) =>
              card(id, { left: layout.pos.get(id)!.x, top: layout.pos.get(id)!.y })
            )}
          </div>
          {layout.sorted.length > MAX_NODES && (
            <div className="mcdm-more">
              <p className="mcdm-mu">
                Graph limited to {MAX_NODES} nodes; {layout.sorted.length - MAX_NODES} more listed
                (edges to them are not drawn).
              </p>
              <div className="mcdm-list">
                {layout.sorted.slice(MAX_NODES, MAX_NODES + MAX_LIST).map((id) => card(id))}
              </div>
            </div>
          )}
          {edges.length > MAX_EDGES && (
            <p className="mcdm-mu mcdm-more">
              Showing {MAX_EDGES} of {edges.length} edges.
            </p>
          )}
        </div>
        <aside className="mcdm-insp" aria-live="polite">
          {!sel ? (
            <>
              <strong>Overview</strong>
              <p className="mcdm-mu">
                Columns are stages: a task sits right of every reported prerequisite, so cards in
                one column can run in parallel. Solid lines are reported dependencies; dashed lines
                are your local notes.
              </p>
              <p>
                {topChain.length > 1 ? (
                  <>
                    Longest open blocking chain ({topChain.length} tasks):{" "}
                    {topChain.map(name).join(" → ")}
                  </>
                ) : (
                  "No open chain of two or more unfinished tasks among reported dependencies."
                )}
              </p>
              <p className="mcdm-mu">
                Select a card (Tab, arrows, Enter; Esc clears) to inspect it.
              </p>
            </>
          ) : !selTask ? (
            <>
              <p>The selected task ({sel}) is no longer reported in this run.</p>
              <button type="button" className="mcdm-btn" onClick={() => setSel(null)}>
                Clear selection
              </button>
            </>
          ) : (
            <>
              <strong className="mcdm-t2">{selTask.title || sel}</strong>
              <dl className="mcdm-dl">
                <dt>ID</dt>
                <dd>{sel}</dd>
                <dt>Status</dt>
                <dd>{selTask.status}</dd>
                <dt>Worker</dt>
                <dd>{selTask.worker || "unknown"}</dd>
                <dt>Model</dt>
                <dd>{selTask.model || "unknown"}</dd>
                <dt>{selTask.status === "stale" ? "Last known elapsed" : "Elapsed"}</dt>
                <dd>{fmtElapsed(selTask.elapsed)}</dd>
                <dt>Progress</dt>
                <dd>{selTask.progress || "none reported"}</dd>
              </dl>
              <p>
                <strong>Blockage: </strong>
                {selTask.status === "blocked"
                  ? "Documented — the task itself reports blocked."
                  : "Not reported blocked."}{" "}
                {waitingOn(sel).length
                  ? `Inferred: waits on unfinished ${waitingOn(sel).map(name).join(", ")}.`
                  : ""}
                {a.unresolved.has(sel)
                  ? " It is in or after a dependency cycle, so its order cannot be resolved."
                  : ""}
              </p>
              <p>
                <strong>Prerequisites: </strong>
                {a.prereq.get(sel)!.length || a.missing.get(sel)!.length
                  ? [
                      ...a.prereq.get(sel)!.map((p) => `${name(p)} (${a.byId.get(p)!.status})`),
                      ...a.missing.get(sel)!.map((m) => `${m} (not in this run, status unknown)`),
                    ].join("; ")
                  : "None reported. Unreported dependencies remain unknown, not absent."}
              </p>
              <p>
                <strong>Downstream: </strong>
                {selChain.length > 1
                  ? `Longest open chain it blocks (${selChain.length - 1} task(s)): ${selChain.slice(1).map(name).join(" → ")}.`
                  : selTask.status === "done"
                    ? "Done, so it blocks nothing."
                    : "No unfinished reported dependents."}
                {a.dependents.get(sel)!.some((d) => a.unresolved.has(d))
                  ? " Some dependents are in a cycle and are not measured."
                  : ""}
              </p>
              <strong>Local notes (this browser, run {run})</strong>
              <ul className="mcdm-ul">
                {notes
                  .filter((n) => n.to === sel)
                  .map((n) => (
                    <li key={n.from}>
                      Needs {name(n.from)}
                      {a.byId.has(n.from) ? "" : " (not in current tasks)"}
                      {a.prereq.get(sel)!.includes(n.from) ? " — now also reported" : ""}{" "}
                      <button
                        type="button"
                        className="mcdm-btn"
                        onClick={() =>
                          setNotes((ns) => ns.filter((x) => !(x.from === n.from && x.to === n.to)))
                        }
                      >
                        Remove
                      </button>
                    </li>
                  ))}
              </ul>
              <div className="mcdm-add">
                <select
                  value={pick}
                  onChange={(e) => setPick(e.target.value)}
                  aria-label="Task to note as an unreported prerequisite"
                >
                  <option value="">Add unreported prerequisite…</option>
                  {a.ids
                    .filter(
                      (i) =>
                        i !== sel &&
                        !a.prereq.get(sel)!.includes(i) &&
                        !notes.some((n) => n.from === i && n.to === sel)
                    )
                    .map((i) => (
                      <option key={i} value={i}>
                        {name(i)}
                      </option>
                    ))}
                </select>
                <button type="button" className="mcdm-btn" disabled={!pick} onClick={addNote}>
                  Add note
                </button>
              </div>
              <p className="mcdm-mu">
                Notes are drawn dashed and never change real tasks or the inferred-blockage
                analysis.
              </p>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}

const CSS = `
.mcdm{color:var(--mc-fg);font:13px/1.4 system-ui,sans-serif;display:grid;gap:10px;min-width:0}
.mcdm-top{display:flex;flex-wrap:wrap;gap:4px 14px}.mcdm-mu{color:var(--mc-muted)}.mcdm-fg{color:var(--mc-fg)}
.mcdm-body{display:grid;gap:10px;grid-template-columns:minmax(0,1fr)}
@media(min-width:900px){.mcdm-body{grid-template-columns:minmax(0,1fr) 300px}}
.mcdm-canvas{overflow-x:auto;border:1px solid var(--mc-line);border-radius:10px;background:var(--mc-card);min-width:0}
.mcdm-stage{position:relative}.mcdm-svg{position:absolute;inset:0;pointer-events:none}
.mcdm-col{position:absolute;width:${W}px;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mcdm-node{position:absolute;width:${W}px;height:${H}px;box-sizing:border-box;display:flex;flex-direction:column;gap:2px;text-align:left;padding:6px 8px;border:1px solid var(--mc-line);border-left:4px solid var(--mc-line);border-radius:8px;background:var(--mc-card);color:var(--mc-fg);font:inherit;cursor:pointer;overflow:hidden;transition:opacity .15s}
.mcdm-list{display:flex;flex-wrap:wrap;gap:8px}.mcdm-list .mcdm-node{position:static}
.mcdm-node:focus-visible,.mcdm-btn:focus-visible,.mcdm select:focus-visible{outline:2px solid var(--mc-accent);outline-offset:2px}
.mcdm-node[aria-pressed=true]{box-shadow:0 0 0 2px var(--mc-accent)}.mcdm-node.dim{opacity:.45}
.s-working{border-left-color:var(--mc-accent)!important}.s-failed{border-left-color:#d64545!important}.s-blocked{border-left-color:#d68a1f!important;border-left-style:double!important}
.s-stale{border-left-color:var(--mc-muted)!important;border-left-style:dashed!important}.s-timeout{border-left-color:#e37735!important}.s-rejected{border-left-color:#a27bd9!important}
.s-review{border-left-color:color-mix(in srgb,var(--mc-accent) 55%,var(--mc-fg))!important}.s-done{border-left-color:var(--mc-muted)!important;opacity:.8}
.mcdm-t,.mcdm-m,.mcdm-h{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mcdm-t{font-weight:600}
.mcdm-m,.mcdm-h{font-size:11px;color:var(--mc-muted)}.mcdm-h{color:var(--mc-accent)}
.mcdm-insp{border:1px solid var(--mc-line);border-radius:10px;background:var(--mc-card);padding:12px;min-width:0;overflow-wrap:anywhere}
.mcdm-insp p{margin:8px 0}.mcdm-t2{font-size:15px}.mcdm-more{padding:8px 12px}
.mcdm-dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 10px;margin:8px 0}.mcdm-dl dt{color:var(--mc-muted)}.mcdm-dl dd{margin:0}
.mcdm-ul{margin:6px 0;padding-left:18px}.mcdm-add{display:flex;flex-wrap:wrap;gap:6px}
.mcdm select,.mcdm-btn{font:inherit;color:var(--mc-fg);background:var(--mc-card);border:1px solid var(--mc-line);border-radius:6px;padding:4px 8px;max-width:100%}
.mcdm-btn{cursor:pointer}.mcdm-btn:disabled{opacity:.5;cursor:default}
@media(max-width:360px){.mcdm{font-size:12px}.mcdm-insp{padding:8px}}
`;
