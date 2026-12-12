"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  readArchive,
  isFresh,
  reserveIdeas,
  finishIdeas,
} = require("../../src/helpers/startupIdeaArchive");

const A = [
  {
    kind: "code",
    text: "Build a CLI that summarizes git commit history",
    url: "https://github.com/example/gitsum",
    title: "gitsum",
  },
  {
    kind: "app",
    text: "Create a habit tracker that syncs with calendar events",
    url: "https://apps.example.org/habits",
    title: "Habits",
  },
  {
    kind: "news",
    text: "Researchers release an open benchmark for speech recognition",
    url: "https://news.example.net/asr-benchmark",
    title: "ASR benchmark",
  },
];
const B = [
  {
    kind: "code",
    text: "Write a fuzzer for JSON parsers using property tests",
    url: "https://github.com/example/jsonfuzz",
    title: "jsonfuzz",
  },
  {
    kind: "app",
    text: "Design a recipe planner that reduces grocery waste",
    url: "https://apps.example.org/recipes",
    title: "Recipes",
  },
  {
    kind: "news",
    text: "City council approves solar panels on public schools",
    url: "https://news.example.net/solar-schools",
    title: "Solar schools",
  },
];

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ideas-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const file = (dir) => path.join(dir, "startup-ideas.json");

test("reserves independent fresh trios on disk", (t) => {
  const dir = tmpDir(t);
  assert.deepEqual(readArchive(dir), { version: 1, legacy: [], entries: [] });
  const a = reserveIdeas(dir, A);
  const b = reserveIdeas(dir, B);
  assert.ok(a.ok && b.ok);
  assert.notEqual(a.id, b.id);
  const disk = JSON.parse(fs.readFileSync(file(dir), "utf8"));
  assert.deepEqual(
    disk.entries.map((e) => e.status),
    ["reserved", "reserved"]
  );
  assert.deepEqual(disk.entries[0].ideas, A);
  assert.ok(Date.parse(disk.entries[1].reservedAt));
  assert.deepEqual(fs.readdirSync(dir), ["startup-ideas.json"]); // no stray temp files
});

test("rejects normalized repeats, paraphrases and same sources", (t) => {
  const dir = tmpDir(t);
  assert.ok(reserveIdeas(dir, A).ok);
  const before = fs.readFileSync(file(dir), "utf8");
  const variants = {
    casePunctuationSwap: [
      { ...B[0], text: "CREATE a CLI that summarises Git commit history!!!" },
      B[1],
      B[2],
    ],
    sameSource: [
      { ...B[0], url: "http://www.GitHub.com/example/gitsum/?utm_source=feed#top" },
      B[1],
      B[2],
    ],
    withinTrio: [B[0], { ...B[1], text: B[0].text.toUpperCase() }, B[2]],
  };
  for (const [name, ideas] of Object.entries(variants)) {
    assert.equal(isFresh(readArchive(dir), ideas), false, name);
    const r = reserveIdeas(dir, ideas);
    assert.equal(r.ok, false, name);
    assert.match(r.reason, /^(code|app|news): repeated (source|idea)$/);
  }
  assert.equal(fs.readFileSync(file(dir), "utf8"), before);
  assert.equal(isFresh(readArchive(dir), B), true);
});

test("pending survives restart; only the matching reserved id transitions", (t) => {
  const dir = tmpDir(t);
  const a = reserveIdeas(dir, A);
  delete require.cache[require.resolve("../../src/helpers/startupIdeaArchive")]; // simulated restart
  const m = require("../../src/helpers/startupIdeaArchive");
  const reloaded = m.readArchive(dir);
  assert.equal(reloaded.entries[0].status, "reserved");
  assert.equal(m.isFresh(reloaded, A), false);
  assert.equal(m.finishIdeas(dir, "stale-or-unknown-id", true), false);
  const b = m.reserveIdeas(dir, B);
  assert.equal(m.finishIdeas(dir, a.id, true), true);
  assert.equal(m.finishIdeas(dir, b.id, false), true);
  assert.equal(m.finishIdeas(dir, a.id, false), false); // final states do not change
  assert.equal(m.finishIdeas(dir, b.id, true), false);
  const [ea, eb] = m.readArchive(dir).entries;
  assert.equal(ea.status, "played");
  assert.equal(ea.ideas[2].url, A[2].url);
  assert.equal(ea.ideas[2].title, A[2].title);
  assert.ok(Date.parse(ea.finishedAt));
  assert.equal(eb.status, "interrupted");
  assert.equal(m.isFresh(m.readArchive(dir), B), false);
});

test("unreadable or corrupt archive is never overwritten", (t) => {
  const dir = tmpDir(t);
  const corrupt = '{"version":1,"entries":[';
  fs.writeFileSync(file(dir), corrupt);
  assert.throws(() => reserveIdeas(dir, A), SyntaxError);
  assert.equal(fs.readFileSync(file(dir), "utf8"), corrupt);
  fs.writeFileSync(file(dir), '{"entries":{}}');
  assert.throws(() => reserveIdeas(dir, A), /unexpected shape/);
  assert.throws(() => finishIdeas(dir, "x", true), /unexpected shape/);
  fs.rmSync(file(dir));
  fs.mkdirSync(file(dir)); // read error that is not ENOENT
  assert.throws(() => readArchive(dir));
  assert.throws(() => reserveIdeas(dir, A));
  assert.ok(fs.statSync(file(dir)).isDirectory());
});

test("imports known legacy suggestions without claiming successful playback", (t) => {
  const dir = tmpDir(t);
  fs.writeFileSync(path.join(dir, "startup-greeting-index"), "23");
  const archive = readArchive(dir);
  assert.equal(archive.legacy.length, 18);
  assert.deepEqual(archive.entries, []);
  assert.equal(
    isFresh(archive, [
      { ...A[0], text: "Create a local viewer for comparing drone flight logs!" },
      A[1],
      A[2],
    ]),
    false
  );
  assert.ok(reserveIdeas(dir, A).ok);
  assert.deepEqual(readArchive(dir).legacy, archive.legacy);
});
