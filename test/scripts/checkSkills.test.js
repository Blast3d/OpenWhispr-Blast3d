"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

async function loadValidator() {
  const modUrl = pathToFileURL(path.resolve(__dirname, "../../scripts/check-skills.mjs")).href;
  return import(modUrl);
}

test("repository OpenWhispr skills pass hygiene, frontmatter, and byte-parity checks", async () => {
  const { checkRepoSkills } = await loadValidator();
  const res = await checkRepoSkills(path.resolve(__dirname, "../.."));
  assert.deepEqual(res.errors, []);
  const names = res.checked.map((skill) => skill.name);
  for (const name of [
    "lean-skill-authoring",
    "openwhispr-agent-watchers",
    "openwhispr-hands-free-maintenance",
    "openwhispr-integrations",
    "openwhispr-unified-workspace",
    "pimax-pcvr-development",
    "relay-request-triage",
    "windows-uia-composer-target",
  ]) {
    assert.ok(names.includes(name), "Missing project skill " + name);
  }
  assert.equal(new Set(names).size, names.length);
  for (const retired of ["openwhispr-cli", "openwhispr-api"]) {
    assert.ok(!names.includes(retired), retired + " was merged into openwhispr-integrations");
  }
});

test("checkRepoSkills detects mirror drift, missing boundaries, and forbidden Cursor leaks", async (t) => {
  const { checkRepoSkills } = await loadValidator();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ow-check-skills-repo-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const valid =
    '---\nname: sample-skill\ndescription: "Guides sample checks. Not for: other tasks."\n---\n\n# Sample\nBody.\n';
  for (const root of [".agents/skills/sample-skill", ".claude/skills/sample-skill"]) {
    fs.mkdirSync(path.join(tmp, root), { recursive: true });
    fs.writeFileSync(path.join(tmp, root, "SKILL.md"), valid);
  }
  assert.deepEqual((await checkRepoSkills(tmp)).errors, []);

  // Introduce byte drift in .claude mirror
  fs.writeFileSync(path.join(tmp, ".claude/skills/sample-skill/SKILL.md"), valid + "\n");
  const drift = await checkRepoSkills(tmp);
  assert.ok(drift.errors.some((e) => e.rule === "mirror-drift"));

  // Introduce forbidden Cursor path leak on both sides
  const leaked =
    '---\nname: sample-skill\ndescription: "Guides checks. Not for: other."\n---\nEdit ~/.cursor/config.json\n';
  fs.writeFileSync(path.join(tmp, ".agents/skills/sample-skill/SKILL.md"), leaked);
  fs.writeFileSync(path.join(tmp, ".claude/skills/sample-skill/SKILL.md"), leaked);
  const leakRes = await checkRepoSkills(tmp);
  assert.ok(leakRes.errors.some((e) => e.rule === "forbidden-cursor-path"));
});

test("checkGlobalSkills preserves synced/ and .system/ containers while flagging mirror drift", async (t) => {
  const { checkGlobalSkills } = await loadValidator();
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "ow-check-skills-global-"));
  t.after(() => fs.rmSync(fakeHome, { recursive: true, force: true }));

  const valid =
    '---\nname: demo-skill\ndescription: "Guides demo checks. Not for: unrelated work."\n---\n\n# Demo\nOk.\n';
  fs.mkdirSync(path.join(fakeHome, ".agents/skills/demo-skill"), { recursive: true });
  fs.mkdirSync(path.join(fakeHome, ".claude/skills/demo-skill"), { recursive: true });
  fs.mkdirSync(path.join(fakeHome, ".agents/skills/synced/bucket/pdf"), { recursive: true });
  fs.mkdirSync(path.join(fakeHome, ".codex/skills/.system/helper"), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, ".agents/skills/demo-skill/SKILL.md"), valid);
  fs.writeFileSync(path.join(fakeHome, ".claude/skills/demo-skill/SKILL.md"), valid);
  fs.writeFileSync(path.join(fakeHome, ".agents/skills/synced/bucket/pdf/SKILL.md"), valid);
  fs.writeFileSync(path.join(fakeHome, ".codex/skills/.system/helper/SKILL.md"), valid);

  const clean = await checkGlobalSkills(fakeHome);
  assert.deepEqual(clean.errors, []);
  assert.ok(clean.info.some((i) => i.path === "agents/synced" && i.rule === "managed-sync-bucket"));
  assert.ok(clean.info.some((i) => i.path === "codex/.system" && i.rule === "managed-sync-bucket"));

  // Diverge .claude copy -> must error on global-mirror-drift
  fs.writeFileSync(path.join(fakeHome, ".claude/skills/demo-skill/SKILL.md"), valid + "extra\n");
  const drifted = await checkGlobalSkills(fakeHome);
  assert.ok(drifted.errors.some((e) => e.rule === "global-mirror-drift"));
});
