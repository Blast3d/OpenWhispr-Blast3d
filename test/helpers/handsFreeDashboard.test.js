const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

test("dashboard renders exact contact, measured zero, queue controls and source selection", async (t) => {
  installBrowserGlobals(t);
  const vite = await createRendererServer(t, {
    mockModules: {
      "/stores/settingsStore":
        "export const useSettingsStore = fn => fn({ handsFreeSpokenCommands: true, spokenFeedbackEnabled: true, responseReadbackEnabled: true, discordReadbackEnabled: false });",
    },
  });
  const { HandsFreeStatusStrip, default: Dashboard } = await vite.ssrLoadModule(
    "/components/HandsFreeDashboard.tsx"
  );
  const state = {
    version: 1,
    archive: { pending: 42, error: "", activeLimit: 500 },
    target: {
      kind: "discord",
      spoken: "You're in Discord, chatting with Friend.",
      contactAlias: "friend",
      mode: "",
      exes: "Discord.exe",
    },
    pipeline: { stage: "cleaning", timings: { transcription: 0, cleanup: 532, send: 99 } },
    selectedConversation: "all",
    conversations: [
      { id: "codex-a", kind: "codex", sessionId: "session-a", project: "test-project" },
    ],
    items: [
      {
        id: "1",
        attempt: 1,
        kind: "codex",
        text: "Only a final answer",
        status: "pending",
        receivedAt: 1,
        sessionId: "session-a",
        conversationId: "codex-a",
      },
    ],
  };
  const strip = renderToStaticMarkup(React.createElement(HandsFreeStatusStrip, { state }));
  assert.match(strip, /Friend/);
  assert.match(strip, /Cleaning/);
  assert.match(strip, /0\.00 s/);
  assert.doesNotMatch(strip, /Delivered/);
  const page = renderToStaticMarkup(
    React.createElement(Dashboard, { state, onAction: async () => {}, onOpenSettings() {} })
  );
  for (const text of [
    "Readback inbox",
    "Replay",
    "Skip",
    "Stop readback",
    "session-a",
    "Approved contacts",
    "Load saved replies",
    "42 saved replies await review",
  ])
    assert.ok(page.includes(text), text);

  const helperPage = renderToStaticMarkup(
    React.createElement(Dashboard, {
      state: {
        ...state,
        navigation: { id: "1", attempt: 1, resume: true },
        items: [{
          ...state.items[0],
          speakerRole: "helper", speakerName: "Echo", helperSessionId: "worker-private-id",
          text: "Echo: I checked the implementation.",
        }],
      },
      onAction: async () => {}, onOpenSettings() {},
    })
  );
  assert.match(helperPage, /Echo · helper · codex/);
  assert.match(helperPage, /session-a/);
  for (const control of ["Continue", "Back two sentences", "Short version", "Skip code"]) {
    assert.ok(helperPage.includes(">" + control + "<"));
    assert.ok(!page.includes(">" + control + "<"));
  }
  assert.doesNotMatch(helperPage, /worker-private-id/);
  assert.doesNotMatch(page, /· helper ·/);
});
