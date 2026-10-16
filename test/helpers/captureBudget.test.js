const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

test("capture budget clamps both independent safety limits and never invents missing measurements", async () => {
  const { captureBudget, MAX_CAPTURE_BYTES, MAX_CONTINUOUS_CAPTURE_MS } =
    await import("../../src/utils/captureSafety.ts");
  assert.deepEqual(captureBudget(1000, 1024), {
    remainingMs: MAX_CONTINUOUS_CAPTURE_MS - 1000,
    remainingBytes: MAX_CAPTURE_BYTES - 1024,
  });
  assert.deepEqual(captureBudget(MAX_CONTINUOUS_CAPTURE_MS + 1, MAX_CAPTURE_BYTES + 1), {
    remainingMs: 0,
    remainingBytes: 0,
  });
  assert.equal(captureBudget(NaN, 1), null);
});

test("pipeline accepts bounded capture measurements and clears them outside listening", () => {
  const session = new HandsFreeSession();
  session.pipeline({
    stage: "listening",
    captureBudget: { remainingMs: 1000, remainingBytes: 1024 },
  });
  assert.deepEqual(session.snapshot().pipeline.captureBudget, {
    remainingMs: 1000,
    remainingBytes: 1024,
  });
  session.pipeline({
    stage: "listening",
    captureBudget: { remainingMs: -1, remainingBytes: Infinity },
  });
  assert.equal(session.snapshot().pipeline.captureBudget, undefined);
  session.pipeline({
    stage: "listening",
    captureBudget: { remainingMs: 1000, remainingBytes: 1024 },
  });
  session.pipeline({ stage: "paused" });
  assert.equal(session.snapshot().pipeline.captureBudget, undefined);
});

test("the actual status strip shows countdown only for a governed listening capture", async (t) => {
  installBrowserGlobals(t);
  const vite = await createRendererServer(t, {
    mockModules: { "/stores/settingsStore": "export const useSettingsStore = fn => fn({});" },
  });
  const { HandsFreeStatusStrip } = await vite.ssrLoadModule("/components/HandsFreeDashboard.tsx");
  const state = {
    target: { kind: "none", spoken: "No auto-send target." },
    items: [],
    pipeline: {
      stage: "listening",
      timings: {},
      captureBudget: { remainingMs: 125000, remainingBytes: 2097152 },
    },
  };
  const render = (value) =>
    renderToStaticMarkup(React.createElement(HandsFreeStatusStrip, { state: value }));
  assert.match(render(state), /Capture safety budget: 2:05 remaining/);
  assert.match(render(state), /2\.0 MiB/);
  assert.doesNotMatch(
    render({ ...state, pipeline: { stage: "paused", timings: {} } }),
    /Capture safety budget/
  );
});
