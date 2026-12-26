const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const flush = () => new Promise((resolve) => setImmediate(resolve));
const workerDefaults = { workerSize: 100, workerSpeed: 100, workerLiquid: 100, workerFlow: 100 };
const defaults = {
  ...workerDefaults,
  palette: "vesper",
  flow: 80,
  morph: 100,
  response: 100,
  spikes: 100,
  size: 100,
  motion: null,
  spotify: true,
  spotifyStyle: "vesper",
  spotifyTarget: "both",
  controlsOpen: false,
  activityOpen: true,
  claudeActivityOpen: true,
  antigravityActivityOpen: true,
  grokActivityOpen: true,
};

function harness({ bridge, stored, storageError = false } = {}) {
  const listeners = new Map();
  const elements = Object.fromEntries(
    [
      "flow",
      "morph",
      "response",
      "spikes",
      "size",
      ...Object.keys(workerDefaults).flatMap((id) => [id, id + "Out"]),
      "workerReset",
      "motion",
      "spotify",
      "spotifyStyle",
      "spotifyTarget",
      "flowOut",
      "morphOut",
      "responseOut",
      "spikesOut",
      "sizeOut",
      "controlsPanel",
      "activityPanel",
      "claudeActivityPanel",
      "antigravityActivityPanel",
      "grokActivityPanel",
      "toggleControls",
      "toggleActivity",
      "claudeToggleActivity",
      "antigravityToggleActivity",
      "grokToggleActivity",
      "settingsStatus",
      "vesper",
      "halcyon",
      "nyx",
      "aurelia",
    ].map((id) => [
      id,
      {
        id,
        value: String(defaults[id] ?? ""),
        checked: true,
        hidden: id === "controlsPanel",
        textContent: "",
        closest() {
          return this;
        },
      },
    ])
  );
  let palette = "vesper",
    storage = stored;
  const context = {
    window: { openWhisprVisualizer: bridge },
    document: {
      addEventListener(type, callback) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(callback);
      },
    },
    localStorage: {
      getItem() {
        if (storageError) throw new Error("storage denied");
        return storage ?? null;
      },
      setItem(_key, value) {
        if (storageError) throw new Error("storage denied");
        storage = value;
      },
    },
    $: (id) => elements[id],
    reduced: true,
    palettes: ["vesper", "halcyon", "nyx", "aurelia"].map((id) => ({ id })),
    selectPalette: (value) => {
      palette = value.id;
    },
    showControls: (open) => {
      elements.controlsPanel.hidden = !open;
    },
    showActivity: (open) => {
      elements.activityPanel.hidden = !open;
    },
    showClaudeActivity: (open) => {
      elements.claudeActivityPanel.hidden = !open;
    },
    showAntigravityActivity: (open) => {
      elements.antigravityActivityPanel.hidden = !open;
    },
    showGrokActivity: (open) => {
      elements.grokActivityPanel.hidden = !open;
    },
    queueMicrotask,
  };
  vm.runInNewContext(
    fs.readFileSync(
      path.join(__dirname, "../../ui/readback-avatar/control-state.js"),
      "utf8"
    ) + "\nthis.controls=visualizerControls;",
    context
  );
  return {
    controls: context.controls,
    elements,
    get palette() {
      return palette;
    },
    get storage() {
      return storage;
    },
    emit(type, id, extra = {}) {
      for (const callback of listeners.get(type) || [])
        callback({ target: elements[id], type, ...extra });
    },
  };
}

test("worker controls hydrate, reject invalid ranges and persist edits independently", async () => {
  const selected = { workerSize: 50, workerSpeed: 15, workerLiquid: 160, workerFlow: 180 };
  const h = harness({ stored: JSON.stringify({ ...selected, size: 95, flow: 140 }) });
  await h.controls.ready;
  for (const [id, value] of Object.entries(selected)) {
    assert.equal(h.elements[id].value, String(value));
    assert.equal(h.elements[id + "Out"].textContent, (value / 100).toFixed(2) + "×");
  }
  await h.controls.save({ workerSize: 151, workerSpeed: 14, workerLiquid: 19, workerFlow: 181 });
  assert.deepEqual({ ...h.controls.snapshot() }, { ...defaults, ...selected, size: 95, flow: 140 });
  h.elements.workerSpeed.value = "180";
  h.emit("input", "workerSpeed");
  assert.equal(h.elements.workerSpeedOut.textContent, "1.80×");
  await h.controls.flush();
  const restored = harness({ stored: h.storage });
  await restored.controls.ready;
  assert.equal(restored.elements.workerSpeed.value, "180");
  restored.emit("click", "workerReset");
  await restored.controls.flush();
  assert.deepEqual(JSON.parse(restored.storage), { ...defaults, size: 95, flow: 140 });
});

test("worker reset sends one patch and wins over delayed hydration and older slider replies", async () => {
  const load = Promise.withResolvers();
  const requests = [];
  const h = harness({
    bridge: {
      getSettings: () => load.promise,
      saveSettings: (patch) => {
        const pending = Promise.withResolvers();
        requests.push({ patch: { ...patch }, resolve: pending.resolve });
        return pending.promise;
      },
    },
  });
  for (const value of ["60", "120"]) {
    h.elements.workerFlow.value = value;
    h.emit("input", "workerFlow");
  }
  h.emit("click", "workerReset");
  assert.deepEqual(requests.map((r) => r.patch), [{ workerFlow: 60 }, { workerFlow: 120 }, workerDefaults]);
  for (const id of Object.keys(workerDefaults)) {
    assert.equal(h.elements[id].value, "100");
    assert.equal(h.elements[id + "Out"].textContent, "1.00×");
  }
  load.resolve({ workerSize: 75, workerSpeed: 90, workerLiquid: 80, workerFlow: 50, size: 135 });
  await h.controls.ready;
  requests[2].resolve({ success: true });
  requests[1].resolve({ success: false });
  requests[0].resolve({ success: false });
  await h.controls.reconnect();
  assert.equal(requests.length, 3);
  assert.equal(h.elements.settingsStatus.hidden, true);
  assert.deepEqual({ ...h.controls.snapshot() }, { ...defaults, size: 135 });
});

test("both views follow saved music controls even after earlier local edits", async () => {
  let saved = { spotify: false };
  const bridge = {
    getSettings: async () => saved,
    saveSettings: async (patch) => {
      saved = { ...saved, ...patch };
      return { success: true, settings: saved };
    },
  };
  const desktop = harness({ bridge });
  const editor = harness({ bridge });
  await Promise.all([desktop.controls.ready, editor.controls.ready]);
  assert.equal(editor.elements.spotifyTarget.value, "both");
  editor.elements.spotifyTarget.value = "desktop";
  editor.emit("change", "spotifyTarget");
  await editor.controls.flush();
  assert.equal(saved.spotifyTarget, "desktop");
  desktop.controls.syncMusic(saved);
  assert.equal(desktop.elements.spotifyTarget.value, "desktop");
  await desktop.controls.save({ spotify: true, spotifyStyle: "orbit", spotifyTarget: "vscode" });
  editor.controls.syncMusic({ ...saved, flow: 140 });
  assert.equal(editor.elements.spotify.checked, true);
  assert.equal(editor.elements.spotifyTarget.value, "vscode");
  assert.equal(editor.elements.spotifyStyle.value, "orbit");
  assert.equal(editor.elements.flow.value, "80");
  editor.controls.syncMusic({ spotifyTarget: "somewhere", spotifyStyle: false });
  assert.equal(editor.elements.spotifyTarget.value, "vscode");
  assert.equal(editor.elements.spotifyStyle.value, "orbit");
  await editor.controls.save({ spotify: false });
  desktop.controls.syncMusic(saved);
  assert.equal(desktop.elements.spotify.checked, false);
});

test("an older boot read and in-flight frames cannot overwrite the latest music edit", async () => {
  let load, commit;
  const h = harness({ bridge: {
    getSettings: () => new Promise((resolve) => { load = resolve; }),
    saveSettings: () => new Promise((resolve) => { commit = resolve; }),
  } });
  h.controls.syncMusic({ spotify: false, spotifyTarget: "desktop" });
  load({ spotify: true, spotifyTarget: "both" });
  await h.controls.ready;
  assert.equal(h.elements.spotify.checked, false);
  assert.equal(h.elements.spotifyTarget.value, "desktop");
  h.elements.spotifyTarget.value = "vscode";
  h.emit("change", "spotifyTarget");
  h.controls.syncMusic({ spotifyTarget: "desktop" });
  assert.equal(h.elements.spotifyTarget.value, "vscode");
  commit({ success: false });
  await h.controls.flush();
  h.controls.syncMusic({ spotifyTarget: "desktop" });
  assert.equal(h.elements.spotifyTarget.value, "vscode");
});

test("the selected Spotify style survives reload and rejects unknown styles", async () => {
  const h = harness({ stored: JSON.stringify({ spotifyStyle: "orbit" }) });
  await h.controls.ready;
  assert.equal(h.elements.spotifyStyle.value, "orbit");
  h.elements.spotifyStyle.value = "cracktro";
  h.emit("change", "spotifyStyle");
  await flush();
  const restored = harness({ stored: h.storage });
  await restored.controls.ready;
  assert.equal(restored.elements.spotifyStyle.value, "cracktro");
  const bad = harness({ stored: JSON.stringify({ spotifyStyle: "unknown" }) });
  await bad.controls.ready;
  assert.equal(bad.elements.spotifyStyle.value, "vesper");
});

test("late settings hydration preserves new input while restoring untouched controls", async () => {
  let resolveLoad;
  const saves = [];
  const h = harness({
    bridge: {
      getSettings: () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
      saveSettings: async (patch) => {
        saves.push({ ...patch });
        return { success: true };
      },
    },
  });
  await flush();
  h.elements.flow.value = "140";
  h.emit("input", "flow");
  assert.deepEqual(saves, [{ flow: 140 }], "Native updates must not wait for hydration");
  resolveLoad({
    ...defaults,
    flow: 40,
    morph: 120,
    palette: "nyx",
    motion: false,
    controlsOpen: true,
    activityOpen: false,
  });
  await h.controls.ready;
  await h.controls.flush();
  assert.equal(h.elements.flow.value, "140");
  assert.equal(h.elements.morph.value, "120");
  assert.equal(h.elements.morphOut.textContent, "1.20×");
  assert.equal(h.palette, "nyx");
  assert.equal(h.elements.motion.checked, false);
  assert.equal(h.elements.controlsPanel.hidden, false);
  assert.equal(h.elements.activityPanel.hidden, true);
  assert.deepEqual(saves, [{ flow: 140 }]);
});

test("native changes are dispatched in order without waiting for prior acknowledgements", async () => {
  const calls = [],
    replies = [];
  const h = harness({
    bridge: {
      getSettings: async () => defaults,
      saveSettings: (patch) =>
        new Promise((resolve) => {
          calls.push({ ...patch });
          replies.push(resolve);
        }),
    },
  });
  await h.controls.ready;
  const first = h.controls.save({ flow: 30 });
  const second = h.controls.save({ flow: 120 });
  let drained = false;
  const allSaves = h.controls.flush().then(() => {
    drained = true;
  });
  assert.deepEqual(calls, [{ flow: 30 }, { flow: 120 }]);
  replies[1]({ success: false, error: "Could not save visualizer controls." });
  assert.equal((await second).success, false);
  assert.equal(drained, false, "Flush must still wait for the first request");
  assert.match(h.elements.settingsStatus.textContent, /could not save/i);
  replies[0]({ success: true, settings: { ...defaults, flow: 30 } });
  assert.equal((await first).success, true);
  assert.match(h.elements.settingsStatus.textContent, /could not save/i);
  await allSaves;
  assert.equal(drained, true);
  assert.equal(h.storage, undefined);
});

test("an older save failure cannot overwrite a newer successful save status", async () => {
  const replies = [];
  const h = harness({
    bridge: {
      getSettings: async () => defaults,
      saveSettings: () => new Promise((resolve) => replies.push(resolve)),
    },
  });
  await h.controls.ready;
  const first = h.controls.save({ flow: 30 });
  const second = h.controls.save({ flow: 120 });
  assert.equal(replies.length, 2);
  replies[1]({ success: true });
  await second;
  replies[0]({ success: false });
  await first;
  assert.equal(h.elements.settingsStatus.textContent, "");
  assert.equal(h.elements.settingsStatus.hidden, true);
});

test("an interaction at the default value before hydration is still persisted", async () => {
  let resolveLoad;
  const saves = [];
  const h = harness({
    bridge: {
      getSettings: () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
      saveSettings: async (patch) => {
        saves.push({ ...patch });
        return { success: true };
      },
    },
  });
  await flush();
  h.emit("input", "flow");
  resolveLoad({ ...defaults, flow: 40 });
  await h.controls.ready;
  await h.controls.flush();
  assert.equal(h.elements.flow.value, "80");
  assert.deepEqual(saves, [{ flow: 80 }]);
});

test("a repeated control value can retry a failed save", async () => {
  let attempts = 0;
  const h = harness({
    bridge: {
      getSettings: async () => defaults,
      saveSettings: async () => ({ success: ++attempts > 1 }),
    },
  });
  await h.controls.ready;
  assert.equal((await h.controls.save({ flow: 40 })).success, false);
  assert.equal((await h.controls.save({ flow: 40 })).success, true);
  assert.equal(attempts, 2);
});

test("palette and panel events save actual post-toggle state, including Escape", async () => {
  const saves = [];
  const h = harness({
    bridge: {
      getSettings: async () => defaults,
      saveSettings: async (patch) => {
        saves.push({ ...patch });
        return { success: true };
      },
    },
  });
  await h.controls.ready;
  h.emit("click", "aurelia");
  h.elements.controlsPanel.hidden = false;
  h.emit("click", "toggleControls");
  h.elements.activityPanel.hidden = true;
  h.emit("click", "toggleActivity");
  h.elements.claudeActivityPanel.hidden = true;
  h.emit("click", "claudeToggleActivity");
  h.elements.antigravityActivityPanel.hidden = true;
  h.emit("click", "antigravityToggleActivity");
  h.elements.grokActivityPanel.hidden = true;
  h.emit("click", "grokToggleActivity");
  h.emit("keydown", "toggleControls", { key: "Escape" });
  h.elements.controlsPanel.hidden = true;
  await flush();
  await h.controls.flush();
  assert.deepEqual(saves, [
    { palette: "aurelia" },
    { controlsOpen: true },
    { activityOpen: false },
    { claudeActivityOpen: false },
    { antigravityActivityOpen: false },
    { grokActivityOpen: false },
    { controlsOpen: false },
  ]);
});

test("standalone settings validate fields independently and use local storage", async () => {
  const h = harness({
    stored: JSON.stringify({ flow: 999, size: 125, palette: "halcyon", motion: null }),
  });
  await h.controls.ready;
  assert.equal(h.elements.flow.value, "80");
  assert.equal(h.elements.size.value, "125");
  assert.equal(h.elements.motion.checked, false);
  assert.equal(h.palette, "halcyon");
  await h.controls.save({ response: 35 });
  assert.equal(JSON.parse(h.storage).size, 125);
  assert.equal(JSON.parse(h.storage).response, 35);
});

test("a reconnect loads saved controls that failed at boot and resends changes made while offline", async () => {
  let online = false;
  const saved = { ...defaults, morph: 140, size: 124, palette: "nyx" };
  const saves = [];
  const h = harness({
    bridge: {
      getSettings: async () => {
        if (!online) throw new Error("link down");
        return saved;
      },
      saveSettings: async (patch) => {
        if (!online) throw new Error("link down");
        saves.push({ ...patch });
        return { success: true };
      },
    },
  });
  await h.controls.ready;
  assert.equal(h.elements.morph.value, "100", "defaults while the app is unreachable");
  h.elements.flow.value = "150";
  h.emit("input", "flow");
  h.elements.flow.value = "160";
  h.emit("input", "flow");
  await h.controls.flush();
  assert.match(h.elements.settingsStatus.textContent, /could not save/i);

  online = true;
  await h.controls.reconnect();
  await h.controls.flush();
  assert.equal(h.elements.morph.value, "140", "the saved controls arrive after the reconnect");
  assert.equal(h.elements.size.value, "124");
  assert.equal(h.palette, "nyx");
  assert.equal(h.elements.flow.value, "160", "the offline change wins over the saved value");
  assert.deepEqual(saves, [{ flow: 160 }], "only the newest offline value is resent");
  assert.equal(h.elements.settingsStatus.hidden, true);

  await h.controls.reconnect();
  assert.deepEqual(saves, [{ flow: 160 }], "a second reconnect has nothing left to send");
});

test("a reconnect after a clean boot neither reloads controls nor resends saved changes", async () => {
  let loads = 0;
  const saves = [];
  const h = harness({
    bridge: {
      getSettings: async () => {
        loads += 1;
        return defaults;
      },
      saveSettings: async (patch) => {
        saves.push({ ...patch });
        return { success: true };
      },
    },
  });
  await h.controls.ready;
  await h.controls.save({ size: 90 });
  await h.controls.reconnect();
  assert.equal(loads, 1);
  assert.deepEqual(saves, [{ size: 90 }]);
});

test("a reconnect waits for a save still in flight and resends it if it then fails", async () => {
  let failFirst;
  const saves = [];
  const h = harness({
    bridge: {
      getSettings: async () => defaults,
      saveSettings: (patch) => {
        saves.push({ ...patch });
        if (saves.length === 1)
          return new Promise((resolve) => {
            failFirst = () => resolve({ success: false });
          });
        return Promise.resolve({ success: true });
      },
    },
  });
  await h.controls.ready;
  void h.controls.save({ spikes: 60 });
  const reconnected = h.controls.reconnect();
  await flush();
  assert.deepEqual(saves, [{ spikes: 60 }], "nothing is resent while the save is unresolved");
  failFirst();
  await reconnected;
  assert.deepEqual(saves, [{ spikes: 60 }, { spikes: 60 }]);
});

test("a reconnect waits for a boot load still in flight and loads again if it then fails", async () => {
  let failLoad;
  let loads = 0;
  const h = harness({
    bridge: {
      getSettings: () => {
        loads += 1;
        if (loads === 1)
          return new Promise((_resolve, reject) => {
            failLoad = () => reject(new Error("link down"));
          });
        return Promise.resolve({ ...defaults, size: 130 });
      },
      saveSettings: async () => ({ success: true }),
    },
  });
  const reconnected = h.controls.reconnect();
  await flush();
  assert.equal(loads, 1);
  failLoad();
  await reconnected;
  assert.equal(loads, 2);
  assert.equal(h.elements.size.value, "130");
});

test("a later successful save clears an older failure for the same control", async () => {
  const replies = [];
  const saves = [];
  const h = harness({
    bridge: {
      getSettings: async () => defaults,
      saveSettings: (patch) =>
        new Promise((resolve) => {
          saves.push({ ...patch });
          replies.push(resolve);
        }),
    },
  });
  await h.controls.ready;
  const first = h.controls.save({ flow: 30 });
  const second = h.controls.save({ flow: 120 });
  replies[1]({ success: true });
  await second;
  replies[0]({ success: false });
  await first;
  await h.controls.reconnect();
  assert.deepEqual(saves, [{ flow: 30 }, { flow: 120 }], "the stale failure is not retried");
});

test("unavailable native persistence reports failure without using local storage", async () => {
  const h = harness({ bridge: {}, stored: JSON.stringify({ palette: "nyx" }) });
  await h.controls.ready;
  assert.equal(h.palette, "vesper");
  assert.match(h.elements.settingsStatus.textContent, /could not load/i);
  assert.equal((await h.controls.save({ flow: 40 })).success, false);
  assert.match(h.elements.settingsStatus.textContent, /could not save/i);
});
