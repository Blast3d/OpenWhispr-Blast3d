const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const {
  getHelperReadbackSettings,
  setHelperReadbackEnabled,
} = require("../../src/helpers/helperReadbackSettings");

test("helper preference persists before changing and requires an available distinct voice", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-helper-settings-"));
  const env = {
    OPENWHISPR_HELPER_READBACK_ENABLED: "false",
    OPENWHISPR_PIPER_PATH: path.join(dir, "piper.exe"),
    OPENWHISPR_PIPER_VOICE: path.join(dir, "main.onnx"),
    OPENWHISPR_HELPER_PIPER_VOICE: path.join(dir, "helper.onnx"),
  };
  const old = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const writes = [];
  const persist = async (enabled) => {
    writes.push(enabled);
    process.env.OPENWHISPR_HELPER_READBACK_ENABLED = String(enabled);
  };
  assert.deepEqual(getHelperReadbackSettings(), { enabled: false, available: false });
  await assert.rejects(setHelperReadbackEnabled(true, persist), /different Piper voice/);
  assert.deepEqual(writes, []);
  for (const file of [
    env.OPENWHISPR_PIPER_PATH,
    env.OPENWHISPR_HELPER_PIPER_VOICE,
    `${env.OPENWHISPR_HELPER_PIPER_VOICE}.json`,
  ]) {
    fs.writeFileSync(file, "synthetic fixture");
  }
  await assert.rejects(setHelperReadbackEnabled("true", persist), /boolean/);
  await assert.rejects(
    setHelperReadbackEnabled(true, async () => {
      throw new Error("disk full");
    }),
    /disk full/
  );
  assert.equal(getHelperReadbackSettings().enabled, false);
  assert.deepEqual(await setHelperReadbackEnabled(true, persist), {
    enabled: true,
    available: true,
  });
  assert.deepEqual(writes, [true]);
  process.env.OPENWHISPR_PIPER_VOICE = env.OPENWHISPR_HELPER_PIPER_VOICE;
  assert.equal(
    getHelperReadbackSettings().available,
    false,
    "same voice cannot be presented as a distinct helper voice"
  );
  assert.equal((await setHelperReadbackEnabled(false, persist)).enabled, false);
  assert.deepEqual(writes, [true, false], "off remains available even if the voice disappears");
});

test("saving the helper preference cannot replace an unreadable existing environment file", () => {
  const source = fs.readFileSync(path.join(__dirname, "../../src/helpers/ipcHandlers.js"), "utf8");
  const start = source.indexOf("function writeEnvValue(");
  const end = source.indexOf("function applyAutoSubmitCommand(", start);
  assert.ok(start >= 0 && end > start);
  const writes = [];
  const state = { source: "KEEP_THIS=existing\n", readError: null };
  const context = {
    path,
    fs: {
      readFileSync: () => {
        if (state.readError)
          throw Object.assign(new Error("cannot read"), { code: state.readError });
        return state.source;
      },
      mkdirSync() {},
      writeFileSync: (_file, text) => writes.push(text),
    },
  };
  vm.runInNewContext(`${source.slice(start, end)}\nthis.save = writeEnvValue;`, context);
  context.save("synthetic.env", "OPENWHISPR_HELPER_READBACK_ENABLED", "true");
  assert.match(writes[0], /KEEP_THIS=existing/);
  assert.match(writes[0], /OPENWHISPR_HELPER_READBACK_ENABLED=true/);
  state.readError = "EACCES";
  assert.throws(
    () => context.save("synthetic.env", "OPENWHISPR_HELPER_READBACK_ENABLED", "false"),
    /cannot read/
  );
  assert.equal(writes.length, 1, "an unreadable file must never be replaced with one key");
  state.readError = "ENOENT";
  context.save("synthetic.env", "OPENWHISPR_HELPER_READBACK_ENABLED", "false");
  assert.equal(writes.length, 2, "a genuinely new file can be created");
});
