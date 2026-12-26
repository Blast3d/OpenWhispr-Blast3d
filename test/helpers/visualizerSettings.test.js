const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const test = require("node:test");
const modulePath = path.resolve(__dirname, "../../src/helpers/visualizerSettings.js");

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-visualizer-"));
  t.after(() => {
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith("openwhispr-visualizer-"));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return { directory, file: path.join(directory, "controls.json") };
}

test("all visualizer controls survive a separate process and a fresh store", (t) => {
  const { file } = fixture(t);
  const VisualizerSettings = require(modulePath);
  const selected = {
    palette: "nyx",
    flow: 150,
    morph: 130,
    response: 20,
    spikes: 0,
    size: 125,
    workerSize: 140,
    workerSpeed: 45,
    workerLiquid: 120,
    workerFlow: 90,
    motion: false,
    spotify: false,
    spotifyStyle: "prism",
    spotifyTarget: "vscode",
    controlsOpen: true,
    activityOpen: false,
    claudeActivityOpen: false,
    antigravityActivityOpen: false,
    grokActivityOpen: false,
  };
  const store = new VisualizerSettings(file);
  assert.deepEqual(store.update(selected), selected);
  const result = execFileSync(
    process.execPath,
    [
      "-e",
      "const Store=require(process.argv[1]);process.stdout.write(JSON.stringify(new Store(process.argv[2]).snapshot()));",
      modulePath,
      file,
    ],
    { encoding: "utf8", windowsHide: true }
  );
  assert.deepEqual(JSON.parse(result), selected);
  const snapshot = store.snapshot();
  snapshot.flow = 20;
  assert.equal(store.snapshot().flow, 150);
});

test("worker controls default on older files and validate both endpoints independently", (t) => {
  const { file } = fixture(t);
  const VisualizerSettings = require(modulePath);
  fs.writeFileSync(file, JSON.stringify({ flow: 50, size: 70 }));
  const store = new VisualizerSettings(file);
  for (const [id, min, max] of [
    ["workerSize", 50, 150],
    ["workerSpeed", 15, 180],
    ["workerLiquid", 20, 160],
    ["workerFlow", 20, 180],
  ]) {
    assert.equal(store.snapshot()[id], 100);
    assert.equal(store.update({ [id]: min })[id], min);
    assert.equal(store.update({ [id]: max })[id], max);
    for (const invalid of [min - 1, max + 1, NaN, Infinity, "100", false, null]) {
      assert.equal(store.update({ [id]: invalid })[id], max);
    }
  }
  const saved = new VisualizerSettings(file).snapshot();
  assert.equal(saved.flow, 50);
  assert.equal(saved.size, 70);
  assert.deepEqual(saved, store.snapshot());
});

test("malformed fields preserve valid independent values and current settings", (t) => {
  const { file } = fixture(t);
  const VisualizerSettings = require(modulePath);
  fs.writeFileSync(
    file,
    JSON.stringify({
      palette: "halcyon",
      flow: 181,
      morph: 30,
      motion: "true",
      activityOpen: false,
    })
  );
  const store = new VisualizerSettings(file);
  assert.equal(store.snapshot().palette, "halcyon");
  assert.equal(store.snapshot().flow, 80);
  assert.equal(store.snapshot().morph, 30);
  assert.equal(store.snapshot().motion, null);
  assert.equal(store.snapshot().activityOpen, false);
  store.update({ flow: 120, motion: true });
  for (const invalid of [
    null,
    [],
    "bad",
    {
      flow: "90",
      morph: NaN,
      response: Infinity,
      spikes: -1,
      size: 151,
      palette: "red",
      spotifyStyle: "unregistered",
      spotifyTarget: "local",
      motion: 1,
    },
  ]) {
    assert.equal(store.update(invalid).flow, 120);
    assert.equal(store.snapshot().motion, true);
    assert.equal(store.snapshot().spotifyStyle, "vesper");
    assert.equal(store.snapshot().spotifyTarget, "both");
  }
  assert.equal(store.update({ motion: null }).motion, null);
  const inherited = Object.create({ palette: "aurelia" });
  inherited.size = 65;
  assert.equal(store.update(inherited).palette, "halcyon");
  assert.equal(store.snapshot().size, 65);
});

test("corrupt, truncated, oversized, and non-object files recover with defaults", (t) => {
  const { file } = fixture(t);
  const VisualizerSettings = require(modulePath);
  const defaults = new VisualizerSettings(file).snapshot();
  for (const content of [
    "",
    '{"palette":',
    "null",
    "[]",
    "false",
    " ".repeat(20000) + '{"palette":"nyx"}',
  ]) {
    fs.writeFileSync(file, content);
    assert.deepEqual(new VisualizerSettings(file).snapshot(), defaults);
  }
});

test("failed atomic replacement leaves both the prior disk file and snapshot unchanged", (t) => {
  const { directory, file } = fixture(t);
  const VisualizerSettings = require(modulePath);
  new VisualizerSettings(file).update({ palette: "aurelia", flow: 130 });
  const original = fs.readFileSync(file, "utf8");
  const testModule = { exports: {} };
  new Function("require", "module", fs.readFileSync(modulePath, "utf8"))(
    (id) =>
      id === "node:fs"
        ? {
            ...fs,
            renameSync() {
              throw new Error("replacement denied");
            },
          }
        : require(id),
    testModule
  );
  const store = new testModule.exports(file);
  const before = store.snapshot();
  assert.throws(() => store.update({ flow: 20 }), /replacement denied/);
  assert.deepEqual(store.snapshot(), before);
  assert.equal(fs.readFileSync(file, "utf8"), original);
  assert.deepEqual(fs.readdirSync(directory), ["controls.json"]);
});

test("successive patches preserve ordering and do not overwrite unrelated controls", (t) => {
  const { file } = fixture(t);
  const VisualizerSettings = require(modulePath);
  const store = new VisualizerSettings(file);
  store.update({ flow: 20, response: 180 });
  store.update({ flow: 180, spikes: 160, size: 150 });
  store.update({ morph: 140, controlsOpen: true });
  assert.deepEqual(new VisualizerSettings(file).snapshot(), store.snapshot());
  assert.equal(store.snapshot().flow, 180);
  assert.equal(store.snapshot().response, 180);
});
