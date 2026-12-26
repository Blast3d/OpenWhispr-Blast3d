import * as React from "react";

type Row = {
  id: string;
  title: string;
  worker: string;
  model: string;
  category: string;
  status: string;
  created: string;
  elapsed: number | null;
  cost: number | null;
  recall: number | null;
  corrections: number | null;
  revisions?: number | null;
  accepted: boolean | null;
};

function isNum(n: number | null | undefined): n is number {
  return typeof n === "number" && Number.isFinite(n);
}
function pending(r: Row) {
  return /pend|queue|working|blocked|review|running|stale|timeout|in.?progress|^open$|^new$/i.test(
    String(r.status).trim()
  );
}
function failed(r: Row) {
  // Older snapshots labeled a reviewed rejection "failed" but still supplied the decision.
  return r.accepted == null && /^(failed|error)$/i.test(r.status);
}
function reviewed(r: Row) {
  return typeof r.accepted === "boolean" && !pending(r);
}
function avg(xs: Array<number | null | undefined>) {
  const v = xs.filter(isNum);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
function fmt(n: number | null | undefined, d = 1) {
  return isNum(n) ? n.toFixed(d) : "unknown";
}
function firstEligible(r: Row) {
  return reviewed(r) && (isNum(r.corrections) || isNum(r.revisions));
}
function firstPass(r: Row) {
  if (!firstEligible(r) || r.accepted !== true) return false;
  if (isNum(r.corrections) && r.corrections !== 0) return false;
  if (isNum(r.revisions) && r.revisions > 0) return false;
  return true;
}
function isRework(r: Row) {
  return (isNum(r.corrections) && r.corrections > 0) || (isNum(r.revisions) && r.revisions > 0);
}
function titleFails(rows: Row[]) {
  const m = new Map<string, number>();
  for (const r of rows) if (failed(r)) m.set(r.title, (m.get(r.title) || 0) + 1);
  return [...m.entries()].filter(([, n]) => n > 1);
}

function CohortCard({ label, rows }: { label: string; rows: Row[] }) {
  const t = avg(rows.filter((r) => !pending(r)).map((r) => r.elapsed));
  const rep = titleFails(rows);
  return (
    <article className="card">
      <strong>{label}</strong>
      <ul>
        <li>Count {rows.length}</li>
        <li>Execution failures {rows.filter(failed).length}</li>
        <li>Rejected in review {rows.filter((r) => reviewed(r) && !r.accepted).length}</li>
        <li>
          Recorded rework or revision {rows.filter(isRework).length} /{" "}
          {rows.filter((r) => isNum(r.corrections) || isNum(r.revisions)).length} known
        </li>
        <li>Avg completion {t == null ? "unknown" : `${fmt(t, 1)}s`}</li>
      </ul>
      {rep.length ? (
        <p>Repeated execution failures · {rep.map(([title, n]) => `${title} (${n})`).join(", ")}</p>
      ) : (
        <p className="muted">No repeated execution failures.</p>
      )}
    </article>
  );
}

const css = `.mc-ta{color:var(--mc-fg,#1a1a1a);background:var(--mc-card,#f6f6f4);border:1px solid var(--mc-line,#d4d4d0);border-radius:8px;padding:12px;font:13px/1.45 system-ui,sans-serif;min-width:0;max-width:100%}
.mc-ta *{box-sizing:border-box}
.mc-ta h2{margin:0;font-size:16px;flex:1 1 140px}
.mc-ta h3{margin:12px 0 6px;font-size:12px;letter-spacing:.02em;text-transform:uppercase;color:var(--mc-muted,#667)}
.mc-ta .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:8px}
.mc-ta label,.mc-ta .muted,.mc-ta .empty{color:var(--mc-muted,#667)}
.mc-ta select,.mc-ta input{background:var(--mc-card,#fff);color:var(--mc-fg,#1a1a1a);border:1px solid var(--mc-line,#d4d4d0);border-radius:4px;padding:6px 8px;width:100%;max-width:100%}
.mc-ta td input{min-width:72px;max-width:118px}
@container (max-width:610px){
.mc-ta table,.mc-ta tbody,.mc-ta tr,.mc-ta td{display:block}
.mc-ta thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.mc-ta tbody tr{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:10px 0;padding:10px;border:1px solid var(--mc-line);border-radius:10px}
.mc-ta tbody td{word-break:normal;border:none;padding:0;text-align:left;font-size:14px;font-variant-numeric:tabular-nums}
.mc-ta tbody td:first-child{grid-column:1/-1;font-weight:600}
.mc-ta td:before{display:block;font-size:11px;color:var(--mc-muted)}
.mc-ta td:nth-child(2):before{content:"Saved weight"}
.mc-ta td:nth-child(3):before{content:"Add weight"}
.mc-ta td:nth-child(4):before{content:"Projected"}
.mc-ta td:nth-child(5):before{content:"Target"}
.mc-ta td input{min-width:0;width:100%;padding:3px 5px}
}
.mc-ta .tw{overflow-x:auto;-webkit-overflow-scrolling:touch}
.mc-ta table{width:100%;border-collapse:collapse;font-size:12px}
.mc-ta th,.mc-ta td{border-bottom:1px solid var(--mc-line,#d4d4d0);padding:6px 4px;text-align:left;word-break:break-word}
.mc-ta .cards{display:grid;grid-template-columns:1fr;gap:8px}
@media (min-width:560px){.mc-ta .cards{grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}}
.mc-ta .card{border:1px solid var(--mc-line,#d4d4d0);border-radius:6px;padding:8px;min-width:0}
.mc-ta ul{margin:6px 0 0;padding:0 0 0 16px}
.mc-ta .warn{color:var(--mc-accent,#b45309);border:1px solid var(--mc-accent,#b45309);border-radius:6px;padding:8px;margin:8px 0}
.mc-ta p{margin:6px 0 0}
@media (prefers-color-scheme:dark){
.mc-ta{color:var(--mc-fg,#eee);background:var(--mc-card,#1c1c1c);border-color:var(--mc-line,#333)}
.mc-ta select,.mc-ta input{background:var(--mc-card,#1c1c1c);color:var(--mc-fg,#eee);border-color:var(--mc-line,#333)}
.mc-ta h3,.mc-ta label,.mc-ta .muted,.mc-ta .empty{color:var(--mc-muted,#9a9a9a)}
.mc-ta th,.mc-ta td,.mc-ta .card{border-color:var(--mc-line,#333)}
}`;

export default function TeamAnalysis({
  history,
  mix,
  impact = false,
}: {
  history: Array<Row>;
  mix: {
    targets: Record<string, number>;
    weights: Record<string, number>;
    tolerance: number;
    unverified?: number;
  };
  impact?: boolean;
}) {
  const [cat, setCat] = React.useState("");
  const [added, setAdded] = React.useState<Record<string, string>>({});
  const cats = React.useMemo(() => {
    const s = new Set<string>();
    for (const r of history) s.add(r.category);
    return [...s].sort();
  }, [history]);
  const filtered = React.useMemo(
    () => (cat === "" ? history : history.filter((r) => r.category === cat)),
    [history, cat]
  );
  const keys = Object.keys(mix.targets);
  const unverified = isNum(mix.unverified) ? mix.unverified : null;
  let total = 0;
  const eff: Record<string, number> = {};
  for (const k of keys) {
    const raw = added[k];
    const extra = raw === undefined || raw === "" ? 0 : Number(raw);
    const w = mix.weights[k];
    eff[k] = (isNum(w) ? w : 0) + (isNum(extra) ? Math.min(1000000, Math.max(0, extra)) : 0);
    total += eff[k];
  }
  if (unverified != null) total += unverified;
  const weightRows = keys.map((k) => {
    const target = mix.targets[k];
    const p = total > 0 ? (eff[k] / total) * 100 : null;
    const delta = p != null && isNum(target) ? p - target : null;
    return {
      k,
      saved: isNum(mix.weights[k]) ? mix.weights[k] : null,
      p,
      target: isNum(target) ? target : null,
      risk: delta != null && Math.abs(delta) > mix.tolerance,
    };
  });
  const riskKeys = weightRows.filter((r) => r.risk).map((r) => r.k);
  const models = React.useMemo(() => {
    const m = new Map<string, Row[]>();
    for (const r of filtered) {
      const k = r.model || "unknown";
      const a = m.get(k);
      if (a) a.push(r);
      else m.set(k, [r]);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [filtered]);

  return (
    <div className="mc-ta">
      <style>{css}</style>
      <div className="row">
        <h2>{impact ? "Memory impact" : "Team analysis"}</h2>
        <label>
          Category{" "}
          <select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">All</option>
            {cats.map((c) => (
              <option key={c} value={c}>
                {c || "(empty)"}
              </option>
            ))}
          </select>
        </label>
      </div>
      {impact ? (
        filtered.length === 0 ? (
          <p className="empty">No rows.</p>
        ) : (
          <div className="cards">
            <CohortCard
              label="With supplied memory"
              rows={filtered.filter((r) => isNum(r.recall) && r.recall > 0)}
            />
            <CohortCard
              label="Without supplied memory"
              rows={filtered.filter((r) => r.recall === 0)}
            />
            <CohortCard label="Memory unknown" rows={filtered.filter((r) => !isNum(r.recall))} />
          </div>
        )
      ) : (
        <>
          <h3>Contribution forecast</h3>
          {keys.length === 0 ? (
            <p className="empty">No provider families.</p>
          ) : (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Family</th>
                    <th>Saved</th>
                    <th>Added</th>
                    <th>Projected</th>
                    <th>Target</th>
                  </tr>
                </thead>
                <tbody>
                  {weightRows.map((r) => (
                    <tr key={r.k}>
                      <td>{r.k}</td>
                      <td>{r.saved == null ? "unknown" : fmt(r.saved, 2)}</td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          max={1000000}
                          step="any"
                          aria-label={`Added weight ${r.k}`}
                          value={added[r.k] ?? ""}
                          onChange={(e) => {
                            const v = e.target.value;
                            if (
                              v !== "" &&
                              (!Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > 1000000)
                            )
                              return;
                            setAdded((p) => ({ ...p, [r.k]: v }));
                          }}
                        />
                      </td>
                      <td>{r.p == null ? "unknown" : `${fmt(r.p, 2)}%`}</td>
                      <td>{r.target == null ? "unknown" : `${fmt(r.target, 1)}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted">
            Total {fmt(total > 0 ? total : keys.length ? total : null, 2)}
            {unverified == null ? "" : ` · unverified ${fmt(unverified, 2)} in total`}
            {" · "}tolerance {fmt(mix.tolerance, 2)}
          </p>
          {riskKeys.length ? (
            <p className="warn" role="status">
              Projected share falls outside the saved tolerance for {riskKeys.join(", ")}.
            </p>
          ) : null}
          <h3>Model scorecards</h3>
          {models.length === 0 ? (
            <p className="empty">No rows.</p>
          ) : (
            <div className="cards">
              {models.map(([name, rows]) => {
                const elig = rows.filter(firstEligible);
                const rev = rows.filter(reviewed);
                const acc = rev.filter((r) => r.accepted === true).length;
                const sec = avg(rows.map((r) => r.elapsed));
                const cost = avg(rows.map((r) => r.cost));
                const corr = avg(rows.map((r) => r.corrections));
                return (
                  <article className="card" key={name}>
                    <strong>{name}</strong>
                    <ul>
                      <li>Rows {rows.length}</li>
                      <li>Execution failures {rows.filter(failed).length}</li>
                      <li>Rejected in review {rev.length - acc}</li>
                      <li>Avg seconds {sec == null ? "unknown" : fmt(sec, 1)}</li>
                      <li>Avg reported USD {cost == null ? "unknown" : `${fmt(cost, 5)}`}</li>
                      <li>Avg corrections {corr == null ? "unknown" : fmt(corr, 2)}</li>
                      <li>
                        Acceptance{" "}
                        {rev.length
                          ? Math.round((100 * acc) / rev.length) +
                            "% (" +
                            acc +
                            "/" +
                            rev.length +
                            ")"
                          : "unknown"}
                      </li>
                      <li>
                        First-pass estimate{" "}
                        {elig.length
                          ? Math.round((100 * elig.filter(firstPass).length) / elig.length) +
                            "% (" +
                            elig.filter(firstPass).length +
                            "/" +
                            elig.length +
                            ")"
                          : "unknown"}
                      </li>
                    </ul>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
