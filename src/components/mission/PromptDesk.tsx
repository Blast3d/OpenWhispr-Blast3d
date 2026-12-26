import { useEffect, useRef, useState } from "react";
import { getSettings } from "../../stores/settingsStore";
import { askChat, ideaChat, type IdeaChat } from "./ideas";
import { views, type MissionIntent, type PromptWindow, type Section, type Snapshot } from "./model";
import { normalize } from "./routineLogic";
import { runEvidence, trackedGoals } from "./workflowLogic";

type Destination = { view: Section; title: string } | PromptWindow;
type Review = {
  target: Destination;
  text: string;
  expires: number;
  enter: boolean;
  chat?: { recipient: IdeaChat["recipients"][number]; route: string };
};

const pages = views.filter((name) => name !== "Prompts");
const enterEnabled = () => getSettings().pressEnterAfterTargetPaste !== false;
const maxLength = 20000;

function readDraft(key: string) {
  try {
    return sessionStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

export default function PromptDesk({
  data,
  section,
  open,
  command,
  offline,
}: {
  data: Snapshot;
  section: Section;
  open: (page: Section) => void;
  command?: MissionIntent;
  offline: boolean;
}) {
  const run = data.run!;
  const key = "mc.prompt." + JSON.stringify([run.project, run.id]);
  const [draft, setDraft] = useState(() => readDraft(key));
  const [pin, setPin] = useState<Destination>();
  const [windows, setWindows] = useState<PromptWindow[]>();
  const [chat, setChat] = useState<IdeaChat>();
  const [model, setModel] = useState("");
  const [feedback, setFeedback] = useState("");
  const [answer, setAnswer] = useState("");
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const handled = useRef(0);
  const handleCommand = useRef<(intent: MissionIntent) => void>(null);
  const active = useRef(true);
  const external = useRef("");
  const desk = section === "Prompts";

  function release() {
    const id = external.current;
    external.current = "";
    if (id) void window.electronAPI.missionPin({ type: "clear", id }).catch(() => {});
  }

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      release();
    };
  }, []);
  useEffect(() => {
    if (!desk || offline) setReview(undefined);
  }, [desk, offline]);
  useEffect(() => {
    if (!review) return;
    const timer = window.setTimeout(
      () => {
        setReview(undefined);
        setFeedback("Review expired. Check the destination and prompt again.");
      },
      Math.max(0, review.expires - Date.now())
    );
    return () => clearTimeout(timer);
  }, [review]);

  function edit(text: string) {
    setReview(undefined);
    setDraft(text);
    setFeedback("");
    setAnswer("");
    try {
      if (text) sessionStorage.setItem(key, text);
      else sessionStorage.removeItem(key);
    } catch {
      setFeedback("Session storage unavailable. Keep this panel open to retain your draft.");
    }
  }

  async function perform(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFeedback("");
    setReview(undefined);
    try {
      await action();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Could not complete this request.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function addSummary() {
    const lines = [
      draft,
      run.project,
      run.objective,
      runEvidence(data),
      trackedGoals(run.project).summary,
    ];
    if (pin && "view" in pin && pin.view === "Map") {
      const titles = new Map(data.tasks.map((task) => [task.id, task.title]));
      for (const task of data.tasks.slice(0, 25)) {
        const deps = task.dependencies.map((id) => titles.get(id) || id);
        lines.push(
          task.title + " · " + task.status + (deps.length ? " · depends on " + deps.join(", ") : "")
        );
      }
      if (data.tasks.length > 25) lines.push("Showing the first 25 tasks.");
    }
    edit(lines.filter(Boolean).join("\n"));
  }

  function unpin() {
    release();
    setPin(undefined);
    setReview(undefined);
    setAnswer("");
    setChat(undefined);
    setModel("");
    setFeedback("");
  }

  async function attach(target: Destination) {
    unpin();
    if ("view" in target) {
      setPin(target);
      const config = await ideaChat();
      setChat(config);
      setModel(config.selectedId);
      return;
    }
    const result = await window.electronAPI.missionPin({ type: "bind", id: target.id });
    if (!result.pin || !result.success) throw Error(result.error || "Choose the window again.");
    external.current = result.pin.id;
    if (!active.current) return release();
    setPin(result.pin);
  }

  async function findWindows(name?: string) {
    if (name) {
      unpin();
      const page = pages.find((x) => normalize(x) === normalize(name));
      if (page) return attach({ view: page, title: page });
    }
    setWindows(undefined);
    const result = await window.electronAPI.missionPin({ type: "list" });
    if (!active.current) return;
    const rows = result.windows || [];
    setWindows(rows);
    if (!result.success) throw Error(result.error || "Editor windows unavailable.");
    if (name) {
      const matches = rows.filter((w) =>
        [w.title, w.project].some((x) => normalize(x) === normalize(name))
      );
      if (matches.length !== 1) throw Error("No unique match. Choose the destination below.");
      return attach(matches[0]);
    }
  }

  async function focus() {
    if (!pin) throw Error("Pin a destination first.");
    if ("view" in pin) return open(pin.view);
    const result = await window.electronAPI.missionPin({ type: "focus", id: pin.id });
    if (!result.success) {
      unpin();
      throw Error(result.error || "Choose the window again.");
    }
    setFeedback("Focused the pinned composer.");
  }

  function preview() {
    if (pending.current) return;
    if (!pin || !draft.trim() || draft.length > maxLength || offline)
      return setFeedback(
        "Select a current destination and enter a prompt of up to 20,000 characters."
      );
    const recipient = chat?.recipients.find((m) => m.id === model);
    const approval = {
      target: pin,
      text: draft,
      expires: Date.now() + 60000,
      enter: enterEnabled(),
    };
    if ("view" in pin) {
      if (!chat || !recipient) return setFeedback("Choose a Chat model first.");
      setReview({ ...approval, chat: { route: chat.route, recipient } });
    } else setReview(approval);
    setFeedback("");
  }

  async function send() {
    if (
      !pin ||
      !review ||
      review.target !== pin ||
      review.text !== draft ||
      offline ||
      Date.now() >= review.expires ||
      (!review.chat && review.enter !== enterEnabled())
    )
      throw Error("Review the current prompt and destination first.");
    const latest = await window.electronAPI.missionSnapshot({ run: run.id });
    if (
      !active.current ||
      latest.run?.id !== run.id ||
      latest.run?.project !== run.project ||
      Date.now() >= review.expires ||
      (!review.chat && review.enter !== enterEnabled())
    )
      throw Error("The review expired or the destination changed. Review your draft again.");
    if ("view" in pin) {
      if (!review.chat) throw Error("Choose a Chat model and review again.");
      const { recipient, route } = review.chat;
      const reply = await askChat(
        draft,
        recipient,
        route,
        "Answer the user's question in the Mission Control " +
          pin.view +
          " view. You have only the user's message. Do not assume access to project records or tools."
      );
      if (!active.current) return;
      setAnswer(reply);
      setFeedback("Reply from " + recipient.label);
      setDraft("");
      try {
        sessionStorage.removeItem(key);
      } catch {
        /* Session storage unavailable. */
      }
      open(pin.view);
      return;
    }
    const result = await window.electronAPI
      .missionPin({
        type: "send",
        id: pin.id,
        text: draft,
        pressEnterAfterTargetPaste: review.enter,
      })
      .catch(() => {
        unpin();
        throw Error("Input unconfirmed. Check the composer before trying again.");
      });
    if (!result.success || result.uncertain) {
      unpin();
      throw Error(result.error || "Check the composer before trying again.");
    }
    edit("");
    setFeedback(
      result.submitted
        ? "Pasted and pressed Enter."
        : "Pasted. Press Enter in the editor to submit."
    );
  }

  handleCommand.current = (command) => {
    if (pending.current) {
      setFeedback("A request is in progress. Repeat your command when it finishes.");
      return;
    }
    switch (command.type) {
      case "prepare":
      case "draft":
        if (command.name.trim()) edit([draft, command.name].filter(Boolean).join("\n\n"));
        break;
      case "pin":
        void perform(() => findWindows(command.name));
        break;
      case "focusPin":
        void perform(focus);
        break;
      case "reviewPin":
        preview();
        break;
      case "sendPin":
        void perform(send);
        break;
    }
  };
  useEffect(() => {
    if (!desk || !command || handled.current === command.seq) return;
    handled.current = command.seq;
    handleCommand.current?.(command);
  }, [desk, command]);

  if (!desk && !pin && !draft) return null;
  const heading = pin ? pin.title + ("mode" in pin ? " · " + pin.mode : "") : "Unpinned draft";
  const destination = pin && "view" in pin && section === pin.view;
  return (
    <section className="mc-card mc-stack mc-prompts" aria-label="Project prompt">
      <div className="mc-row">
        <h3>
          {run.project} · {heading}
        </h3>
        <div className="mc-tags">
          {!desk && (
            <button className="mc-btn" onClick={() => open("Prompts")}>
              Open draft
            </button>
          )}
          {pin && !destination && (
            <button disabled={busy} className="mc-btn" onClick={() => void perform(focus)}>
              Focus pin
            </button>
          )}
          {pin && (
            <button disabled={busy} className="mc-btn" onClick={unpin}>
              Unpin
            </button>
          )}
        </div>
      </div>
      {!desk && draft && (
        <p dir="auto" className="mc-prompt-text">
          {draft}
        </p>
      )}
      {desk && (
        <>
          <textarea
            dir="auto"
            rows={5}
            className="mc-field"
            aria-label="Prompt draft"
            value={draft}
            placeholder="Type here or say “Clanker draft prompt” followed by your message."
            disabled={busy}
            onChange={(e) => edit(e.target.value)}
          />
          <div className="mc-tags">
            <select
              aria-label="Mission Control destination"
              className="mc-field"
              disabled={busy}
              value={pin && "view" in pin ? pin.view : ""}
              onChange={(e) => {
                const view = pages.find((x) => x === e.target.value);
                if (view) void perform(() => attach({ view, title: view }));
              }}
            >
              <option disabled value="">
                Pin to a view…
              </option>
              {pages.map((page) => (
                <option key={page}>{page}</option>
              ))}
            </select>
            <button
              disabled={busy}
              className="mc-btn"
              onClick={() => void perform(() => findWindows())}
            >
              {windows ? "Refresh windows" : "Find editor windows"}
            </button>
            <button disabled={busy || offline} className="mc-btn" onClick={addSummary}>
              {pin && "view" in pin && pin.view === "Map"
                ? "Add run summary and dependencies"
                : "Add run summary"}
            </button>
            {draft && (
              <button className="mc-btn" disabled={busy} onClick={() => edit("")}>
                Clear draft
              </button>
            )}
          </div>
          {windows?.map((w) => (
            <button
              key={w.id}
              disabled={busy}
              className="mc-stat"
              onClick={() => void perform(() => attach(w))}
            >
              Pin {w.title} · {w.mode}
            </button>
          ))}
          {windows?.length === 0 && (
            <small>No distinct editor windows found for your current target.</small>
          )}
          {pin && "view" in pin && (
            <>
              <small>
                Ask Chat in {pin.view}. Only the draft and view name go to the selected model. Add
                any project details you want it to use.
              </small>
              {chat && (
                <select
                  aria-label="Prompt model"
                  className="mc-field"
                  disabled={busy}
                  value={model}
                  onChange={(e) => {
                    setModel(e.target.value);
                    setReview(undefined);
                  }}
                >
                  {chat.local && (
                    <option value="" disabled>
                      Choose an installed model…
                    </option>
                  )}
                  {chat.recipients.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              )}
            </>
          )}
          {draft.length > maxLength && (
            <p role="alert">Shorten your draft to 20,000 characters before sending.</p>
          )}
          {review ? (
            <div className="mc-stack mc-prompt-review" aria-label="Review pinned prompt">
              <strong>
                {heading} ·{" "}
                {review.chat?.recipient.label ||
                  (review.enter ? "Paste and press Enter" : "Paste only")}
              </strong>
              <p className="mc-prompt-text" dir="auto">
                {review.text}
              </p>
              <div className="mc-tags">
                <button
                  className="mc-btn"
                  data-primary
                  disabled={busy}
                  onClick={() => void perform(send)}
                >
                  Send pinned prompt
                </button>
                <button className="mc-btn" onClick={() => setReview(undefined)}>
                  Cancel
                </button>
                <small>Review expires after one minute.</small>
              </div>
            </div>
          ) : (
            <div className="mc-tags">
              <button
                className="mc-btn"
                data-primary
                onClick={preview}
                disabled={busy || offline || !pin || !draft.trim() || draft.length > maxLength}
              >
                Review pinned prompt
              </button>
              <small>Say “Clanker pin this prompt to the map” or name an editor project.</small>
            </div>
          )}
        </>
      )}
      {(feedback || busy) && <p role="status">{busy ? "Working…" : feedback}</p>}
      {answer && (destination || desk) && (
        <p className="mc-prompt-text" dir="auto">
          {answer}
        </p>
      )}
    </section>
  );
}
