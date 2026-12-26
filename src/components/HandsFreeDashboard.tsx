import React, { useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "./ui/button";
import OrchestratorVoiceStatus from "./OrchestratorVoiceStatus";
import { useSettingsStore } from "../stores/settingsStore";
import { getPlatform } from "../utils/platform";
import type {
  ApprovedContact,
  ContactDocument,
  HandsFreeAction,
  HandsFreeState,
} from "../types/handsFree";

const duration = (value?: number) => (value === undefined ? "—" : `${(value / 1000).toFixed(2)} s`);
const fieldClass = "ow-input mt-1.5 min-w-0 w-full px-2";
const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "The operation failed. Please retry.";
const countdown = (ms: number) => {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

export function HandsFreeStatusStrip({ state }: { state: HandsFreeState | null }) {
  if (!state) return null;
  const reading = state.items.some((item) => item.status === "reading");
  const stage = reading
    ? "Reading"
    : state.pipeline.stage[0].toUpperCase() + state.pipeline.stage.slice(1);
  const showLast =
    state.pipeline.stage === "listening" || !Object.keys(state.pipeline.timings).length;
  const timings = showLast ? state.pipeline.lastTimings || {} : state.pipeline.timings;
  return (
    <div
      className="ow-voice-status flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
      aria-label="Hands-free status"
    >
      <span role="status" className="ow-stage font-medium">
        {stage}
      </span>
      <div className="min-w-0 flex-1 wrap-anywhere">
        <span
          title={`Mode: ${state.target.mode || "default"}; apps: ${state.target.exes || "none"}`}
        >
          <span className="text-muted-foreground">Send target: </span>
          {state.target.spoken}
          {state.target.kind === "discord" && state.target.contactAlias && (
            <span> · @{state.target.contactAlias}</span>
          )}
        </span>
      </div>
      {Object.keys(timings).length > 0 && (
        <details className="ow-timings text-muted-foreground">
          <summary>{showLast ? "Last result" : "Processing times"}</summary>
          <div className="flex flex-wrap gap-x-4 gap-y-1 py-1 tabular-nums">
            <span>Transcription {duration(timings.transcription)}</span>
            <span>Cleanup {duration(timings.cleanup)}</span>
            <span>Paste/send {duration(timings.send)}</span>
          </div>
          <p>Times start after capture. Paste/send timing does not confirm delivery.</p>
        </details>
      )}
      {state.target.kind === "orchestrator" && state.target.orchestrator && (
        <div className="w-full">
          <OrchestratorVoiceStatus status={state.target.orchestrator} />
        </div>
      )}
      {state.pipeline.stage === "listening" && state.pipeline.captureBudget && (
        <p role="status" className="w-full">
          Capture safety budget: {countdown(state.pipeline.captureBudget.remainingMs)} remaining ·{" "}
          {(state.pipeline.captureBudget.remainingBytes / 1024 / 1024).toFixed(1)} MiB remaining
        </p>
      )}
    </div>
  );
}

export function ApprovedContactEditor() {
  const [document, setDocument] = useState<ContactDocument | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let disposed = false;
    void window.electronAPI
      .readApprovedContacts?.()
      .then((result) => {
        if (!disposed) setDocument(result);
      })
      .catch((err) => {
        if (!disposed) setError(errorMessage(err));
      });
    return () => {
      disposed = true;
    };
  }, []);
  const update = (contacts: ApprovedContact[]) => {
    // Row indices change when contacts are added or removed. Never carry a
    // revealed field over to the contact that takes its place.
    if (contacts.length !== document?.contacts.length) setRevealedIds(new Set());
    setDocument((current) => current && { ...current, contacts });
    setDirty(true);
    setNotice("");
  };
  const updateContact = (index: number, patch: Partial<ApprovedContact>) => {
    if (document)
      update(
        document.contacts.map((contact, i) => (i === index ? { ...contact, ...patch } : contact))
      );
  };
  const save = async () => {
    if (!document) return;
    setRevealedIds(new Set());
    setBusy(true);
    setError("");
    try {
      const result = await window.electronAPI.saveApprovedContacts?.(document);
      if (!result) throw new Error("Contact editor is unavailable. Restart OpenWhispr.");
      setDocument(result);
      setDirty(false);
      setNotice(result.backupPath ? `Saved. Backup: ${result.backupPath}` : "Saved.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const reload = async () => {
    if (dirty && !window.confirm("Discard unsaved contact changes and reload from disk?")) return;
    setRevealedIds(new Set());
    setBusy(true);
    setError("");
    try {
      const result = await window.electronAPI.readApprovedContacts?.();
      if (result) {
        setDocument(result);
        setDirty(false);
        setNotice("");
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="ow-contacts ow-card space-y-3">
      <summary className="text-sm font-semibold">
        Approved contacts{document ? " (" + document.contacts.length + ")" : ""}
        {dirty && <span className="ms-2 text-xs text-muted-foreground">Unsaved changes</span>}
        {error && <span className="ms-2 text-xs text-destructive">Review needed</span>}
      </summary>
      <p className="text-xs text-muted-foreground">
        Spoken aliases open the same approved identity. Readback still requires Discord readback to
        be enabled globally and this contact to be selected.
      </p>
      {document && (
        <details className="text-xs text-muted-foreground wrap-anywhere">
          <summary>Private file location</summary>
          {document.filePath}
        </details>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-xs break-all">
          {notice}
        </p>
      )}
      <fieldset disabled={busy} className="space-y-3">
        {document?.contacts.map((contact, index) => (
          <div key={index} className="rounded-lg border border-border p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-xs">
                Primary spoken alias
                <input
                  dir="auto"
                  aria-label={`Primary alias ${index + 1}`}
                  className={fieldClass}
                  value={contact.alias}
                  maxLength={32}
                  onChange={(event) => updateContact(index, { alias: event.target.value })}
                />
              </label>
              <label className="text-xs">
                Extra aliases (comma-separated)
                <input
                  dir="auto"
                  aria-label={`Extra aliases ${index + 1}`}
                  className={fieldClass}
                  value={(contact.aliases || []).join(",")}
                  onChange={(event) =>
                    updateContact(index, {
                      aliases: event.target.value ? event.target.value.split(",") : [],
                    })
                  }
                />
              </label>
              {(
                [
                  ["userId", "Discord user ID"],
                  ["displayName", "Display name"],
                  ["handle", "Account handle (optional)"],
                  ["channelId", "DM channel ID (optional)"],
                ] as const
              ).map(([key, label]) => {
                const isId = key.endsWith("Id");
                const inputId = `approved-contact-${index}-${key}`;
                const revealed = revealedIds.has(inputId);
                const visibilityLabel = `${revealed ? "Hide" : "Show"} ${label} ${index + 1}`;
                return (
                  <div key={key} className="text-xs">
                    <label htmlFor={inputId}>{label}</label>
                    <div className="relative">
                      <input
                        dir={isId ? "ltr" : "auto"}
                        id={inputId}
                        aria-label={`${label} ${index + 1}`}
                        type={isId && !revealed ? "password" : "text"}
                        autoComplete={isId ? "off" : undefined}
                        className={`${fieldClass}${isId ? " pr-10" : ""}`}
                        value={contact.discord?.[key] || ""}
                        maxLength={isId ? 20 : 100}
                        onChange={(event) =>
                          updateContact(index, {
                            discord: { userId: "", ...contact.discord, [key]: event.target.value },
                          })
                        }
                      />
                      {isId && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="absolute right-1 bottom-1 h-6 w-8 text-muted-foreground"
                          aria-label={visibilityLabel}
                          title={visibilityLabel}
                          aria-controls={inputId}
                          aria-pressed={revealed}
                          onClick={() =>
                            setRevealedIds((current) => {
                              const next = new Set(current);
                              if (next.has(inputId)) next.delete(inputId);
                              else next.add(inputId);
                              return next;
                            })
                          }
                        >
                          {revealed ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex items-center justify-between gap-3">
              <label className="text-xs flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={contact.readbackEnabled !== false}
                  onChange={(event) =>
                    updateContact(index, { readbackEnabled: event.target.checked })
                  }
                />
                Read this contact’s incoming messages
              </label>
              <Button
                size="sm"
                variant="outline-flat"
                onClick={() => {
                  if (
                    window.confirm(
                      `Remove ${contact.alias || "this contact"} from approved contacts? Save to apply.`
                    )
                  )
                    update(document.contacts.filter((_, i) => i !== index));
                }}
              >
                Remove
              </Button>
            </div>
          </div>
        ))}
        {document && (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              update([
                ...document.contacts,
                {
                  alias: "",
                  aliases: [],
                  discord: { userId: "", displayName: "" },
                  readbackEnabled: true,
                },
              ])
            }
          >
            Add contact
          </Button>
        )}
        <p className="text-xs text-muted-foreground">
          Use single-word aliases, such as “preacher” or “preach”. IDs are Discord’s 17–20 digit
          numeric IDs, not display names.
        </p>
        <div className="flex flex-wrap gap-2 items-center">
          <Button size="sm" disabled={!document || !dirty || busy} onClick={() => void save()}>
            Save contacts
          </Button>
          <Button size="sm" variant="outline-flat" onClick={() => void reload()}>
            Reload
          </Button>
          {dirty && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
        </div>
      </fieldset>
    </details>
  );
}

export default function HandsFreeDashboard({
  state,
  onAction,
  onOpenSettings,
}: {
  state: HandsFreeState | null;
  onAction: (action: HandsFreeAction) => Promise<void>;
  onOpenSettings: () => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const commands = useSettingsStore((settings) => settings.handsFreeSpokenCommands);
  const audioProfile = useSettingsStore((settings) => settings.audioProfile);
  const setAudioProfile = useSettingsStore((settings) => settings.setAudioProfile);
  const away = audioProfile === "away";
  const feedback = useSettingsStore((settings) => settings.spokenFeedbackEnabled);
  const agents = useSettingsStore((settings) => settings.responseReadbackEnabled);
  const discord = useSettingsStore((settings) => settings.discordReadbackEnabled);
  const readbackVoiceProvider = useSettingsStore((settings) => settings.readbackVoiceProvider);
  const setReadbackVoiceProvider = useSettingsStore(
    (settings) => settings.setReadbackVoiceProvider
  );
  const agentReadback = commands && feedback && agents;
  const discordReadback = commands && feedback && discord;
  const pending = state?.items.filter((item) => item.status === "pending").length ?? 0;
  const act = async (action: HandsFreeAction) => {
    setBusy(true);
    setError("");
    try {
      await onAction(action);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ow-content ow-hands mx-auto max-w-4xl space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="ow-heading" id="readback-inbox-heading">
          Readback inbox
        </h2>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => void window.electronAPI?.openReadbackVisualizer?.()}
          >
            Voice visualizer
          </Button>
          <Button size="sm" variant="outline" onClick={onOpenSettings}>
            Voice settings
          </Button>
        </div>
      </header>
      {!state && <p role="status">Waiting for hands-free status…</p>}
      {state?.desktopVoice && (
        <section className="ow-card space-y-2" aria-labelledby="desktop-voice-heading">
          <div className="flex items-center justify-between gap-3">
            <h3 className="ow-heading" id="desktop-voice-heading">Desktop control</h3>
            <Button
              size="sm"
              variant={state.desktopVoice.enabled ? "default" : "outline"}
              aria-pressed={state.desktopVoice.enabled}
              disabled={busy || ((!commands || away) && !state.desktopVoice.enabled)}
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  await window.electronAPI.setDesktopVoiceEnabled?.(!state.desktopVoice?.enabled);
                } catch (err) {
                  setError(errorMessage(err));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {state.desktopVoice.enabled ? "Turn off" : "Enable for this session"}
            </Button>
          </div>
          {away && (
            <div className="flex flex-wrap items-center gap-2">
              <p role="status" className="text-sm font-medium">
                Desktop control is paused. Away audio uses the Discord virtual cable.
                Switch to Home to use your Arctis headset.
              </p>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setAudioProfile("home")}>
                Switch to Home audio
              </Button>
            </div>
          )}
          {!commands && (
            <p className="text-xs text-muted-foreground">
              Turn on spoken commands in Voice settings first.
            </p>
          )}
          {commands && !away && (
            <p className="text-xs text-muted-foreground">
              {audioProfile === "home" && "Home audio selected. "}
              Say “Clanker desktop show controls” in the app you want to control, then
              “Clanker desktop click number two”. Press Escape to stop.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Windows reads the active app’s controls locally. A spoken click can change the app.
            Your usual speech recognition settings still apply.
          </p>
          {commands && !away && state.desktopVoice.message && (
            <p role="status" className="text-xs font-medium">
              {state.desktopVoice.message}
              {state.desktopVoice.speechToResultMs != null && (
                <span className="ms-2 text-muted-foreground">
                  ~{state.desktopVoice.speechToResultMs} ms from last detected speech
                </span>
              )}
              {state.desktopVoice.elapsedMs != null && (
                <span className="ms-2 text-muted-foreground">
                  {state.desktopVoice.elapsedMs} ms after recognition
                </span>
              )}
            </p>
          )}
        </section>
      )}
      {state && (
        <section className="space-y-3" aria-labelledby="readback-inbox-heading">
          <div className="ow-card space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="ow-badge" data-active={Boolean(agentReadback)}>
                Agent readback {agentReadback ? "on" : "off"}
              </span>
              <span className="ow-badge" data-active={Boolean(discordReadback)}>
                Discord readback {discordReadback ? "on" : "off"}
              </span>
              <Button
                className="ms-auto"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void act({ type: "stop" })}
              >
                Stop readback
              </Button>
            </div>
            <div className="ow-readback-options grid gap-3">
              <label className="block min-w-0 text-xs">
                Agent conversation to read
                <select
                  className={fieldClass}
                  value={state.selectedConversation}
                  disabled={busy}
                  onChange={(event) => void act({ type: "select", id: event.target.value })}
                >
                  <option value="all">All agents this session</option>
                  {state.conversations
                    .filter((conversation) => conversation.kind !== "discord")
                    .map((conversation) => (
                      <option key={conversation.id} value={conversation.id}>
                        {conversation.kind === "relay" ? "Cogo" : conversation.kind} ·{" "}
                        {conversation.project.split(/[\\/]/).filter(Boolean).pop() ||
                          "Project unknown"}{" "}
                        ·{" "}
                        {conversation.sessionId.startsWith("helper-run:")
                          ? `Run helpers · ${conversation.sessionId.slice(-6)}`
                          : conversation.sessionId}
                      </option>
                    ))}
                </select>
              </label>
              {getPlatform() === "win32" && (
                <div className="space-y-1">
                  <label className="block text-xs">
                    Voice for replies and announcements
                    <select
                      className={fieldClass}
                      value={readbackVoiceProvider}
                      aria-describedby="agent-readback-voice-details"
                      onChange={(event) =>
                        setReadbackVoiceProvider(
                          event.target.value === "openai" ? "openai" : "piper"
                        )
                      }
                    >
                      <option value="piper">Piper (local)</option>
                      <option value="openai">OpenAI (AI-generated, billed)</option>
                    </select>
                  </label>
                </div>
              )}
            </div>
            {getPlatform() === "win32" && (
              <p id="agent-readback-voice-details" className="text-xs text-muted-foreground">
                {readbackVoiceProvider === "openai"
                  ? "OpenAI receives main agent replies, startup greetings, focus details and command announcements. An API key is required and usage may incur charges. Helpers and Discord stay local. Piper handles speech if OpenAI fails."
                  : "Piper runs locally. Switching to OpenAI sends main replies and announcements, including focus details, to its paid API."}
              </p>
            )}
            <details className="text-xs text-muted-foreground">
              <summary className="font-medium">Voice commands and conversation selection</summary>
              <div className="mt-2 space-y-2">
                <p>
                  Press Page Down or the Back mouse button to interrupt speech. Say “Clanker start
                  Discord readback”, “Clanker stop agent readback” or “Clanker stop all readback”.
                </p>
                <p>
                  After interrupting a reply, say “Clanker continue where you stopped” or
                  “Clanker go back two sentences”. Resume uses the estimated sentence.
                  “Clanker give me the short version” reads an opening excerpt.
                  “Clanker skip the code” reads the reply without marked code.
                </p>
                <p>
                  Conversations appear as new replies arrive. Switching cancels queued replies from
                  other agents and keeps your send target. Codex conversations include helper
                  summaries. Sources without a session ID stay grouped.
                </p>
              </div>
            </details>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <h3 className="text-sm font-semibold">Session replies</h3>
            <span className="text-xs text-muted-foreground" role="status">
              {pending} pending
            </span>
          </div>
          {state.archive?.error && (
            <p role="alert" className="text-sm text-destructive">
              {state.archive.error}
            </p>
          )}
          {state.archive?.warning && (
            <p role="status" className="text-sm text-muted-foreground">
              {state.archive.warning}
            </p>
          )}
          {(!!state.archive?.pending || state.archive?.hasMore) && (
            <div className="rounded-lg border border-border p-3 space-y-2 text-xs">
              <p>
                {state.archive?.pending || 0} saved replies await review. Load up to 50 for review,
                then use Replay. Saved replies never speak automatically after restart.
              </p>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void act({ type: "load-saved" })}
              >
                {state.archive?.hasMore ? "Continue loading saved replies" : "Load saved replies"}
              </Button>
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {state.items.length === 0 && (
            <p className="rounded-lg border border-dashed border-border p-5 text-sm text-muted-foreground">
              No new replies this session.
            </p>
          )}
          <ol
            aria-label="Session replies"
            className="ow-replies space-y-2 max-h-[clamp(18rem,50vh,42rem)] overflow-y-auto p-0.5"
          >
            {[...state.items].reverse().map((item) => (
              <li key={item.id} className="ow-card space-y-2 wrap-anywhere">
                <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    {item.speakerRole === "helper" && `${item.speakerName} · helper · `}
                    {item.kind === "relay" ? "Cogo" : item.kind}
                    {item.contactAlias ? ` · ${item.contactAlias}` : ` · ${item.sessionId}`} ·{" "}
                    {new Date(item.receivedAt).toLocaleTimeString()}
                  </span>
                  <span
                    className="ow-badge capitalize"
                    data-active={["pending", "reading", "queued"].includes(item.status)}
                  >
                    {item.status}
                  </span>
                </div>
                <p className="text-sm whitespace-pre-wrap wrap-anywhere max-h-40 overflow-y-auto">
                  {item.text}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline-flat"
                    disabled={
                      busy ||
                      !commands ||
                      !feedback ||
                      !(item.kind === "discord" ? discord : agents) ||
                      ["reading", "queued"].includes(item.status) ||
                      (item.kind !== "discord" &&
                        state.selectedConversation !== "all" &&
                        item.conversationId !== state.selectedConversation)
                    }
                    onClick={() => void act({ type: "replay", id: item.id })}
                  >
                    Replay
                  </Button>
                  {state.navigation?.id === item.id &&
                    state.navigation.attempt === item.attempt &&
                    [
                      ["continue", "Continue", "Resume at the estimated sentence"],
                      ["back", "Back two sentences", "Go back two sentences"],
                      ["short", "Short version", "Read the first two sentences, up to 60 words"],
                      ["skip-code", "Skip code", "Read the reply without marked code"],
                    ].map(([id, label, title]) => (
                      <Button
                        key={id}
                        size="sm"
                        variant="outline-flat"
                        title={title}
                        disabled={busy || !agentReadback || (id === "continue" && !state.navigation?.resume)}
                        onClick={() =>
                          void act({
                            type: "navigate",
                            id,
                            source: { id: item.id, attempt: item.attempt },
                          })
                        }
                      >
                        {label}
                      </Button>
                    ))}
                  <Button
                    size="sm"
                    variant="outline-flat"
                    disabled={busy || !["pending", "queued", "reading"].includes(item.status)}
                    onClick={() => void act({ type: "skip", id: item.id })}
                  >
                    Skip
                  </Button>
                  {!(item.kind === "discord" ? discordReadback : agentReadback) ? (
                    <span className="text-xs text-muted-foreground">
                      Enable {item.kind === "discord" ? "Discord" : "agent"} readback in Voice
                      settings to replay.
                    </span>
                  ) : item.kind !== "discord" &&
                    state.selectedConversation !== "all" &&
                    item.conversationId !== state.selectedConversation ? (
                    <span className="text-xs text-muted-foreground">
                      Select this conversation to replay.
                    </span>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
          <details className="text-xs text-muted-foreground">
            <summary>How pending and saved replies work</summary>
            <p className="mt-2">
              Pausing readback keeps unread replies pending. Use Replay after resuming. The inbox
              keeps up to 500 active replies and 100 completed entries in memory. Loading older
              replies from local storage does not start speech. Discord only reads captured messages
              from the selected approved contact.
            </p>
          </details>
        </section>
      )}
      <ApprovedContactEditor />
    </div>
  );
}
