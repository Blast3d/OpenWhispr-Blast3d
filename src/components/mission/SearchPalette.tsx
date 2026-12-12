import * as React from "react";

export type Hit = { kind: string; title: string; text: string; action?: () => void };

const CSS = `
.mcsp-root{position:fixed;inset:0;z-index:500;display:flex;align-items:flex-start;justify-content:center;padding:min(12vh,72px) 10px 16px;background:color-mix(in srgb,#000 42%,transparent);backdrop-filter:blur(8px)}
.mcsp{width:min(540px,100%);max-height:min(78vh,640px);display:flex;flex-direction:column;color:var(--mc-fg);font:inherit;background:var(--mc-card);border:1px solid var(--mc-line);border-radius:14px;box-shadow:0 24px 64px color-mix(in srgb,#000 28%,transparent);overflow:hidden}
.mcsp *{box-sizing:border-box}
.mcsp-q{width:100%;border:0;border-bottom:1px solid var(--mc-line);background:transparent;color:inherit;font:inherit;font-size:16px;padding:14px 16px;outline:none}
.mcsp-q:focus{box-shadow:inset 0 -2px 0 var(--mc-accent)}
.mcsp-q::placeholder{color:var(--mc-muted)}
.mcsp-filters{display:flex;flex-wrap:wrap;gap:6px;padding:10px 12px;border-bottom:1px solid var(--mc-line)}
.mcsp-filters button{appearance:none;border:1px solid var(--mc-line);background:transparent;color:var(--mc-muted);font:inherit;font-size:11px;letter-spacing:.06em;text-transform:uppercase;padding:5px 9px;border-radius:999px;cursor:pointer}
.mcsp-filters button[aria-pressed="true"]{color:var(--mc-fg);border-color:var(--mc-accent);background:color-mix(in srgb,var(--mc-accent) 16%,transparent)}
.mcsp-filters button:focus-visible{outline:2px solid var(--mc-accent);outline-offset:2px}
.mcsp-list{margin:0;padding:6px;list-style:none;overflow:auto;flex:1;min-height:0}
.mcsp-hit{display:grid;overflow-wrap:anywhere;grid-template-columns:auto minmax(0,1fr);gap:2px 12px;align-items:start;padding:9px 10px;border-radius:10px;cursor:pointer;border:1px solid transparent}
.mcsp-hit[aria-selected="true"]{background:color-mix(in srgb,var(--mc-accent) 12%,transparent);border-color:color-mix(in srgb,var(--mc-accent) 35%,var(--mc-line))}
.mcsp-kind{grid-row:1/3;align-self:center;min-width:52px;max-width:72px;font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:var(--mc-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mcsp-title{font-weight:600;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mcsp-text{grid-column:2;margin:0;font-size:12.5px;line-height:1.45;color:var(--mc-muted);overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.mcsp-hit[data-open="1"] .mcsp-text{-webkit-line-clamp:unset;white-space:pre-wrap;color:var(--mc-fg)}
.mcsp-mark{background:color-mix(in srgb,var(--mc-accent) 32%,transparent);color:inherit;border-radius:3px;padding:0 .08em}
.mcsp-msg{padding:28px 16px;text-align:center;color:var(--mc-muted);font-size:13px}
@media (max-width:320px){.mcsp-kind{min-width:40px;max-width:48px}.mcsp-hit{gap:2px 8px;padding:8px}}
`;

function escRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function glow(text: string, q: string): React.ReactNode {
  const terms = q.trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return text;
  const re = new RegExp(`(${terms.map(escRe).join("|")})`, "ig");
  const out: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(
      <mark key={k++} className="mcsp-mark">
        {m[0]}
      </mark>
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out.length ? out : text;
}

function clip(text: string, q: string, n = 160) {
  const t = q.trim().split(/\s+/).find(Boolean) ?? "";
  const i = t ? text.toLowerCase().indexOf(t.toLowerCase()) : 0;
  const start = Math.max(0, i > 0 ? i - 28 : 0);
  const body = text.slice(start, start + n);
  return `${start ? "…" : ""}${body}${start + n < text.length ? "…" : ""}`;
}

export default function SearchPalette({
  query,
  search,
  close,
}: {
  query: string;
  search: (term: string) => Promise<Hit[]>;
  close: () => void;
}) {
  const uid = React.useId();
  const rootRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const prevRef = React.useRef<HTMLElement | null>(null);
  const [term, setTerm] = React.useState(query);
  const [hits, setHits] = React.useState<Hit[]>([]);
  const [busy, setBusy] = React.useState(true);
  const [err, setErr] = React.useState<string | null>(null);
  const [filter, setFilter] = React.useState<string | null>(null);
  const [sel, setSel] = React.useState(0);
  const [open, setOpen] = React.useState(-1);

  const kinds = React.useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const h of hits)
      if (!seen.has(h.kind)) {
        seen.add(h.kind);
        list.push(h.kind);
      }
    return list;
  }, [hits]);

  const rows = React.useMemo(
    () => (filter ? hits.filter((h) => h.kind === filter) : hits),
    [hits, filter]
  );

  React.useEffect(() => {
    prevRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    inputRef.current?.focus();
    return () => {
      prevRef.current?.focus?.();
    };
  }, []);

  React.useEffect(() => {
    let live = true;
    setBusy(true);
    setErr(null);
    setHits([]);
    const timer = setTimeout(
      () =>
        search(term).then(
          (next) => {
            if (!live) return;
            setHits(Array.isArray(next) ? next : []);
            setBusy(false);
          },
          (e: unknown) => {
            if (!live) return;
            setHits([]);
            setErr(e instanceof Error && e.message ? e.message : "Search failed");
            setBusy(false);
          }
        ),
      term ? 260 : 0
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [term, search]);

  React.useEffect(() => {
    setSel(0);
    setOpen(-1);
  }, [term, filter, rows.length]);

  React.useEffect(() => {
    const node = rootRef.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`);
    node?.scrollIntoView({ block: "nearest" });
  }, [sel, rows]);

  const activate = (i: number) => {
    const hit = rows[i];
    if (busy || !hit) return;
    if (hit.action) {
      hit.action();
      close();
      return;
    }
    setOpen((cur) => (cur === i ? -1 : i));
  };

  const move = (d: number) => {
    if (!rows.length) return;
    setSel((i) => (i + d + rows.length) % rows.length);
  };

  const onRootKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(1);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
      return;
    }
    if (e.key === "Home" && rows.length) {
      e.preventDefault();
      setSel(0);
      return;
    }
    if (e.key === "End" && rows.length) {
      e.preventDefault();
      setSel(rows.length - 1);
      return;
    }
    if (e.key === "Enter" && e.target === inputRef.current) {
      e.preventDefault();
      activate(sel);
      return;
    }
    if (e.key !== "Tab" || !rootRef.current) return;
    const nodes = [
      ...rootRef.current.querySelectorAll<HTMLElement>(
        "input:not([disabled]),button:not([disabled])"
      ),
    ];
    if (!nodes.length) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const activeId = rows[sel] ? `${uid}-opt-${sel}` : undefined;

  return (
    <div
      className="mcsp-root"
      data-workspace-overlay="true"
      ref={rootRef}
      onKeyDown={onRootKey}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <style>{CSS}</style>
      <div
        className="mcsp"
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          dir="auto"
          ref={inputRef}
          id={`${uid}-q`}
          className="mcsp-q"
          value={term}
          aria-label="Search workspace"
          maxLength={200}
          placeholder="Search this workspace"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls={`${uid}-list`}
          aria-activedescendant={activeId}
          aria-autocomplete="list"
          aria-busy={busy}
          onChange={(e) => {
            setFilter(null);
            setTerm(e.target.value);
          }}
        />
        <div className="mcsp-filters" role="toolbar" aria-label="Filter by type">
          <button type="button" aria-pressed={filter === null} onClick={() => setFilter(null)}>
            All
          </button>
          {kinds.map((k) => (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>
              {k}
            </button>
          ))}
        </div>
        {err ? (
          <div className="mcsp-msg" role="alert">
            {err}
          </div>
        ) : null}
        {!err && !busy && rows.length === 0 ? (
          <div className="mcsp-msg" role="status">
            No matches
          </div>
        ) : null}
        {!err && busy && rows.length === 0 ? (
          <div className="mcsp-msg" role="status">
            Searching…
          </div>
        ) : null}
        {rows.length > 0 ? (
          <ul
            id={`${uid}-list`}
            className="mcsp-list"
            role="listbox"
            aria-label="Results"
            aria-busy={busy}
          >
            {rows.map((hit, i) => {
              const expanded = open === i && !hit.action;
              return (
                <li
                  key={`${hit.kind}:${hit.title}:${i}`}
                  id={`${uid}-opt-${i}`}
                  data-i={i}
                  data-open={expanded ? "1" : "0"}
                  className="mcsp-hit"
                  role="option"
                  aria-selected={i === sel}
                  tabIndex={-1}
                  onMouseEnter={() => setSel(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => activate(i)}
                >
                  <span className="mcsp-kind">{hit.kind}</span>
                  <span className="mcsp-title">{glow(hit.title, term)}</span>
                  <p className="mcsp-text">
                    {glow(expanded ? hit.text : clip(hit.text, term), term)}
                  </p>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
