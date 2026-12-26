import React, { useEffect, useRef, useState } from "react";
import { inspectProfileMicrophone } from "../helpers/audioProfiles";
import { Button } from "./ui/button";

type MatchResult = Awaited<ReturnType<typeof inspectProfileMicrophone>>;
type CallCheck = Awaited<
  ReturnType<NonNullable<Window["electronAPI"]["checkCompletionReadiness"]>>
>;

export function AwayCallReadiness({ check }: { check: CallCheck }) {
  const audio = {
    ready: "Voicemeeter B1 is on and unmuted.",
    return_off: "Turn on B1 for Voicemeeter Input.",
    input_muted: "Unmute Voicemeeter Input.",
    return_muted: "Unmute the Voicemeeter B1 bus.",
    mixer_stopped: "Start Voicemeeter and check again.",
    unknown: "Check the B1 route in Voicemeeter manually.",
  };
  const sender = {
    verified: "Discord account and open DM verified.",
    not_pinned: "Set the approved Discord sender.",
    not_configured: "Set an approved Discord contact with a DM channel.",
    other_view: "Open the approved Discord DM and check again.",
    unverified: "Check the signed-in Discord account.",
    unknown: "Could not verify Discord. Open the approved DM while idle and check again.",
  };
  return (
    <div role="status" className="space-y-1">
      <p className="font-medium">Away call check</p>
      <ul className="list-disc space-y-1 pl-4">
        <li>
          {check.mode === "off"
            ? "Calls are off in this profile."
            : check.mode === "message"
              ? "Message only is on. Switch to Call to receive calls."
              : check.trigger === "project"
                ? "Project calls are on. Missed calls go to your Discord DM."
                : "Calls are on for each final reply."}
        </li>
        {!check.away && <li>Activate Away to use this route.</li>}
        {!check.canSpeak && (
          <li>
            Resume listening and enable always-listening, spoken commands and spoken feedback.
          </li>
        )}
        <li>
          {check.voice ? "Local Piper voice found." : "Check the local Piper voice and player."}
        </li>
        <li>{audio[check.audio]}</li>
        <li>{check.contact ? sender[check.sender] : sender.not_configured}</li>
      </ul>
      {check.mode === "call" && (
        <p>
          Answer and say “Hello.” When asked, say “Yes, read it” or “No, message me.” OpenWhispr
          hangs up its own call after the update.
        </p>
      )}
      <p className="text-muted-foreground">
        In Discord, use Voicemeeter Out B1 for the microphone and CABLE Input for the speaker. This
        check sends nothing. A test call confirms what you hear on the phone.
      </p>
    </div>
  );
}

export default function AudioProfileMatchCheck() {
  const [confirmExit, setConfirmExit] = useState(false);
  const [result, setResult] = useState<MatchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [call, setCall] = useState<CallCheck | "failed" | null>(null);
  const sequence = useRef(0);
  useEffect(
    () => () => {
      sequence.current++;
    },
    []
  );
  const check = async (profile: "home" | "away" | "call") => {
    const generation = ++sequence.current;
    setBusy(true);
    setResult(null);
    setCall(null);
    try {
      const [next, status] = await Promise.all([
        inspectProfileMicrophone(profile === "call" ? "away" : profile),
        profile === "call" ? window.electronAPI?.checkCompletionReadiness?.() : null,
      ]);
      if (generation !== sequence.current) return;
      setResult(next);
      if (profile === "call") setCall(status ?? "failed");
    } catch {
      if (generation === sequence.current) setCall("failed");
    } finally {
      if (generation === sequence.current) setBusy(false);
    }
  };
  const name = result?.profile === "home" ? "Home" : "Away";
  return (
    <div className="space-y-2 text-xs" aria-label="Profile microphone match check">
      {(import.meta.env.DEV || call !== null) && (
        <div className="space-y-1 rounded-md border p-2">
          {import.meta.env.DEV && (
            <p>
              This development app has separate notification settings. Away switches audio. To use
              saved project calls from the Notifications profile, quit here and start OpenWhispr
              Notifications.
            </p>
          )}
          {window.electronAPI?.shutdownAppServices &&
            (confirmExit ? (
              <div className="space-y-1">
                <p>Finish any dictation first. Quitting stops listening.</p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setConfirmExit(false)}>
                    Cancel
                  </Button>
                  <Button size="sm" onClick={() => void window.electronAPI.shutdownAppServices()}>
                    Quit OpenWhispr now
                  </Button>
                </div>
              </div>
            ) : (
              <Button size="sm" variant="outline" onClick={() => setConfirmExit(true)}>
                Quit to switch profiles
              </Button>
            ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void check("home")}>
          Check Home microphone
        </Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void check("away")}>
          Check Away microphone
        </Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void check("call")}>
          Check Away calls
        </Button>
      </div>
      <p className="text-muted-foreground">
        Check currently available microphone names. Use Home or Away above to activate a profile.
      </p>
      {busy && <p role="status">Checking audio settings…</p>}
      {call === "failed" && <p role="status">Could not finish the check. Try again.</p>}
      {call && call !== "failed" && <AwayCallReadiness check={call} />}
      {result && (
        <div role="status" className="space-y-1">
          {result.status === "unique" && (
            <p>
              {name}: 1 matching input: {result.matches[0]}
            </p>
          )}
          {result.status === "missing" && (
            <p>
              {name}: no matching input. Expected a name starting with {result.expectedPrefix}.
              Connect the microphone or check the input selection below.
            </p>
          )}
          {result.status === "ambiguous" && (
            <p>
              {name}: {result.matches.length} matching inputs. Select the intended microphone below.
            </p>
          )}
          {result.status === "unlabeled" && (
            <p>
              Microphone names are hidden. Allow microphone access through the existing permission
              controls, then check again.
            </p>
          )}
          {result.status === "unavailable" && (
            <p>Microphone names could not be checked. Check microphone access and try again.</p>
          )}
          {result.status === "ambiguous" && (
            <ul>
              {result.matches.map((label: string, index: number) => (
                <li key={index}>{label}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
