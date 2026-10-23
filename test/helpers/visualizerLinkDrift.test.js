const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { EventEmitter } = require("node:events");
const VisualizerLink = require("../../src/helpers/visualizerLink");

class FakeFeed extends EventEmitter {
  constructor() {
    super();
    this.sequence = 0;
    this.entries = [];
    this.sessions = [];
    this.selectedSessionId = null;
    this.autoSelect = true;
    this.calls = [];
  }

  snapshot() {
    return {
      sequence: this.sequence,
      entries: this.entries.slice(),
      sessions: this.sessions.slice(),
      selectedSessionId: this.selectedSessionId,
      autoSelect: this.autoSelect,
    };
  }

  selectSession(id) {
    this.calls.push(["selectSession", id]);
    this.selectedSessionId = id;
    this.sequence += 1;
    this.emit("changed", this.snapshot());
  }

  clear() {
    this.calls.push(["clear"]);
    this.entries = [];
    this.sequence += 1;
    this.emit("changed", this.snapshot());
  }
}

function request(link, { method = "GET", path = "/v1/manifest", headers = {}, body, token } = {}) {
  const requestHeaders = new Headers(headers);
  if (!requestHeaders.has("host")) {
    requestHeaders.set("host", `127.0.0.1:${link.port}`);
  }
  if (token !== null && !requestHeaders.has("authorization")) {
    const bearer =
      token === undefined ? JSON.parse(fs.readFileSync(link.linkFile, "utf8")).token : token;
    requestHeaders.set("authorization", `Bearer ${bearer}`);
  }
  return new Promise((resolve, reject) => {
    const client = http.request(
      {
        hostname: "127.0.0.1",
        port: link.port,
        method,
        path,
        headers: Object.fromEntries(requestHeaders),
        agent: false,
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("error", reject);
        response.on("end", () => {
          const bytes = Buffer.concat(chunks);
          const result = {
            status: response.statusCode,
            headers: response.headers,
            text: bytes.toString("latin1"),
          };
          try {
            result.json = JSON.parse(bytes.toString("utf8"));
          } catch {
            // Preserve a non-JSON response for the assertions below.
          }
          resolve(result);
        });
      }
    );
    client.on("error", reject);
    client.end(body);
  });
}

function extractPreloadNames(text) {
  const opening = /contextBridge\.exposeInMainWorld\(\s*["']openWhisprVisualizer["']\s*,\s*\{/g;
  const matches = [...text.matchAll(opening)];
  assert.equal(matches.length, 1, "Expected exactly one visualizer bridge declaration");
  const start = matches[0].index + matches[0][0].length;
  const remainder = text.slice(start);
  const closing = /^[ \t]*\}\s*\)\s*;?/m.exec(remainder);
  assert.ok(closing, "Expected the bridge object's closing delimiter");

  const body = remainder.slice(0, closing.index);
  const members = [...body.matchAll(/^ {2}(?:([A-Za-z_$][\w$]*)|["']([^"'\r\n]+)["'])\s*:/gm)].map(
    (match) => match[1] ?? match[2]
  );
  assert.ok(members.length > 0, "No bridge members were extracted");
  assert.equal(new Set(members).size, members.length, "Duplicate bridge member names");
  return new Set(members);
}

function manifestNames(manifest) {
  assert.ok(Array.isArray(manifest.methods));
  assert.ok(manifest.methods.every((name) => typeof name === "string"));
  assert.ok(manifest.subscriptions && typeof manifest.subscriptions === "object");
  assert.equal(Array.isArray(manifest.subscriptions), false);
  return new Set([...manifest.methods, ...Object.keys(manifest.subscriptions)]);
}

test("preload, link, and extension manifests expose the same bridge", async (t) => {
  const preload = fs.readFileSync(
    path.join(__dirname, "../../src/helpers/readbackVisualizerPreload.js"),
    "utf8"
  );
  const extensionManifest = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "../../tools/vscode-voice-visualizer/api-manifest.json"),
      "utf8"
    )
  );
  const preloadNames = extractPreloadNames(preload);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "visualizer-link-"));
  const source = {
    sequence: 0,
    state: "idle",
    audio: Buffer.from("RIFF"),
    snapshot() {
      return { sequence: this.sequence, state: this.state };
    },
    settings: {
      value: {},
      calls: [],
      snapshot() {
        this.calls.push(["snapshot"]);
        return { ...this.value };
      },
      update(patch) {
        this.calls.push(["update", patch]);
        this.value = { ...this.value, ...patch };
        return { ...this.value };
      },
    },
    windowManager: {
      calls: [],
      async createControlPanelWindow() {
        this.calls.push(["createControlPanelWindow"]);
      },
    },
  };
  const link = new VisualizerLink(source, {
    port: 0,
    linkFile: path.join(directory, "visualizer-link.json"),
    feeds: { activity: new FakeFeed(), "claude-activity": new FakeFeed() },
    logger: { info() {}, warn() {}, debug() {} },
    pollIntervalMs: 5,
    maxWaitMs: 300,
  });
  t.after(async () => {
    try {
      await link.stop();
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  await link.start();
  const response = await request(link);
  assert.equal(response.status, 200);
  assert.equal(response.headers["content-type"], "application/json; charset=utf-8");
  assert.ok(response.json);

  const linkNames = manifestNames(response.json);
  assert.deepEqual(
    preloadNames,
    linkNames,
    "Bridge drift: update the preload, link, extension manifest, and shim together"
  );
  assert.deepEqual(manifestNames(extensionManifest), linkNames);
  assert.deepEqual([...extensionManifest.methods].sort(), [...response.json.methods].sort());
  assert.deepEqual(extensionManifest.subscriptions, response.json.subscriptions);
});
