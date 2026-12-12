"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { FeedClient } = require("./feedClient");

const CONTROL_PANEL_VIEW_TYPE = "openwhispr.controlPanel";
const ROOT = "/v1/control-panel";
const isDockedWorkspace = (id) => id === "tasks" || id === "brain" || id === "orchestrator";
const RECONNECTING = "Reconnecting to the OpenWhispr control panel…";
const CONNECTION_ERRORS = new Set(["ECONNRESET", "ECONNREFUSED", "EPIPE", "invalid_link_file"]);
const isMove = (event) => event?.kind === "pointer" && event.action === "move";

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
#surface{display:block;flex:none;margin:auto;aspect-ratio:var(--ratio);height:auto;width:max(100cqw,calc(100cqh * var(--ratio)));max-width:none;max-height:none;pointer-events:none;user-select:none}
#stage[data-sizing=fit] #surface{width:min(100cqw,calc(100cqh * var(--ratio)))}
#stage[data-sizing=actual] #surface{width:var(--native-width)}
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
  <div id="viewport"><img id="surface" draggable="false" alt="Interactive view of the OpenWhispr desktop control panel" hidden></div>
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
    clearTimeout(this.timer);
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
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), delay);
  }

  async refresh() {
    if (this.disposed || !this.panel.visible || this.polling) return;
    const generation = this.generation;
    this.polling = true;
    this.client.controller ??= new AbortController();
    let delay = 220;
    let link;
    try {
      link = this.client.readLink();
      // Background editors can watch the shared session without resizing it.
      const query = this.panel.active && this.windowFocused?.() ? this.sizeQuery : "";
      const frame = await this.client.request(link, "GET", ROOT + "/frame" + query, {
        timeoutMs: 5000,
      });
      if (generation !== this.generation) return;
      if (
        typeof frame?.instance !== "string" ||
        typeof frame.data !== "string" ||
        !frame.data.length ||
        !(frame.width > 0 && frame.height > 0)
      ) {
        throw new Error("Incomplete control panel frame");
      }
      if (
        this.missedRefreshes ||
        this.lastFrame?.instance !== frame.instance ||
        this.lastFrame.data !== frame.data ||
        this.lastFrame.width !== frame.width ||
        this.lastFrame.height !== frame.height
      ) {
        const delivered = await this.panel.webview.postMessage({
          type: "frame",
          instance: frame.instance,
          width: frame.width,
          height: frame.height,
          data: frame.data,
        });
        if (generation !== this.generation || !delivered) return;
      }
      this.lastFrame = {
        instance: frame.instance,
        data: frame.data,
        width: frame.width,
        height: frame.height,
        link,
      };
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
    if (message.type === "viewport") {
      this.sizeQuery = viewportQuery(message);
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
        this.schedule(0);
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

module.exports = { ControlPanelTab, CONTROL_PANEL_VIEW_TYPE, isDockedWorkspace };
