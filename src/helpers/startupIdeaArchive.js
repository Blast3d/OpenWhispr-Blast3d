"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const FILE = "startup-ideas.json";
const KINDS = ["code", "app", "news"];
const SIMILAR = 0.85; // Dice threshold on character bigrams of canonical text
const STOP = new Set(
  "a an the to of for and or in on with by from your you that this is it into using via".split(" ")
);
const SYN =
  /^(build|built|builds|building|create|created|creates|creating|make|made|makes|making|develop|developed|develops|developing)$/;

function tokens(text) {
  return String(text)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter((w) => w && !STOP.has(w))
    .map((w) => (SYN.test(w) ? "build" : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w));
}

function canonText(text) {
  return [...new Set(tokens(text))].sort().join(" ");
}

function bigrams(s) {
  const out = new Set();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
}

function similar(a, b) {
  if (a === b) return true;
  const A = bigrams(a),
    B = bigrams(b);
  if (!A.size || !B.size) return false;
  let shared = 0;
  for (const g of A) if (B.has(g)) shared++;
  return (2 * shared) / (A.size + B.size) >= SIMILAR;
}

function canonUrl(raw) {
  try {
    const u = new URL(String(raw).trim());
    for (const k of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$|ref$)/i.test(k)) u.searchParams.delete(k);
    }
    u.searchParams.sort();
    return `${u.host.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch {
    return String(raw).trim().toLowerCase();
  }
}

// Copies only the four known fields so untrusted extras never reach disk.
function checkIdeas(ideas) {
  if (!Array.isArray(ideas) || ideas.length !== 3)
    throw new TypeError("expected exactly three ideas");
  return ideas.map((idea, i) => {
    const { kind, text, url, title } = idea || {};
    if (kind !== KINDS[i] || ![text, url, title].every((v) => typeof v === "string" && v.trim())) {
      throw new TypeError(`invalid idea at index ${i}`);
    }
    return { kind, text, url, title };
  });
}

// The old counter recorded claims only. Keep inferred legacy items out of the played log.
const legacyLists = [
  [
    "Build a tool that maps a folder of survey photos",
    "Make a voice shortcut that turns a rough note into a task",
    "Build a local viewer for comparing drone flight logs",
    "Prototype a test dashboard that groups failures by cause",
    "Make a utility that checks a CSV before importing it",
  ],
  [
    "Sketch a weekend app that tracks 3D prints and material use",
    "Design a field checklist that works offline",
    "Prototype a personal dashboard for projects and deadlines",
    "Make a pocket app for recording measurements by voice",
    "Build a small app that turns screenshots into searchable notes",
    "Make a desktop timer with a quick voice note at the end",
  ],
  [
    "Get a quick news brief on local AI tools",
    "Catch up on drone and mapping news",
    "Get a quick brief on updates to VS Code and its coding assistants",
    "Catch up on open-source speech recognition",
    "Get a short brief on what's new in 3D printing",
    "Catch up on browser and web development news",
    "Get a quick brief on recent Windows developer tools",
  ],
];

function legacySuggestions(dir) {
  let index;
  try {
    index = fs.readFileSync(path.join(dir, "startup-greeting-index"), "utf8").trim();
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
  if (!/^\d{1,3}$/.test(index)) return [];
  return legacyLists.flatMap((list) => list.slice(0, Number(index) || list.length));
}

function readArchive(dir) {
  let raw;
  try {
    raw = fs.readFileSync(path.join(dir, FILE), "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return { version: 1, legacy: legacySuggestions(dir), entries: [] };
    throw err;
  }
  const data = JSON.parse(raw); // corrupt JSON throws; never treated as empty
  const valid =
    data &&
    data.version === 1 &&
    Array.isArray(data.legacy) &&
    data.legacy.every((t) => typeof t === "string") &&
    Array.isArray(data.entries) &&
    data.entries.every(
      (e) =>
        e &&
        typeof e.id === "string" &&
        ["reserved", "played", "interrupted"].includes(e.status) &&
        checkIdeas(e.ideas).length === 3
    );
  if (!valid) throw new Error(`${FILE} has an unexpected shape; refusing to overwrite it`);
  return data;
}

function writeArchive(dir, archive) {
  const file = path.join(dir, FILE);
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(archive, null, 2) + "\n", { flag: "wx", flush: true });
    fs.renameSync(tmp, file); // atomic replace; old file stays intact on failure
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {}
    throw err;
  }
}

// Every archived entry counts as used: reserved, played and interrupted alike.
// Reasons never echo untrusted text.
function findConflict(archive, ideas) {
  const seen = archive.entries
    .flatMap((e) => e.ideas)
    .map((i) => ({ text: canonText(i.text), url: canonUrl(i.url) }));
  for (const text of archive.legacy) seen.push({ text: canonText(text) });
  for (const idea of ideas) {
    const text = canonText(idea.text),
      url = canonUrl(idea.url);
    for (const prev of seen) {
      if (prev.url === url) return `${idea.kind}: repeated source`;
      if (similar(prev.text, text)) return `${idea.kind}: repeated idea`;
    }
    seen.push({ text, url });
  }
  return null;
}

function isFresh(archive, ideas) {
  return findConflict(archive, checkIdeas(ideas)) === null;
}

function reserveIdeas(dir, ideas, jobId) {
  const clean = checkIdeas(ideas);
  const archive = readArchive(dir);
  const reason = findConflict(archive, clean);
  if (reason) return { ok: false, reason };
  const entry = {
    id: randomUUID(),
    jobId,
    status: "reserved",
    reservedAt: new Date().toISOString(),
    finishedAt: null,
    ideas: clean,
  };
  archive.entries.push(entry);
  writeArchive(dir, archive);
  return { ok: true, id: entry.id };
}

function finishIdeas(dir, id, played) {
  if (typeof id !== "string" || typeof played !== "boolean")
    throw new TypeError("expected id string and played boolean");
  const archive = readArchive(dir);
  const entry = archive.entries.find((e) => e.id === id);
  if (!entry || entry.status !== "reserved") return false;
  entry.status = played ? "played" : "interrupted";
  entry.finishedAt = new Date().toISOString();
  writeArchive(dir, archive);
  return true;
}

module.exports = { readArchive, isFresh, reserveIdeas, finishIdeas };
