const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { extractFunctionSource } = require("./harness/functionSource");
const source = fs.readFileSync(require.resolve("../../src/hooks/useAudioRecording"), "utf8");
test("unsolicited startup/profile feedback is held while the microphone is busy", async () => {
  const spoken = [],
    state = { isRecording: true };
  const context = {
    appServicesShuttingDownRef: { current: false },
    audioManagerRef: { current: { getState: () => state } },
    startLockRef: { current: false },
    stopLockRef: { current: false },
    alwaysListeningOutputInFlightRef: { current: false },
    responseReadbackWaitingRef: { current: false },
    getSettings: () => ({ handsFreeSpokenCommands: true, spokenFeedbackEnabled: true }),
    getProfilePiperOutputDevice: () => "",
    logger: { warn() {} },
    window: {
      electronAPI: {
        speakText: async (...args) => {
          spoken.push(args);
          return { success: true };
        },
      },
    },
  };
  const speak = vm.runInNewContext(`(${extractFunctionSource(source, "speakFeedback")})`, context);
  assert.equal(
    (await speak("Home audio active.", undefined, { onlyWhenIdle: true })).skipped,
    true
  );
  assert.deepEqual(spoken, []);
  state.isRecording = false;
  assert.equal(
    (await speak("Home audio active.", undefined, { onlyWhenIdle: true })).success,
    true
  );
  assert.equal(spoken.length, 1);
  assert.equal("onlyWhenIdle" in spoken[0][1], false);
});
