const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

function load(name, mocks, extra = {}) {
  const filename = path.resolve(__dirname, "../../src/helpers", name);
  const sourceRequire = createRequire(filename);
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module,
      exports: module.exports,
      Buffer,
      process: { env: {} },
      __dirname: path.dirname(filename),
      require: (id) => (id in mocks ? mocks[id] : sourceRequire(id)),
      ...extra,
    },
    { filename }
  );
  return module.exports;
}

function environment(t, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-secret-persistence-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const Environment = load("environment.js", {
    electron: { app: { getPath: () => dir } },
    "fs/promises": { ...fsp, ...overrides },
    "./i18nMain": {},
    "./debugLogger": { error() {} },
    "./secretCrypto": { isAvailable: () => true, encrypt: (s) => Buffer.from(s) },
  });
  return { dir, make: () => Object.create(Environment.prototype) };
}

function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test("secret save acknowledgement waits for durable persistence", async (t) => {
  const entered = deferred(),
    release = deferred();
  const f = environment(t, {
    async rename(...args) {
      entered.resolve();
      await release.promise;
      return fsp.rename(...args);
    },
  });
  const env = f.make();
  let settled = false;
  const save = Promise.resolve(env.saveOpenAIKey("synthetic-key")).then(() => {
    settled = true;
  });
  await entered.promise;
  const premature = settled;
  release.resolve();
  await save;
  assert.equal(premature, false);
});

test("clear waits behind pending secret save across manager instances", async (t) => {
  const entered = deferred(),
    release = deferred();
  const f = environment(t, {
    async rename(...args) {
      entered.resolve();
      await release.promise;
      return fsp.rename(...args);
    },
  });
  const first = f.make(),
    second = f.make();
  const save = first.saveOpenAIKey("synthetic-key");
  await entered.promise;
  const clear = second.saveOpenAIKey("");
  await new Promise((r) => setImmediate(r));
  release.resolve();
  await Promise.all([save, clear]);
  assert.equal(fs.existsSync(path.join(f.dir, "secure-keys/OPENAI_API_KEY.enc")), false);
  assert.equal(second.getOpenAIKey(), "");
});

test("secret persistence errors reach callers and a later save can succeed", async (t) => {
  let fail = true;
  const f = environment(t, {
    async rename(...args) {
      if (fail) throw new Error("synthetic write failure");
      return fsp.rename(...args);
    },
  });
  const env = f.make();
  await assert.rejects(Promise.resolve(env.saveOpenAIKey("first")), /synthetic write failure/);
  assert.equal(env.getOpenAIKey(), "");
  fail = false;
  await env.saveOpenAIKey("second");
  assert.equal(
    fs.readFileSync(path.join(f.dir, "secure-keys/OPENAI_API_KEY.enc"), "utf8"),
    "second"
  );
});

test("clear all waits behind pending secret writes", async (t) => {
  const entered = deferred(),
    release = deferred();
  const f = environment(t, {
    async rename(...args) {
      entered.resolve();
      await release.promise;
      return fsp.rename(...args);
    },
  });
  const env = f.make();
  const save = env.saveOpenAIKey("synthetic-key");
  await entered.promise;
  const clear = env.clearAllPersistedData();
  await new Promise((r) => setImmediate(r));
  release.resolve();
  await Promise.allSettled([save, clear]);
  assert.equal(fs.existsSync(path.join(f.dir, "secure-keys")), false);
  assert.equal(env.getOpenAIKey(), "");
});

for (const retrieval of ["missing", "throws"]) {
  test(`master key recovers existing backup when keyring ${retrieval}`, (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-key-recovery-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(path.join(dir, "secure-keys"));
    const key = Buffer.alloc(32, 7),
      backup = path.join(dir, "secure-keys/master-key-backup.enc");
    fs.writeFileSync(backup, key.toString("base64"));
    let writes = 0;
    const secret = load("secretCrypto.js", {
      electron: {
        app: { getPath: () => dir },
        safeStorage: {
          isEncryptionAvailable: () => true,
          encryptString: (s) => Buffer.from(s),
          decryptString: (b) => b.toString(),
        },
      },
      "@napi-rs/keyring": {
        Entry: class {
          getPassword() {
            if (retrieval === "throws") throw new Error("locked");
            return null;
          }
          setPassword() {
            writes++;
          }
        },
      },
      "./debugLogger": { warn() {}, info() {} },
    });
    const crypto = require("node:crypto"),
      iv = Buffer.alloc(12, 1);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([cipher.update("synthetic-old-secret"), cipher.final()]);
    const result = secret.decrypt(Buffer.concat([iv, cipher.getAuthTag(), ciphertext]));
    assert.equal(result.value, "synthetic-old-secret");
    assert.equal(writes, 0);
    assert.equal(fs.readFileSync(backup, "utf8"), key.toString("base64"));
  });
}

for (const retrieval of ["missing", "throws"]) {
  test(`unreadable backup is preserved when keyring ${retrieval}`, (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-key-corrupt-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(path.join(dir, "secure-keys"));
    const backup = path.join(dir, "secure-keys/master-key-backup.enc");
    fs.writeFileSync(backup, "unreadable backup");
    let writes = 0;
    const secret = load("secretCrypto.js", {
      electron: {
        app: { getPath: () => dir },
        safeStorage: {
          isEncryptionAvailable: () => true,
          encryptString: (s) => Buffer.from(s),
          decryptString() {
            throw new Error("cannot decrypt");
          },
        },
      },
      "@napi-rs/keyring": {
        Entry: class {
          getPassword() {
            if (retrieval === "throws") throw new Error("locked");
            return null;
          }
          setPassword() {
            writes++;
          }
        },
      },
      "./debugLogger": { warn() {}, info() {} },
    });
    secret.isAvailable();
    assert.equal(writes, 0);
    assert.equal(fs.readFileSync(backup, "utf8"), "unreadable backup");
  });
}
