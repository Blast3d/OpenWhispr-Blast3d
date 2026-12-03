// Explicit Windows accessibility route to the currently selected Cogo view.
// No ChatGPT API, credentials, mailbox replay, or background wake-up is involved.
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { randomUUID, createHash } = require("node:crypto");

const REQUEST_ID = /^[a-zA-Z0-9_-]{8,128}$/;
const DESKTOP_NAMES = new Set(["Cogo", "Relay"]);
const hash = (value) => createHash("sha256").update(value).digest("hex");
const TERMINAL = new Set(["submitted", "draft", "uncertain", "started"]);

function desktopHelperPath({
  resourcesPath = process.resourcesPath,
  helperDirectory = __dirname,
} = {}) {
  // External PowerShell cannot read ASAR. Match only this app's helper directory.
  if (
    resourcesPath &&
    path.resolve(helperDirectory).toLowerCase() ===
      path.resolve(resourcesPath, "app.asar", "src", "helpers").toLowerCase()
  ) {
    return path.join(
      resourcesPath,
      "app.asar.unpacked",
      "src",
      "helpers",
      "windows-relay-desktop.ps1"
    );
  }
  return path.join(helperDirectory, "windows-relay-desktop.ps1");
}

function runDesktop(request) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-STA", "-File", desktopHelperPath()],
      {
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      }
    );
    let stdout = "";
    let finished = false;
    const finish = (error, result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error("Cogo UI operation timed out; check its composer before trying again."));
    }, 12_000);
    child.stdout.on("data", (data) => {
      stdout += data.toString("utf8");
      if (stdout.length > 32_768) {
        child.kill();
        finish(new Error("Cogo UI returned an invalid receipt."));
      }
    });
    // Never include stderr, composer text, or transcript contents in a receipt.
    child.stderr.on("data", () => {});
    child.stdin.on("error", () => {});
    child.on("error", () => finish(new Error("Cogo accessibility helper could not start.")));
    child.on("close", (code) => {
      try {
        const result = JSON.parse(stdout);
        if (code !== 0 || !result || typeof result.status !== "string") throw new Error();
        finish(null, result);
      } catch {
        finish(new Error("Cogo UI returned no verified receipt; check the chat before retrying."));
      }
    });
    child.stdin.end(JSON.stringify(request));
  });
}

class RelayDesktopTarget {
  constructor({ statePath, run = runDesktop, platform = process.platform } = {}) {
    this.statePath = statePath;
    this.run = run;
    this.platform = platform;
    this.binding = null;
    this.entries = Object.create(null);
    this.inflight = new Map();
    this.queue = Promise.resolve();
    this.stateError = false;
    this.selectionGeneration = 0;
    if (statePath && fs.existsSync(statePath)) {
      try {
        const stat = fs.lstatSync(statePath);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2 * 1024 * 1024)
          throw new Error();
        const saved = JSON.parse(fs.readFileSync(statePath, "utf8"));
        if (
          saved.version !== 1 ||
          !saved.entries ||
          typeof saved.entries !== "object" ||
          Array.isArray(saved.entries)
        )
          throw new Error();
        if (Object.keys(saved.entries).length > 4096) throw new Error();
        for (const [id, entry] of Object.entries(saved.entries)) {
          if (
            !REQUEST_ID.test(id) ||
            !/^[a-f0-9]{64}$/.test(entry.bodyHash || "") ||
            !/^[a-f0-9]{64}$/.test(entry.bindingHash || "") ||
            typeof entry.send !== "boolean" ||
            !["blocked", ...TERMINAL].includes(entry.status)
          )
            throw new Error();
        }
        this.entries = Object.assign(Object.create(null), saved.entries);
      } catch {
        this.stateError = true; // Corruption cannot silently forget an uncertain send.
      }
    }
  }

  persist(id, entry) {
    const previous = this.entries[id];
    this.entries[id] = entry;
    try {
      if (this.statePath) {
        fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
        fs.writeFileSync(
          `${this.statePath}.tmp`,
          JSON.stringify({ version: 1, entries: this.entries })
        );
        fs.renameSync(`${this.statePath}.tmp`, this.statePath);
      }
    } catch (error) {
      if (previous) this.entries[id] = previous;
      else delete this.entries[id];
      throw error;
    }
  }

  async bind() {
    if (this.platform !== "win32")
      throw new Error("Cogo desktop delivery currently requires Windows.");
    if (this.stateError) throw new Error("Cogo delivery history needs review before another send.");
    if (this.inflight.size)
      throw new Error("Wait for the current Cogo UI operation before changing its binding.");
    const generation = ++this.selectionGeneration;
    const result = await this.run({ action: "bind", expectedName: "Cogo" });
    const b = result.binding;
    if (
      result.status !== "bound" ||
      !b ||
      !DESKTOP_NAMES.has(b.name) ||
      !Number.isSafeInteger(b.pid) ||
      !/^[0-9a-f]{1,16}$/.test(b.hwnd || "") ||
      !b.startedAt ||
      !b.documentId ||
      !b.composerId ||
      !b.sendId
    ) {
      throw new Error(
        "Open Cogo in the ChatGPT desktop app with its Message composer visible, then select Cogo again."
      );
    }
    if (generation !== this.selectionGeneration || this.inflight.size)
      throw new Error("Cogo selection changed during binding. Select Cogo again.");
    this.binding = b;
    return result;
  }

  clear() {
    this.selectionGeneration++;
    this.binding = null;
  }

  statusPhrase() {
    return this.binding
      ? `${this.binding.name} desktop chat is selected. UI submission does not confirm cloud receipt.`
      : "Open Cogo in ChatGPT and select Cogo again to bind its composer. Nothing is sent to the passive mailbox.";
  }

  submit(text, requestId = randomUUID(), { send = true } = {}) {
    const body = typeof text === "string" ? text.trim() : "";
    const id = String(requestId);
    if (!body || body.length > 16_384 || !REQUEST_ID.test(id))
      return Promise.reject(new Error("Invalid Cogo dictation or request ID."));
    if (this.stateError)
      return Promise.reject(new Error("Cogo delivery history needs review before another send."));
    if (!this.binding)
      return Promise.reject(
        new Error("Open Cogo in ChatGPT and select Cogo again before dictating.")
      );
    const bodyHash = hash(body);
    const binding = structuredClone(this.binding);
    const bindingHash = hash(JSON.stringify(binding));
    const existing = this.entries[id];
    if (
      existing &&
      (existing.bodyHash !== bodyHash ||
        existing.bindingHash !== bindingHash ||
        existing.send !== (send === true))
    ) {
      return Promise.reject(
        new Error("This Cogo request ID belongs to different text or a different chat binding.")
      );
    }
    const running = this.inflight.get(id);
    if (running) {
      if (
        running.bodyHash !== bodyHash ||
        running.bindingHash !== bindingHash ||
        running.send !== (send === true)
      ) {
        return Promise.reject(
          new Error("This in-flight Cogo request ID belongs to a different operation.")
        );
      }
      return running.task;
    }
    if (existing && TERMINAL.has(existing.status))
      return Promise.resolve(this.receipt(id, existing.status, binding.name));
    if (!existing && Object.keys(this.entries).length >= 4096)
      return Promise.reject(
        new Error("Cogo delivery history is full; review it before sending more.")
      );
    const task = this.queue.then(async () => {
      if (!this.entries[id] && Object.keys(this.entries).length >= 4096)
        throw new Error("Cogo delivery history is full.");
      if (this.binding !== null && hash(JSON.stringify(this.binding)) === bindingHash) {
        this.persist(id, { bodyHash, bindingHash, send: send === true, status: "started" });
      } else {
        throw new Error("Cogo selection changed before delivery started. Nothing was sent.");
      }
      let status = "uncertain";
      try {
        const result = await this.run({
          action: "deliver",
          binding,
          text: body,
          send: send === true,
        });
        if (result.status === "blocked" && result.effect === "none") status = "blocked";
        else if (result.status === "draft" && result.draftVerified === true) status = "draft";
        else if (
          result.status === "submitted" &&
          result.uiEchoObserved === true &&
          result.composerCleared === true
        )
          status = "submitted";
      } catch {
        // A lost helper receipt cannot prove absence of an input or Send effect.
      }
      try {
        this.persist(id, { bodyHash, bindingHash, send: send === true, status });
      } catch {
        status = "uncertain"; // Durable 'started' blocks automatic retry after restart.
      }
      return this.receipt(id, status, binding.name);
    });
    this.queue = task.catch(() => {});
    this.inflight.set(id, { task, bodyHash, bindingHash, send: send === true });
    task.finally(() => this.inflight.delete(id)).catch(() => {});
    return task;
  }

  receipt(requestId, status, name) {
    const deliveryState = status === "started" ? "uncertain" : status;
    const messages = {
      submitted: `Submitted in the ${name} chat UI; cloud receipt is unconfirmed.`,
      draft: `Text is in ${name}'s composer. It has not been sent.`,
      blocked: `UI delivery was blocked before input. Open the selected ${name} view, leave its composer empty, and try again.`,
      uncertain: `${name} submission is uncertain. Check its composer/chat; this dictation will not be sent again automatically.`,
    };
    return {
      success: deliveryState === "submitted" || deliveryState === "draft",
      blocked: deliveryState === "blocked",
      uncertain: deliveryState === "uncertain",
      directTarget: "relay-desktop",
      requestId,
      deliveryState,
      cloudReceipt: false,
      message: messages[deliveryState],
    };
  }
}

module.exports = { RelayDesktopTarget, runDesktop, desktopHelperPath };
