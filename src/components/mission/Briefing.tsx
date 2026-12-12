import { useState } from "react";
import { date, persist, readLocal, type Snapshot } from "./model";
import { briefing, checkpointKey } from "./routineLogic";
export default function Briefing({
  data,
  play,
}: {
  data: Snapshot;
  play: (steps: string[]) => void;
}) {
  const key = checkpointKey(data.run?.id || "");
  const [seen, setSeen] = useState<number>(() => readLocal(key, 0));
  const [error, setError] = useState(false);
  const summary = briefing(data, seen);
  const changed = data.tasks.filter((t) => !seen || Date.parse(t.updated) > seen);
  return (
    <div className="mc-stack">
      <section className="mc-card mc-stack">
        <div className="mc-row">
          <h3>What did I miss?</h3>
          <span className="mc-tag">
            {seen ? "Since " + date(new Date(seen).toISOString()) : "Current run"}
          </span>
        </div>
        <p>{summary}</p>
        <div className="mc-tags">
          <button
            className="mc-btn"
            data-primary
            disabled={!data.run}
            onClick={() => play(["Read briefing"])}
          >
            Read aloud
          </button>
          <button
            className="mc-btn"
            disabled={!data.run}
            onClick={() => {
              const t = Date.now();
              if (persist(key, t)) setSeen(t);
              else setError(true);
            }}
          >
            Mark caught up
          </button>
          {seen > 0 && (
            <button
              className="mc-btn"
              onClick={() => {
                if (persist(key, 0)) setSeen(0);
                else setError(true);
              }}
            >
              Show entire run
            </button>
          )}
        </div>
        {error && <p role="alert">Could not store this position.</p>}
        <small>
          Say “command what did I miss” with Home or the control panel open. Your position changes
          when you mark it.
        </small>
      </section>
      <section className="mc-card mc-stack">
        <h3>Task updates · {changed.length}</h3>
        {changed.map((x) => (
          <div className="mc-line" key={x.id}>
            <div className="mc-row">
              <b>{x.title}</b>
              <span className="mc-tag">{x.status}</span>
            </div>
            <small>
              {x.worker} · {date(x.updated)}
            </small>
            <p>{x.progress}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
