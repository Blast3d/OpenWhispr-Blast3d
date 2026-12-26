import React from "react";
import { createRoot } from "react-dom/client";
import MissionHome from "../../src/components/mission/MissionHome";
import UniversalSearch from "../../src/components/mission/UniversalSearch";
import { useHomeController } from "../../src/components/mission/useHomeController";
import { empty } from "../../src/components/mission/model";
const now = new Date().toISOString();
const sample = {
  ...empty,
  questions: 2,
  run: {
    id: "sample",
    title: "Voice handoff",
    lead: "ASTRA",
    project: "OpenWhispr",
    status: "Active",
    objective: "Improve voice handoff between the desktop and the editor.",
    completed: ["Verified the shared control panel"],
    next: ["Review the audio routing changes"],
    updated: now,
  },
  runs: [{ id: "sample", title: "Voice handoff", project: "OpenWhispr" }],
  usage: ["OpenAI", "Anthropic", "Google", "xAI"].map((name, i) => ({
    name,
    remaining: [74, 58, 81, 67][i],
    asOf: now,
  })),
  tasks: ["Claude", "Grok", "Gemini", "Codex"].map((worker, i) => ({
    id: String(i),
    worker,
    title: [
      "Verify the voice pipeline",
      "Compare audio latency",
      "Design the activity map",
      "Check editor routing",
    ][i],
    model: ["Opus", "Grok", "Neon", "ASTRA"][i],
    elapsed: i * 11 + 4,
    progress: "Reviewing test results",
    updated: now,
    dependencies: i ? ["0"] : [],
    status: ["working", "review", "working", "blocked"][i],
  })),
  brain: { total: 189, helped: 23 },
  mix: {
    targets: { OpenAI: 30, Anthropic: 35, Google: 20, xAI: 15 },
    weights: { OpenAI: 70, Anthropic: 12, Google: 12, xAI: 6 },
    tolerance: 5,
  },
  history: [0, 1, 2].map((i) => ({
    id: String(i),
    worker: "Codex",
    model: "ASTRA",
    category: "coding",
    status: i ? "done" : "failed",
    created: now,
    elapsed: 35,
    cost: null,
    corrections: null,
    revisions: i,
    accepted: !!i,
    title: "Review",
    recall: i,
  })),
  memories: [0, 1].map((i) => ({
    id: String(i),
    title: i ? "Check routing" : "Voice handoff",
    kind: "episode",
    content: "Sample memory about routing.",
    tags: ["speech"],
    related: [String(1 - i)],
    project: "OpenWhispr",
    created: now,
    updated: now,
    source: "Demo",
    sourceChanged: !!i,
    sourceReason: "A file changed.",
  })),
  results: [{ kind: "Memory", title: "Check routing", text: "Voice handoff evidence" }],
  patterns: [
    {
      topic: "Input mismatch",
      count: 3,
      projects: ["A", "B"],
      examples: ["Test title"],
      suggestion: "Use one shared check.",
    },
  ],
};
window.workspaceRequests = [];
window.pinRequests = [];
const editor = { id: "choice", project: "SampleRepo", title: "SampleRepo - Visual Studio Code", mode: "vscode-codex-chat" };
window.electronAPI = {
  missionPin: async (action) => {
    window.pinRequests.push(action);
    switch (action.type) {
      case "list": return { success: true, windows: [editor] };
      case "bind": return { success: true, pin: { ...editor, id: "binding" } };
      case "send": return window.changed
        ? { success: false, error: "Window changed" }
        : { success: true, pasted: true, submitted: action.pressEnterAfterTargetPaste };
      default: return { success: true };
    }
  },
  missionSnapshot: async ({ run }) => ({
    ...sample,
    runs: [sample.run, { ...sample.run, id: "other", title: "Second project" }],
    run: { ...sample.run, id: run || window.latestRun || "sample" },
  }),
  setWorkspaceView: async (request) => {
    window.workspaceRequests.push(request);
    return true;
  },
  onMissionCommand: (cb) => {
    window.dispatchVoice = cb;
    return () => {};
  },
  missionCommand: async (a) => {
    window.spoken = a.id;
    return true;
  },
  getTranscriptionPage: async () => ({ items: [{ text: "Check routing" }] }),
  searchNotes: async () => [],
};
function App() {
  const [view, setView] = React.useState("home");
  const home = useHomeController(true, view, setView);
  const actions = {
    open: home.open,
    view: setView,
    workspace: (x) => (window.where = x),
    settings: () => {},
    classic: () => {},
    note: () => {},
  };
  return (
    <div className="ow-panel" style={{display:"flex", flexDirection:"column", height:"100vh"}}>
      <div className="mc-context">
        <span>
          Project <b>OpenWhispr</b>
        </span>
        <span>
          Focus <b>Codex with ASTRA</b>
        </span>
        <span>
          Run lead <b>ASTRA</b>
        </span>
      </div>
      <div className="ow-voice-status" style={{ display: "flex", gap: 12, fontSize: 12 }}>
        <span className="ow-stage">Listening</span> Send target · VS Code Codex
      </div>
      {home.query !== null && (
        <UniversalSearch
          key={home.query}
          query={home.query}
          nav={[]}
          actions={actions}
          run=""
          close={() => home.setQuery(null)}
        />
      )}
      <div style={{flex:1, minHeight:0, overflow:"auto"}}>
        <MissionHome
          {...home}
          actions={actions}
          voice={{ items: [] }}
          search={() => home.setQuery("")}
        />
      </div>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
