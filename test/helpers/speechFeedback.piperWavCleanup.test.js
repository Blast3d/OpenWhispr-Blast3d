const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  schedulePiperWavCleanup,
  sweepStalePiperWavs,
} = require("../../src/helpers/speechFeedback");

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-piper-wav-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("sweepStalePiperWavs removes old matching wavs and keeps fresh or unrelated names", (t) => {
  const dir = makeTempDir(t);
  const now = 1_700_000_000_000;
  const oldMatch = path.join(dir, "openwhispr-piper-12-340-abcd.wav");
  const freshMatch = path.join(dir, "openwhispr-piper-12-341-ef00.wav");
  const otherName = path.join(dir, "notes.wav");
  const wrongShape = path.join(dir, "openwhispr-piper-12-341.wav");
  for (const filePath of [oldMatch, freshMatch, otherName, wrongShape]) {
    fs.writeFileSync(filePath, "wav");
  }
  fs.utimesSync(oldMatch, new Date(now - 700000), new Date(now - 700000));
  fs.utimesSync(freshMatch, new Date(now), new Date(now));
  fs.utimesSync(otherName, new Date(now - 700000), new Date(now - 700000));
  fs.utimesSync(wrongShape, new Date(now - 700000), new Date(now - 700000));

  assert.equal(
    sweepStalePiperWavs({ directory: dir, olderThanMs: 600000, now, isProcessAlive: () => false }),
    1
  );
  assert.equal(fs.existsSync(oldMatch), false);
  assert.equal(fs.existsSync(freshMatch), true);
  assert.equal(fs.existsSync(otherName), true);
  assert.equal(fs.existsSync(wrongShape), true);
});

test("sweep keeps old clips owned by a live process and never follows a directory", (t) => {
  const dir = makeTempDir(t);
  const wavPath = path.join(dir, "openwhispr-piper-42-340-abcd.wav");
  fs.writeFileSync(wavPath, "wav");
  const now = Date.now();
  fs.utimesSync(wavPath, new Date(now - 700000), new Date(now - 700000));
  const directory = path.join(dir, "openwhispr-piper-43-340-abcd.wav");
  fs.mkdirSync(directory);
  fs.utimesSync(directory, new Date(now - 700000), new Date(now - 700000));
  const checked = [];
  assert.equal(
    sweepStalePiperWavs({
      directory: dir,
      now,
      isProcessAlive: (pid) => {
        checked.push(pid);
        return pid === 42;
      },
    }),
    0
  );
  assert.ok(checked.includes(42));
  assert.equal(fs.existsSync(wavPath), true);
  assert.equal(fs.statSync(directory).isDirectory(), true);
});

test("sweepStalePiperWavs never throws and returns zero for a missing directory", (t) => {
  const dir = makeTempDir(t);
  assert.equal(sweepStalePiperWavs({ directory: path.join(dir, "missing-subdir") }), 0);
});

test("schedulePiperWavCleanup removes a wav immediately", (t) => {
  const dir = makeTempDir(t);
  const wavPath = path.join(dir, "openwhispr-piper-1-2-aa.wav");
  fs.writeFileSync(wavPath, "wav");
  schedulePiperWavCleanup(wavPath);
  assert.equal(fs.existsSync(wavPath), false);
  assert.doesNotThrow(() => schedulePiperWavCleanup(wavPath));
});

test("schedulePiperWavCleanup retries unlink after 500 ms and 5 s", (t) => {
  if (typeof t.mock?.timers?.enable !== "function") {
    t.skip("mock.timers unavailable");
    return;
  }
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const dir = makeTempDir(t);
  const wavPath = path.join(dir, "openwhispr-piper-9-9-aa.wav");
  fs.writeFileSync(wavPath, "wav");
  const originalUnlink = fs.unlinkSync;
  let calls = 0;
  t.after(() => {
    fs.unlinkSync = originalUnlink;
  });
  fs.unlinkSync = (target, ...rest) => {
    if (path.resolve(target) === path.resolve(wavPath)) {
      calls += 1;
      if (calls < 3) {
        const err = new Error("EBUSY");
        err.code = "EBUSY";
        throw err;
      }
    }
    return originalUnlink(target, ...rest);
  };

  schedulePiperWavCleanup(wavPath);
  assert.equal(calls, 1);
  assert.equal(fs.existsSync(wavPath), true);
  t.mock.timers.tick(500);
  assert.equal(calls, 2);
  assert.equal(fs.existsSync(wavPath), true);
  t.mock.timers.tick(4500);
  assert.equal(calls, 3);
  assert.equal(fs.existsSync(wavPath), false);
});
