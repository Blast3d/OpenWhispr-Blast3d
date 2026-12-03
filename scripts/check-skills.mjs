#!/usr/bin/env node
"use strict";

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, "..");

const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_LINES_HARD = 500;
const WARN_LINES = 150;
const MAX_BYTES_HARD = 32 * 1024;
const FORBIDDEN_PATTERNS = [
  { id: "cursor-path", regex: /~\/\.cursor\/|\.cursor\/rules/i },
  { id: "cursor-canvas", regex: /\.canvas\.tsx/i },
  { id: "cursor-origin", regex: /origin\.cursor\.com/i },
  { id: "cursor-tool", regex: /cursor-app-control|cursor-subscriptions|move_agent_to_root/i },
  { id: "nonexistent-tool", regex: /\bCreateGoal\b|subagent_type:\s*["']bugbot["']/i },
  { id: "stale-superpowers", regex: /\bsuperpowers:/i },
  { id: "iron-law-rigidity", regex: /^##\s+The Iron Law\b|Violating the letter .* spirit/im },
];

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

function parseFrontmatter(text) {
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines[0] !== "---") {
    return { error: "Missing opening YAML frontmatter delimiter (---) on line 1." };
  }
  let endIndex = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === "---") {
      endIndex = i;
      break;
    }
  }
  if (endIndex === -1) {
    return { error: "Missing closing YAML frontmatter delimiter (---)." };
  }

  const fields = new Map();
  let i = 1;
  while (i < endIndex) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) {
      i++;
      continue;
    }
    const match = line.match(/^([A-Za-z0-9_-]+):(?:\s*(.*))?$/);
    if (!match) {
      // Allow indented sub-fields (e.g. metadata:\n  short-description: ...)
      if (/^\s+/.test(line)) {
        i++;
        continue;
      }
      return { error: `Invalid YAML frontmatter line ${i + 1}: ${line}` };
    }
    const key = match[1];
    let rawValue = (match[2] ?? "").trim();
    if (fields.has(key)) {
      return { error: `Duplicate YAML frontmatter key '${key}' on line ${i + 1}.` };
    }
    if (/^[>|][+-]?$/.test(rawValue)) {
      const blockLines = [];
      i++;
      while (i < endIndex && (/^\s+/.test(lines[i]) || lines[i].trim() === "")) {
        blockLines.push(lines[i].trim());
        i++;
      }
      fields.set(key, blockLines.filter(Boolean).join(" ").trim());
      continue;
    }
    if (rawValue === "") {
      // Nested block map (e.g. metadata:)
      const nested = [];
      i++;
      while (i < endIndex && (/^\s+/.test(lines[i]) || lines[i].trim() === "")) {
        nested.push(lines[i].trim());
        i++;
      }
      fields.set(key, nested.filter(Boolean).join("; "));
      continue;
    }
    if (
      (rawValue.startsWith('"') && rawValue.endsWith('"') && rawValue.length >= 2) ||
      (rawValue.startsWith("'") && rawValue.endsWith("'") && rawValue.length >= 2)
    ) {
      if (rawValue.startsWith('"')) {
        try {
          rawValue = JSON.parse(rawValue);
        } catch {
          rawValue = rawValue.slice(1, -1);
        }
      } else {
        rawValue = rawValue.slice(1, -1).replace(/''/g, "'");
      }
    }
    fields.set(key, rawValue);
    i++;
  }

  const body = lines.slice(endIndex + 1).join("\n");
  const logicalLines = normalized.endsWith("\n") ? lines.length - 1 : lines.length;
  return { fields, body, logicalLines };
}

function decodeStrictUtf8(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return { error: "UTF-8 BOM is not allowed in SKILL.md." };
  }
  if (buffer.includes(0)) {
    return { error: "NUL byte found in SKILL.md." };
  }
  let text;
  try {
    text = UTF8_DECODER.decode(buffer);
  } catch {
    return { error: "Invalid UTF-8 encoding in SKILL.md." };
  }
  if (/(^|[^\r])\r(?!\n)/.test(text) || /\r(?!\n)/.test(text)) {
    return { error: "Bare CR line ending found in SKILL.md." };
  }
  return { text };
}

async function listFilesRelative(dir, base = dir) {
  const results = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      results.push({ rel: path.relative(base, full).replace(/\\/g, "/"), full, symlink: true });
      continue;
    }
    if (entry.isDirectory()) {
      results.push(...(await listFilesRelative(full, base)));
    } else if (entry.isFile()) {
      results.push({ rel: path.relative(base, full).replace(/\\/g, "/"), full, symlink: false });
    }
  }
  return results;
}

function validateSkillBuffer(buffer, folderName, relLabel, { strictRepo }) {
  const errors = [];
  const warnings = [];
  if (buffer.length === 0) {
    errors.push({ path: relLabel, rule: "empty-file", message: "SKILL.md is empty." });
    return { errors, warnings, meta: null };
  }

  const decoded = decodeStrictUtf8(buffer);
  if (decoded.error) {
    errors.push({ path: relLabel, rule: "encoding", message: decoded.error });
    return { errors, warnings, meta: null };
  }

  const parsed = parseFrontmatter(decoded.text);
  if (parsed.error) {
    errors.push({ path: relLabel, rule: "frontmatter", message: parsed.error });
    return { errors, warnings, meta: null };
  }

  const name = parsed.fields.get("name") || "";
  const description = parsed.fields.get("description") || "";
  if (!name) {
    errors.push({ path: relLabel, rule: "missing-name", message: "Frontmatter missing 'name'." });
  } else {
    if (!NAME_PATTERN.test(name)) {
      errors.push({
        path: relLabel,
        rule: "invalid-name",
        message: `Skill name '${name}' must be lowercase hyphenated.`,
      });
    }
    if (folderName && name !== folderName) {
      errors.push({
        path: relLabel,
        rule: "name-mismatch",
        message: `Skill name '${name}' does not match folder '${folderName}'.`,
      });
    }
  }

  if (!description) {
    errors.push({
      path: relLabel,
      rule: "missing-description",
      message: "Frontmatter missing 'description'.",
    });
  } else if (
    !/\bNot for:/i.test(description) &&
    !/\bDo not use\b/i.test(description) &&
    !/\bSkip\b/i.test(description)
  ) {
    const diag = {
      path: relLabel,
      rule: "missing-boundary",
      message: "Description lacks an explicit 'Not for:' exclusion boundary.",
    };
    if (strictRepo) errors.push(diag);
    else warnings.push(diag);
  }

  if (!parsed.body.trim()) {
    errors.push({ path: relLabel, rule: "empty-body", message: "SKILL.md body is empty." });
  }

  if (parsed.logicalLines > MAX_LINES_HARD) {
    const diag = {
      path: relLabel,
      rule: "size-lines",
      message: `SKILL.md has ${parsed.logicalLines} lines (limit ${MAX_LINES_HARD}).`,
    };
    if (strictRepo) errors.push(diag);
    else warnings.push(diag);
  } else if (parsed.logicalLines > WARN_LINES) {
    warnings.push({
      path: relLabel,
      rule: "size-advisory",
      message: `SKILL.md has ${parsed.logicalLines} lines (advisory ${WARN_LINES}).`,
    });
  }

  if (buffer.length > MAX_BYTES_HARD) {
    const diag = {
      path: relLabel,
      rule: "size-bytes",
      message: `SKILL.md is ${buffer.length} bytes (limit ${MAX_BYTES_HARD}).`,
    };
    if (strictRepo) errors.push(diag);
    else warnings.push(diag);
  }

  const normalizedForScan = decoded.text.replace(/\\/g, "/");
  for (const check of FORBIDDEN_PATTERNS) {
    if (check.regex.test(normalizedForScan)) {
      errors.push({
        path: relLabel,
        rule: `forbidden-${check.id}`,
        message: `Contains forbidden host/rigidity pattern (${check.id}).`,
      });
    }
  }

  return {
    errors,
    warnings,
    meta: { name, description, lines: parsed.logicalLines, bytes: buffer.length },
  };
}

export async function checkRepoSkills(repoRoot = DEFAULT_REPO_ROOT) {
  const errors = [];
  const warnings = [];
  const checked = [];
  const agentsRoot = path.join(repoRoot, ".agents", "skills");
  const claudeRoot = path.join(repoRoot, ".claude", "skills");

  for (const [label, root] of [
    [".agents/skills", agentsRoot],
    [".claude/skills", claudeRoot],
  ]) {
    try {
      const stat = await fs.lstat(root);
      if (!stat.isDirectory() || stat.isSymbolicLink()) {
        errors.push({
          path: label,
          rule: "missing-root",
          message: `${label} must be a real directory.`,
        });
      }
    } catch {
      errors.push({
        path: label,
        rule: "missing-root",
        message: `Required root ${label} not found.`,
      });
    }
  }
  if (errors.length) return { errors, warnings, checked };

  const readCandidates = async (root, label) => {
    const entries = await fs.readdir(root, { withFileTypes: true });
    const names = new Set();
    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        errors.push({
          path: `${label}/${entry.name}`,
          rule: "symlink-unsupported",
          message: "Symlinks/junctions are not supported inside repository skills.",
        });
        continue;
      }
      if (entry.isDirectory()) names.add(entry.name);
    }
    return names;
  };

  const agentsDirs = await readCandidates(agentsRoot, ".agents/skills");
  const claudeDirs = await readCandidates(claudeRoot, ".claude/skills");
  const allNames = [...new Set([...agentsDirs, ...claudeDirs])].sort();

  for (const name of allNames) {
    const inAgents = agentsDirs.has(name);
    const inClaude = claudeDirs.has(name);
    if (!inAgents) {
      errors.push({
        path: `.claude/skills/${name}`,
        rule: "mirror-missing",
        message: "Skill exists in .claude/skills but is missing from canonical .agents/skills.",
      });
      continue;
    }
    if (!inClaude) {
      errors.push({
        path: `.agents/skills/${name}`,
        rule: "mirror-missing",
        message: "Skill exists in .agents/skills but is missing from .claude/skills mirror.",
      });
      continue;
    }

    const agentsDir = path.join(agentsRoot, name);
    const claudeDir = path.join(claudeRoot, name);
    const agentsFiles = await listFilesRelative(agentsDir);
    const claudeFiles = await listFilesRelative(claudeDir);
    const agentsMap = new Map(agentsFiles.map((f) => [f.rel, f]));
    const claudeMap = new Map(claudeFiles.map((f) => [f.rel, f]));
    const allFiles = [...new Set([...agentsMap.keys(), ...claudeMap.keys()])].sort();

    if (!agentsMap.has("SKILL.md")) {
      errors.push({
        path: `.agents/skills/${name}`,
        rule: "missing-skill-md",
        message: "Missing SKILL.md.",
      });
    }
    if (!claudeMap.has("SKILL.md")) {
      errors.push({
        path: `.claude/skills/${name}`,
        rule: "missing-skill-md",
        message: "Missing SKILL.md.",
      });
    }

    for (const rel of allFiles) {
      const a = agentsMap.get(rel);
      const c = claudeMap.get(rel);
      if (a?.symlink) {
        errors.push({
          path: `.agents/skills/${name}/${rel}`,
          rule: "symlink-unsupported",
          message: "Symlink inside skill.",
        });
        continue;
      }
      if (c?.symlink) {
        errors.push({
          path: `.claude/skills/${name}/${rel}`,
          rule: "symlink-unsupported",
          message: "Symlink inside skill.",
        });
        continue;
      }
      if (!a || !c) {
        errors.push({
          path: `${a ? ".agents" : ".claude"}/skills/${name}/${rel}`,
          rule: "mirror-file-missing",
          message: `File '${rel}' exists on only one side of the .agents/.claude mirror.`,
        });
        continue;
      }
      const [bufA, bufC] = await Promise.all([fs.readFile(a.full), fs.readFile(c.full)]);
      if (!bufA.equals(bufC)) {
        errors.push({
          path: `.claude/skills/${name}/${rel}`,
          rule: "mirror-drift",
          message: `Mirror file differs byte-for-byte from .agents/skills/${name}/${rel}.`,
        });
      }
      if (rel === "SKILL.md") {
        const res = validateSkillBuffer(bufA, name, `.agents/skills/${name}/SKILL.md`, {
          strictRepo: true,
        });
        errors.push(...res.errors);
        warnings.push(...res.warnings);
        checked.push({ scope: "repo", name, ...res.meta });
      }
    }
  }

  return { errors, warnings, checked };
}

export async function checkGlobalSkills(homeDir = os.homedir()) {
  const errors = [];
  const warnings = [];
  const info = [];
  const checked = [];
  const byName = new Map();

  const roots = [
    { id: "agents", dir: path.join(homeDir, ".agents", "skills") },
    { id: "claude", dir: path.join(homeDir, ".claude", "skills") },
    { id: "codex", dir: path.join(homeDir, ".codex", "skills") },
  ];

  for (const root of roots) {
    let entries;
    try {
      entries = await fs.readdir(root.dir, { withFileTypes: true });
    } catch (err) {
      if (err.code === "ENOENT") {
        info.push({
          path: root.dir,
          rule: "optional-root-missing",
          message: `Optional root not present: ${root.dir}`,
        });
        continue;
      }
      errors.push({
        path: root.dir,
        rule: "unreadable-root",
        message: `Cannot read ${root.dir}: ${err.message}`,
      });
      continue;
    }

    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const full = path.join(root.dir, entry.name);
      if (entry.isSymbolicLink()) {
        info.push({
          path: `${root.id}/${entry.name}`,
          rule: "symlink-skipped",
          message: "Skipped global symlink.",
        });
        continue;
      }
      if (!entry.isDirectory()) continue;
      if (entry.name === "synced" || entry.name.startsWith(".")) {
        // Managed sync/system bucket: preserve untouched; report discovered skills informationally.
        const nested = await listFilesRelative(full);
        const managedSkills = nested.filter(
          (f) => path.basename(f.rel) === "SKILL.md" && !f.symlink
        );
        info.push({
          path: `${root.id}/${entry.name}`,
          rule: "managed-sync-bucket",
          message: `Managed container preserved untouched (${managedSkills.length} nested SKILL.md files).`,
        });
        continue;
      }

      const skillPath = path.join(full, "SKILL.md");
      let buf;
      try {
        buf = await fs.readFile(skillPath);
      } catch {
        errors.push({
          path: `${root.id}/${entry.name}`,
          rule: "missing-skill-md",
          message: `Global skill directory '${entry.name}' is missing SKILL.md.`,
        });
        continue;
      }
      const res = validateSkillBuffer(buf, entry.name, `${root.id}/${entry.name}/SKILL.md`, {
        strictRepo: false,
      });
      errors.push(...res.errors);
      warnings.push(...res.warnings);
      checked.push({ scope: `global:${root.id}`, name: entry.name, ...res.meta });
      const list = byName.get(entry.name) || [];
      list.push({ root: root.id, buf });
      byName.set(entry.name, list);
    }
  }

  for (const [name, copies] of [...byName.entries()].sort()) {
    if (copies.length < 2) continue;
    const base = copies[0];
    for (const other of copies.slice(1)) {
      if (!base.buf.equals(other.buf)) {
        errors.push({
          path: `${other.root}/${name}/SKILL.md`,
          rule: "global-mirror-drift",
          message: `Global mirror '${other.root}/${name}/SKILL.md' differs byte-for-byte from '${base.root}/${name}/SKILL.md'.`,
        });
      }
    }
  }

  return { errors, warnings, info, checked };
}

function sortDiagnostics(list) {
  return [...list].sort(
    (a, b) =>
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
      (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0) ||
      (a.message < b.message ? -1 : a.message > b.message ? 1 : 0)
  );
}

async function main(argv) {
  const allowed = new Set(["--global", "--global-only", "--json"]);
  for (const arg of argv) {
    if (!allowed.has(arg)) {
      console.error(
        `Unsupported argument '${arg}'. Usage: node scripts/check-skills.mjs [--global|--global-only] [--json]`
      );
      process.exit(2);
    }
  }
  const runGlobal = argv.includes("--global") || argv.includes("--global-only");
  const runRepo = !argv.includes("--global-only");
  const asJson = argv.includes("--json");

  const errors = [];
  const warnings = [];
  const info = [];
  const checked = [];

  if (runRepo) {
    const repoRes = await checkRepoSkills(DEFAULT_REPO_ROOT);
    errors.push(...repoRes.errors);
    warnings.push(...repoRes.warnings);
    checked.push(...repoRes.checked);
  }
  if (runGlobal) {
    const globalRes = await checkGlobalSkills(os.homedir());
    errors.push(...globalRes.errors);
    warnings.push(...globalRes.warnings);
    info.push(...globalRes.info);
    checked.push(...globalRes.checked);
  }

  const sortedErrors = sortDiagnostics(errors);
  const sortedWarnings = sortDiagnostics(warnings);
  const sortedInfo = sortDiagnostics(info);

  if (asJson) {
    console.log(
      JSON.stringify(
        {
          ok: sortedErrors.length === 0,
          checkedCount: checked.length,
          errorCount: sortedErrors.length,
          warningCount: sortedWarnings.length,
          errors: sortedErrors,
          warnings: sortedWarnings,
          info: sortedInfo,
        },
        null,
        2
      )
    );
  } else {
    for (const d of sortedErrors) console.error(`[ERROR] ${d.path} (${d.rule}): ${d.message}`);
    for (const d of sortedWarnings) console.warn(`[WARN]  ${d.path} (${d.rule}): ${d.message}`);
    for (const d of sortedInfo) console.log(`[INFO]  ${d.path} (${d.rule}): ${d.message}`);
    console.log(
      `[skills] Checked ${checked.length} skill(s): ${sortedErrors.length} error(s), ${sortedWarnings.length} warning(s).`
    );
  }

  process.exit(sortedErrors.length === 0 ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`[FATAL] ${err.message}`);
    process.exit(2);
  });
}
