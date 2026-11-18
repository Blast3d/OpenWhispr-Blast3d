const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(
  path.join(__dirname, "../../src/hooks/useAudioRecording.js"),
  "utf8"
);

function harness() {
  const start = source.indexOf("  useEffect(() => {\n    let previousProfile");
  const end = source.indexOf("  // Announce the configured", start);
  assert.ok(start >= 0 && end > start);
  const requests = [],
    microphones = [],
    announcements = [];
  let subscriber, dispose;
  const settings = {
    audioProfile: "home",
    setAudioProfile(profile) {
      settings.audioProfile = profile;
      subscriber(settings);
    },
    setSelectedMicDevice(id) {
      microphones.push(id);
    },
    setMicrophoneSelectionMode() {},
  };
  const context = {
    useEffect(fn) {
      dispose = fn();
    },
    getSettings: () => settings,
    useSettingsStore: {
      subscribe(fn) {
        subscriber = fn;
        return () => {};
      },
      getState: () => settings,
    },
    navigator: {
      mediaDevices: { enumerateDevices: () => new Promise((resolve) => requests.push(resolve)) },
    },
    resolveProfileMicrophone: (devices, profile) =>
      devices.find((device) => device.profile === profile),
    speakFeedback: async (message) => announcements.push(message),
    logger: { warn() {} },
  };
  vm.runInNewContext(source.slice(start, end), context);
  return { settings, requests, microphones, announcements, dispose: () => dispose() };
}
const settle = () => new Promise(setImmediate);
test("an older profile lookup cannot replace the latest microphone", async () => {
  const h = harness();
  h.settings.setAudioProfile("away");
  h.settings.setAudioProfile("home");
  h.requests[1]([{ profile: "home", deviceId: "new-home" }]);
  await settle();
  h.requests[0]([{ profile: "away", deviceId: "old-away" }]);
  await settle();
  assert.deepEqual(h.microphones, ["new-home"]);
  assert.deepEqual(h.announcements, ["Home audio active."]);
});
for (const invalidation of ["custom", "cleanup"]) {
  test(`profile lookup is invalidated by ${invalidation}`, async () => {
    const h = harness();
    h.settings.setAudioProfile("away");
    if (invalidation === "custom") h.settings.setAudioProfile("custom");
    else h.dispose();
    h.requests[0]([{ profile: "away", deviceId: "old-away" }]);
    await settle();
    assert.deepEqual(h.microphones, []);
    assert.deepEqual(h.announcements, []);
  });
}
test("an unavailable obsolete profile cannot reset a newer selection to custom", async () => {
  const h = harness();
  h.settings.setAudioProfile("away");
  h.settings.setAudioProfile("home");
  h.requests[1]([{ profile: "home", deviceId: "new-home" }]);
  await settle();
  h.requests[0]([]);
  await settle();
  assert.equal(h.settings.audioProfile, "home");
  assert.deepEqual(h.announcements, ["Home audio active."]);
});
