const { execFile } = require("node:child_process");
const { createHash } = require("node:crypto");
const { existsSync } = require("node:fs");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");
const { orchestratorRoot } = require("./relayTarget");
const { readArchive, reserveIdeas, isFresh } = require("./startupIdeaArchive");
const { publicSources } = require("./startupSources");
const { buildBrief, parseIdeas } = require("./startupIdeaBrief");

const execute = promisify(execFile);

async function invoke(...args) {
  const root = orchestratorRoot();
  const python = path.join(root, "python", "python.exe");
  const { stdout } = await execute(
    existsSync(python) ? python : "python",
    [path.join(root, "orchestrator.py"), ...args],
    {
      cwd: root,
      windowsHide: true,
      shell: false,
      env: { ...process.env, AGENT_ORCHESTRATOR_WORKER_READBACK: "off", PYTHONUTF8: "1" },
      // Let the dispatcher reconcile reservations even if the greeting is cancelled.
      timeout: args[0] === "run" ? 0 : 15000,
      maxBuffer: 256 * 1024,
    }
  );
  return JSON.parse(stdout);
}

async function dispatchResearch(brief, run = invoke, root = orchestratorRoot()) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ow-ideas-"));
  try {
    const input = path.join(dir, "brief.txt");
    const output = path.join(dir, "response.json");
    await fs.writeFile(input, brief, "utf8");
    // A standalone, unscoped job keeps recurring news out of project memory.
    const receipt = await run(
      "run",
      "grok",
      "--tier",
      "economy",
      "--size",
      "tiny",
      "--task",
      "Startup ideas",
      "--category",
      "research",
      "--no-memory",
      "--no-auto-fallback",
      "--require-brief-check",
      "--timeout-seconds",
      "90",
      "--prompt-file",
      input,
      "--output",
      output
    );
    const id = receipt.job_id;
    if (
      !/^[a-f0-9]{32}$/.test(id) ||
      receipt.status !== "awaiting_review" ||
      receipt.assignment_reused
    ) {
      throw new Error("Startup research unavailable");
    }
    const file = path.join(root, "runs", "tasks", id, "result.json");
    const result = JSON.parse(await fs.readFile(file, "utf8"));
    if (
      result.job_id !== id ||
      result.worker !== "grok" ||
      result.requested_output !== output ||
      !result.finalized_at ||
      result.status !== "awaiting_review" ||
      result.review_status !== "pending" ||
      result.execution_status !== "succeeded" ||
      result.export_status !== "written" ||
      result.prompt_sha256 !== createHash("sha256").update(brief).digest("hex")
    ) {
      throw new Error("Unconfirmed startup research");
    }
    return { id, answer: result.response };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function getStartupIdeas(
  directory,
  { run = invoke, sources = publicSources, dispatch = dispatchResearch, warn = () => {} } = {}
) {
  try {
    if ((await run("automatic", "status")).enabled !== true) return null;
    const archive = readArchive(directory);
    const used = new Set(archive.entries.flatMap((e) => e.ideas.map((i) => i.url)));
    const candidates = await sources(used);
    // Keep the same few topics from dominating consecutive greetings.
    const last = archive.entries.at(-1)?.ideas ?? [];
    const publishers = new Set(last.map((i) => new URL(i.url).hostname));
    const varied = candidates.filter((item) => !publishers.has(new URL(item.url).hostname));
    const articles =
      new Set(varied.map((i) => new URL(i.url).hostname)).size >= 3 ? varied : candidates;
    if (articles.length < 3) return null;
    const { id, answer } = await dispatch(buildBrief(articles));
    let ideas;
    try {
      ideas = parseIdeas(answer, articles);
      if (!isFresh(archive, ideas)) ideas = null;
    } catch {
      ideas = null;
    }
    const decision = ideas ? "accepted" : "rejected";
    const review = await run(
      "review",
      id,
      "--decision",
      decision,
      "--reviewer",
      "OpenWhispr",
      "--note",
      ideas
        ? "Automated checks found three distinct source references, matching terms, valid speech format and no archive collision."
        : "The response failed startup source, speech format or archive freshness checks."
    );
    if (!ideas || review.job_id !== id || review.status !== "accepted") {
      warn(ideas ? "review_unconfirmed" : "invalid_or_repeated_suggestions");
      return null;
    }
    const reserved = reserveIdeas(directory, ideas, id);
    return reserved.ok ? { id: reserved.id, ideas } : null;
  } catch (error) {
    warn(error.code || error.name);
    return null;
  }
}

module.exports = { getStartupIdeas, dispatchResearch };
