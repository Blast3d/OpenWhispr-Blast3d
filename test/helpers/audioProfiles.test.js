const test = require("node:test");
const assert = require("node:assert/strict");
const load = () => import("../../src/helpers/audioProfiles.js");

test("home and away profiles resolve their dedicated Piper outputs", async () => {
  const { getProfilePiperOutputDevice } = await load();
  assert.equal(getProfilePiperOutputDevice("home"), "Arctis Nova Elite Device");
  assert.equal(getProfilePiperOutputDevice("away"), "Voicemeeter Input");
});

test("profiles select the intended microphone without confusing the two routes", async () => {
  const { resolveProfileMicrophone } = await load();
  const devices = [
    { kind: "audioinput", deviceId: "cable", label: "CABLE Output (VB-Audio Virtual Cable)" },
    { kind: "audioinput", deviceId: "arctis", label: "Microphone (Arctis Nova Elite) (1038:2244)" },
  ];
  assert.equal(resolveProfileMicrophone(devices, "home")?.deviceId, "arctis");
  assert.equal(resolveProfileMicrophone(devices, "away")?.deviceId, "cable");
});
