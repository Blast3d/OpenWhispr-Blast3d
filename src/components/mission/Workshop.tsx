import * as React from "react";
import { brainstorm, ideaChat, type IdeaChat } from "./ideas";
import { PICKS, WORKERS, readPoll, votersFor, type WorkshopPoll } from "./workshopVotes";

type Level = 1 | 2 | 3 | 4 | 5;
type Kind = "heading" | "text" | "button" | "field";
type Block = { id: string; kind: Kind; text: string };
type Idea = {
  id: string;
  author: string;
  title: string;
  proposal: string;
  source: "human" | "ai";
  impact: Level;
  effort: Level;
  risk: Level;
  riskNotes: string;
  voted: boolean;
  blocks: Block[];
};
type Brief = { ideaId: string; text: string; criteria: string; reviewed: boolean; sent: boolean };
type Form = { author: string; title: string; proposal: string };
type State = {
  ideas: Idea[];
  poll?: WorkshopPoll;
  selected: string | null;
  form: Form;
  topic: string;
  pendingAi: string | null;
  pendingAuthor?: string;
  brief: Brief | null;
};
type Props = {
  project: string;
  goal: (text: string) => void;
  prompt: (text: string) => void;
  handoff: (brief: string) => Promise<void>;
};

const KINDS: Kind[] = ["heading", "text", "button", "field"];
const EMPTY: State = {
  ideas: [],
  selected: null,
  form: { author: "", title: "", proposal: "" },
  topic: "",
  pendingAi: null,
  brief: null,
};
const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const lvl = (n: unknown): Level => {
  const v = Math.round(Number(n));
  return (v >= 1 && v <= 5 ? v : 3) as Level;
};
const str = (v: unknown, max = 20000) => (typeof v === "string" ? v.slice(0, max) : "");
const votes = (i: Idea, poll?: WorkshopPoll) => votersFor(poll, i.id).length + Number(i.voted);
const score = (i: Idea, poll?: WorkshopPoll) => i.impact * 2 - i.effort - i.risk + votes(i, poll);
const verdict = (points: number) =>
  points >= 4 ? "Strong candidate" : points >= 1 ? "Worth exploring" : "Needs rethinking";

function load(key: string): State {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return EMPTY;
    const d = JSON.parse(raw);
    const ideas: Idea[] = Array.isArray(d?.ideas)
      ? d.ideas
          .filter((i: any) => i && typeof i.id === "string")
          .map((i: any) => ({
            id: i.id,
            author: str(i.author, 200),
            title: str(i.title, 300),
            proposal: str(i.proposal),
            source: i.source === "ai" ? "ai" : "human",
            impact: lvl(i.impact),
            effort: lvl(i.effort),
            risk: lvl(i.risk),
            riskNotes: str(i.riskNotes),
            voted: i.voted === true,
            blocks: Array.isArray(i.blocks)
              ? i.blocks
                  .filter((b: any) => b && typeof b.id === "string")
                  .map((b: any) => ({
                    id: b.id,
                    kind: KINDS.includes(b.kind) ? b.kind : "text",
                    text: str(b.text, 2000),
                  }))
              : [],
          }))
      : [];
    const b = d?.brief;
    return {
      ideas,
      poll: readPoll(d?.poll, ideas),
      selected: ideas.some((i) => i.id === d?.selected) ? d.selected : null,
      form: {
        author: str(d?.form?.author, 200),
        title: str(d?.form?.title, 300),
        proposal: str(d?.form?.proposal),
      },
      pendingAuthor: str(d?.pendingAuthor, 250),
      topic: str(d?.topic, 2000),
      pendingAi: typeof d?.pendingAi === "string" ? str(d.pendingAi) : null,
      brief:
        b && typeof b.ideaId === "string"
          ? {
              ideaId: b.ideaId,
              text: str(b.text),
              criteria: str(b.criteria),
              reviewed: b.reviewed === true,
              sent: b.sent === true,
            }
          : null,
    };
  } catch {
    return EMPTY;
  }
}

function draftBrief(i: Idea): Brief {
  const risks = i.riskNotes.trim() ? `\nRisks: ${i.riskNotes.trim()}` : "";
  const mock = i.blocks.length
    ? `\n\nMockup:\n${i.blocks.map((b) => `- [${b.kind}] ${b.text}`).join("\n")}`
    : "";
  return {
    ideaId: i.id,
    text: `Task: ${i.title}\n\nProposal (by ${i.author}):\n${i.proposal}\n\nAssessment: impact ${i.impact}/5, effort ${i.effort}/5, risk ${i.risk}/5.${risks}${mock}`,
    criteria: "",
    reviewed: false,
    sent: false,
  };
}

function LevelSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Level;
  onChange: (v: Level) => void;
}) {
  return (
    <label className="iw-field">
      {label}
      <select value={value} onChange={(e) => onChange(lvl(e.target.value))}>
        {[1, 2, 3, 4, 5].map((n) => (
          <option key={n} value={n}>
            {n}
            {n === 1 ? " (low)" : n === 5 ? " (high)" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}

export default function Workshop({ project, goal, prompt: prepare, handoff }: Props) {
  const key = `idea-workshop:v1:${project}`;
  const id = React.useId();
  const [s, setS] = React.useState<State>(() => load(key));
  const [confirming, setConfirming] = React.useState(false);
  const [chat, setChat] = React.useState<IdeaChat>();
  const [setup, setSetup] = React.useState("Checking Chat settings…");
  const recipient = chat?.recipients.find((m) => m.id === chat.selectedId);
  const model = recipient?.label;
  const [aiStatus, setAiStatus] = React.useState<"idle" | "pending" | "error" | "stale">("idle");
  const [aiError, setAiError] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [sendError, setSendError] = React.useState("");
  const [saveFailed, setSaveFailed] = React.useState(false);
  const seq = React.useRef(0);
  const busyAsk = React.useRef(false);
  const busySend = React.useRef(false);
  const mounted = React.useRef(true);

  React.useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    ideaChat().then(
      (value) => {
        if (!cancelled) setChat(value);
      },
      (error) => {
        if (!cancelled)
          setSetup(
            error instanceof Error ? error.message : "Check Chat settings and reopen Workshop."
          );
      }
    );
    return () => {
      cancelled = true;
      mounted.current = false;
    };
  }, []);
  React.useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(s));
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  }, [key, s]);

  const sel = s.ideas.find((i) => i.id === s.selected) ?? null;
  const updIdea = (iid: string, ch: Partial<Idea>) =>
    setS((p) => ({ ...p, ideas: p.ideas.map((i) => (i.id === iid ? { ...i, ...ch } : i)) }));
  const setForm = (ch: Partial<Form>) => setS((p) => ({ ...p, form: { ...p.form, ...ch } }));
  const setBrief = (ch: Partial<Brief>) =>
    setS((p) =>
      p.brief && !p.brief.sent ? { ...p, brief: { ...p.brief, reviewed: false, ...ch } } : p
    );
  const move = (iid: string, d: number) =>
    setS((p) => {
      const a = [...p.ideas];
      const i = a.findIndex((x) => x.id === iid);
      const j = i + d;
      if (i < 0 || j < 0 || j >= a.length) return p;
      [a[i], a[j]] = [a[j], a[i]];
      return { ...p, ideas: a };
    });

  const prompt = `You are helping a team brainstorm for the project "${project}".\nPropose one new idea for: ${s.topic.trim()}\nExisting idea titles (avoid duplicates): ${s.ideas.map((i) => i.title).join("; ") || "none"}\nReply in plain text only. First line: a short title. Following lines: the proposal. No code or markup.`;

  const currentPrompt = React.useRef(prompt);
  currentPrompt.current = prompt;

  function addIdea(e: React.FormEvent) {
    e.preventDefault();
    setS((p) => {
      const f = p.form;
      if (!f.title.trim() || !f.proposal.trim()) return p; // also guards a second submit after the form was cleared
      const idea: Idea = {
        id: uid(),
        author: f.author.trim() || "Anonymous",
        title: f.title.trim(),
        proposal: f.proposal.trim(),
        source: "human",
        impact: 3,
        effort: 3,
        risk: 3,
        riskNotes: "",
        voted: false,
        blocks: [],
      };
      return {
        ...p,
        ideas: [...p.ideas, idea],
        selected: idea.id,
        form: { author: f.author, title: "", proposal: "" },
      };
    });
  }

  function changeTopic(topic: string) {
    if (aiStatus === "pending") {
      seq.current++;
      busyAsk.current = false;
      setAiStatus("stale");
    }
    setS((p) => ({ ...p, topic }));
  }

  async function approveAsk() {
    if (busyAsk.current || !s.topic.trim() || !chat || !recipient) return;
    busyAsk.current = true;
    const mine = ++seq.current;
    setConfirming(false);
    setAiStatus("pending");
    setAiError("");
    try {
      const out = await brainstorm(prompt, recipient, chat.route);
      if (!mounted.current || mine !== seq.current) return;
      if (prompt !== currentPrompt.current) {
        setAiStatus("stale");
        return;
      }
      const text = typeof out === "string" ? out.trim().slice(0, 20000) : "";
      if (!text) {
        setAiStatus("error");
        setAiError("The model returned an empty answer.");
        return;
      }
      setS((p) => ({ ...p, pendingAi: text, pendingAuthor: model }));
      setAiStatus("idle");
    } catch (err) {
      if (mounted.current && mine === seq.current) {
        setAiStatus("error");
        setAiError(err instanceof Error ? err.message : "Request failed.");
      }
    } finally {
      if (mine === seq.current) busyAsk.current = false;
    }
  }

  function acceptAi() {
    setS((p) => {
      if (!p.pendingAi) return p;
      const [first, ...rest] = p.pendingAi.split("\n");
      const idea: Idea = {
        id: uid(),
        author: "AI (" + (p.pendingAuthor || "model unreported") + ")",
        title: first.trim().slice(0, 300) || "Untitled AI idea",
        proposal: rest.join("\n").trim() || first.trim(),
        source: "ai",
        impact: 3,
        effort: 3,
        risk: 3,
        riskNotes: "",
        voted: false,
        blocks: [],
      };
      return { ...p, ideas: [...p.ideas, idea], selected: idea.id, pendingAi: null };
    });
  }

  function chooseWinner(i: Idea) {
    if (
      s.brief &&
      !s.brief.sent &&
      s.brief.ideaId !== i.id &&
      !window.confirm("Replace the current unsent brief draft?")
    )
      return;
    setS((p) => ({ ...p, brief: draftBrief(i) }));
    setSendError("");
  }

  function removeIdea(i: Idea) {
    if (!window.confirm(`Delete "${i.title}"?`)) return;
    setS((p) => {
      const ideas = p.ideas.filter((x) => x.id !== i.id);
      return {
        ...p,
        ideas,
        poll: readPoll(p.poll, ideas),
        selected: p.selected === i.id ? null : p.selected,
      };
    });
  }

  const criteria = (s.brief?.criteria ?? "")
    .split("\n")
    .map((c) => c.trim())
    .filter(Boolean);
  async function send() {
    const b = s.brief;
    if (!b || !b.reviewed || b.sent || !criteria.length || !b.text.trim() || busySend.current)
      return;
    busySend.current = true;
    setSending(true);
    setSendError("");
    try {
      await handoff(
        `${b.text.trim()}\n\nAcceptance criteria:\n${criteria.map((c) => `- ${c}`).join("\n")}`
      );
      if (mounted.current) setS((p) => (p.brief ? { ...p, brief: { ...p.brief, sent: true } } : p));
    } catch (err) {
      if (mounted.current) setSendError(err instanceof Error ? err.message : "Handoff failed.");
    } finally {
      busySend.current = false;
      if (mounted.current) setSending(false);
    }
  }

  const setBlocks = (f: (b: Block[]) => Block[]) =>
    sel && updIdea(sel.id, { blocks: f(sel.blocks) });

  return (
    <section className="iw" aria-label="Idea workshop">
      <style>{CSS}</style>
      <header className="iw-head">
        <h2>Idea workshop</h2>
        <span className="iw-muted">Project: {project}</span>
      </header>
      {saveFailed && (
        <p role="alert" className="iw-warn">
          Could not save to local storage. Changes may be lost on refresh.
        </p>
      )}
      <div className="iw-grid">
        <form className="iw-card" onSubmit={addIdea} aria-labelledby={`${id}-add`}>
          <h3 id={`${id}-add`}>Add an idea</h3>
          <label className="iw-field">
            Author
            <input
              dir="auto"
              value={s.form.author}
              maxLength={200}
              onChange={(e) => setForm({ author: e.target.value })}
              placeholder="Your name"
            />
          </label>
          <label className="iw-field">
            Title
            <input
              dir="auto"
              required
              value={s.form.title}
              maxLength={300}
              onChange={(e) => setForm({ title: e.target.value })}
            />
          </label>
          <label className="iw-field">
            Proposal
            <textarea
              dir="auto"
              required
              rows={3}
              value={s.form.proposal}
              onChange={(e) => setForm({ proposal: e.target.value })}
            />
          </label>
          <button
            type="submit"
            className="iw-primary"
            disabled={!s.form.title.trim() || !s.form.proposal.trim()}
          >
            Add idea
          </button>
        </form>

        <div className="iw-card">
          <h3>Ask AI for an idea</h3>
          {chat?.local ? (
            <label className="iw-field">
              Workshop model
              <select
                aria-label="Workshop model"
                value={recipient?.id ?? ""}
                disabled={aiStatus === "pending"}
                onChange={(e) => {
                  setChat({ ...chat, selectedId: e.target.value });
                  setConfirming(false);
                  setAiStatus("idle");
                }}
              >
                <option value="" disabled>
                  Choose an installed model
                </option>
                {chat.recipients.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
              <small className="iw-muted">Runs on this PC. Your Chat settings stay the same.</small>
            </label>
          ) : (
            <p role="status" className="iw-muted">
              {chat ? `Uses ${model}. To switch, change Chat settings and reopen Workshop.` : setup}
            </p>
          )}
          <label className="iw-field">
            What should the idea address?
            <textarea
              dir="auto"
              rows={2}
              value={s.topic}
              maxLength={2000}
              onChange={(e) => changeTopic(e.target.value)}
            />
          </label>
          {!confirming && (
            <button
              type="button"
              disabled={!recipient || !s.topic.trim() || aiStatus === "pending"}
              onClick={() => setConfirming(true)}
            >
              Review request…
            </button>
          )}
          {confirming && (
            <div className="iw-confirm" role="group" aria-label="Confirm AI request">
              <p>
                <strong>Recipient model:</strong> {model}
              </p>
              <p>
                {chat?.local ? "Runs on this PC." : "Your provider may charge for this request."}{" "}
                The request contains {prompt.length} characters plus a fixed brainstorming
                instruction.
              </p>
              <p>
                <strong>Review the text that will be shared</strong>
              </p>
              <pre className="iw-pre">{prompt}</pre>
              <div className="iw-row">
                <button type="button" className="iw-primary" onClick={approveAsk}>
                  Approve and send
                </button>
                <button type="button" onClick={() => setConfirming(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          <p aria-live="polite" className="iw-muted">
            {aiStatus === "pending" && "Waiting for the model…"}
            {aiStatus === "stale" && "The topic changed, so the pending answer will be discarded."}
          </p>
          {aiStatus === "error" && (
            <p role="alert" className="iw-warn">
              {aiError}
            </p>
          )}
          {s.pendingAi !== null && (
            <div className="iw-confirm">
              <p>
                <strong>AI answer</strong> · {s.pendingAuthor} · Add it to the list?
              </p>
              <p className="iw-pre">{s.pendingAi}</p>
              <div className="iw-row">
                <button type="button" className="iw-primary" onClick={acceptAi}>
                  Add as idea
                </button>
                <button type="button" onClick={() => setS((p) => ({ ...p, pendingAi: null }))}>
                  Discard
                </button>
              </div>
            </div>
          )}
        </div>

        <fieldset className="iw-card iw-list">
          <legend>Ideas ({s.ideas.length})</legend>
          {s.poll && (
            <div className="iw-ballots" aria-label="Worker votes">
              <strong>
                Worker votes · {Object.values(s.poll.workers).flat().length} of{" "}
                {WORKERS.length * PICKS}
              </strong>
              <span className="iw-muted">Two different ideas per worker</span>
              <div className="iw-row">
                {WORKERS.map((name) => (
                  <span key={name}>
                    {name} {s.poll?.workers[name]?.length ?? 0}/{PICKS}
                  </span>
                ))}
              </div>
            </div>
          )}
          {s.ideas.length > 1 && (
            <button
              type="button"
              onClick={() =>
                setS((p) => ({
                  ...p,
                  ideas: [...p.ideas].sort((a, b) => score(b, p.poll) - score(a, p.poll)),
                }))
              }
            >
              Sort by score
            </button>
          )}
          {s.ideas.length === 0 && (
            <p className="iw-muted">No ideas yet. Add one or ask the AI for a suggestion.</p>
          )}
          <ol>
            {s.ideas.map((i, n) => (
              <li key={i.id} className={i.id === s.selected ? "iw-item iw-on" : "iw-item"}>
                <label className="iw-pick">
                  <input
                    type="radio"
                    name={`${id}-sel`}
                    checked={i.id === s.selected}
                    onChange={() => setS((p) => ({ ...p, selected: i.id }))}
                  />
                  <span>
                    <strong>{i.title}</strong>
                    <br />
                    <span className="iw-muted">
                      {i.author} · {i.source === "ai" ? "AI" : "Human"} · score {score(i, s.poll)}
                    </span>
                    {s.poll && (
                      <span className="iw-voters">
                        {votes(i, s.poll)} {votes(i, s.poll) === 1 ? "vote" : "votes"}
                        {votes(i, s.poll) > 0 && " · "}
                        {[...(i.voted ? ["You"] : []), ...votersFor(s.poll, i.id)].join(", ")}
                      </span>
                    )}
                  </span>
                </label>
                <div className="iw-row">
                  <button
                    type="button"
                    aria-pressed={i.voted}
                    aria-label={`${i.voted ? "Remove my vote from" : "Vote for"} ${i.title}`}
                    onClick={() => updIdea(i.id, { voted: !i.voted })}
                  >
                    {i.voted ? "★ Voted" : "☆ Vote"}
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${i.title} up`}
                    disabled={n === 0}
                    onClick={() => move(i.id, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${i.title} down`}
                    disabled={n === s.ideas.length - 1}
                    onClick={() => move(i.id, 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${i.title}`}
                    onClick={() => removeIdea(i)}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ol>
        </fieldset>

        <div className="iw-card">
          {!sel ? (
            <p className="iw-muted">
              Select an idea to assess it, sketch a mockup and pick a winner.
            </p>
          ) : (
            <>
              <h3>{sel.title}</h3>
              <p className="iw-pre">{sel.proposal}</p>
              <div className="iw-row">
                <button type="button" onClick={() => goal(sel.title)}>Track as goal</button>
                <button type="button" onClick={() => prepare(sel.title + "\n\n" + sel.proposal)}>
                  Prepare prompt
                </button>
              </div>
              <div className="iw-levels">
                <LevelSelect
                  label="Impact"
                  value={sel.impact}
                  onChange={(v) => updIdea(sel.id, { impact: v })}
                />
                <LevelSelect
                  label="Effort"
                  value={sel.effort}
                  onChange={(v) => updIdea(sel.id, { effort: v })}
                />
                <LevelSelect
                  label="Risk"
                  value={sel.risk}
                  onChange={(v) => updIdea(sel.id, { risk: v })}
                />
              </div>
              <label className="iw-field">
                Risks and mitigations
                <textarea
                  dir="auto"
                  rows={2}
                  value={sel.riskNotes}
                  onChange={(e) => updIdea(sel.id, { riskNotes: e.target.value })}
                />
              </label>
              <p>
                <strong>Feasibility:</strong> {verdict(score(sel, s.poll))} (score{" "}
                {score(sel, s.poll)} = 2×impact − effort − risk + {votes(sel, s.poll)}{" "}
                {votes(sel, s.poll) === 1 ? "vote" : "votes"})
              </p>
              <h4>Mockup</h4>
              {sel.blocks.map((b, n) => (
                <div key={b.id} className="iw-row">
                  <select
                    aria-label={`Block ${n + 1} type`}
                    value={b.kind}
                    onChange={(e) =>
                      setBlocks((bs) =>
                        bs.map((x) => (x.id === b.id ? { ...x, kind: e.target.value as Kind } : x))
                      )
                    }
                  >
                    {KINDS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                  <input
                    dir="auto"
                    aria-label={`Block ${n + 1} text`}
                    className="iw-grow"
                    value={b.text}
                    maxLength={2000}
                    onChange={(e) =>
                      setBlocks((bs) =>
                        bs.map((x) => (x.id === b.id ? { ...x, text: e.target.value } : x))
                      )
                    }
                  />
                  <button
                    type="button"
                    aria-label={`Remove block ${n + 1}`}
                    onClick={() => setBlocks((bs) => bs.filter((x) => x.id !== b.id))}
                  >
                    ×
                  </button>
                </div>
              ))}
              <div className="iw-row">
                {KINDS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setBlocks((bs) => [...bs, { id: uid(), kind: k, text: "" }])}
                  >
                    + {k}
                  </button>
                ))}
              </div>
              <div className="iw-preview" aria-label="Mockup preview">
                {sel.blocks.length === 0 && (
                  <span className="iw-muted">Add blocks to see a live preview.</span>
                )}
                {sel.blocks.map((b) =>
                  b.kind === "heading" ? (
                    <strong key={b.id} className="iw-ph">
                      {b.text || "Heading"}
                    </strong>
                  ) : b.kind === "button" ? (
                    <span key={b.id} className="iw-pbtn">
                      {b.text || "Button"}
                    </span>
                  ) : b.kind === "field" ? (
                    <span key={b.id} className="iw-pfield">
                      {b.text || "Field label"}
                    </span>
                  ) : (
                    <p key={b.id}>{b.text || "Body text"}</p>
                  )
                )}
              </div>
              <button type="button" className="iw-primary" onClick={() => chooseWinner(sel)}>
                Choose as winner and draft brief
              </button>
            </>
          )}
        </div>

        {s.brief && (
          <div className="iw-card iw-wide">
            <h3>Task brief</h3>
            <label className="iw-field">
              Brief
              <textarea
                dir="auto"
                rows={8}
                value={s.brief.text}
                readOnly={s.brief.sent}
                onChange={(e) => setBrief({ text: e.target.value })}
              />
            </label>
            <label className="iw-field">
              Acceptance criteria (one per line)
              <textarea
                dir="auto"
                rows={4}
                value={s.brief.criteria}
                readOnly={s.brief.sent}
                onChange={(e) => setBrief({ criteria: e.target.value })}
              />
            </label>
            <p className="iw-muted">
              This creates a local task draft for review. You choose when to assign it.
            </p>
            <label className="iw-pick">
              <input
                type="checkbox"
                checked={s.brief.reviewed}
                disabled={s.brief.sent || !criteria.length}
                onChange={(e) =>
                  setS((p) =>
                    p.brief ? { ...p, brief: { ...p.brief, reviewed: e.target.checked } } : p
                  )
                }
              />{" "}
              I reviewed this brief and its acceptance criteria
            </label>
            {!criteria.length && (
              <p className="iw-muted">Add at least one acceptance criterion before review.</p>
            )}
            <div className="iw-row">
              <button
                type="button"
                className="iw-primary"
                disabled={!s.brief.reviewed || s.brief.sent || sending || !criteria.length}
                onClick={send}
              >
                {sending ? "Sending…" : "Create task draft"}
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => {
                  if (s.brief?.sent || window.confirm("Discard this brief draft?"))
                    setS((p) => ({ ...p, brief: null }));
                }}
              >
                {s.brief.sent ? "Close brief" : "Discard brief"}
              </button>
            </div>
            <p aria-live="polite">{s.brief.sent && "Task draft created."}</p>
            {sendError && (
              <p role="alert" className="iw-warn">
                {sendError}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

const CSS = `
.iw{container-type:inline-size;font:inherit;color:var(--mc-fg,inherit);min-width:0}
.iw *{box-sizing:border-box}
.iw h2,.iw h3,.iw h4{margin:0 0 8px;font-size:1.05em}
.iw-head{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline;justify-content:space-between;margin-bottom:10px}
.iw-grid{display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}
@container (min-width:720px){.iw-grid{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.iw-wide{grid-column:1/-1}}
.iw-card{background:var(--mc-card,transparent);border:1px solid var(--mc-line,#8884);border-radius:10px;padding:12px;min-width:0;margin:0;display:flex;flex-direction:column;gap:8px}
.iw-card legend{font-weight:600;padding:0 4px}
.iw-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.iw input,.iw textarea,.iw select,.iw button{font:inherit;color:inherit;background:transparent;border:1px solid var(--mc-line,#8884);border-radius:6px;padding:6px 8px;min-width:0;max-width:100%}
.iw textarea{resize:vertical;width:100%}
.iw-field input{width:100%}
.iw button{cursor:pointer}
.iw button:disabled{opacity:.5;cursor:not-allowed}
.iw :focus-visible{outline:2px solid var(--mc-accent,currentColor);outline-offset:2px}
.iw-primary{background:var(--mc-accent,currentColor)!important;color:var(--mc-card,#fff)!important;border-color:var(--mc-accent,currentColor)!important}
.iw-row{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.iw-grow{flex:1 1 120px}
.iw-muted{color:var(--mc-muted,inherit);font-size:.9em}
.iw-warn{color:var(--mc-accent,inherit);font-weight:600}
.iw-ballots{display:grid;gap:4px;overflow-wrap:anywhere}
.iw-ballots .iw-row,.iw-voters{font-size:.88em}
.iw-voters{display:block;margin-top:4px;overflow-wrap:anywhere}
.iw-pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:0;font:inherit}
.iw-confirm{border:1px dashed var(--mc-accent,#8888);border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:6px}
.iw-confirm p{margin:0}
.iw-list ol{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.iw-item{border:1px solid var(--mc-line,#8884);border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:6px}
.iw-on{border-color:var(--mc-accent,currentColor)}
.iw-pick{display:flex;gap:8px;align-items:flex-start;overflow-wrap:anywhere}
.iw-levels{display:grid;grid-template-columns:repeat(auto-fit,minmax(80px,1fr));gap:6px}
.iw-preview{border:1px solid var(--mc-line,#8884);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px;overflow-wrap:anywhere}
.iw-preview p{margin:0}
.iw-pbtn{align-self:flex-start;border-radius:6px;padding:4px 12px;background:var(--mc-accent,#8886);color:var(--mc-card,#fff)}
.iw-pfield{border:1px solid var(--mc-line,#8884);border-radius:6px;padding:6px 8px;color:var(--mc-muted,inherit)}
`;
