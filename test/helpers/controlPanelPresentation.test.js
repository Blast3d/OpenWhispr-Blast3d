const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { createRoot } = require("react-dom/client");
const { renderToStaticMarkup } = require("react-dom/server");
const {
  createRendererServer,
  installBrowserGlobals,
  installHookDom,
} = require("../lib/rendererTestHarness");

const translation = {
  "react-i18next": `export const useTranslation = () => ({
    t: (key, options) => options?.defaultValue || key, i18n: {language: 'en'}
  })`,
};

test("keyboard collapse allows the first hover while a pointer collapse waits for leave", async (t) => {
  installBrowserGlobals(t);
  const root = createRoot(installHookDom(t));
  const vite = await createRendererServer(t);
  const { useCollapsibleSidebar } = await vite.ssrLoadModule("/hooks/useCollapsibleSidebar.ts");
  let state;
  function Fixture() {
    state = useCollapsibleSidebar();
    return null;
  }
  try {
    await React.act(async () => root.render(React.createElement(Fixture)));
    await React.act(async () => state.toggle(false));
    assert.equal(state.collapsed, true);
    await React.act(async () => state.showPeek());
    assert.equal(state.peek, true);
    await React.act(async () => state.toggle(true));
    await React.act(async () => state.toggle(true));
    await React.act(async () => state.showPeek());
    assert.equal(state.peek, false);
    await React.act(async () => state.leaveToggle());
    await React.act(async () => state.showPeek());
    assert.equal(state.peek, true);
  } finally {
    await React.act(async () => root.unmount());
  }
});

test("settings switches expose their own name, help and checked state", async (t) => {
  installBrowserGlobals(t);
  const vite = await createRendererServer(t, {
    noExternal: ["react-i18next"],
    mockModules: translation,
  });
  const { SettingsRow } = await vite.ssrLoadModule("/components/ui/SettingsSection.tsx");
  const { Toggle } = await vite.ssrLoadModule("/components/ui/toggle.tsx");
  const markup = renderToStaticMarkup(
    React.createElement(
      "div",
      {},
      [true, false].map((checked) =>
        React.createElement(
          SettingsRow,
          { key: String(checked), label: "Feature " + checked, description: "Help " + checked },
          React.createElement(Toggle, { checked, onChange() {} })
        )
      )
    )
  );
  const switches = [
    ...markup.matchAll(
      /role="switch" aria-checked="(true|false)" aria-labelledby="([^"]+)" aria-describedby="([^"]+)"/g
    ),
  ];
  assert.equal(switches.length, 2);
  for (const [, checked, label, description] of switches) {
    assert.ok(markup.includes(`id="${label}"`) && markup.includes(`>Feature ${checked}</p>`));
    assert.ok(markup.includes(`id="${description}"`) && markup.includes(`>Help ${checked}</p>`));
  }
  assert.notEqual(switches[0][2], switches[1][2]);
});

test("empty filtered history keeps recovery controls and avoids the first-use message", async (t) => {
  installBrowserGlobals(t);
  const vite = await createRendererServer(t, {
    noExternal: ["react-i18next"],
    mockModules: {
      ...translation,
      "/hooks/useUiLocale": "export const useUiLocale = () => 'en-US'",
      "/hooks/useUpcomingEvents": "export const useUpcomingEvents = () => ({ events: [] })",
      "/UpcomingMeetings": "export default () => null",
      "/stores/settingsStore":
        "export const useSettingsStore = fn => fn({dataRetentionEnabled:true})",
      "/stores/policyStore": "export const usePolicyStore = fn => fn({})",
      "/stores/policyRules": "export const effectiveLocalHistoryEnabled = () => true",
      "/stores/transcriptionStore": `export const useHistoryBrowser = () => ({search:'nothing',dateRange:'all'}),
        setHistoryFilters = async () => {}, initializeTranscriptions = async () => {},
        loadOlderTranscriptions = async () => {}`,
    },
  });
  const { default: History } = await vite.ssrLoadModule("/components/HistoryView.tsx");
  const markup = renderToStaticMarkup(
    React.createElement(History, { history: [], useCleanupModel: true, showDiscarded: false })
  );
  assert.match(markup, /No matching transcriptions/);
  assert.match(markup, /Reset filters/);
  assert.match(markup, /controlPanel.history.discarded.show/);
  assert.doesNotMatch(markup, /controlPanel.history.(empty|clearAll)/);
});
