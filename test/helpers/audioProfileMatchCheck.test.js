const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

test("profile checks report zero, one and ambiguous matches without selecting or acquiring audio", async () => {
  const { inspectProfileMicrophone } = await import("../../src/helpers/audioProfiles.js");
  let devices = [];
  let enumerations = 0;
  const media = {
    enumerateDevices: async () => {
      enumerations++;
      return devices;
    },
    getUserMedia: () => assert.fail("A match check must not open the mic"),
  };
  assert.equal((await inspectProfileMicrophone("home", media)).status, "missing");
  devices = [
    { kind: "audioinput", label: "Microphone (Arctis Nova Elite) (USB)" },
    { kind: "audioinput", label: "CABLE Output (VB)" },
  ];
  assert.equal((await inspectProfileMicrophone("home", media)).status, "unique");
  assert.deepEqual((await inspectProfileMicrophone("away", media)).matches, ["CABLE Output (VB)"]);
  devices.push({ kind: "audioinput", label: "Microphone (Arctis Nova Elite) (second)" });
  assert.equal((await inspectProfileMicrophone("home", media)).status, "ambiguous");
  const before = enumerations;
  assert.equal((await inspectProfileMicrophone("invalid", media)).status, "unknown-profile");
  assert.equal(enumerations, before);
  devices = [{ kind: "audioinput", label: "" }];
  assert.equal((await inspectProfileMicrophone("home", media)).status, "unlabeled");
  assert.equal(
    (
      await inspectProfileMicrophone("home", {
        enumerateDevices: async () => {
          throw new Error("Permission denied");
        },
      })
    ).status,
    "unavailable"
  );
});

test("profile check UI presents both checks and explains that activation is separate", async (t) => {
  installBrowserGlobals(t);
  const vite = await createRendererServer(t);
  const { default: View } = await vite.ssrLoadModule("/components/AudioProfileMatchCheck.tsx");
  const html = renderToStaticMarkup(React.createElement(View));
  assert.match(html, /Check Home microphone/);
  assert.match(html, /Check Away microphone/);
  assert.match(html, /Use Home or Away above to activate a profile/);
});
