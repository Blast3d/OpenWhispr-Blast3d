import * as React from "react";
type Memory = {
  id: string;
  title: string;
  kind: string;
  project: string;
  created: string;
  updated: string;
  content: string;
  tags: string[];
  related: string[];
  source: string;
  sourceChanged: boolean | null;
  sourceReason?: string;
};
type FreshFilter = "all" | "review" | "changed" | "unknown";
type StepNode = { item: Memory; hop: number; tCreated: number | null; tUpdated: number | null };
const ISO_HEAD = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/;
const PLAY_MS = 3500;

function parseTime(raw: string): number | null {
  const s = typeof raw === "string" ? raw.trim() : "",
    t = s ? Date.parse(s) : NaN;
  if (!Number.isFinite(t)) return null;
  const m = ISO_HEAD.exec(s);
  if (m && m[1] && m[2] && m[3]) {
    const y = +m[1],
      mo = +m[2] - 1,
      d = +m[3],
      c = new Date(Date.UTC(y, mo, d));
    if (c.getUTCFullYear() !== y || c.getUTCMonth() !== mo || c.getUTCDate() !== d) return null;
  }
  return t;
}
function fmtDate(raw: string): string {
  const t = parseTime(raw);
  if (t === null) return "Invalid date";
  const iso = new Date(t).toISOString();
  return iso.slice(11, 16) === "00:00" && !raw.includes(":")
    ? iso.slice(0, 10)
    : `${iso.slice(0, 10)} ${iso.slice(11, 16)}Z`;
}
function freshMeta(v: boolean | null) {
  if (v === true)
    return {
      tone: "chg" as const,
      short: "Recheck",
      label: "Newer source timestamp",
      note: "Check whether the change affects this note.",
    };
  if (v === null)
    return {
      tone: "unk" as const,
      short: "Unknown",
      label: "Freshness unknown",
      note: "No file timestamp was available.",
    };
  return {
    tone: "ok" as const,
    short: "Checked",
    label: "No newer file found",
    note: "Only named source paths are checked.",
  };
}
const cmpT = (x: number | null, y: number | null) =>
  x !== null && y !== null ? x - y : x !== null ? -1 : y !== null ? 1 : 0;
const cmpNode = (a: StepNode, b: StepNode) =>
  cmpT(a.tCreated, b.tCreated) ||
  cmpT(a.tUpdated, b.tUpdated) ||
  a.item.id.localeCompare(b.item.id);

function buildStory(
  list: Memory[],
  scopeProj: string | null,
  query: string,
  expand: boolean,
  fresh: FreshFilter
) {
  const dedup = new Map<string, Memory>();
  for (const m of Array.isArray(list) ? list : [])
    if (m && typeof m.id === "string") dedup.set(m.id, m);
  const all = Array.from(dedup.values());
  const projects = Array.from(new Set(all.map((m) => m.project))).sort((a, b) =>
    a.localeCompare(b)
  );
  const pool = scopeProj === null ? all : all.filter((m) => m.project === scopeProj);
  const byId = new Map(pool.map((m) => [m.id, m]));
  const adj = new Map<string, Set<string>>();
  const addEdge = (a: string, b: string) => {
    let s = adj.get(a);
    if (!s) {
      s = new Set();
      adj.set(a, s);
    }
    s.add(b);
  };
  for (const m of pool)
    for (const rid of Array.isArray(m.related) ? m.related : []) {
      const tgt = byId.get(rid);
      if (tgt && tgt.id !== m.id && tgt.project === m.project) {
        addEdge(m.id, tgt.id);
        addEdge(tgt.id, m.id);
      }
    }
  const q = query.trim().toLowerCase();
  const seeds = !q
    ? pool
    : pool.filter(
        (m) =>
          m.title.toLowerCase().includes(q) ||
          m.content.toLowerCase().includes(q) ||
          (Array.isArray(m.tags) && m.tags.some((t) => t.toLowerCase().includes(q)))
      );
  const hops = new Map<string, number>();
  const bfs: string[] = [];
  for (const s of seeds) {
    hops.set(s.id, 0);
    bfs.push(s.id);
  }
  for (let i = 0; i < bfs.length; i++) {
    const id = bfs[i],
      h = id !== undefined ? (hops.get(id) ?? 0) : 0;
    if (id !== undefined)
      for (const nb of adj.get(id) ?? [])
        if (!hops.has(nb)) {
          hops.set(nb, h + 1);
          bfs.push(nb);
        }
  }
  const scoped = (q && expand ? Array.from(hops.keys()) : seeds.map((s) => s.id))
    .map((id) => byId.get(id))
    .filter((m): m is Memory => m !== undefined);
  let changed = 0,
    unknown = 0;
  for (const m of scoped) {
    if (m.sourceChanged === true) changed++;
    else if (m.sourceChanged === null) unknown++;
  }
  const timeline: StepNode[] = scoped
    .filter((m) =>
      fresh === "all"
        ? true
        : fresh === "changed"
          ? m.sourceChanged === true
          : fresh === "unknown"
            ? m.sourceChanged === null
            : m.sourceChanged !== false
    )
    .map((item) => ({
      item,
      hop: hops.get(item.id) ?? 0,
      tCreated: parseTime(item.created),
      tUpdated: parseTime(item.updated),
    }))
    .sort(cmpNode);
  const inTimeline = new Map(timeline.map((n) => [n.item.id, n]));
  const reviewQueue = timeline
    .filter((n) => n.item.sourceChanged !== false)
    .sort(
      (a, b) =>
        (a.item.sourceChanged === true ? 0 : 1) - (b.item.sourceChanged === true ? 0 : 1) ||
        cmpNode(a, b)
    );
  const qChanged = reviewQueue.filter((n) => n.item.sourceChanged === true).length;
  return {
    projects,
    timeline,
    inTimeline,
    reviewQueue,
    adj,
    extraCount: hops.size - seeds.length,
    qChanged,
    qUnknown: reviewQueue.length - qChanged,
    counts: { all: scoped.length, review: changed + unknown, changed, unknown },
  };
}

function buildCss(s: string): string {
  const p = `.${s}`;
  return `${p}{--f:var(--mc-fg,#14171f);--c:var(--mc-card,#fff);--m:var(--mc-muted,#5c667a);--l:var(--mc-line,#d8dee9);--a:var(--mc-accent,#2563eb);color:var(--f);font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;container-type:inline-size;min-width:0;max-width:100%;display:grid;gap:12px}
${p},${p} *{box-sizing:border-box}${p}:focus:not(:focus-visible){outline:none}${p}:focus-visible,${p} :focus-visible{outline:2px solid var(--a);outline-offset:2px}
${p} .box{background:var(--c);border:1px solid var(--l);border-radius:12px;padding:12px;min-width:0;display:grid;gap:8px}
${p} .top,${p} .row{display:flex;flex-wrap:wrap;gap:6px;align-items:center;min-width:0}${p} .top{justify-content:space-between}
${p} .h1{margin:0;font-size:15px;font-weight:700}${p} .h2{margin:0;font-size:17px;line-height:1.3;overflow-wrap:anywhere}${p} .sub,${p} .meta{color:var(--m);font-size:12px;overflow-wrap:anywhere}
${p} .prog{height:3px;border-radius:99px;background:var(--l);overflow:hidden}${p} .prog>i{display:block;height:100%;background:var(--a);transition:width .25s ease}
${p} .in,${p} .sel,${p} .btn{font:inherit;font-size:12px;color:var(--f);background:var(--c);border:1px solid var(--l);border-radius:8px;padding:6px 9px;min-width:0;max-width:100%}
${p} .in{flex:1 1 130px}${p} .btn{cursor:pointer;font-weight:600;white-space:nowrap}${p} .btn.wrap{white-space:normal;text-align:left;overflow-wrap:anywhere}${p} .btn:disabled{opacity:.45;cursor:not-allowed}
${p} .btn[aria-pressed="true"]{border-color:var(--a);background:color-mix(in srgb,var(--a) 14%,var(--c));color:var(--a)}${p} .chk{display:inline-flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;min-width:0}
${p} .grid{display:grid;gap:12px;grid-template-columns:minmax(0,1fr);align-items:start}${p} .rail{display:grid;gap:6px;border-left:2px solid var(--l);padding-left:12px;margin-left:5px;min-width:0}
${p} .step{position:relative;text-align:left;width:100%;background:var(--c);border:1px solid var(--l);border-radius:10px;padding:8px 10px;cursor:pointer;color:var(--f);display:grid;gap:3px;min-width:0}
${p} .step::before{content:"";position:absolute;left:-19px;top:12px;width:10px;height:10px;border-radius:99px;background:var(--c);border:2px solid var(--m)}${p} .step[data-t="chg"]::before{background:var(--a);border-color:var(--a)}${p} .step[data-t="unk"]::before{border-style:dashed}
${p} .step[aria-current="step"],${p} .qrow.on{border-color:var(--a);background:color-mix(in srgb,var(--a) 10%,var(--c))}${p} .step[aria-current="step"]::before{background:var(--a);border-color:var(--a);box-shadow:0 0 0 3px color-mix(in srgb,var(--a) 22%,transparent)}
${p} .stitle{font-size:13px;font-weight:600;overflow-wrap:anywhere}${p} .body{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.55}
${p} .pill{display:inline-flex;align-items:center;font-size:11px;font-weight:600;padding:2px 7px;border-radius:99px;border:1px solid var(--l);color:var(--m);max-width:100%;overflow-wrap:anywhere}
${p} .pill.chg{border-color:var(--a);color:var(--a);background:color-mix(in srgb,var(--a) 14%,var(--c))}${p} .pill.unk{border-style:dashed;color:var(--f)}
${p} .panel{border:1px solid var(--l);border-radius:10px;padding:9px 10px;display:grid;gap:4px;background:color-mix(in srgb,var(--f) 3%,var(--c));min-width:0}
${p} .qrow{text-align:left;width:100%;display:grid;gap:3px;padding:8px 10px;border-radius:9px;border:1px solid var(--l);background:var(--c);color:var(--f);cursor:pointer;min-width:0}${p} .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@container (min-width:640px){${p} .grid{grid-template-columns:minmax(210px,35%) minmax(0,1fr)}${p} .rail-wrap{grid-column:1;grid-row:1}${p} .stage{grid-column:2;grid-row:1}}
@media (prefers-reduced-motion:reduce){${p} .prog>i{transition:none}}`;
}

export default function MemoryStory({ memories }: { memories: Array<Memory> }) {
  const scope = "ms_" + React.useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const css = React.useMemo(() => buildCss(scope), [scope]);
  const [projectScope, setProjectScope] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState("");
  const [expandRelated, setExpandRelated] = React.useState(false);
  const [freshFilter, setFreshFilter] = React.useState<FreshFilter>("all");
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [playing, setPlaying] = React.useState(false);
  const story = React.useMemo(
    () => buildStory(memories, projectScope, query, expandRelated, freshFilter),
    [memories, projectScope, query, expandRelated, freshFilter]
  );
  const projectOptions = React.useMemo(
    () =>
      projectScope === null || story.projects.includes(projectScope)
        ? story.projects
        : [...story.projects, projectScope].sort((a, b) => a.localeCompare(b)),
    [story.projects, projectScope]
  );
  const foundIdx = activeId === null ? -1 : story.timeline.findIndex((n) => n.item.id === activeId);
  const stepIdx = foundIdx >= 0 ? foundIdx : story.timeline.length > 0 ? 0 : -1;
  const current = stepIdx >= 0 ? (story.timeline[stepIdx] ?? null) : null;

  React.useEffect(() => {
    if (playing && story.timeline.length <= 1) setPlaying(false);
    const first = story.timeline[0];
    if (first && (activeId === null || !story.inTimeline.has(activeId))) setActiveId(first.item.id);
  }, [story.timeline, story.inTimeline, activeId, playing]);
  const navRef = React.useRef({ timeline: story.timeline, stepIdx });
  React.useEffect(() => {
    navRef.current = { timeline: story.timeline, stepIdx };
  }, [story.timeline, stepIdx]);
  React.useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      const { timeline, stepIdx: i } = navRef.current,
        next = i >= 0 ? timeline[i + 1] : undefined;
      if (timeline.length <= 1 || !next) setPlaying(false);
      else setActiveId(next.item.id);
    }, PLAY_MS);
    return () => window.clearInterval(id);
  }, [playing]);

  const selectId = (id: string) => {
    setPlaying(false);
    setActiveId(id);
  };
  const jumpTo = (idx: number) => {
    const t = story.timeline[Math.max(0, Math.min(story.timeline.length - 1, idx))];
    if (t) selectId(t.item.id);
  };
  const togglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (story.timeline.length <= 1) return;
    const t = stepIdx >= story.timeline.length - 1 ? story.timeline[0] : current;
    if (t) setActiveId(t.item.id);
    setPlaying(true);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      jumpTo(stepIdx - 1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      jumpTo(stepIdx + 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      jumpTo(0);
    } else if (e.key === "End") {
      e.preventDefault();
      jumpTo(story.timeline.length - 1);
    } else if (e.key === "Escape" && playing) {
      e.preventDefault();
      setPlaying(false);
    } else if (
      e.key === "p" ||
      e.key === "P" ||
      (e.key === " " && tag !== "BUTTON" && tag !== "A")
    ) {
      e.preventDefault();
      togglePlay();
    }
  };

  const curMeta = current ? freshMeta(current.item.sourceChanged) : null;
  const curLinks = current
    ? Array.from(story.adj.get(current.item.id) ?? [])
        .map((id) => story.inTimeline.get(id))
        .filter((n): n is StepNode => n !== undefined)
        .sort(cmpNode)
    : [];
  const pct = story.timeline.length > 0 ? ((stepIdx + 1) / story.timeline.length) * 100 : 0;
  const filters: Array<[FreshFilter, string, number]> = [
    ["all", "All", story.counts.all],
    ["review", "Review", story.counts.review],
    ["changed", "Newer files", story.counts.changed],
    ["unknown", "Unknown", story.counts.unknown],
  ];

  return (
    <section
      className={scope}
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-label="Feature evolution memory timeline"
    >
      <style>{css}</style>
      <div className="sr" aria-live="polite">
        {current
          ? `Step ${stepIdx + 1} of ${story.timeline.length}: ${current.item.title}`
          : "No timeline steps shown"}
      </div>
      <header className="box">
        <div className="top">
          <div>
            <h2 className="h1">Feature Evolution</h2>
            <div className="sub">
              Chronological story from recorded memories &amp; explicit links
            </div>
          </div>
          <div className="row" role="toolbar" aria-label="Timeline playback controls">
            <span className="pill">
              {story.timeline.length ? `${stepIdx + 1} / ${story.timeline.length}` : "0 / 0"}
            </span>
            <button
              type="button"
              className="btn"
              aria-label="Previous step"
              disabled={stepIdx <= 0}
              onClick={() => jumpTo(stepIdx - 1)}
            >
              Prev
            </button>
            <button
              type="button"
              className="btn"
              aria-pressed={playing}
              aria-label={playing ? "Pause playback" : "Start playback"}
              disabled={story.timeline.length <= 1}
              onClick={togglePlay}
            >
              {playing ? "Pause" : "Play"}
            </button>
            <button
              type="button"
              className="btn"
              aria-label="Next step"
              disabled={stepIdx < 0 || stepIdx >= story.timeline.length - 1}
              onClick={() => jumpTo(stepIdx + 1)}
            >
              Next
            </button>
          </div>
        </div>
        <div
          className="prog"
          role="progressbar"
          aria-label="Timeline progress"
          aria-valuemin={0}
          aria-valuemax={story.timeline.length}
          aria-valuenow={stepIdx >= 0 ? stepIdx + 1 : 0}
        >
          <i style={{ width: `${pct}%` }} />
        </div>
        <div className="row">
          <input
            dir="auto"
            className="in"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search title, content, tag..."
            aria-label="Search memories by title, content, or tag"
          />
          <select
            className="sel"
            aria-label="Filter by project scope"
            value={projectScope === null ? "" : "p:" + projectScope}
            onChange={(e) => setProjectScope(e.target.value ? e.target.value.slice(2) : null)}
          >
            <option value="">All included projects</option>
            {projectOptions.map((proj) => (
              <option key={proj} value={"p:" + proj}>
                {proj || "(No project)"}
              </option>
            ))}
          </select>
          <label
            className="chk"
            title="When searching, transitively include same-project memories connected via recorded related IDs"
          >
            <input
              type="checkbox"
              checked={expandRelated}
              onChange={(e) => setExpandRelated(e.target.checked)}
            />
            <span>
              Expand recorded links
              {query.trim() && story.extraCount > 0 ? ` (+${story.extraCount})` : ""}
            </span>
          </label>
        </div>
        <div className="row" role="group" aria-label="Filter by source freshness">
          {filters.map(([k, lbl, n]) => (
            <button
              key={k}
              type="button"
              className="btn"
              aria-pressed={freshFilter === k}
              onClick={() => setFreshFilter(k)}
            >
              {lbl} ({n})
            </button>
          ))}
        </div>
      </header>
      {current && curMeta ? (
        <div className="grid">
          <article className="box stage">
            <div className="row">
              <span className="pill">{current.item.kind || "memory"}</span>
              {current.item.project && <span className="pill">{current.item.project}</span>}
              {query.trim() && expandRelated && (
                <span className="pill">
                  {current.hop === 0 ? "Direct match" : `Linked · hop ${current.hop}`}
                </span>
              )}
              <span className={`pill ${curMeta.tone}`}>{curMeta.label}</span>
            </div>
            <h3 className="h2">{current.item.title || "(Untitled memory)"}</h3>
            <div className="panel">
              <div className="meta">
                <strong>Created:</strong> {fmtDate(current.item.created)} ·{" "}
                <strong>Updated:</strong> {fmtDate(current.item.updated)}
              </div>
              <div className="meta">
                Date cues indicate timeline order only — not proof of source staleness.
              </div>
            </div>
            <p className="body">{current.item.content || "(No content recorded)"}</p>
            {Array.isArray(current.item.tags) && current.item.tags.length > 0 && (
              <div className="row">
                {current.item.tags.map((tag, i) => (
                  <span key={`${tag}-${i}`} className="pill">
                    #{tag}
                  </span>
                ))}
              </div>
            )}
            <div className="panel">
              <div className="meta">
                <strong>Evidence source:</strong> {current.item.source || "Not recorded"}
              </div>
              <div className="meta">
                <strong>Freshness check:</strong> {curMeta.label} —{" "}
                {current.item.sourceReason?.trim() || curMeta.note}
              </div>
            </div>
            {curLinks.length > 0 && (
              <div className="panel">
                <div className="meta">
                  <strong>Recorded related links</strong> (explicit links in scope; non-causal)
                </div>
                <div className="row">
                  {curLinks.map((n) => (
                    <button
                      key={n.item.id}
                      type="button"
                      className="btn wrap"
                      onClick={() => selectId(n.item.id)}
                    >
                      {n.item.title || n.item.id}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </article>
          <nav className="box rail-wrap" aria-label="Chronological timeline">
            <div className="top">
              <strong className="stitle">Chronological Timeline</strong>
              <span className="meta">Oldest first</span>
            </div>
            <div className="rail">
              {story.timeline.map((n) => {
                const fm = freshMeta(n.item.sourceChanged);
                return (
                  <button
                    key={n.item.id}
                    type="button"
                    className="step"
                    data-t={fm.tone}
                    aria-current={n.item.id === current.item.id ? "step" : undefined}
                    onClick={() => selectId(n.item.id)}
                  >
                    <span className="row">
                      <span className="meta">{fmtDate(n.item.created)}</span>
                      <span className={`pill ${fm.tone}`}>{fm.short}</span>
                      {query.trim() && expandRelated && (
                        <span className="pill">{n.hop === 0 ? "Match" : `Hop ${n.hop}`}</span>
                      )}
                    </span>
                    <span className="stitle">{n.item.title || "(Untitled memory)"}</span>
                    <span className="meta">
                      {n.item.kind || "memory"}
                      {projectScope === null && n.item.project ? ` · ${n.item.project}` : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>
        </div>
      ) : (
        <div className="box">
          <div className="stitle">
            {Array.isArray(memories) && memories.length > 0
              ? "No memories match the active scope or filters."
              : "No memories available yet."}
          </div>
          {(query || freshFilter !== "all") && (
            <div className="row">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setQuery("");
                  setFreshFilter("all");
                }}
              >
                Clear search &amp; freshness filter
              </button>
            </div>
          )}
        </div>
      )}
      <aside className="box" aria-label="Source freshness review queue">
        <div className="top">
          <strong className="stitle">Source review queue</strong>
          <span className="meta">
            {story.reviewQueue.length} to review ({story.qChanged} changed · {story.qUnknown}{" "}
            unknown)
          </span>
        </div>
        {story.reviewQueue.length === 0 ? (
          <div className="meta">No changed or unknown sources in the current view.</div>
        ) : (
          story.reviewQueue.map((n) => {
            const fm = freshMeta(n.item.sourceChanged);
            return (
              <button
                key={n.item.id}
                type="button"
                className={`qrow${current?.item.id === n.item.id ? " on" : ""}`}
                onClick={() => selectId(n.item.id)}
              >
                <span className="row">
                  <span className={`pill ${fm.tone}`}>{fm.label}</span>
                  <span className="stitle">{n.item.title || "(Untitled memory)"}</span>
                </span>
                <span className="meta">
                  Source: {n.item.source || "Not recorded"} · Created {fmtDate(n.item.created)} ·
                  Updated {fmtDate(n.item.updated)}
                </span>
                <span className="meta">{n.item.sourceReason?.trim() || fm.note}</span>
              </button>
            );
          })
        )}
      </aside>
      <div className="meta">
        Keys: Left/Right step · Home/End · P or Space play/pause · Esc stop
      </div>
    </section>
  );
}
