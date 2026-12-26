import { useCallback, useEffect, useRef, useState } from "react";
import { useMission } from "./useMission";
import { views, type ControlSection, type Section, type MissionIntent } from "./model";
import { normalize, routines, describe, destinations, applyLayout } from "./routineLogic";
import type { ControlPanelView } from "../controlPanelNav";

export function useHomeController(
  enabled: boolean,
  view: ControlPanelView,
  go: (v: ControlPanelView) => void
) {
  const [section, setSection] = useState<Section>("Overview");
  const [controls, setControls] = useState<ControlSection>("conversation");
  const mission = useMission(
    enabled,
    view === "home" &&
      ["Workshop", "Run controls", "Workflows", "Goals", "Prompts"].includes(section)
  );
  const [intent, setIntent] = useState<MissionIntent>();
  const sequence = useRef(0);
  const [query, setQuery] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [layout, setLayout] = useState(0);
  const playing = useRef(false);
  const open = useCallback(
    (id: Section, target: ControlSection = "conversation") => {
      setIntent(undefined);
      if (id === "Run controls") setControls(target);
      setSection(id);
      go("home");
    },
    [go]
  );
  const launch = (page: Section, type: string, name: string) => {
    open(page);
    const run = mission.snapshot.run?.id;
    if (run) setIntent({ type, name, seq: ++sequence.current, run });
    else setNotice("Select a project run first, then try again.");
  };
  useEffect(() => {
    if (view !== "home" || (intent && intent.run !== mission.snapshot.run?.id))
      setIntent(undefined);
  }, [view, intent, mission.snapshot.run?.id]);
  const handle = useRef<(x: { type: string; id: string }) => void>(() => {});
  const play = async (list: string[]) => {
    if (playing.current) return;
    playing.current = true;
    try {
      let data = mission.snapshot;
      let selected = mission.run;
      let dest: Section | "notes" | null = null;
      const messages: string[] = [];
      for (const step of list) {
        if (step.startsWith("Run · ")) {
          selected = step.slice(6);
          data = await window.electronAPI.missionSnapshot({ run: selected });
          dest = "Overview";
        } else if (step.startsWith("Layout · ")) {
          applyLayout(step.slice(9));
          setLayout((x) => x + 1);
          dest = "Overview";
        } else if (step === "Open Notes") dest = "notes";
        else if (destinations[step]) dest = destinations[step];
        else {
          if (!data.run || mission.error || Date.now() - mission.stamp > 20000)
            data = await window.electronAPI.missionSnapshot({ run: selected });
          const result = describe(step, data);
          if (result) messages.push(result);
        }
      }
      if (selected !== mission.run) mission.select(selected);
      if (dest === "notes") go("personal-notes");
      else if (dest) open(dest);
      const message = messages.join(" ").slice(0, 1600);
      if (message) {
        const requested = await window.electronAPI.missionCommand({ type: "speak", id: message });
        setNotice((requested ? "" : "Speech unavailable. ") + message);
      } else setNotice("Routine complete.");
    } catch {
      setNotice("Routine stopped. Check the saved run, layout and workspace connection.");
    } finally {
      playing.current = false;
    }
  };
  handle.current = ({ type, id }) => {
    setQuery(null);
    if (type === "search") setQuery(id);
    if (type === "brief") void play(["Show briefing", "Read briefing"]);
    if (type === "open") open(views.find((name) => name === id) ?? "Overview");
    if (type === "goals") launch("Goals", type, id);
    if (type === "workflow") launch("Workflows", type, id);
    if (["pin", "draft", "focusPin", "reviewPin", "sendPin"].includes(type))
      launch("Prompts", type, id);
    if (type === "routine") {
      const found = routines().filter((t) => normalize(t.name) === id);
      if (found.length === 1) void play(found[0].steps);
      else {
        open("Routines");
        setNotice("No unique matching routine. Check the name and try again.");
      }
    }
  };
  useEffect(() => {
    if (enabled) return window.electronAPI.onMissionCommand?.((x) => handle.current(x));
  }, [enabled]);
  useEffect(() => {
    if (view !== "home") setNotice("");
  }, [view]);
  return {
    mission,
    section,
    controls,
    open,
    query,
    setQuery,
    play,
    notice,
    setNotice,
    layout,
    intent,
    launch,
  };
}
