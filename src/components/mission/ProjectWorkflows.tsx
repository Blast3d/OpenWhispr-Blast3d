import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Clock3,
  CornerUpRight,
  FilePenLine,
  Plus,
  Trash2,
} from "lucide-react";
import { date, type Section, type Snapshot } from "./model";
import { drafts } from "./ideas";
import {
  destinations,
  findWorkflow,
  loadWorkflows,
  preparePrompt,
  progress,
  recordOutcome,
  runEvidence,
  saveWorkflows,
  setPlan,
  starter,
  startOver,
  trackedGoals,
  validationError,
  type Step,
  type Workflow,
  type Workflows,
} from "./workflowLogic";
import type { Attempt } from "./workflowMetrics";
import "./workflows.css";

function elapsed(ms: number | null) {
  if (ms == null) return "Untimed";
  if (ms < 1000) return ms + " ms";
  if (ms < 60000) return (ms / 1000).toFixed(1) + " s";
  return Math.floor(ms / 60000) + " min " + Math.floor((ms % 60000) / 1000) + " s";
}

function Editor({
  initial,
  items,
  runGoal,
  choices,
  save,
  cancel,
  remove,
}: {
  initial: Workflow;
  items: Workflow[];
  runGoal: string;
  choices: string[];
  save: (w: Workflow) => void;
  cancel: () => void;
  remove: () => void;
}) {
  const [plan, set] = useState(initial);
  const original = items.find((w) => w.id === plan.id);
  const { steps } = plan;
  const error = validationError(items, plan);
  function change(i: number, patch: Partial<Step>) {
    set({ ...plan, steps: steps.map((s, n) => (n === i ? { ...s, ...patch } : s)) });
  }
  function move(i: number, offset: number) {
    const list = [...steps];
    list.splice(i + offset, 0, ...list.splice(i, 1));
    set({ ...plan, steps: list });
  }
  return (
    <section className="mc-card mc-stack">
      <div className="mc-row">
        <h3>{original ? "Edit workflow" : "New workflow"}</h3>
        <button className="mc-btn" onClick={cancel}>
          Cancel
        </button>
      </div>
      <label className="wf-field">
        Workflow name
        <input
          className="mc-field"
          aria-label="Workflow name"
          dir="auto"
          maxLength={52}
          value={plan.name}
          onChange={(e) => set({ ...plan, name: e.target.value })}
        />
      </label>
      <div className="wf-field">
        <div className="mc-row">
          <b>Project goal</b>
          {runGoal && runGoal !== plan.goal && (
            <button className="mc-link" onClick={() => set({ ...plan, goal: runGoal })}>
              Use current run goal
            </button>
          )}
        </div>
        {!!choices.length && (
          <select
            className="mc-field"
            aria-label="Copy a tracked goal"
            value=""
            onChange={(e) => {
              if (e.target.value) set({ ...plan, goal: e.target.value });
            }}
          >
            <option value="">Copy a tracked goal…</option>
            {choices.map((claim, i) => (
              <option key={i} value={claim}>
                {claim}
              </option>
            ))}
          </select>
        )}
        <textarea
          className="mc-field"
          aria-label="Project goal"
          dir="auto"
          rows={3}
          value={plan.goal}
          onChange={(e) => set({ ...plan, goal: e.target.value })}
        />
      </div>
      {steps.map((s, i) => (
        <div className="mc-line wf-field" key={s.id}>
          <div className="mc-row">
            <b>Step {i + 1}</b>
            <div className="mc-tags">
              <button
                className="mc-icon"
                aria-label={"Move step " + (i + 1) + " up"}
                disabled={!i}
                onClick={() => move(i, -1)}
              >
                <ArrowUp size={15} />
              </button>
              <button
                className="mc-icon"
                aria-label={"Move step " + (i + 1) + " down"}
                disabled={i === steps.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowDown size={15} />
              </button>
              <button
                className="mc-icon"
                aria-label={"Remove step " + (i + 1)}
                disabled={steps.length === 1}
                onClick={() => set({ ...plan, steps: steps.filter((x) => s !== x) })}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
          <div className="mc-tags">
            <input
              className="mc-field wf-grow"
              dir="auto"
              aria-label={"Step " + (i + 1)}
              value={s.title}
              placeholder="Describe the desired outcome"
              onChange={(e) => change(i, { title: e.target.value })}
            />
            <select
              className="mc-field"
              aria-label={"Destination " + (i + 1)}
              value={s.destination}
              onChange={(e) => change(i, { destination: e.target.value as Step["destination"] })}
            >
              {destinations.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </div>
        </div>
      ))}
      <div className="mc-tags">
        <button
          className="mc-btn"
          onClick={() =>
            set({
              ...plan,
              steps: [...steps, { id: crypto.randomUUID(), title: "", destination: "Overview" }],
            })
          }
        >
          <Plus size={14} />
          Add step
        </button>
        <button
          className="mc-btn"
          data-primary
          disabled={!!error}
          onClick={() => save(setPlan(plan, original))}
        >
          Save workflow
        </button>
        {original && items.length > 1 && (
          <button className="mc-link" onClick={remove}>
            Delete workflow
          </button>
        )}
      </div>
      {error ? (
        <small role="status">{error}</small>
      ) : (
        (plan.startedAt != null || plan.log.length > plan.passStart) && (
          <small>
            Changing steps or the goal starts a fresh pass. Recorded outcomes stay in the log.
          </small>
        )
      )}
    </section>
  );
}

type Props = {
  project: string;
  data: Snapshot;
  open: (section: Section) => void;
  prompt: (text: string) => void;
  command?: { name: string; seq: number };
};

export default function ProjectWorkflows(props: Props) {
  return <ProjectSession key={props.project} {...props} />;
}

function ProjectSession(props: Props) {
  const run = props.data.run;
  const runGoal = run?.objective?.trim() || run?.title?.trim() || "";
  const goal = runGoal || "Define and verify the next deliverable for " + props.project + ".";
  const [initial] = useState(() => loadWorkflows(props.project, goal));
  if (!initial)
    return (
      <p className="mc-warn" role="alert">
        Saved workflows could not be read. The original records are unchanged.
      </p>
    );
  return <WorkflowPanel {...props} initial={initial} runGoal={runGoal} goal={goal} />;
}

function WorkflowPanel({
  project,
  data,
  open,
  prompt,
  command,
  initial,
  runGoal,
  goal,
}: Props & {
  initial: Workflows & { raw: string | null };
  runGoal: string;
  goal: string;
}) {
  const [rows, setRows] = useState(initial);
  const [editor, edit] = useState<Workflow | null>(null);
  const [notice, notify] = useState("");
  const [note, setNote] = useState("");
  const [briefs] = useState(() => drafts(project));
  const [goals] = useState(() => trackedGoals(project));
  const w = rows.items.find((x) => x.id === rows.selected)!;
  const { metrics: m, step, latest } = progress(w);
  const evidence =
    runEvidence(data) +
    " · " +
    briefs.filter((b) => b.status === "Done").length +
    "/" +
    briefs.length +
    " reviewed Workshop tasks done · " +
    goals.summary;

  function commit(next: Workflows) {
    const result = saveWorkflows(project, next, rows.raw);
    if (result.error) {
      notify(result.error);
      return false;
    }
    setRows({ ...next, raw: result.raw });
    if (next.selected !== rows.selected) setNote("");
    notify("");
    return true;
  }
  function update(plan: Workflow) {
    const items = rows.items.some((x) => x.id === plan.id)
      ? rows.items.map((x) => (x.id === plan.id ? plan : x))
      : [...rows.items, plan];
    return commit({ selected: plan.id, items });
  }
  function launch(plan: Workflow, draft = false) {
    const current = progress(plan).step;
    if (!current) {
      if (update(plan)) notify("This workflow is complete. Start another pass to repeat it.");
      return;
    }
    const brief = drafts(project).find((b) => b.id === plan.briefId);
    const destination = draft ? "Prepare prompt" : current.destination;
    if (destination === "Prepare prompt" && plan.briefId && !brief) {
      if (update(plan))
        notify("That brief is no longer available. Choose another brief or clear it.");
      return;
    }
    if (!update({ ...plan, cursor: current.id, startedAt: plan.startedAt ?? Date.now() })) return;
    if (destination === "Prepare prompt")
      prompt(preparePrompt(project, plan, current, evidence, brief?.brief));
    else open(destination);
  }
  const handled = useRef<number | null>(null);
  const runNamed = useRef<(name: string) => void>(null);
  runNamed.current = (name) => {
    if (editor) return notify("Save or cancel your edits before running another workflow.");
    const match = findWorkflow(rows.items, name);
    if (!match)
      return notify("No unique matching workflow in this project. Check the name and try again.");
    launch(match);
  };
  useEffect(() => {
    if (!command || handled.current === command.seq) return;
    handled.current = command.seq;
    runNamed.current(command.name);
  }, [command]);

  function finish(outcome: Attempt["outcome"]) {
    if (step && update(recordOutcome(w, step, outcome, note, evidence, Date.now()))) setNote("");
  }
  const message = notice && (
    <p className="mc-warn" role="alert">
      {notice}
    </p>
  );
  if (editor)
    return (
      <>
        {message}
        <Editor
          initial={editor}
          items={rows.items}
          runGoal={runGoal}
          choices={goals.choices}
          save={(plan) => {
            if (update(plan)) {
              edit(null);
              setNote("");
            }
          }}
          cancel={() => {
            edit(null);
            notify("");
          }}
          remove={() => {
            if (!window.confirm("Delete “" + w.name + "” and its recorded outcomes?")) return;
            const items = rows.items.filter((x) => x !== w);
            if (commit({ selected: items[0].id, items })) edit(null);
          }}
        />
      </>
    );
  return (
    <div className="mc-stack wf">
      {message}
      <section className="mc-card mc-stack">
        <div className="mc-tags">
          <select
            className="mc-field wf-grow"
            aria-label="Workflow"
            value={w.id}
            onChange={(e) => commit({ ...rows, selected: e.target.value })}
          >
            {rows.items.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
          <button className="mc-btn" onClick={() => edit(w)}>
            Edit workflow
          </button>
          <button
            className="mc-btn"
            onClick={() => edit({ ...starter(goal), id: crypto.randomUUID(), name: "" })}
          >
            <Plus size={14} />
            New workflow
          </button>
        </div>
        <p>
          <span className="mc-tag">{project}</span> {w.goal}
        </p>
        <div className="wf-stats" data-testid="workflow-progress" aria-live="polite">
          <div>
            <b>
              {m.completedSteps}/{m.totalSteps}
            </b>
            <small>Steps done</small>
          </div>
          <div>
            <b>
              {m.blocked} · {m.skipped}
            </b>
            <small>Blocked · skipped</small>
          </div>
          <div>
            <b>{m.successRate == null ? "—" : Math.round(100 * m.successRate) + "%"}</b>
            <small>Success excl. skips</small>
          </div>
          <div>
            <b>{elapsed(m.elapsedMs)}</b>
            <small>
              {m.measured}/{m.attempts} attempts timed
            </small>
          </div>
        </div>
        <div className="mc-progress">
          <i style={{ width: (100 * m.completedSteps) / m.totalSteps + "%" }} />
        </div>
      </section>
      <div className="mc-duo">
        <section className="mc-card mc-stack wf-current" data-testid="workflow-current">
          {step ? (
            <>
              <div className="mc-row">
                <span className="mc-tag">
                  Step {w.steps.indexOf(step) + 1} of {w.steps.length}
                </span>
                {w.startedAt != null && (
                  <small className="mc-tags">
                    <Clock3 size={14} />
                    Started {date(new Date(w.startedAt).toISOString())}
                  </small>
                )}
              </div>
              <h3>{step.title}</h3>
              {(briefs.length > 0 || w.briefId) && (
                <label className="wf-field">
                  Workshop brief for prompt
                  <select
                    className="mc-field"
                    aria-label="Workshop brief"
                    value={w.briefId || ""}
                    onChange={(e) => update({ ...w, briefId: e.target.value })}
                  >
                    <option value="">No brief attached</option>
                    {w.briefId && !briefs.some((b) => b.id === w.briefId) && (
                      <option value={w.briefId}>Unavailable brief</option>
                    )}
                    {briefs.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.status} · {b.brief.split("\n")[0].slice(0, 100)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="mc-tags">
                <button
                  className="mc-btn"
                  data-primary
                  data-testid="workflow-action"
                  onClick={() => launch(w)}
                >
                  <CornerUpRight size={15} />
                  {step.destination === "Prepare prompt"
                    ? step.destination
                    : "Open " + step.destination}
                </button>
                {step.destination !== "Prepare prompt" && (
                  <button className="mc-btn" onClick={() => launch(w, true)}>
                    <FilePenLine size={14} />
                    Prepare prompt
                  </button>
                )}
              </div>
              <small>
                Opening a step or preparing a draft starts the timer. Return here to record the
                outcome. Drafts need your review.
              </small>
              <div className="mc-line mc-stack">
                <input
                  className="mc-field"
                  aria-label="Outcome note"
                  placeholder="Result, evidence or blocker (optional)"
                  dir="auto"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
                <div className="mc-tags">
                  <button className="mc-btn" onClick={() => finish("done")}>
                    <Check size={14} />
                    Done
                  </button>
                  <button className="mc-btn" onClick={() => finish("blocked")}>
                    Blocked
                  </button>
                  <button className="mc-btn" onClick={() => finish("skipped")}>
                    Skip
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <h3>All steps recorded as done</h3>
              <p>Check the outcome against the project goal before closing the work.</p>
              <div className="mc-tags">
                <button className="mc-btn" data-primary onClick={() => open("Goals")}>
                  Open Goals
                </button>
                <button className="mc-btn" onClick={() => update(startOver(w))}>
                  Start another pass
                </button>
              </div>
            </>
          )}
        </section>
        <section className="mc-card mc-stack">
          <h3>Plan</h3>
          {w.steps.map((s, i) => {
            const last = latest.get(s.id);
            return (
              <div className="wf-step" key={s.id} aria-current={s === step ? "step" : undefined}>
                <span>{last?.outcome === "done" ? <Check size={14} /> : i + 1}</span>
                <div>
                  <div>{s.title}</div>
                  <small>
                    {s.destination} · {last?.outcome || (s === step ? "current" : "pending")}
                  </small>
                </div>
                {s !== step && last?.outcome !== "done" && w.startedAt == null && (
                  <button
                    className="mc-link"
                    aria-label={"Select step " + (i + 1)}
                    onClick={() => {
                      if (update({ ...w, cursor: s.id })) setNote("");
                    }}
                  >
                    Select
                  </button>
                )}
              </div>
            );
          })}
          <small>Say “Clanker run workflow {w.name}” to open the current step.</small>
        </section>
      </div>
      <section className="mc-card mc-stack">
        <h3>Project evidence</h3>
        <p>{evidence}</p>
        {data.tasks.length > 0 && (
          <details>
            <summary>Run tasks · {data.tasks.length}</summary>
            {data.tasks.map((t) => (
              <p key={t.id}>
                <b>{t.status}</b> · {t.title} · {t.worker}
              </p>
            ))}
          </details>
        )}
        <details className="mc-line">
          <summary>Outcome log · {w.log.length}</summary>
          {!w.log.length && (
            <small>Record an outcome to save the project counts and elapsed time here.</small>
          )}
          {w.log
            .map((a, i) => (
              <div className="wf-entry" key={i}>
                <small>
                  {i < w.passStart && "Earlier pass · "}
                  {date(new Date(a.at).toISOString())} · {elapsed(a.elapsedMs)}
                </small>
                <p>
                  <b>{a.outcome}</b> · {a.title}
                </p>
                {a.note && <p>{a.note}</p>}
                <small>{a.evidence}</small>
              </div>
            ))
            .reverse()}
        </details>
      </section>
    </div>
  );
}
