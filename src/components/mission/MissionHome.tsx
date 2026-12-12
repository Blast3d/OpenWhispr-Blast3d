import React, { useState, useEffect } from "react";
import {
  RefreshCw,
  Gauge,
  Lightbulb,
  ListMusic,
  Radio,
  Network,
  ChartNoAxesCombined,
  Workflow,
} from "lucide-react";
import { date, views, type Section, type Snapshot } from "./model";
import type { Actions } from "./UniversalSearch";
import type { HandsFreeState } from "../../types/handsFree";
import type { useMission } from "./useMission";
import Overview from "./Overview";
import Routines from "./Routines";
import Briefing from "./Briefing";
import TeamAnalysis from "./TeamAnalysis";
import WorkshopPage from "./WorkshopPage";
import MemoryStory from "./MemoryStory";
import DependencyMap from "./DependencyMap";
import "./mission.css";

const icons = [Gauge, Lightbulb, ListMusic, Radio, Network, ChartNoAxesCombined, Workflow];

function MemoryPage({ data }: { data: Snapshot }) {
  const [reports, setReports] = useState<Snapshot["patterns"]>();
  const [state, setState] = useState("");
  const valid = React.useRef(true);
  useEffect(() => {
    valid.current = true;
    return () => {
      valid.current = false;
    };
  }, []);
  async function compare() {
    if (!data.run || state === "Checking…") return;
    setState("Checking…");
    try {
      const answer = await window.electronAPI.missionSnapshot({ run: data.run.id, patterns: true });
      if (!valid.current) return;
      if (!Array.isArray(answer.patterns)) throw Error();
      setReports(answer.patterns);
      setState(answer.patterns.length ? "" : "No recurring patterns found in the checked records.");
    } catch {
      if (valid.current) setState("Comparison unavailable. Check the Orchestrator installation.");
    }
  }
  return (
    <div className="mc-stack">
      <section className="mc-card mc-stack">
        <div className="mc-row">
          <h3>Recurring problems</h3>
          <button
            className="mc-btn"
            disabled={!data.run || state === "Checking…"}
            onClick={compare}
          >
            Compare locally
          </button>
        </div>
        <small>
          Check approved OpenWhispr and Orchestrator notes for repeated issues. This stays local and
          creates no links.
        </small>
        {state && <p role="status">{state}</p>}
        {reports?.map((r) => (
          <details key={r.topic} className="mc-line">
            <summary>
              {r.topic} · {r.count} matches
            </summary>
            <small>{r.projects.join(" · ")}</small>
            <p>{r.suggestion}</p>
            {r.examples.map((x) => (
              <div key={x}>{x}</div>
            ))}
          </details>
        ))}
      </section>
      <section className="mc-card">
        <MemoryStory memories={data.memories} />
      </section>
      <section className="mc-card">
        <TeamAnalysis history={data.history} mix={data.mix} impact />
        <small>
          Project history grouped by supplied memory. Task type, difficulty and model may also
          change the results. Revision links can include scope changes.
        </small>
      </section>
    </div>
  );
}

export default function MissionHome({
  mission,
  voice,
  actions,
  section,
  search,
  play,
  layout,
}: {
  mission: ReturnType<typeof useMission>;
  voice: HandsFreeState | null;
  actions: Actions;
  section: Section;
  search: () => void;
  play: (list: string[]) => void;
  layout: number;
}) {
  const { snapshot: data, select, run, error, stamp, refresh } = mission;
  const project = data.run?.project;
  const key = data.run?.id || "empty";
  return (
    <div className="mc">
      <div className="mc-top">
        <div>
          <h2>Mission Control</h2>
          <small title="Last successful read of local records">
            {stamp
              ? "Updated " + date(new Date(stamp).toISOString())
              : error
                ? "Offline"
                : "Reading local records…"}
          </small>
        </div>
        <div className="mc-tags" style={{ flex: "1 1 250px", justifyContent: "end" }}>
          <select
            className="mc-field mc-project"
            aria-label="Project run"
            value={run}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">Latest run{project ? " · " + project : ""}</option>
            {run && !data.runs.some((x) => x.id === run) && <option value={run}>{run}</option>}
            {data.runs.map((x) => (
              <option key={x.id} value={x.id}>
                {x.project} · {x.title} · {x.id.slice(-8)}
              </option>
            ))}
          </select>
          <button
            className="mc-icon"
            title="Refresh local records"
            aria-label="Refresh local records"
            onClick={refresh}
          >
            <RefreshCw size={15} />
          </button>
        </div>
      </div>
      <nav aria-label="Mission Control" className="mc-tabs">
        {views.map((name, i) => {
          const Icon = icons[i];
          return (
            <button
              key={name}
              aria-current={section === name ? "page" : undefined}
              onClick={() => actions.open(name)}
            >
              <Icon size={15} />
              {name}
            </button>
          );
        })}
      </nav>
      {error && (
        <p role="alert" className="mc-warn">
          {error}
          {stamp > 0 ? " Showing the last successful reading." : ""}
        </p>
      )}
      {!!data.warnings.length && (
        <details className="mc-warn">
          <summary>Some records are unavailable</summary>
          {data.warnings.map((x) => (
            <p key={x}>{x}</p>
          ))}
        </details>
      )}
      {section === "Overview" && (
        <Overview key={layout} data={data} voice={voice} actions={actions} search={search} />
      )}
      {section === "Workshop" &&
        (project || error || stamp ? (
          <WorkshopPage
            key={project || "local"}
            project={project || "local"}
            skills={() => actions.workspace("skills")}
          />
        ) : (
          <p>Loading project…</p>
        ))}
      {section === "Routines" && <Routines data={data} play={play} />}
      {section === "Briefing" && <Briefing key={key} data={data} play={play} />}
      {section === "Memory" && <MemoryPage key={key} data={data} />}
      {section === "Team" && (
        <section className="mc-card mc-stack">
          <p className="mc-muted">
            Simulate added work in the same units as the accepted weights. This preview leaves saved
            targets unchanged. Scorecards use the selected project's measured history.
          </p>
          <TeamAnalysis key={key} mix={data.mix} history={data.history} />
          <small>
            First-pass estimates use recorded revision links or explicit correction counts. Missing
            records remain unknown.
          </small>
        </section>
      )}
      {section === "Map" && (
        <section className="mc-card">
          <DependencyMap run={key} tasks={data.tasks} key={key} />
        </section>
      )}
    </div>
  );
}
