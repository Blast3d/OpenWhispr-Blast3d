import React, { useEffect, useRef, useState } from "react";
import { inspectProfileMicrophone } from "../helpers/audioProfiles";
import { Button } from "./ui/button";

type MatchResult = Awaited<ReturnType<typeof inspectProfileMicrophone>>;

export default function AudioProfileMatchCheck() {
  const [result, setResult] = useState<MatchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  useEffect(
    () => () => {
      sequence.current++;
    },
    []
  );
  const check = async (profile: "home" | "away") => {
    const generation = ++sequence.current;
    setBusy(true);
    setResult(null);
    const next = await inspectProfileMicrophone(profile);
    if (generation !== sequence.current) return;
    setResult(next);
    setBusy(false);
  };
  const name = result?.profile === "home" ? "Home" : "Away";
  return (
    <div className="space-y-2 text-xs" aria-label="Profile microphone match check">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void check("home")}>
          Check Home microphone
        </Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void check("away")}>
          Check Away microphone
        </Button>
      </div>
      <p className="text-muted-foreground">
        Check currently available microphone names. Use Home or Away above to activate a profile.
      </p>
      {busy && <p role="status">Checking microphone names…</p>}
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
