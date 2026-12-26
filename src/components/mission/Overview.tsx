import {
  ArrowUpRight,
  ArrowRight,
  Mic,
  Activity,
  CheckCircle2,
  CircleDashed,
  Clock,
} from "lucide-react";
import type { HandsFreeState } from "../../types/handsFree";
import PanelGrid from "./PanelGrid";
import ActivityOrbit from "./ActivityOrbit";
import type { Actions } from "./UniversalSearch";
import { date, type Snapshot } from "./model";
import { issueSummary, taskIssues, taskRank } from "./taskStatus";
export default function Overview({
  data,
  voice,
  actions,
  search,
}: {
  data: Snapshot;
  voice: HandsFreeState | null;
  actions: Actions;
  search: () => void;
}) {
  const { run, tasks, brain } = data;
  const count = (status: string) => tasks.filter((t) => t.status === status).length;
  const attention = ["review", ...taskIssues];
  const ordered = [...tasks].sort((a, b) => taskRank(a.status) - taskRank(b.status));
  const issues = issueSummary(tasks);
  const pending = voice?.items.filter(
    (i) => i.responseType === "question" && i.status === "pending" && i.kind !== "orchestrator"
  ).length;
  const q = data.questions == null ? pending || "—" : data.questions + (pending || 0);
  const panels = [
    {
      id: "activity",
      title: "Live activity",
      width: 8,
      height: 348,
      node: <ActivityOrbit tasks={ordered} lead={run?.lead || "No lead"} />,
    },
    {
      id: "attention",
      title: "Needs your attention",
      width: 4,
      height: 348,
      node: (
        <div className="mc-inside">
          <h3>Needs your attention</h3>
          <button className="mc-stat" onClick={() => actions.view("hands-free")}>
            <span>Voice questions</span>
            <strong>{q}</strong>
          </button>
          <button className="mc-stat" onClick={() => actions.open("Run controls", "review")}>
            <span>Awaiting review</span>
            <strong>{count("review")}</strong>
          </button>
          <button className="mc-stat" onClick={() => actions.open("Map")}>
            <span style={{ flex: 1 }}>{issues || "No execution issues reported"}</span>
            <ArrowUpRight size={15} aria-label="View task map" />
          </button>
          <div className="mc-row mc-line">
            <span className="mc-tags">
              <Activity size={15} />
              {count("working")} working
            </span>
            <button className="mc-link" onClick={() => actions.workspace("tasks")}>
              Task inbox
            </button>
          </div>
          {ordered
            .filter((t) => attention.includes(t.status))
            .slice(0, 2)
            .map((t) => (
              <div
                key={t.id}
                style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
                title={t.title}
              >
                <b>{t.worker}</b> · {t.status} · {t.title}
              </div>
            ))}
          <button className="mc-btn" onClick={() => actions.open("Briefing")}>
            What did I miss? <ArrowRight size={14} />
          </button>
        </div>
      ),
    },
    {
      id: "project",
      title: "Current project",
      width: 8,
      height: 244,
      node: (
        <div className="mc-inside">
          <div className="mc-row">
            <h3>Current project</h3>
            <button className="mc-link" onClick={() => actions.open("Run controls")}>
              Conversation <ArrowUpRight style={{ display: "inline" }} size={13} />
            </button>
          </div>
          {run ? (
            <>
              <div className="mc-tags">
                <span className="mc-tag">{run.project}</span>
                <b>{run.lead}</b>
                <small>
                  {run.status} · {date(run.updated)}
                </small>
              </div>
              <p>{run.objective || run.title}</p>
              {run.completed.slice(-2).map((s, i) => (
                <div className="mc-tags" key={i}>
                  <CheckCircle2 size={15} color="var(--mc-accent)" />
                  <span style={{ flex: 1 }}>{s}</span>
                </div>
              ))}
              {run.next.map((s, i) => (
                <div className="mc-tags" key={i}>
                  <CircleDashed size={15} />
                  <span style={{ flex: 1 }}>{s}</span>
                </div>
              ))}
            </>
          ) : (
            <p className="mc-muted">Select a run to see completed work and next steps.</p>
          )}
        </div>
      ),
    },
    {
      id: "usage",
      title: "Provider allowance",
      width: 4,
      height: 244,
      node: (
        <div className="mc-inside">
          <div className="mc-row">
            <h3>Allowance left</h3>
            <button className="mc-link" onClick={() => actions.workspace("usage")}>
              Usage
            </button>
          </div>
          {data.usage.length === 0 && <small>No saved readings available</small>}
          {data.usage.map((x) => (
            <div key={x.name} title={date(x.asOf)}>
              <div className="mc-row">
                <span>{x.name}</span>
                <b>{x.remaining == null ? "Unknown" : Math.round(x.remaining) + "%"}</b>
              </div>
              {x.remaining != null && (
                <div className="mc-progress">
                  <i
                    style={{
                      width: Math.max(0, Math.min(x.remaining, 100)) + "%",
                      background: x.remaining <= 20 ? "#e5a043" : undefined,
                    }}
                  />
                </div>
              )}
            </div>
          ))}
          <small>Saved readings · hover for times</small>
        </div>
      ),
    },
    {
      id: "memory",
      title: "Brain",
      width: 8,
      height: 157,
      node: (
        <div className="mc-inside">
          <div className="mc-row">
            <h3>Brain</h3>
            <button className="mc-link" onClick={() => actions.open("Memory")}>
              Explore impact
            </button>
          </div>
          <div className="mc-tags">
            <b>{brain.total ?? "—"}</b> reviewed memories <b>{brain.helped ?? "—"}</b> rated helpful
          </div>
          <p className="mc-muted">
            Source changes to check · {data.memories.filter((x) => x.sourceChanged).length}
          </p>
          <button
            className="mc-link"
            style={{ justifySelf: "start" }}
            onClick={() => actions.workspace("brain")}
          >
            Open relationship map
          </button>
        </div>
      ),
    },
    {
      id: "shortcuts",
      title: "Quick actions",
      width: 4,
      height: 157,
      node: (
        <div className="mc-inside">
          <h3>Quick actions</h3>
          <button className="mc-btn" onClick={() => actions.open("Workshop")}>
            Open AI Workshop
          </button>
          <button className="mc-btn" onClick={() => actions.view("history")}>
            <Clock size={14} />
            Dictation history
          </button>
        </div>
      ),
    },
  ];
  return (
    <>
      <PanelGrid panels={panels} storageKey="mc.layouts.v1" />
      <button className="mc-footer" onClick={search}>
        <Mic size={16} />
        Search tasks, memories and conversations<kbd>Ctrl K</kbd>
      </button>
    </>
  );
}
