import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { DeviceStore, ReplyStore } from './storage.mjs';

const LOCAL_ORIGINS = ['capacitor://localhost', 'http://127.0.0.1:5187', 'http://localhost:5187'];
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function json(res, status, value, headers = {}) {
  const body = Buffer.from(JSON.stringify(value));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length,
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}

function reject(res, status, code) {
  json(res, status, { error: { code } }, { Connection: 'close' });
}

function readBody(req, maxBytes = 2048) {
  return new Promise((resolve, rejectBody) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req.off('data', onData);
      if (error) rejectBody(error); else resolve(value);
    };
    const onData = (chunk) => {
      size += chunk.length;
      if (size > maxBytes) { req.pause(); finish(Object.assign(new Error('Too large'), { status: 413 })); }
      else chunks.push(chunk);
    };
    const timer = setTimeout(() => { req.pause(); finish(Object.assign(new Error('Timeout'), { status: 408 })); }, 3000);
    req.on('data', onData);
    req.on('aborted', () => finish(new Error('Aborted')));
    req.on('error', (error) => finish(error));
    req.on('end', () => {
      try { finish(null, JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { finish(Object.assign(new Error('Invalid JSON'), { status: 400 })); }
    });
  });
}

function activitySummary(snapshot) {
  const session = Array.isArray(snapshot.sessions)
    ? snapshot.sessions.find((entry) => entry.id === snapshot.selectedSessionId) : null;
  const last = Array.isArray(snapshot.entries) ? snapshot.entries.at(-1) : null;
  return {
    sessionId: typeof snapshot.selectedSessionId === 'string' ? snapshot.selectedSessionId.slice(0, 128) : null,
    label: typeof session?.label === 'string' ? session.label.slice(0, 160) : '',
    updatedAt: typeof session?.updatedAt === 'string' ? session.updatedAt.slice(0, 40) : null,
    status: ['pending', 'started', 'in_progress'].includes(last?.status) ? 'working' : 'idle',
  };
}

/** Dedicated read-only gateway. The desktop transport is never exposed as a general proxy. */
export function createGateway({ directory, upstream, publicOrigin = null, port = 5188,
  now = Date.now, replyLimits = {} } = {}) {
  if (!directory || !upstream) throw new TypeError('directory and upstream are required');
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new TypeError('Invalid port');
  let publicHost = null;
  if (publicOrigin) {
    const url = new URL(publicOrigin);
    if (url.protocol !== 'https:' || url.username || url.password || url.origin !== publicOrigin ||
      !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.ts\.net$/i.test(url.hostname)) {
      throw new TypeError('publicOrigin must be an exact HTTPS Tailscale .ts.net origin');
    }
    publicHost = url.host;
  }
  const origins = new Set([...LOCAL_ORIGINS, ...(publicOrigin ? [publicOrigin] : [])]);
  const devices = new DeviceStore(directory, { now });
  const replies = new ReplyStore({ now, ...replyLimits });
  const instanceId = randomUUID();
  const activity = {};
  const pending = new Set();
  const captures = [];
  let pairingWindow = now();
  let pairingRequests = 0;
  let closing = false;
  let actualPort = port;

  function publishReady() {
    // A later download must not become playable while an earlier one is unresolved.
    // Ready-but-withheld slots count against the same two-capture memory bound.
    while (captures[0]?.ready) {
      const capture = captures.shift();
      if (closing) continue;
      try {
        if (!capture.audio) throw new Error('Unavailable audio');
        replies.add(capture.snapshot, capture.audio, capture.observed);
      } catch { replies.missed('audio_unavailable'); }
    }
  }

  const onSnapshot = ({ instance, channel, snapshot }) => {
    if (closing || !snapshot || typeof instance !== 'string') return;
    if (channel !== 'playback') {
      if (['activity', 'claude-activity', 'antigravity-activity', 'grok-activity'].includes(channel)) {
        activity[channel] = activitySummary(snapshot);
      }
      return;
    }
    if (snapshot.state !== 'playing' || !['string', 'number'].includes(typeof snapshot.id)) return;
    const sourceId = String(snapshot.id);
    if (sourceId.length > 256 || !replies.mark(`${instance}:${sourceId}`)) return;
    if (captures.length >= 2 || !Number.isSafeInteger(snapshot.audioBytes) || snapshot.audioBytes < 44 ||
      snapshot.audioBytes > replies.maxClipBytes) {
      replies.missed('audio_outside_limits');
      return;
    }
    const observed = replies.observe();
    const capture = { observed, snapshot, ready: false, audio: null };
    captures.push(capture);
    const task = (async () => {
      try {
        const bytes = await upstream.fetchAudio(sourceId);
        if (!bytes || bytes.byteLength !== snapshot.audioBytes) throw new Error('Incomplete audio');
        capture.audio = bytes;
      } catch { capture.audio = null; }
      finally { capture.ready = true; publishReady(); }
    })();
    pending.add(task);
    void task.finally(() => pending.delete(task));
  };
  const onState = (state) => {
    if (state !== 'connected') for (const key of Object.keys(activity)) delete activity[key];
  };
  upstream.on('snapshot', onSnapshot);
  upstream.on('state', onState);

  const server = createServer({ headersTimeout: 5000, requestTimeout: 5000,
    connectionsCheckingInterval: 1000 }, async (req, res) => {
    try {
      if (!LOOPBACK.has(req.socket.remoteAddress)) return reject(res, 403, 'loopback_required');
      const hosts = new Set([`127.0.0.1:${actualPort}`, `localhost:${actualPort}`, publicHost].filter(Boolean));
      if (!hosts.has(req.headers.host)) return reject(res, 403, 'forbidden_host');
      const origin = req.headers.origin;
      if (origin !== undefined && !origins.has(origin)) return reject(res, 403, 'forbidden_origin');
      if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
      if (req.method === 'OPTIONS') {
        if (!origin || !['GET', 'POST'].includes(req.headers['access-control-request-method'])) {
          return reject(res, 403, 'forbidden_preflight');
        }
        const requested = String(req.headers['access-control-request-headers'] || '').toLowerCase()
          .split(',').map((header) => header.trim()).filter(Boolean);
        if (requested.some((header) => !['authorization', 'content-type'].includes(header))) {
          return reject(res, 403, 'forbidden_preflight');
        }
        res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' });
        return res.end();
      }
      const url = new URL(req.url || '/', `http://127.0.0.1:${actualPort}`);
      if (url.search || !['GET', 'POST'].includes(req.method)) return reject(res, 404, 'not_found');
      if (req.method === 'GET' && url.pathname === '/health') {
        return json(res, 200, { service: 'openwhispr-companion', version: 1 });
      }
      if (req.method === 'POST' && url.pathname === '/pair') {
        if (now() - pairingWindow >= 60000) { pairingWindow = now(); pairingRequests = 0; }
        if (++pairingRequests > 10) return reject(res, 429, 'pairing_rate_limited');
        if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
          return reject(res, 415, 'json_required');
        }
        if (Number(req.headers['content-length']) > 2048) return reject(res, 413, 'body_too_large');
        let body;
        try { body = await readBody(req); }
        catch (error) { return reject(res, error.status || 400, 'invalid_body'); }
        if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.code !== 'string' ||
          typeof body.name !== 'string' || !body.name.trim() || body.name.length > 80 || /[\u0000-\u001f\u007f]/.test(body.name)) {
          return reject(res, 400, 'invalid_pairing_request');
        }
        const result = devices.pair(body.code, body.name.trim());
        if (!result) return reject(res, 401, 'pairing_rejected');
        return json(res, 200, result);
      }
      const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || '');
      const device = match && devices.authenticate(match[1]);
      if (!device) return reject(res, 401, 'unauthorized');
      if (req.method === 'GET' && url.pathname === '/state') {
        const retained = replies.list();
        return json(res, 200, { instanceId,
          connection: ['connected', 'connecting'].includes(upstream.state) ? upstream.state : 'disconnected',
          replies: retained, unavailable: [...replies.unavailable], activity });
      }
      if (req.method === 'POST' && url.pathname === '/disconnect') {
        devices.revoke(device.id);
        return json(res, 200, { revoked: true });
      }
      const audioMatch = /^\/audio\/([a-f0-9-]{36})$/.exec(url.pathname);
      if (req.method === 'GET' && audioMatch) {
        const record = replies.get(audioMatch[1]);
        if (!record) return reject(res, 410, 'reply_expired');
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': record.audio.length,
          'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(record.audio);
      }
      reject(res, 404, 'not_found');
    } catch { if (!res.headersSent) reject(res, 503, 'gateway_unavailable'); else res.destroy(); }
  });
  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  server.keepAliveTimeout = 5000;
  server.maxConnections = 64;
  server.on('clientError', (_error, socket) => { socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); });

  return {
    server, devices, replies, instanceId,
    issuePairing: (options) => devices.issuePairing(options),
    async listen() {
      if (closing) throw new Error('Gateway is closed');
      await new Promise((resolve, rejectListen) => {
        const onError = (error) => rejectListen(error);
        server.once('error', onError);
        server.listen(port, '127.0.0.1', () => { server.off('error', onError); resolve(); });
      });
      actualPort = server.address().port;
      upstream.start();
      return { port: actualPort, url: `http://127.0.0.1:${actualPort}` };
    },
    async settled() { await Promise.all([...pending]); },
    async close() {
      closing = true;
      upstream.off('snapshot', onSnapshot);
      upstream.off('state', onState);
      await upstream.stop();
      await Promise.all([...pending]);
      if (server.listening) await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
    },
  };
}
