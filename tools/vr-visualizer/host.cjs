"use strict";

const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomBytes, timingSafeEqual } = require("node:crypto");
const { FeedClient } = require("../vscode-voice-visualizer/src/feedClient");
const { FeedState } = require("../vscode-voice-visualizer/src/feedState");
const manifest = require("../vscode-voice-visualizer/api-manifest.json");
const { createWorkspaceFiles } = require("./workspace-files.cjs");

const HOST = "127.0.0.1";
const LIMITS = Object.freeze({
  body: 64 * 1024,
  json: 1024 * 1024,
  audio: 64 * 1024 * 1024,
  static: 8 * 1024 * 1024,
  waiters: 8,
  calls: 8,
});
const CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src data: blob:; connect-src 'self'; media-src blob: data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".woff2": "font/woff2",
};
const addresses = new Set([HOST, "::ffff:127.0.0.1"]);
const diagnosticRoutes = new Map([
  ["/", "root"], ["/world", "world"], ["/session", "session"],
  ["/session/logout", "session"], ["/api/call", "call"],
  ["/api/events", "events"], ["/api/audio", "audio"],
  ["/api/workspace/list", "workspace-list"], ["/api/workspace/read", "workspace-read"],
  ["/api/client-state", "client-state"],
  ["/api/recording/status", "recording-status"], ["/api/recording/start", "recording-start"],
  ["/api/recording/stop", "recording-stop"],
  ["/api/firefox/status", "firefox-status"], ["/api/firefox/open", "firefox-open"],
  ["/api/firefox/close", "firefox-close"], ["/api/firefox/input", "firefox-input"], ["/api/firefox/frame", "firefox-frame"],
]);
const diagnosticReasons = new Set([
  "forbidden_host", "forbidden_origin", "origin_missing", "origin_mismatch",
  "fetch_site_missing", "fetch_site_other", "token_missing", "token_invalid",
  "session_unknown", "proof_missing", "proof_invalid", "proof_mismatch", "expired", "unauthorized",
  "bootstrap_invalid", "bootstrap_used", "bootstrap_expired", "bootstrap_missing",
  "bootstrap_mismatch", "bootstrap_created", "session_valid", "session_ended",
  "not_found", "invalid_content_type", "payload_too_large", "invalid_json",
  "invalid_cursor", "too_many_waiters", "too_many_calls", "invalid_clip", "invalid_call",
  "upstream_changed", "upstream_unavailable", "response_too_large", "invalid_request",
  "workspace_invalid_path", "workspace_denied", "workspace_not_found", "workspace_not_directory",
  "workspace_not_file", "workspace_invalid_cursor", "workspace_directory_too_large",
  "workspace_file_too_large", "workspace_binary_file", "workspace_unavailable",
  "invalid_client_state",
  "invalid_recording_request", "recording_owned", "recording_unavailable",
  "invalid_firefox_request", "firefox_unavailable", "firefox_frame_invalid",
]);
const fail = (code, message = "The VR bridge request could not be completed.") =>
  Object.assign(new Error(message), { code });
const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const equal = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Keep the extension's reconnect/cursor lifecycle, but bound every read and never follow redirects.
class BoundedFeedClient extends FeedClient {
  readLink() {
    const descriptor = fs.openSync(this.linkFile, "r");
    let data;
    try {
      const bytes = Buffer.alloc(16 * 1024 + 1);
      const count = fs.readSync(descriptor, bytes, 0, bytes.length, 0);
      if (count > 16 * 1024) throw fail("invalid_link_file");
      data = JSON.parse(bytes.toString("utf8", 0, count));
    } finally {
      fs.closeSync(descriptor);
    }
    if (
      data?.version !== 1 ||
      !Number.isInteger(data.port) ||
      data.port < 1 ||
      data.port > 65535 ||
      typeof data.token !== "string" ||
      !/^[a-f0-9]{64}$/i.test(data.token)
    )
      throw fail("invalid_link_file");
    return { port: data.port, token: data.token };
  }

  request(link, method, requestPath, { body, timeoutMs = 10000, binary = false } = {}) {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
      if (payload?.length > LIMITS.body) return reject(fail("payload_too_large"));
      const maximum = binary ? LIMITS.audio : LIMITS.json;
      const headers = { Authorization: `Bearer ${link.token}` };
      if (payload)
        Object.assign(headers, {
          "Content-Type": "application/json",
          "Content-Length": payload.length,
        });
      let settled = false,
        timer;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        error ? reject(error) : resolve(value);
      };
      const request = http.request(
        {
          host: HOST,
          port: link.port,
          method,
          path: requestPath,
          headers,
          agent: false,
          signal: this.controller?.signal,
        },
        (response) => {
          const chunks = [];
          let size = 0;
          if (Number(response.headers["content-length"]) > maximum) {
            finish(fail("response_too_large"));
            response.destroy();
            return;
          }
          response.on("data", (chunk) => {
            size += chunk.length;
            if (size > maximum) {
              finish(fail("response_too_large"));
              response.destroy();
              return;
            }
            chunks.push(chunk);
          });
          response.on("error", () => finish(fail("upstream_unavailable")));
          response.on("aborted", () => finish(fail("upstream_unavailable")));
          response.on("end", () => {
            if (response.statusCode !== 200) return finish(fail(`http_${response.statusCode}`));
            const raw = Buffer.concat(chunks);
            if (binary)
              return finish(
                null,
                raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
              );
            try {
              finish(null, JSON.parse(raw.toString("utf8")));
            } catch {
              finish(fail("invalid_upstream_json"));
            }
          });
        }
      );
      timer = setTimeout(
        () => {
          finish(fail("upstream_timeout"));
          request.destroy();
        },
        Math.min(60000, timeoutMs)
      );
      request.on("error", () => finish(fail("upstream_unavailable")));
      request.end(payload);
    });
  }
}

function validateCall(value) {
  if (!plain(value) || !manifest.methods.includes(value.method) || !Array.isArray(value.args))
    throw fail("invalid_call");
  const { method, args } = value;
  if (method === "saveSettings") {
    const keys = new Set([
      "palette",
      "flow",
      "morph",
      "response",
      "spikes",
      "size",
      "motion",
      "controlsOpen",
      "activityOpen",
      "claudeActivityOpen",
    ]);
    if (args.length !== 1 || !plain(args[0]) || Object.keys(args[0]).length > keys.size)
      throw fail("invalid_call");
    for (const [key, item] of Object.entries(args[0])) {
      if (!keys.has(key)) throw fail("invalid_call");
      if (["flow", "morph", "response", "spikes", "size"].includes(key)) {
        if (typeof item !== "number" || !Number.isFinite(item)) throw fail("invalid_call");
      } else if (key === "palette") {
        if (!["vesper", "halcyon", "nyx", "aurelia"].includes(item)) throw fail("invalid_call");
      } else if (typeof item !== "boolean" && !(key === "motion" && item === null))
        throw fail("invalid_call");
    }
  } else if (["selectActivitySession", "selectClaudeActivitySession", "selectAntigravityActivitySession", "selectGrokActivitySession"].includes(method)) {
    if (
      args.length !== 1 ||
      (args[0] !== null &&
        (typeof args[0] !== "string" ||
          args[0].length > 128 ||
          /[\u0000-\u001f\u007f]/u.test(args[0])))
    )
      throw fail("invalid_call");
  } else if (method === "openWorkspaceDashboard") {
    if (
      args.length !== 1 ||
      ![
        "brain",
        "orchestrator",
        "usage",
        "tasks",
        "contributions",
        "experiments",
        "system-map",
        "boise-drone-map",
      ].includes(args[0])
    )
      throw fail("invalid_call");
  } else if (args.length !== 0) throw fail("invalid_call");
  return { method, args };
}

function clientState(value) {
  const fields = ["transport", "playback", "context", "caption", "energy"];
  if (!plain(value) || Object.keys(value).length !== fields.length || Object.keys(value).some(key => !fields.includes(key)) ||
      !["waiting", "fetching", "audio-ready", "audio-failed", "idle"].includes(value.transport) ||
      !["waiting", "decoding", "playing", "idle", "sync-failed"].includes(value.playback) ||
      !["running", "suspended", "closed", "unavailable"].includes(value.context) ||
      typeof value.caption !== "boolean" || typeof value.energy !== "boolean") throw fail("invalid_client_state");
  return { type: "client", transport: value.transport, playback: value.playback,
    context: value.context, caption: value.caption, energy: value.energy };
}

function staticAssets(directory) {
  const root = fs.realpathSync(directory);
  const entries = new Map();
  for (const [url, name] of [
    ["/world", "index.html"],
    ["/three.min.js", "three.min.js"],
    ["/JetBrainsMono.woff2", "JetBrainsMono.woff2"],
  ]) {
    const file = fs.realpathSync(path.join(root, name));
    const relative = path.relative(root, file);
    const stat = fs.statSync(file);
    if (
      relative.startsWith("..") ||
      path.isAbsolute(relative) ||
      !stat.isFile() ||
      stat.size > LIMITS.static
    )
      throw fail("invalid_asset");
    entries.set(url, { bytes: fs.readFileSync(file), type: types[path.extname(name)] });
  }
  const bridge = fs.realpathSync(path.join(__dirname, "browser-bridge.js"));
  if (path.dirname(bridge) !== fs.realpathSync(__dirname)) throw fail("invalid_asset");
  entries.set("/browser-bridge.js", { bytes: fs.readFileSync(bridge), type: types[".js"] });
  return entries;
}

function bootstrapPage() {
  // This page has no external resources. Clear the fragment before making even the session request.
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>OpenWhispr VR</title></head><body><p id="message">Connecting to OpenWhispr VR…</p><script>
(async()=>{
  const originalURL=location.href,bootstrap=new URLSearchParams(location.hash.slice(1)).get('bootstrap');
  history.replaceState(null,'',location.pathname+location.search);
  const message=document.getElementById('message'),key='openwhispr.vr.session.v2';
  let embedded=false,immersive=false;
  try{embedded=window.top!==window.self;}catch{embedded=true;}
  if(!embedded&&navigator.xr?.isSessionSupported){try{immersive=await navigator.xr.isSessionSupported('immersive-vr');}catch{}}
  if(embedded||!immersive){
    message.textContent=embedded?'This embedded browser cannot start immersive VR. Open this VR launch in external Microsoft Edge.'
      :!navigator.xr?'WebXR is unavailable in this browser. Open this VR launch in Microsoft Edge with VR enabled.'
        :'Immersive VR is unavailable in this browser. Open this VR launch in Microsoft Edge with VR enabled.';
    const link=document.createElement('a');link.textContent='Open in Microsoft Edge';link.href='microsoft-edge:'+originalURL;document.body.appendChild(link);
    return;
  }
  const pair=raw=>{
    if(typeof raw!=='string'||new TextEncoder().encode(raw).byteLength>=512)return null;
    try{const value=JSON.parse(raw);return value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===3&&value.version===2&&
      typeof value.token==='string'&&/^[A-Za-z0-9_-]{43}$/u.test(value.token)&&typeof value.proof==='string'&&/^[A-Za-z0-9_-]{43}$/u.test(value.proof)?value:null;}catch{return null;}
  };
  const headers=value=>({'X-OpenWhispr-VR-Session':value.token,'X-OpenWhispr-VR-Proof':value.proof});
  const storageError=()=>{message.textContent='Browser storage is unavailable. Allow local site storage, then reopen this VR launch link.';};
  let savedRaw,saved;
  try{
    const probe=key+'.probe',before=localStorage.getItem(probe);localStorage.setItem(probe,'1');
    if(localStorage.getItem(probe)!=='1')throw Error();
    if(before===null)localStorage.removeItem(probe);else localStorage.setItem(probe,before);
    savedRaw=localStorage.getItem(key);saved=pair(savedRaw);
    if(savedRaw!==null&&!saved&&localStorage.getItem(key)===savedRaw)localStorage.removeItem(key);
  }catch{storageError();return;}
  const refused=()=>{message.textContent='The local VR bridge refused this request. Reopen the complete VR launch in this browser.';};
  const unavailable=()=>{message.textContent='The local VR bridge could not be reached. Keep the VR launcher running and reload this page.';};
  if(saved){
    let response;try{response=await fetch('/session',{credentials:'omit',headers:headers(saved)});}catch{unavailable();return;}
    if(response.ok){location.replace('/world');return;}
    if(response.status!==401){refused();return;}
    try{if(localStorage.getItem(key)===savedRaw)localStorage.removeItem(key);}catch{storageError();return;}
  }
  if(!bootstrap){message.textContent='This browser is not paired. Open the complete VR launch link to connect.';return;}
  let response;
  try{response=await fetch('/session',{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify({bootstrap})});}catch{unavailable();return;}
  if(!response.ok){
    if(response.status===401)message.textContent='This VR launch link has expired or was already used. Open it in the paired browser window, or start a fresh VR launcher.';
    else refused();
    return;
  }
  let value;try{value=pair(JSON.stringify(await response.json()));}catch{}
  if(!value){message.textContent='The local VR bridge returned an invalid pairing response.';return;}
  try{localStorage.setItem(key,JSON.stringify(value));}catch{storageError();return;}
  location.replace('/world');
})();
</script></body></html>`;
}

function createHost(options = {}) {
  const workspace = createWorkspaceFiles({ root: options.workspaceRoot ?? process.cwd() });
  const assets = staticAssets(
    options.pageDir || path.resolve(__dirname, "../../src/public/readback-visualizer-vr")
  );
  const client =
    options.client ||
    new BoundedFeedClient({
      linkFile: options.linkFile || path.join(os.homedir(), ".openwhispr/visualizer-link.json"),
      backoffMs: options.backoffMs,
    });
  const feed = new FeedState(),
    sessions = new Map(),
    waiters = new Set(),
    responseRoutes = new WeakMap(),
    sessionFailures = new WeakMap();
  const clock = options.clock || Date.now;
  const recordingLeaseMs = Math.max(10, Math.min(options.recordingLeaseMs ?? 15000, 30000));
  let recorder = options.recorder, recordingOwner = null, recordingTimer = null, firefox = options.firefox, firefoxOwner = null;
  const getRecorder = () => recorder || (recorder = require("./recorder.cjs").createRecorder());
  const getFirefox = () => firefox || (firefox = require("./firefox.cjs").createFirefox());
  async function closeOwnedFirefox(owner = firefoxOwner) {
    if (!owner || firefoxOwner !== owner) return;
    if (!owner.closing) owner.closing = Promise.resolve().then(() => getFirefox().close()).finally(() => {
      if (firefoxOwner === owner) firefoxOwner = null;
    });
    return owner.closing;
  }
  async function stopOwnedRecording(owner = recordingOwner) {
    if (!owner || recordingOwner !== owner) return;
    if (!owner.stopping) owner.stopping = Promise.resolve().then(() => getRecorder().stop()).finally(() => {
      if (recordingOwner === owner) recordingOwner = null;
    });
    return owner.stopping;
  }
  const instance = randomBytes(16).toString("hex");
  const bootstrap = randomBytes(32).toString("base64url");
  const bootstrapTtl = Math.min(options.bootstrapTtlMs ?? 5 * 60 * 1000, 5 * 60 * 1000);
  const idleTtl = Math.min(options.sessionIdleMs ?? 30 * 60 * 1000, 30 * 60 * 1000);
  const absoluteTtl = Math.min(options.sessionAbsoluteMs ?? 8 * 60 * 60 * 1000, 8 * 60 * 60 * 1000);
  const waitMs = Math.min(options.waitMs ?? 20000, 20000);
  let origin,
    port,
    server,
    bootstrapAt,
    stopPromise,
    bootstrapUsed = false,
    stopping = false;
  let revision = 0,
    epoch = 0,
    activeCalls = 0,
    audioPending = null,
    coreInstance = null,
    lastDiagnostic = null,
    lastDiagnosticKey = "";

  function diagnostic(record) {
    const key = JSON.stringify(record);
    if (key === lastDiagnosticKey) return;
    lastDiagnosticKey = key;
    lastDiagnostic = Object.freeze(record);
    if (typeof options.onDiagnostic !== "function") return;
    try {
      const pending = options.onDiagnostic(lastDiagnostic);
      if (pending && typeof pending.catch === "function") void pending.catch(() => {});
    } catch {}
  }
  function requestDiagnostic(res, status, reason) {
    const route = responseRoutes.get(res);
    if (!route) return;
    diagnostic({ type: "request", route, status,
      reason: diagnosticReasons.has(reason) ? reason : "invalid_request" });
  }

  function headers(type) {
    return {
      "Content-Type": type,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Content-Security-Policy": CSP,
      "Permissions-Policy": "xr-spatial-tracking=(self)",
      "X-Frame-Options": "DENY",
    };
  }
  function send(res, status, value, extra = {}) {
    if (res.destroyed || res.writableEnded) return;
    const bytes = Buffer.from(JSON.stringify(value));
    if (bytes.length > LIMITS.json) {
      requestDiagnostic(res, 413, "response_too_large");
      return send(res, 413, {
        error: { code: "response_too_large", message: "The bridge response exceeded its limit." },
      });
    }
    res.writeHead(status, {
      ...headers("application/json; charset=utf-8"),
      "Content-Length": bytes.length,
      ...extra,
    });
    res.end(bytes);
  }
  function error(res, status, code, reason = code) {
    requestDiagnostic(res, status, reason);
    send(res, status, {
      error: {
        code,
        message:
          code === "unauthorized"
            ? "Open a fresh VR launch link."
            : "The VR bridge request could not be completed.",
      },
    });
  }
  function originFailure(req, mutation = false) {
    const from = req.headers.origin,
      site = req.headers["sec-fetch-site"];
    if (from !== undefined && from !== origin) return "origin_mismatch";
    if (site !== undefined && site !== "same-origin") return "fetch_site_other";
    if (mutation && from !== origin) return "origin_missing";
    if (from !== origin && site !== "same-origin") return "fetch_site_missing";
    return null;
  }
  function sameOrigin(req, mutation = false) {
    return originFailure(req, mutation) === null;
  }
  function sessionFailure(req, reason) {
    sessionFailures.set(req, reason);
    return null;
  }
  function session(req, touch = true) {
    const token = req.headers["x-openwhispr-vr-session"],proof = req.headers["x-openwhispr-vr-proof"];
    if (!token) return sessionFailure(req, "token_missing");
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(token))
      return sessionFailure(req, "token_invalid");
    const record = sessions.get(token);
    const now = clock();
    if (!record || !equal(token, record.token)) return sessionFailure(req, "session_unknown");
    if (!proof) return sessionFailure(req, "proof_missing");
    if (typeof proof !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(proof))
      return sessionFailure(req, "proof_invalid");
    if (!equal(proof, record.proof)) return sessionFailure(req, "proof_mismatch");
    if (
      now < record.created ||
      now - record.created >= absoluteTtl ||
      now - record.last >= idleTtl
    ) {
      sessions.delete(token);
      return sessionFailure(req, "expired");
    }
    if (touch) record.last = now;
    return record;
  }
  function payload() {
    const channels = {};
    for (const channel of ["playback", "activity", "claude-activity", "antigravity-activity", "grok-activity"])
      if (feed.latest(channel)) channels[channel] = feed.latest(channel);
    return { revision, epoch, connected: client.state === "connected", channels };
  }
  function changed() {
    ++revision;
    for (const waiter of [...waiters]) waiter.finish();
  }
  const onSnapshot = ({ channel, snapshot, instance: upstreamInstance }) => {
    if (
      !["playback", "activity", "claude-activity", "antigravity-activity", "grok-activity"].includes(channel) ||
      !plain(snapshot) ||
      !Number.isSafeInteger(snapshot.sequence) ||
      snapshot.sequence < 0 ||
      typeof upstreamInstance !== "string" ||
      upstreamInstance.length > 128
    )
      return;
    if (coreInstance !== null && coreInstance !== upstreamInstance) {
      ++epoch;
      feed.reset();
      audioPending = null;
    }
    coreInstance = upstreamInstance;
    const observed = feed.observe(channel, snapshot, upstreamInstance);
    if (channel === "playback" && observed.isNew) {
      feed.clearAudio();
      audioPending = null;
    }
    if (observed.isNew) changed();
  };
  const onState = (value) => {
    if (["connecting", "connected", "disconnected"].includes(value))
      diagnostic({ type: "connection", state: value });
    if (value === "disconnected") {
      ++epoch;
      feed.reset();
      audioPending = null;
      coreInstance = null;
      feed.observe("playback", { sequence: 0, state: "idle" }, `offline:${epoch}`);
    }
    changed();
  };
  client.on("snapshot", onSnapshot);
  client.on("state", onState);

  async function readBody(req) {
    if (
      String(req.headers["content-type"] || "")
        .split(";", 1)[0]
        .trim()
        .toLowerCase() !== "application/json"
    )
      throw fail("invalid_content_type");
    if (Number(req.headers["content-length"]) > LIMITS.body) throw fail("payload_too_large");
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > LIMITS.body) throw fail("payload_too_large");
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw fail("invalid_json");
    }
  }
  async function wave(id) {
    const packet = feed.latest("playback");
    if (!packet || packet.state !== "playing" || String(packet.id) !== id) throw fail("not_found");
    const cached = feed.audioFor(id);
    if (cached) return cached;
    if (audioPending?.id === id && audioPending.sequence === packet.sequence)
      return audioPending.promise;
    const generation = feed.audioGeneration,
      sequence = packet.sequence,
      activeEpoch = epoch;
    const pending = { id, sequence };
    pending.promise = client
      .fetchAudio(id)
      .then((bytes) => {
        if (
          !bytes ||
          bytes.byteLength > LIMITS.audio ||
          epoch !== activeEpoch ||
          feed.latest("playback")?.sequence !== sequence ||
          !feed.setAudio(id, bytes, generation)
        )
          throw fail("not_found");
        return bytes;
      })
      .finally(() => {
        if (audioPending === pending) audioPending = null;
      });
    audioPending = pending;
    return pending.promise;
  }
  async function handle(req, res) {
    const rawPath = String(req.url || "").split("?", 1)[0];
    responseRoutes.set(res, diagnosticRoutes.get(rawPath));
    if (!addresses.has(req.socket.remoteAddress) || req.headers.host !== `127.0.0.1:${port}`)
      return error(res, 403, "forbidden_host");
    if (
      !rawPath.startsWith("/") ||
      /[%\\:]/u.test(rawPath) ||
      rawPath.includes("//") ||
      rawPath.split("/").includes("..")
    )
      return error(res, 404, "not_found");
    if (req.method === "GET" && rawPath === "/") {
      const bytes = Buffer.from(bootstrapPage());
      res.writeHead(200, { ...headers(types[".html"]), "Content-Length": bytes.length });
      res.end(bytes);
      return;
    }
    if (req.method === "GET" && rawPath === "/health") {
      if (!equal(req.headers["x-openwhispr-vr-launcher"], bootstrap)) return error(res, 401, "unauthorized");
      return send(res, 200, { kind: "openwhispr-vr", instance, pid: process.pid });
    }
    const asset = assets.get(rawPath);
    if (asset && req.method === "GET") {
      res.writeHead(200, { ...headers(asset.type), "Content-Length": asset.bytes.length });
      res.end(asset.bytes);
      return;
    }
    if (rawPath === "/session" && req.method === "POST") {
      if (!sameOrigin(req, true)) return error(res, 403, "forbidden_origin", originFailure(req, true));
      const body = await readBody(req),
        now = clock();
      if (
        !plain(body) ||
        Object.keys(body).length !== 1 ||
        bootstrapUsed ||
        now < bootstrapAt ||
        now - bootstrapAt >= bootstrapTtl ||
        !equal(body.bootstrap, bootstrap)
      ) {
        const reason = !plain(body) || Object.keys(body).length !== 1 ? "bootstrap_invalid"
          : bootstrapUsed ? "bootstrap_used"
            : now < bootstrapAt || now - bootstrapAt >= bootstrapTtl ? "bootstrap_expired"
              : body.bootstrap === undefined ? "bootstrap_missing" : "bootstrap_mismatch";
        return error(res, 401, "unauthorized", reason);
      }
      bootstrapUsed = true;
      const token = randomBytes(32).toString("base64url"),
        proof = randomBytes(32).toString("base64url");
      // Both credentials are JavaScript-held capabilities, not independent authentication factors.
      sessions.set(token, { token, proof, created: now, last: now });
      requestDiagnostic(res, 200, "bootstrap_created");
      send(res, 200, { version: 2, token, proof });
      return;
    }
    if (!sameOrigin(req, req.method !== "GET"))
      return error(res, 403, "forbidden_origin", originFailure(req, req.method !== "GET"));
    if (!session(req)) return error(res, 401, "unauthorized", sessionFailures.get(req));
    if (rawPath === "/session" && req.method === "GET") {
      requestDiagnostic(res, 200, "session_valid");
      return send(res, 200, { ok: true });
    }
    if (rawPath === "/session/logout" && req.method === "POST") {
      await readBody(req);
      const current = session(req);
      if (current) sessions.delete(current.token);
      const cleanup = [];
      if (current && recordingOwner?.token === current.token) cleanup.push(stopOwnedRecording());
      if (current && firefoxOwner?.token === current.token) cleanup.push(closeOwnedFirefox());
      const results = await Promise.allSettled(cleanup);
      if (results.some(result => result.status === "rejected"))
        return error(res, 503, "cleanup_failed");
      requestDiagnostic(res, 200, "session_ended");
      return send(res, 200, { ok: true });
    }
    const url = new URL(req.url, origin);
    if (rawPath === "/api/events" && req.method === "GET") {
      const after = Number(url.searchParams.get("after"));
      if (!Number.isSafeInteger(after) || after < 0) return error(res, 400, "invalid_cursor");
      if (after !== revision) return send(res, 200, payload());
      if (waiters.size >= LIMITS.waiters) return error(res, 429, "too_many_waiters");
      const waiter = {
        timer: null,
        finish: () => {
          clearTimeout(waiter.timer);
          waiters.delete(waiter);
          session(req, false) ? send(res, 200, payload())
            : error(res, 401, "unauthorized", sessionFailures.get(req));
        },
      };
      waiter.timer = setTimeout(waiter.finish, waitMs);
      waiters.add(waiter);
      res.once("close", () => {
        clearTimeout(waiter.timer);
        waiters.delete(waiter);
      });
      return;
    }
    if (activeCalls >= LIMITS.calls) return error(res, 429, "too_many_calls");
    if ((["/api/firefox/status", "/api/firefox/frame"].includes(rawPath) && req.method === "GET") ||
        (["/api/firefox/open", "/api/firefox/close", "/api/firefox/input"].includes(rawPath) && req.method === "POST")) {
      ++activeCalls;
      try {
        let body;
        if (req.method === "POST") {
          body = await readBody(req);
          if (!plain(body)) return error(res, 400, "invalid_firefox_request");
          if (rawPath.endsWith("/input")) {
            const keys = Object.keys(body).sort().join(",");
            const valid = body.type === "click" && keys === "type,x,y" &&
                [body.x, body.y].every(value => Number.isFinite(value) && value >= 0 && value <= 1) ||
              body.type === "scroll" && keys === "delta,type" && Number.isFinite(body.delta) && Math.abs(body.delta) <= 720 ||
              body.type === "text" && keys === "text,type" && typeof body.text === "string" &&
                body.text.length <= 256 && !/[\u0000-\u001f\u007f]/u.test(body.text) ||
              body.type === "key" && keys === "key,type" &&
                ["Enter", "Backspace", "Tab", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(body.key);
            if (!valid) return error(res, 400, "invalid_firefox_request");
          } else if (Object.keys(body).length) return error(res, 400, "invalid_firefox_request");
        }
        const current = session(req, false);
        if (!current) return error(res, 401, "unauthorized", sessionFailures.get(req));
        const operation = rawPath.slice("/api/firefox/".length), service = getFirefox();
        if (firefoxOwner && firefoxOwner.token !== current.token) return error(res, 409, "firefox_unavailable");
        if (operation === "open" && (!firefoxOwner || firefoxOwner.closing)) firefoxOwner = { token: current.token, seen: clock(), openings: 0, closing: null };
        const owner = firefoxOwner;
        if (owner) { owner.seen = clock(); if (operation === "open") ++owner.openings; }
        let result;
        try { result = await (operation === "input" ? service.input(body) : operation === "close" && owner ? closeOwnedFirefox(owner) : service[operation]()); }
        finally { if (owner) { if (operation === "open") --owner.openings; owner.seen = clock(); } }
        if (!session(req, false)) {
          // Pairing is single-use: a revoked instance cannot acquire a newer owner.
          if (!firefoxOwner || firefoxOwner === owner) await service.close();
          if (firefoxOwner === owner) firefoxOwner = null;
          return error(res, 401, "unauthorized", sessionFailures.get(req));
        }
        if (operation !== "frame") return send(res, 200, { result });
        if (!Buffer.isBuffer(result.bytes) || result.bytes.length > 4 * 1024 * 1024 ||
            !Number.isInteger(result.width) || result.width < 1 || result.width > 3840 ||
            !Number.isInteger(result.height) || result.height < 1 || result.height > 2160 ||
            !Number.isSafeInteger(result.sequence) || result.sequence < 0) return error(res, 503, "firefox_frame_invalid");
        res.writeHead(200, { ...headers("image/jpeg"), "Content-Length": result.bytes.length,
          "X-Frame-Width": String(result.width), "X-Frame-Height": String(result.height), "X-Frame-Sequence": String(result.sequence) });
        res.end(result.bytes);return;
      } catch { return error(res, 503, "firefox_unavailable"); }
      finally { --activeCalls; }
    }
    if ((rawPath === "/api/recording/status" && req.method === "GET") ||
        (["/api/recording/start", "/api/recording/stop"].includes(rawPath) && req.method === "POST")) {
      ++activeCalls;
      try {
        if (req.method === "POST") {
          const body = await readBody(req);
          if (!plain(body) || Object.keys(body).length) return error(res, 400, "invalid_recording_request");
        }
        const current = session(req, false);
        if (!current) return error(res, 401, "unauthorized", sessionFailures.get(req));
        if (recordingOwner && recordingOwner.token !== current.token) return error(res, 409, "recording_owned");
        let result;
        if (rawPath.endsWith("/start")) {
          if (!recordingOwner) recordingOwner = { token: current.token, seen: clock(), stopping: null };
          const owner = recordingOwner;
          owner.seen = clock();
          owner.starting = true;
          try { result = await getRecorder().start(); } finally { owner.starting = false; owner.seen = clock(); }
          if (!session(req, false) || stopping) {
            await stopOwnedRecording(owner);
            return error(res, 401, "unauthorized", sessionFailures.get(req));
          }
          if (!["starting", "recording", "stopping"].includes(result.state) && recordingOwner === owner) recordingOwner = null;
        } else if (rawPath.endsWith("/stop")) {
          result = recordingOwner ? await stopOwnedRecording() : await getRecorder().stop();
        } else {
          if (recordingOwner) recordingOwner.seen = clock();
          result = await getRecorder().status();
        }
        if (!session(req, false)) return error(res, 401, "unauthorized", sessionFailures.get(req));
        return send(res, rawPath.endsWith("/start") ? 202 : 200, { result });
      } catch {
        return error(res, 503, "recording_unavailable");
      } finally { --activeCalls; }
    }
    if (rawPath === "/api/client-state" && req.method === "POST") {
      ++activeCalls;
      try {
        const state = clientState(await readBody(req));
        const record = session(req, false);
        if (!record) return error(res, 401, "unauthorized", sessionFailures.get(req));
        const key = JSON.stringify(state), now = clock();
        if (key !== record.clientStateKey && (record.clientStateAt === undefined || now - record.clientStateAt >= 250)) {
          record.clientStateKey = key; record.clientStateAt = now; diagnostic(state);
        }
        return send(res, 202, { success: true });
      } catch (cause) {
        return error(res, cause.code === "payload_too_large" ? 413 : 400,
          diagnosticReasons.has(cause.code) ? cause.code : "invalid_client_state");
      } finally { --activeCalls; }
    }
    if (["/api/workspace/list", "/api/workspace/read"].includes(rawPath) && req.method === "POST") {
      ++activeCalls;
      try {
        const body = await readBody(req);
        const result = await workspace[rawPath === "/api/workspace/list" ? "list" : "read"](body);
        if (!session(req, false)) return error(res, 401, "unauthorized", sessionFailures.get(req));
        return send(res, 200, { result });
      } catch (cause) {
        const code = diagnosticReasons.has(cause.code) ? cause.code : "workspace_unavailable";
        const status = cause.code === "payload_too_large" ? 413
          : [400, 403, 404, 413, 415, 503].includes(cause.status) ? cause.status : code === "workspace_unavailable" ? 503 : 400;
        return error(res, status, code);
      } finally { --activeCalls; }
    }
    if (rawPath === "/api/audio" && req.method === "GET") {
      const id = url.searchParams.get("id");
      if (typeof id !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/u.test(id))
        return error(res, 400, "invalid_clip");
      ++activeCalls;
      try {
        const bytes = Buffer.from(await wave(id));
        if (!session(req, false)) return error(res, 401, "unauthorized", sessionFailures.get(req));
        res.writeHead(200, { ...headers("audio/wav"), "Content-Length": bytes.length });
        res.end(bytes);
      } catch {
        error(res, 404, "not_found");
      } finally {
        --activeCalls;
      }
      return;
    }
    if (rawPath === "/api/call" && req.method === "POST") {
      ++activeCalls;
      try {
        let method, args;
        try {
          ({ method, args } = validateCall(await readBody(req)));
        } catch (cause) {
          return error(
            res,
            cause.code === "payload_too_large" ? 413 : 400,
            cause.code || "invalid_call"
          );
        }
        if (!session(req, false)) return error(res, 401, "unauthorized", sessionFailures.get(req));
        if (method === "getPlayback")
          return send(res, 200, {
            result: feed.latest("playback") || { sequence: 0, state: "idle" },
          });
        await client.whenConnected(1000);
        if (!session(req, false)) return error(res, 401, "unauthorized", sessionFailures.get(req));
        const activeEpoch = epoch,
          upstreamInstance = client.instance;
        const result = await client.call(method, args);
        if (!session(req, false)) return error(res, 401, "unauthorized", sessionFailures.get(req));
        if (
          activeEpoch !== epoch ||
          (upstreamInstance != null && upstreamInstance !== client.instance)
        )
          return error(res, 503, "upstream_changed");
        const channel = manifest.snapshotMethods[method];
        if (channel) onSnapshot({ channel, snapshot: result, instance: client.instance });
        send(res, 200, { result: channel ? feed.latest(channel) : result });
      } catch {
        error(res, 503, "upstream_unavailable");
      } finally {
        --activeCalls;
      }
      return;
    }
    error(res, 404, "not_found");
  }
  return {
    getDiagnostics() {
      return lastDiagnostic;
    },
    async start() {
      if (server) return this.getLaunchInfo();
      if (stopping) throw fail("host_stopped");
      stopping = false;
      server = http.createServer((req, res) => {
        void handle(req, res).catch((cause) => {
          error(
            res,
            cause.code === "payload_too_large" ? 413 : 400,
            cause.code || "invalid_request"
          );
        });
      });
      server.headersTimeout = 10000;
      server.requestTimeout = 30000;
      server.maxConnections = 64;
      server.on("upgrade", (_req, socket) => socket.destroy());
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(options.port ?? 0, HOST, resolve);
      });
      port = server.address().port;
      origin = `http://${HOST}:${port}`;
      bootstrapAt = clock();
      recordingTimer = setInterval(() => {
        const owner = recordingOwner;
        if (owner && ((!owner.starting && (clock() < owner.seen || clock() - owner.seen >= recordingLeaseMs)) || !sessions.has(owner.token)))
          void stopOwnedRecording(owner).catch(() => {});
        const browserOwner = firefoxOwner;
        if (browserOwner && ((!browserOwner.openings && (clock() < browserOwner.seen || clock() - browserOwner.seen >= recordingLeaseMs)) || !sessions.has(browserOwner.token)))
          void closeOwnedFirefox(browserOwner).catch(() => {});
      }, Math.max(10, Math.min(5000, recordingLeaseMs / 2)));
      recordingTimer.unref?.();
      await client.start();
      return this.getLaunchInfo();
    },
    getLaunchInfo() {
      if (!origin || stopping) throw fail("host_not_running");
      return {
        origin,
        port,
        instance,
        pid: process.pid,
        url: `${origin}/#bootstrap=${bootstrap}`,
        bootstrapExpiresAt: bootstrapAt + bootstrapTtl,
      };
    },
    stop() {
      if (stopPromise) return stopPromise;
      stopping = true;
      stopPromise = (async () => {
        clearInterval(recordingTimer);
        if (recorder) { try { await recorder.dispose(); } catch { diagnostic({ type: "recording", state: "error" }); } }
        if (firefox) { try { await firefox.dispose(); } catch {} }
        recordingOwner = null;
        client.off("snapshot", onSnapshot);
        client.off("state", onState);
        for (const waiter of [...waiters]) {
          clearTimeout(waiter.timer);
          waiter.finish();
        }
        await client.stop();
        sessions.clear();
        feed.reset();
        if (server) {
          const closing = server;
          server = null;
          await new Promise((resolve) => {
            closing.close(resolve);
            closing.closeAllConnections?.();
          });
        }
      })();
      return stopPromise;
    },
  };
}

module.exports = { createHost, BoundedFeedClient, LIMITS, validateCall };
