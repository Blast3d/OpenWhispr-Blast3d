const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { parse } = require("dotenv");

function harness(initialEnv) {
  const env = { ...initialEnv };
  const userData = path.resolve("test-user-data");
  const envPath = path.join(userData, ".env");
  const files = new Map();
  const hooks = {};
  const commits = [];
  const dependencies = {
    path,
    fs: { existsSync: (file) => files.has(file) },
    "fs/promises": {
      readFile: async (file) => {
        assert.equal(file, envPath);
        if (hooks.readError) throw hooks.readError;
        if (!files.has(file)) throw Object.assign(new Error("Missing fixture"), { code: "ENOENT" });
        return files.get(file);
      },
      writeFile: async (file, text) => {
        assert.equal(file, `${envPath}.tmp`, "Only the synthetic environment may be written");
        if (hooks.writeError) throw hooks.writeError;
        files.set(file, text);
      },
      rename: async (from, to) => {
        assert.equal(from, `${envPath}.tmp`);
        assert.equal(to, envPath);
        assert.ok(files.has(from));
        await hooks.beforeRename?.();
        if (hooks.renameError) throw hooks.renameError;
        files.set(to, files.get(from));
        commits.push(files.get(to));
        files.delete(from);
      },
    },
    electron: { app: { getPath: () => userData } },
    "./debugLogger": { debug() {}, info() {}, warn() {}, error() {} },
    "./i18nMain": { normalizeUiLanguage: (value) => value },
    "./secretCrypto": { isAvailable: () => false },
    "../config/secretKeys": { BYOK_API_KEYS: [] },
    dotenv: {
      config: ({ path: file, override = false }) => {
        if (!files.has(file)) return { parsed: {} };
        assert.equal(file, envPath, "Only the synthetic environment may be loaded");
        const parsed = parse(files.get(file));
        for (const [key, value] of Object.entries(parsed)) {
          if (override || env[key] === undefined) env[key] = value;
        }
        return { parsed };
      },
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "../../src/helpers/environment.js"), "utf8"),
    {
      module,
      __dirname: path.resolve("test-app/helpers"),
      process: { env, resourcesPath: path.resolve("test-resources") },
      require: (id) => {
        assert.ok(dependencies[id], `Unexpected dependency ${id}`);
        return dependencies[id];
      },
    }
  );
  return { EnvironmentManager: module.exports, env, files, envPath, hooks, commits };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("helper off/on commits after an older generic save and before later generic jobs", async () => {
  const h = harness({ OPENWHISPR_HELPER_READBACK_ENABLED: "true", START_MINIMIZED: "false" });
  const manager = new h.EnvironmentManager();
  const enteredRename = deferred();
  const releaseRename = deferred();
  h.hooks.beforeRename = () => {
    delete h.hooks.beforeRename;
    enteredRename.resolve();
    return releaseRename.promise;
  };
  const older = manager.saveAllKeysToEnvFile();
  await enteredRename.promise;
  const off = manager.saveHelperReadbackEnabled(false);
  const afterOff = manager.saveAllKeysToEnvFile();
  const on = manager.saveHelperReadbackEnabled(true);
  const afterOn = manager.saveAllKeysToEnvFile();
  assert.equal(h.env.OPENWHISPR_HELPER_READBACK_ENABLED, "true", "Pending writes cannot publish live state");
  releaseRename.resolve();
  await Promise.all([older, off, afterOff, on, afterOn]);
  assert.deepEqual(h.commits.map((text) => parse(text).OPENWHISPR_HELPER_READBACK_ENABLED), ["true", "false", "false", "true", "true"]);
  assert.equal(h.env.OPENWHISPR_HELPER_READBACK_ENABLED, "true");
  assert.equal(parse(h.files.get(h.envPath)).OPENWHISPR_HELPER_READBACK_ENABLED, "true");
});

test("helper toggle edits only its key while preserving unknown lines and newline style", async () => {
  const h = harness({ OPENWHISPR_HELPER_READBACK_ENABLED: "true" });
  const manager = new h.EnvironmentManager();
  const before = "# Keep this comment\r\nUNKNOWN_SETTING=custom value\r\nexport OPENWHISPR_HELPER_READBACK_ENABLED = true # old\r\n\r\nOTHER_SETTING='literal # value'\r\nOPENWHISPR_HELPER_READBACK_ENABLED=true\r\n# Keep this final comment";
  h.files.set(h.envPath, before);
  await manager.saveHelperReadbackEnabled(false);
  const expected = "# Keep this comment\r\nUNKNOWN_SETTING=custom value\r\nOPENWHISPR_HELPER_READBACK_ENABLED=false\r\n\r\nOTHER_SETTING='literal # value'\r\n# Keep this final comment";
  assert.equal(h.files.get(h.envPath), expected);
  assert.equal(h.env.OPENWHISPR_HELPER_READBACK_ENABLED, "false");
  await manager.saveHelperReadbackEnabled(true);
  assert.equal(h.files.get(h.envPath), expected.replace("OPENWHISPR_HELPER_READBACK_ENABLED=false", "OPENWHISPR_HELPER_READBACK_ENABLED=true"));
});

test("helper toggle creates a missing file and appends safely after an unknown final line", async () => {
  for (const before of [undefined, "UNKNOWN_SETTING=unchanged"]) {
    const h = harness({});
    const manager = new h.EnvironmentManager();
    if (before !== undefined) h.files.set(h.envPath, before);
    await manager.saveHelperReadbackEnabled(false);
    assert.equal(h.files.get(h.envPath), `${before === undefined ? "" : before + "\n"}OPENWHISPR_HELPER_READBACK_ENABLED=false\n`);
    assert.equal(h.env.OPENWHISPR_HELPER_READBACK_ENABLED, "false");
  }
});

test("helper toggle leaves matching text inside an unrelated multiline value untouched", async () => {
  const h = harness({ OPENWHISPR_HELPER_READBACK_ENABLED: "true" });
  const manager = new h.EnvironmentManager();
  const unknown = 'UNKNOWN_SETTING="first line\nOPENWHISPR_HELPER_READBACK_ENABLED=literal text\nlast line" # preserve\n';
  h.files.set(h.envPath, unknown + "OPENWHISPR_HELPER_READBACK_ENABLED=true\n");
  await manager.saveHelperReadbackEnabled(false);
  assert.equal(h.files.get(h.envPath), unknown + "OPENWHISPR_HELPER_READBACK_ENABLED=false\n");
});

for (const failure of ["readError", "writeError", "renameError"]) {
  test(`helper ${failure} preserves committed file and live state, and later saves recover`, async () => {
    const h = harness({ OPENWHISPR_HELPER_READBACK_ENABLED: "true" });
    const manager = new h.EnvironmentManager();
    const before = "UNKNOWN_SETTING=keep me\nOPENWHISPR_HELPER_READBACK_ENABLED=true\n";
    h.files.set(h.envPath, before);
    h.hooks[failure] = Object.assign(new Error("Synthetic storage failure"), { code: "EACCES" });
    await assert.rejects(manager.saveHelperReadbackEnabled(false), /Synthetic storage failure/);
    assert.equal(h.files.get(h.envPath), before);
    assert.equal(h.env.OPENWHISPR_HELPER_READBACK_ENABLED, "true");
    assert.equal(h.commits.length, 0);
    delete h.hooks[failure];
    await manager.saveHelperReadbackEnabled(false);
    assert.equal(h.files.get(h.envPath), before.replace("ENABLED=true", "ENABLED=false"));
    assert.equal(h.env.OPENWHISPR_HELPER_READBACK_ENABLED, "false");
  });
}

test("helper persistence accepts only booleans", async () => {
  const h = harness({ OPENWHISPR_HELPER_READBACK_ENABLED: "false" });
  const manager = new h.EnvironmentManager();
  for (const invalid of ["true", 1, null, undefined]) {
    await assert.rejects(async () => manager.saveHelperReadbackEnabled(invalid), /boolean/);
  }
  assert.equal(h.files.size, 0);
  assert.equal(h.env.OPENWHISPR_HELPER_READBACK_ENABLED, "false");
});

for (const enabled of ["true", "false"]) {
  test(`an unrelated preference save preserves all readback voices and helper enabled=${enabled} across restart`, async () => {
    const expected = {
      OPENWHISPR_HELPER_READBACK_ENABLED: enabled,
      OPENWHISPR_HELPER_PIPER_VOICE: "C:\\Test Voices\\helper-lessac.onnx",
      OPENWHISPR_CLAUDE_PIPER_VOICE: "C:\\Test Voices\\ryan.onnx",
      OPENWHISPR_ANTIGRAVITY_PIPER_VOICE: "C:\\Test Voices\\ljspeech.onnx",
      OPENWHISPR_TTS_BACKEND: "piper-only",
      OPENWHISPR_PIPER_PATH: "C:\\Test Piper\\piper.exe",
      OPENWHISPR_PIPER_VOICE: "C:\\Test Voices\\main-cori.onnx",
      OPENWHISPR_PIPER_OUTPUT_DEVICE: "Test speakers",
      OPENWHISPR_CONTACTS_PATH: "C:\\Test Contacts\\contacts.local.json",
      OPENWHISPR_DISCORD_NOTIFICATION_SENDER: "ExampleRouter",
    };
    const h = harness(expected);
    const manager = new h.EnvironmentManager();
    const save = manager.saveAllKeysToEnvFile.bind(manager);
    let pendingSave;
    manager.saveAllKeysToEnvFile = () => { pendingSave = save(); return pendingSave; };

    manager.saveStartMinimized(true);
    assert.ok(pendingSave, "The unrelated preference must exercise the generic save");
    await pendingSave;
    const persisted = parse(h.files.get(h.envPath));
    assert.equal(persisted.START_MINIMIZED, "true");
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(persisted[key], value, `${key} must survive a generic preference save`);
    }

    for (const key of Object.keys(h.env)) delete h.env[key];
    const restarted = new h.EnvironmentManager();
    assert.equal(restarted.getStartMinimized(), true);
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(h.env[key], value, `${key} must restore after restart`);
    }
    assert.equal(h.files.size, 1, "Only the final synthetic .env remains");
  });
}
