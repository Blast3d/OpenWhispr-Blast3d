const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MAX_OUTPUT_BYTES = 256 * 1024;
const MIX_TIMEOUT_MS = 20000;
const FAMILIES = ["OpenAI", "Anthropic", "xAI", "Google"];
const TIERS = new Set(["best", "balanced", "economy"]);
const PRESETS = new Set(["balanced", "code", "visual", "research"]);
const PATCH_KEYS = new Set(["runId", "preset", "shares", "tolerance", "tiers"]);
const MIN_SHARE = 5;
const MAX_SHARE = 85;
const SHARE_SUM = 100;
const MIN_TOLERANCE = 5;
const MAX_TOLERANCE = 25;

const ERRORS = {
  unavailable: "Team mix installation is unavailable.",
  oversized: "Team mix response exceeds its limit.",
  invalid: "Invalid team mix response.",
  unknownField: "Unknown team mix field.",
  run: "Choose a listed run.",
  shares: "Shares must be integers from 5 to 85 that sum to 100.",
  tolerance: "Tolerance must be an integer from 5 to 25.",
  preset: "Choose a valid preset.",
  tiers: "Choose a valid tier for each family.",
  read: "Could not read the team mix.",
  save: "Could not update the team mix.",
  patch: "Team mix patch must be an object.",
};

const MAX_CLI_ERROR_CHARS = 240;

// A plain-sentence validation reply from the orchestrator CLI, safe to show.
class CliError extends Error {
  constructor(message) {
    super(
      String(message).replace(/\s+/g, " ").trim().slice(0, MAX_CLI_ERROR_CHARS) ||
        "Could not update the team mix."
    );
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

class TeamMixBridge {
  constructor(options = {}) {
    this.root = options.root || path.join(os.homedir(), "Documents", "Agent-Orchestrator");
    this.execFile = options.execFile || execFile;
    this.existsSync = options.existsSync || fs.existsSync;
    this.logger = options.logger || { warn() {} };
    this.saveQueue = Promise.resolve();
  }

  get(runId) {
    return this.readMix(runId).catch((error) => this.fail(error, ERRORS.read));
  }

  runs() {
    return this.listRuns()
      .then((runs) => ({ success: true, runs }))
      .catch((error) => this.fail(error, ERRORS.read));
  }

  save(patch) {
    const run = this.saveQueue.then(
      () => this.saveNow(patch),
      () => this.saveNow(patch)
    );
    this.saveQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async saveNow(patch) {
    try {
      const args = await this.buildSetArgs(patch);
      const mix = await this.invoke(args);
      return { success: true, mix };
    } catch (error) {
      return this.fail(error, ERRORS.save);
    }
  }

  async readMix(runId) {
    const args = ["mix", "show", "--json"];
    if (runId !== undefined && runId !== null) {
      const listing = await this.listRuns();
      args.push("--run", this.pathForRun(runId, listing));
    }
    const mix = await this.invoke(args);
    return { success: true, mix };
  }

  async listRuns() {
    const state = await this.invoke(["mix", "runs", "--json"]);
    if (!Array.isArray(state.runs)) {
      throw new Error(ERRORS.invalid);
    }
    return state.runs;
  }

  async buildSetArgs(patch) {
    if (!isPlainObject(patch)) {
      throw new Error(ERRORS.patch);
    }
    for (const key of Object.keys(patch)) {
      if (!PATCH_KEYS.has(key)) {
        throw new Error(ERRORS.unknownField);
      }
    }
    const args = ["mix", "set", "--json", "--source", "visualizer"];
    const has = (key) => Object.prototype.hasOwnProperty.call(patch, key);
    if (has("runId") && patch.runId !== null) {
      if (typeof patch.runId !== "string") {
        throw new Error(ERRORS.run);
      }
      const listing = await this.listRuns();
      args.push("--run", this.pathForRun(patch.runId, listing));
    }
    // A null preset means "custom": the shares carry the change. A named preset
    // fixes the shares itself, and the CLI accepts only one of the two.
    const preset = has("preset") ? patch.preset : null;
    if (preset !== null) {
      if (typeof preset !== "string" || !PRESETS.has(preset)) {
        throw new Error(ERRORS.preset);
      }
      args.push("--preset", preset);
    }
    if (has("shares")) {
      const shares = this.formatShares(patch.shares);
      if (preset === null) args.push("--shares", shares);
    }
    if (Object.prototype.hasOwnProperty.call(patch, "tolerance")) {
      if (
        !Number.isInteger(patch.tolerance) ||
        patch.tolerance < MIN_TOLERANCE ||
        patch.tolerance > MAX_TOLERANCE
      ) {
        throw new Error(ERRORS.tolerance);
      }
      args.push("--tolerance", String(patch.tolerance));
    }
    if (Object.prototype.hasOwnProperty.call(patch, "tiers")) {
      args.push(...this.formatTiers(patch.tiers));
    }
    return args;
  }

  pathForRun(runId, listing) {
    if (typeof runId !== "string") {
      throw new Error(ERRORS.run);
    }
    const match = listing.find((entry) => entry && entry.run_id === runId);
    if (!match || typeof match.path !== "string" || !match.path) {
      throw new Error(ERRORS.run);
    }
    return match.path;
  }

  formatShares(shares) {
    if (!isPlainObject(shares)) {
      throw new Error(ERRORS.shares);
    }
    const keys = Object.keys(shares);
    if (
      keys.length !== FAMILIES.length ||
      FAMILIES.some((family) => !Object.prototype.hasOwnProperty.call(shares, family))
    ) {
      throw new Error(ERRORS.shares);
    }
    let sum = 0;
    const parts = FAMILIES.map((family) => {
      const value = shares[family];
      if (!Number.isInteger(value) || value < MIN_SHARE || value > MAX_SHARE) {
        throw new Error(ERRORS.shares);
      }
      sum += value;
      return `${family}=${value}`;
    });
    if (sum !== SHARE_SUM) {
      throw new Error(ERRORS.shares);
    }
    return parts.join(",");
  }

  formatTiers(tiers) {
    if (!isPlainObject(tiers)) {
      throw new Error(ERRORS.tiers);
    }
    const keys = Object.keys(tiers);
    if (
      keys.length !== FAMILIES.length ||
      FAMILIES.some((family) => !Object.prototype.hasOwnProperty.call(tiers, family))
    ) {
      throw new Error(ERRORS.tiers);
    }
    const args = [];
    for (const family of FAMILIES) {
      const value = tiers[family];
      if (typeof value !== "string" || !TIERS.has(value)) {
        throw new Error(ERRORS.tiers);
      }
      args.push("--tier", `${family}=${value}`);
    }
    return args;
  }

  invoke(cliArgs) {
    return new Promise((resolve, reject) => {
      const script = path.join(this.root, "orchestrator.py");
      if (!this.existsSync(script)) {
        reject(new Error(ERRORS.unavailable));
        return;
      }
      const bundledPython = path.join(this.root, "python", "python.exe");
      const python = this.existsSync(bundledPython) ? bundledPython : "python";
      this.execFile(
        python,
        [script, ...cliArgs],
        {
          cwd: this.root,
          windowsHide: true,
          shell: false,
          encoding: "utf8",
          timeout: MIX_TIMEOUT_MS,
          maxBuffer: MAX_OUTPUT_BYTES,
        },
        (error, stdout) => {
          // This callback runs outside the Promise executor: never let it throw.
          let parsed;
          try {
            parsed = this.parseOutput(stdout);
          } catch (failure) {
            reject(error || failure);
            return;
          }
          if (typeof parsed.error === "string") {
            // The CLI's own validation message ("Completed runs cannot be retuned").
            reject(new CliError(parsed.error));
            return;
          }
          if (error) {
            reject(error);
            return;
          }
          resolve(parsed);
        }
      );
    });
  }

  parseOutput(stdout) {
    if (typeof stdout !== "string" || Buffer.byteLength(stdout, "utf8") > MAX_OUTPUT_BYTES) {
      throw new Error(ERRORS.oversized);
    }
    let state;
    try {
      state = JSON.parse(stdout);
    } catch {
      throw new Error(ERRORS.invalid);
    }
    if (!state || typeof state !== "object" || Array.isArray(state)) {
      throw new Error(ERRORS.invalid);
    }
    return state;
  }

  fail(error, fallback) {
    const known =
      error instanceof CliError ||
      (error && typeof error.message === "string" && Object.values(ERRORS).includes(error.message));
    const message = known ? error.message : fallback;
    this.logger.warn("Team mix request failed", { error: error && error.message });
    return { success: false, error: message };
  }
}

module.exports = TeamMixBridge;
