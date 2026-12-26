"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { FeedClient } = require("./feedClient");

const CONTROL_PANEL_VIEW_TYPE = "openwhispr.controlPanel";
const ROOT = "/v1/control-panel";
const dockedWorkspaces = new Set(["tasks", "brain", "orchestrator", "skills-video", "skills-modeling", "skills-engineering"]);
const isDockedWorkspace = (id) => dockedWorkspaces.has(id);
const RECONNECTING = "Reconnecting to the OpenWhispr control panel…";
const CONNECTION_ERRORS = new Set(["ECONNRESET", "ECONNREFUSED", "EPIPE", "invalid_link_file"]);
const isMove = (event) => event?.kind === "pointer" && event.action === "move";

// Budget the whole capture-to-paint cycle. Keep breathing room on an overrun,
// especially when scrolling forces a full-screen encode.
function nextDelay({ changed, unchanged, elapsed, active, interactive, incremental, full }) {
  const cheap = incremental && !full;
  let period = interactive ? (cheap ? 42 : 90) : active ? (cheap ? 50 : 120) : cheap ? 100 : 250;
  if (!changed) {
    const backoff = (active ? 50 : 100) * 2 ** Math.min(unchanged, 3);
    period = Math.max(period, Math.min(backoff, interactive ? 80 : active ? 400 : 800));
  }
  return Math.max(cheap ? 12 : 40, period - Math.round(elapsed));
}

function viewportQuery({ mode, width, height }) {
  if (mode === "actual" || mode === "fit") return "?size=desktop";
  if (mode !== "fill" || ![width, height].every((n) => Number.isSafeInteger(n) && n > 0)) return "";
  const scale = Math.min(1, 8192 / width, 8192 / height, Math.sqrt(9_000_000 / (width * height)));
  return `?width=${Math.max(1, Math.floor(width * scale))}&height=${Math.max(1, Math.floor(height * scale))}`;
}

function canKeepFrame(previous, link, code, misses) {
  if (!previous || (link && (link.port !== previous.port || link.token !== previous.token)))
    return false;
  if (code === "timeout" || code === "http_503") return true;
  return misses <= 2 && CONNECTION_ERRORS.has(code);
}

// Keep large pastes within the app's per-request JSON limit, including escaped
// control characters. Preserve Unicode pairs at chunk boundaries.
function* inputParts(input) {
  if (input.event.kind !== "text" || typeof input.event.text !== "string") {
    yield input;
    return;
  }
  const text = input.event.text;
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + 8192);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
    yield { instance: input.instance, event: { kind: "text", text: text.slice(start, end) } };
    start = end;
  }
}

function panelHtml(extensionPath) {
  const script = fs.readFileSync(path.join(extensionPath, "webview", "controlPanel.js"), "utf8");
  const nonce = randomBytes(18).toString("base64");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>OpenWhispr Control Panel</title>
<style nonce="${nonce}">
*{box-sizing:border-box}html,body{height:100%;margin:0;padding:0;overflow:hidden}
body{display:flex;flex-direction:column;background:var(--vscode-editor-background);color:var(--vscode-editor-foreground);font:var(--vscode-font-size) var(--vscode-font-family)}
#sizing{align-self:flex-end;margin:3px 6px;padding:2px 4px;font:inherit;color:var(--vscode-dropdown-foreground);background:var(--vscode-dropdown-background);border:1px solid var(--vscode-dropdown-border,transparent);border-radius:2px}
#sizing:focus-visible{outline:1px solid var(--vscode-focusBorder)}
#stage{position:relative;flex:1;min-height:0;width:100%;overflow:auto;outline:none;touch-action:none}
#viewport{width:100%;height:100%;display:flex;container-type:size}
#stage[data-sizing=fit]{overflow:hidden}
#stage:focus-within{box-shadow:inset 0 0 0 1px var(--vscode-focusBorder)}
#viewport>*{display:block;flex:none;margin:auto;aspect-ratio:var(--ratio);height:auto;width:max(100cqw,calc(100cqh * var(--ratio)));max-width:none;max-height:none;pointer-events:none;user-select:none}
#stage[data-sizing=fit] #viewport>*{width:min(100cqw,calc(100cqh * var(--ratio)))}
#stage[data-sizing=actual] #viewport>*{width:var(--native-width)}
#status{position:absolute;inset:0;display:grid;place-items:center;margin:0;padding:24px;text-align:center}
#status.retrying{inset:auto 8px 8px auto;padding:4px 8px;background:var(--vscode-editorWidget-background,var(--vscode-editor-background));border:1px solid var(--vscode-widget-border,transparent);pointer-events:none}
[hidden],#status:empty{display:none!important}
</style></head><body>
<select id="sizing" aria-label="Control panel size" aria-controls="stage">
  <option value="fill">Fill pane</option>
  <option value="fit">Fit entire panel</option>
  <option value="actual">Actual size</option>
</select>
<main id="stage" tabindex="0" aria-label="OpenWhispr control panel">
  <div id="viewport"><img id="surface" draggable="false" alt="Interactive view of the OpenWhispr desktop control panel" hidden><canvas id="pixels" hidden></canvas></div>
</main><p id="status" role="status">Connecting to OpenWhispr…</p>
<script nonce="${nonce}">${script}</script></body></html>`;
}

class ControlPanelTab {
  constructor(
    panel,
    extensionPath,
    getVisualizerLinkFile,
    Client = FeedClient,
    logger,
    windowFocused
  ) {
    this.panel = panel;
    this.getVisualizerLinkFile = getVisualizerLinkFile;
    this.client = new Client({ linkFile: this.linkFile() });
    this.logger = logger;
    this.windowFocused = windowFocused;
    this.column = panel.viewColumn;
    this.sizeQuery = "";
    this.ready = false;
    this.disposed = false;
    this.generation = 0;
    this.missedRefreshes = 0;
    this.unchanged = 0;
    this.interactiveUntil = 0;
    this.queue = [];
    this.subscriptions = [
      panel.webview.onDidReceiveMessage((message) => this.receive(message)),
      panel.onDidChangeViewState(() => {
        const moved = this.column !== panel.viewColumn;
        this.column = panel.viewColumn;
        if (!panel.visible) this.reset();
        else if (moved) this.reconnect();
        else if (!this.client.controller) this.schedule(0);
      }),
    ];
    panel.webview.options = { enableScripts: true, localResourceRoots: [] };
    panel.webview.html = panelHtml(extensionPath);
  }

  linkFile() {
    return path.join(path.dirname(this.getVisualizerLinkFile()), "control-panel-link.json");
  }

  reset() {
    this.generation++;
    this.paint?.finish(false);
    this.unchanged = 0;
    this.interactiveUntil = 0;
    clearTimeout(this.timer);
    this.scheduledAt = null;
    this.client.controller?.abort();
    this.client.controller = null;
    this.lastFrame = null;
    this.missedRefreshes = 0;
    this.queue.length = 0;
    this.polling = false;
  }

  reconnect() {
    this.reset();
    this.client.linkFile = this.linkFile();
    this.schedule(0);
  }

  schedule(delay) {
    if (this.disposed || !this.panel.visible || !this.ready || this.polling) return;
    const due = performance.now() + delay;
    if (this.scheduledAt != null && this.scheduledAt <= due) return;
    this.scheduledAt = due;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), delay);
  }

  async postPatches(frame) {
    // postMessage delivery does not mean the PNGs were decoded. Only request a
    // delta against the last frame the webview actually finished painting.
    const { id, base, patches, width, height, pixelWidth, pixelHeight, instance } = frame;
    const painted = new Promise((resolve) => {
      const finish = (ok) => {
        clearTimeout(timer);
        if (this.paint?.finish === finish) this.paint = null;
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), 2000);
      this.paint = { id, finish };
    });
    const pending = this.paint;
    try {
      const delivered = await this.panel.webview.postMessage({
        type: "patches",
        id,
        base,
        patches,
        width,
        height,
        pixelWidth,
        pixelHeight,
        instance,
      });
      if (!delivered) pending.finish(false);
      return await painted;
    } finally {
      pending.finish(false);
    }
  }

  async refresh() {
    if (this.disposed || !this.panel.visible || this.polling) return;
    clearTimeout(this.timer);
    this.scheduledAt = null;
    const generation = this.generation;
    const started = performance.now();
    this.lastCapture = started;
    this.polling = true;
    this.client.controller ??= new AbortController();
    let delay = 220;
    let link;
    try {
      link = this.client.readLink();
      // Background editors can watch the shared session without resizing it.
      const active = this.panel.active && this.windowFocused?.();
      const query = active ? this.sizeQuery : "";
      const last = this.lastFrame;
      const cursor =
        !this.missedRefreshes &&
        last?.link.port === link.port &&
        last.link.token === link.token &&
        last.id;
      const frame = await this.client.request(link, "GET", ROOT + "/frame" + query, {
        timeoutMs: 5000,
        panelFrame: cursor ? "png:" + cursor : "png",
      });
      if (generation !== this.generation) return;
      if (
        !frame?.instance ||
        typeof frame.instance !== "string" ||
        !(frame.width > 0 && frame.height > 0)
      ) {
        throw new Error("Incomplete control panel frame");
      }
      const { instance, width, height } = frame;
      const sameView =
        last?.instance === instance && last.width === width && last.height === height;
      const incremental = Array.isArray(frame.patches);
      let changed;
      if (incremental) {
        changed = frame.patches.length > 0;
        if (
          !/^[a-f0-9-]{36}$/.test(frame.id) ||
          (frame.base !== null && (!sameView || !cursor || frame.base !== cursor)) ||
          (!changed && (!frame.base || frame.id !== cursor))
        ) {
          throw new Error("Invalid frame reference");
        }
        if (changed && !(await this.postPatches(frame))) throw new Error("Frame was not painted");
        if (generation !== this.generation) return;
        this.lastFrame = { instance, width, height, id: frame.id, link };
      } else {
        const { data } = frame;
        if (typeof data !== "string" || !data) throw new Error("Missing JPEG");
        changed = !!this.missedRefreshes || !sameView || last.data !== data;
        if (changed) {
          const delivered = await this.panel.webview.postMessage({
            type: "frame",
            instance,
            width,
            height,
            data,
          });
          if (generation !== this.generation || !delivered) return;
        }
        this.lastFrame = { instance, width, height, data, link };
      }
      this.unchanged = changed ? 0 : this.unchanged + 1;
      delay = nextDelay({
        active,
        changed,
        unchanged: this.unchanged,
        incremental,
        interactive: performance.now() < this.interactiveUntil,
        elapsed: performance.now() - started,
        full: !frame.base || frame.full,
      });
      this.missedRefreshes = 0;
    } catch (error) {
      if (generation !== this.generation) return;
      if (!this.missedRefreshes)
        this.logger?.debug("Control panel refresh failed", { code: error.code || "invalid_frame" });
      this.missedRefreshes++;
      this.queue.length = 0;
      const keepFrame = canKeepFrame(this.lastFrame?.link, link, error.code, this.missedRefreshes);
      if (!keepFrame) this.lastFrame = null;
      let message = RECONNECTING;
      if (error.code === "http_503" || error.code === "timeout")
        message = "Waiting for the next control-panel image…";
      if (error.code === "http_409") message = error.message;
      await this.panel.webview.postMessage({ type: "status", message, keepFrame });
      delay = keepFrame && this.missedRefreshes <= 2 ? 250 : 1300;
    } finally {
      if (generation === this.generation) {
        this.polling = false;
        this.schedule(delay);
      }
    }
  }

  receive(message) {
    if (this.disposed || !message) return;
    if (message.type === "painted") {
      if (this.paint && message.id === this.paint.id) this.paint.finish(message.ok === true);
      return;
    }
    if (message.type === "viewport") {
      this.sizeQuery = viewportQuery(message);
      this.schedule(0);
      return;
    }
    if (message.type === "ready") {
      this.ready = true;
      this.reconnect();
      return;
    }
    if (
      message.type !== "input" ||
      !this.panel.active ||
      !this.panel.visible ||
      this.missedRefreshes ||
      !this.lastFrame ||
      message.instance !== this.lastFrame.instance
    )
      return;
    const { instance, event } = message;
    if (!event || !["pointer", "key", "text"].includes(event.kind)) return;
    this.interactiveUntil = performance.now() + 350;
    if (isMove(event) && isMove(this.queue.at(-1)?.event)) this.queue.pop();
    if (this.queue.length >= 128) {
      this.reconnect();
      return;
    }
    this.queue.push({ instance, event });
    if (!this.sending) void this.sendInputs();
  }

  async sendInputs() {
    const generation = this.generation;
    this.sending = true;
    try {
      while (generation === this.generation && this.queue.length) {
        const input = this.queue.shift();
        for (const part of inputParts(input)) {
          if (
            generation !== this.generation ||
            this.missedRefreshes ||
            !this.panel.active ||
            input.instance !== this.lastFrame?.instance
          )
            break;
          await this.client.request(this.lastFrame.link, "POST", ROOT + "/input", {
            body: part,
            timeoutMs: 3000,
          });
        }
      }
    } catch {
      // Never replay a click or edit whose delivery is uncertain.
      if (generation === this.generation) this.reconnect();
    } finally {
      this.sending = false;
      if (generation === this.generation) {
        this.schedule(Math.max(12, (this.lastCapture || 0) + 42 - performance.now()));
      } else if (!this.disposed && this.queue.length) {
        void this.sendInputs();
      }
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.reset();
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}

module.exports = { ControlPanelTab, CONTROL_PANEL_VIEW_TYPE, isDockedWorkspace, nextDelay };
