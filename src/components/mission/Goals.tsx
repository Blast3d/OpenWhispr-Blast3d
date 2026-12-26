import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  CircleDashed,
  ClipboardList,
  Mic,
  Paperclip,
  Plus,
  Target,
  XCircle,
} from "lucide-react";
import { date, type Snapshot } from "./model";
import {
  LIMITS,
  addEvidence,
  checkDraft,
  claimFor,
  createGoal,
  currentClaim,
  evidenceCounts,
  goalStatus,
  goalsKey,
  loadGoals,
  requestCheck,
  resultSources,
  retractEvidence,
  reviseClaim,
  saveGoals,
  spokenUnprovenSummary,
  statusCounts,
  type Goal,
  type Outcome,
  type Result,
} from "./goalEvidence";
import "./goals.css";

type Props = {
  project: string;
  data: Snapshot;
  prompt: (text: string) => void;
  command?: { name: string; seq: number };
};

const statuses = {
  supported: { label: "Supported", icon: CheckCircle2 },
  failed: { label: "Check failed", icon: XCircle },
  requested: { label: "Check drafted", icon: ClipboardList },
  unproven: { label: "Needs proof", icon: CircleDashed },
};
const uid = () => globalThis.crypto.randomUUID();
const now = () => new Date().toISOString();

function read(key: string) {
  try {
    const raw = localStorage.getItem(key);
    const { goals, rejected } = loadGoals(raw);
    return { goals, raw, blocked: rejected.length > 0 };
  } catch {
    return { goals: [], raw: null, blocked: true };
  }
}

export default function Goals({ project, data, prompt, command }: Props) {
  const key = goalsKey(project);
  const [{ goals, raw, blocked }, setList] = useState(() => read(key));
  const [claim, setClaim] = useState("");
  const [unproven, setUnproven] = useState(false);
  const [error, setError] = useState("");
  const [speechError, setSpeechError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const handled = useRef<number | undefined>(undefined);
  const counts = statusCounts(goals);
  const remaining = counts.total - counts.supported;
  const sources = resultSources(project, data);
  const objective = data.run?.project === project ? data.run.objective?.trim() : "";
  const visible = unproven ? goals.filter((g) => goalStatus(g) !== "supported") : goals;

  useEffect(() => {
    if (!command || command.seq === handled.current) return;
    handled.current = command.seq;
    setSpeechError("");
    if (command.name.startsWith("add:")) {
      setClaim(command.name.slice(4).trim());
      input.current?.focus();
    } else if (command.name === "unproven") {
      setUnproven(true);
      const summary = blocked
        ? "Some saved goals could not be read."
        : spokenUnprovenSummary(goals);
      const unavailable = () => {
        if (handled.current === command.seq) setSpeechError("Speech unavailable. " + summary);
      };
      void window.electronAPI.missionCommand({ type: "speak", id: summary }).then((sent) => {
        if (!sent) unavailable();
      }, unavailable);
    }
  }, [command, goals, blocked]);

  function save(next: Goal[]) {
    if (blocked) return false;
    if (next.length > LIMITS.goals) {
      setError("Remove a goal before adding another.");
      return false;
    }
    try {
      const encoded = saveGoals(next);
      if (localStorage.getItem(key) !== raw) {
        setError("Saved goals changed elsewhere. Reopen Goals to review the latest changes.");
        return false;
      }
      if (encoded.length > LIMITS.storedChars) throw Error();
      localStorage.setItem(key, encoded);
      setList({ goals: next, raw: encoded, blocked: false });
      setError("");
      setSpeechError("");
      return true;
    } catch {
      setError("Could not save this change on your device. Your previous goals are unchanged.");
      return false;
    }
  }

  function apply(result: Result<Goal>) {
    if (result.ok === false) {
      setError(result.error);
      return false;
    }
    const goal = result.value;
    if (
      goals.some(
        (g) =>
          g.id !== goal.id &&
          currentClaim(g).text.toLowerCase() === currentClaim(goal).text.toLowerCase()
      )
    ) {
      setError("That goal is already on the list.");
      return false;
    }
    return save(
      goals.some((g) => g.id === goal.id)
        ? goals.map((g) => (g.id === goal.id ? goal : g))
        : [goal, ...goals]
    );
  }

  return (
    <div className="mc-stack mc-goals">
      <section className="mc-card mc-stack mc-goal-header">
        <div className="mc-row">
          <div className="mc-goal-title">
            <Target size={25} />
            <div>
              <h3>Project goals</h3>
              <small>{project} · Saved on this device</small>
            </div>
          </div>
          <strong role="status">
            {blocked
              ? "Incomplete records"
              : counts.total
                ? `${counts.supported} of ${counts.total} supported`
                : "No goals yet"}
          </strong>
        </div>
        {!blocked && counts.total > 0 && (
          <div className="mc-progress" aria-hidden="true">
            <i style={{ width: (counts.supported / counts.total) * 100 + "%" }} />
          </div>
        )}
        {blocked ? (
          <p className="mc-warn" role="alert">
            Some goals could not be read. Editing is off to protect the saved records.
          </p>
        ) : (
          <form
            className="mc-goal-add"
            onSubmit={(e) => {
              e.preventDefault();
              if (apply(createGoal(uid(), claim))) setClaim("");
            }}
          >
            <input
              ref={input}
              className="mc-field"
              aria-label="New goal"
              dir="auto"
              value={claim}
              placeholder="Setup takes under five minutes"
              onChange={(e) => setClaim(e.target.value)}
            />
            <button
              className="mc-btn"
              data-primary
              disabled={!claim.trim() || claim.trim().length > LIMITS.claim}
            >
              <Plus size={15} /> Add goal
            </button>
            {objective && (
              <button
                type="button"
                className="mc-btn"
                onClick={() => {
                  setClaim(objective);
                  input.current?.focus();
                }}
              >
                Use run objective
              </button>
            )}
            {claim.trim().length > LIMITS.claim && (
              <small>Shorten the goal to {LIMITS.claim} characters.</small>
            )}
          </form>
        )}
        <div className="mc-row">
          <div className="mc-tags" role="group" aria-label="Filter goals">
            <button className="mc-btn" aria-pressed={!unproven} onClick={() => setUnproven(false)}>
              All goals · {counts.total}
            </button>
            <button className="mc-btn" aria-pressed={unproven} onClick={() => setUnproven(true)}>
              Unproven · {remaining}
            </button>
          </div>
          <small className="mc-tags">
            <Mic size={14} /> “Clanker, show me unproven goals”
          </small>
        </div>
        {speechError && <p role="status">{speechError}</p>}
        {error && (
          <p className="mc-warn" role="alert">
            {error}
          </p>
        )}
      </section>
      {!blocked && !visible.length && (
        <section className="mc-card mc-stack">
          {goals.length ? (
            <>
              <h3>Every saved goal has a supporting result.</h3>
              <button
                className="mc-link"
                style={{ justifySelf: "start" }}
                onClick={() => setUnproven(false)}
              >
                Review all results
              </button>
            </>
          ) : (
            <>
              <h3>What should be true before sign-off?</h3>
              <p>
                Add a claim you can test. Attach a result from a run or your notes. Request a check
                to prepare a prompt for review.
              </p>
            </>
          )}
        </section>
      )}
      {visible.map((goal) => (
        <GoalCard
          key={goal.id}
          goal={goal}
          sources={sources}
          blocked={blocked}
          apply={apply}
          remove={() => save(goals.filter((g) => g.id !== goal.id))}
          request={() => {
            if (apply(requestCheck(goal, uid(), now()))) prompt(checkDraft(project, goal));
          }}
        />
      ))}
      {visible.length > 0 && (
        <small>
          The latest active result for each goal decides its status. Requesting another check opens
          a draft for review and leaves the goal unproven until a new result is attached.
        </small>
      )}
    </div>
  );
}

type CardProps = {
  goal: Goal;
  sources: string[];
  blocked: boolean;
  apply: (result: Result<Goal>) => boolean;
  remove: () => boolean;
  request: () => void;
};

function GoalCard({ goal, sources, blocked, apply, remove, request }: CardProps) {
  const [mode, setMode] = useState<"result" | "edit" | "remove" | null>(null);
  const [expanded, setExpanded] = useState(false);
  const claim = currentClaim(goal);
  const [wording, setWording] = useState(claim.text);
  const status = goalStatus(goal);
  const { icon: Icon, label } = statuses[status];
  const counts = evidenceCounts(goal);
  const retracted = new Map(goal.retractions.map((r) => [r.evidenceId, r.at]));
  const results = [...goal.evidence].reverse();
  const latest = results.find((e) => e.revision === claim.revision && !retracted.has(e.id));
  const recent = results.filter((e, i) => i < 2 || e === latest);
  const close = () => setMode(null);
  return (
    <article className="mc-card mc-stack mc-goal" data-status={status}>
      <div className="mc-row">
        <h3 dir="auto">{claim.text}</h3>
        <span className="mc-tag">
          <Icon size={14} />
          {label}
        </span>
      </div>
      <small>
        {counts.active ? `${counts.pass} passed · ${counts.fail} failed` : "No active results"}
        {counts.earlierWording > 0 && ` · ${counts.earlierWording} for earlier wording`}
        {status === "requested" && " · Awaiting a new result"}
      </small>
      {results.length > 0 && (
        <div className="mc-stack">
          {(expanded ? results : recent).map((result) => {
            const failed = result.outcome === "fail";
            const Mark = failed ? XCircle : CheckCircle2;
            const removed = retracted.get(result.id);
            const earlier = claim.revision !== result.revision;
            return (
              <div
                key={result.id}
                className="mc-line mc-goal-result"
                data-fail={failed || undefined}
                data-retracted={!!removed || undefined}
              >
                <Mark size={16} />
                <div>
                  <div className="mc-row">
                    <small>
                      <b>{failed ? "Fail" : "Pass"}</b> · {date(result.recordedAt)}
                      {removed && " · Retracted " + date(removed)}
                    </small>
                    {!removed && !blocked && !mode && (
                      <button
                        className="mc-link"
                        onClick={() => apply(retractEvidence(goal, result.id, now()))}
                      >
                        Retract
                      </button>
                    )}
                  </div>
                  {earlier && <small>Earlier goal · {claimFor(goal, result).text}</small>}
                  <p dir="auto">{result.description}</p>
                  <small dir="auto">{result.sourceRef}</small>
                </div>
              </div>
            );
          })}
          {results.length > recent.length && (
            <button
              className="mc-link"
              style={{ justifySelf: "start" }}
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? "Show recent results" : `Show all ${results.length} results`}
            </button>
          )}
        </div>
      )}
      {goal.requests.length > 0 && (
        <details>
          <summary>Check drafts · {goal.requests.length}</summary>
          {[...goal.requests].reverse().map((r) => (
            <p key={r.id}>
              <small>
                {date(r.requestedAt)} · {goal.claims[r.revision - 1].text}
              </small>
            </p>
          ))}
        </details>
      )}
      {!blocked && !mode && (
        <div className="mc-row">
          <div className="mc-tags">
            <button className="mc-btn" onClick={() => setMode("result")}>
              <Paperclip size={14} />
              Attach result
            </button>
            <button className="mc-btn" onClick={request} title="Open a draft for review">
              <ClipboardList size={14} />
              Request check
            </button>
          </div>
          <button
            className="mc-link"
            onClick={() => {
              setWording(claim.text);
              setMode("edit");
            }}
          >
            Edit goal
          </button>
        </div>
      )}
      {mode === "result" && (
        <ResultEditor goal={goal} apply={apply} sources={sources} close={close} />
      )}
      {mode === "edit" && (
        <form
          className="mc-stack mc-goal-editor"
          onSubmit={(e) => {
            e.preventDefault();
            if (apply(reviseClaim(goal, wording))) close();
          }}
        >
          <label>
            Goal wording
            <input
              className="mc-field"
              value={wording}
              maxLength={LIMITS.claim}
              onChange={(e) => setWording(e.target.value)}
            />
          </label>
          <small>
            Changing the wording keeps earlier results in the history. The revised goal needs new
            proof.
          </small>
          <div className="mc-tags">
            <button className="mc-btn" data-primary disabled={!wording.trim()}>
              Save goal
            </button>
            <button className="mc-btn" type="button" onClick={close}>
              Cancel
            </button>
            <button className="mc-link" type="button" onClick={() => setMode("remove")}>
              Remove goal
            </button>
          </div>
        </form>
      )}
      {mode === "remove" && (
        <div className="mc-tags">
          <b>Remove this goal and all its results from this device?</b>
          <button className="mc-btn" onClick={remove}>
            Confirm removal
          </button>
          <button className="mc-btn" onClick={close}>
            Cancel
          </button>
        </div>
      )}
    </article>
  );
}

function ResultEditor({
  goal,
  sources,
  apply,
  close,
}: Pick<CardProps, "goal" | "sources" | "apply"> & { close: () => void }) {
  const [ref, setRef] = useState("");
  const [manual, setManual] = useState("");
  const [description, setDescription] = useState("");
  const [outcome, setOutcome] = useState<Outcome>();
  const stale = ref && !sources.includes(ref);
  const sourceRef = ref || manual.trim();
  return (
    <form
      className="mc-stack mc-goal-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (
          !stale &&
          outcome &&
          apply(
            addEvidence(goal, {
              id: uid(),
              recordedAt: now(),
              description,
              sourceRef,
              outcome,
            })
          )
        )
          close();
      }}
    >
      <label>
        Result source
        <select
          className="mc-field"
          aria-label="Result source"
          value={ref}
          onChange={(e) => setRef(e.target.value)}
        >
          <option value="">My own notes or report</option>
          {stale && (
            <option disabled value={ref}>
              Source changed
            </option>
          )}
          {sources.map((source) => (
            <option key={source} value={source}>
              {source}
            </option>
          ))}
        </select>
      </label>
      {ref ? (
        <small>
          {stale ? "The selected source changed. Choose a source again." : ref}
          {!stale && (
            <>
              {" "}
              <br />
              This reference is saved as shown. Record what it demonstrates below.
            </>
          )}
        </small>
      ) : (
        <label>
          Source details
          <input
            className="mc-field"
            aria-label="Source details"
            placeholder="Trial log, file or reference"
            required
            maxLength={LIMITS.sourceRef}
            value={manual}
            onChange={(e) => setManual(e.target.value)}
          />
        </label>
      )}
      <label>
        What did you observe?
        <textarea
          className="mc-field"
          aria-label="Result description"
          required
          rows={3}
          dir="auto"
          placeholder="Record the measurement or finding"
          maxLength={LIMITS.description}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <div className="mc-row">
        <div className="mc-tags" role="group" aria-label="Result outcome">
          <button
            type="button"
            className="mc-btn"
            aria-pressed={outcome === "pass"}
            onClick={() => setOutcome("pass")}
          >
            <CheckCircle2 size={14} />
            Pass
          </button>
          <button
            type="button"
            className="mc-btn"
            data-fail
            aria-pressed={outcome === "fail"}
            onClick={() => setOutcome("fail")}
          >
            <XCircle size={14} />
            Fail
          </button>
        </div>
        <div className="mc-tags">
          <button
            className="mc-btn"
            data-primary
            disabled={!outcome || !sourceRef || !description.trim() || !!stale}
          >
            Save result
          </button>
          <button type="button" className="mc-btn" onClick={close}>
            Cancel
          </button>
        </div>
      </div>
    </form>
  );
}
