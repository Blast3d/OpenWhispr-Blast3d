import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { createGateway } from '../gateway/server.mjs';
import { DeviceStore, ReplyStore, wavDuration } from '../gateway/storage.mjs';

function wav(seconds = 0.1) {
  const sampleRate = 16000;
  const length = Math.round(seconds * sampleRate) * 2;
  const bytes = Buffer.alloc(44 + length);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24); bytes.writeUInt32LE(sampleRate * 2, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36);
  bytes.writeUInt32LE(length, 40);
  return bytes;
}

class FakeFeed extends EventEmitter {
  constructor() { super(); this.state = 'disconnected'; this.audio = wav(); this.fetches = 0; }
  start() { this.state = 'connected'; }
  async stop() { this.state = 'disconnected'; }
  async fetchAudio() { this.fetches++; return this.audio; }
  playback(id, overrides = {}) {
    this.emit('snapshot', { instance: 'desktop-a', channel: 'playback',
      snapshot: { id, sequence: 1, state: 'playing', audioBytes: this.audio?.length || 100,
        text: '<b>safe text</b>', speakerName: 'Codex', ...overrides } });
  }
}

async function setup(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'ow-iphone-test-'));
  const feed = new FakeFeed();
  const gateway = createGateway({ directory, upstream: feed, port: 0, ...options });
  const { url } = await gateway.listen();
  t.after(async () => { await gateway.close(); rmSync(directory, { recursive: true, force: true }); });
  const pair = async (overrides = {}) => {
    const { code } = gateway.issuePairing();
    const response = await fetch(`${url}/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, name: 'Test phone', ...overrides }) });
    assert.equal(response.status, 200);
    return response.json();
  };
  return { directory, feed, gateway, url, pair };
}

const auth = (token) => ({ Authorization: `Bearer ${token}` });

test('pairing yields a separate bearer; state/audio require it and storage contains hashes only', async (t) => {
  const { url, directory, pair, gateway } = await setup(t);
  assert.equal((await fetch(`${url}/health`)).status, 200);
  assert.equal((await fetch(`${url}/state`)).status, 401);
  assert.equal((await fetch(`${url}/audio/00000000-0000-0000-0000-000000000000`)).status, 401);
  const { token, deviceId } = await pair();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  const state = await (await fetch(`${url}/state`, { headers: auth(token) })).json();
  assert.equal(state.instanceId, gateway.instanceId);
  assert.equal(state.connection, 'connected');
  assert.deepEqual(state.replies, []);
  const disk = readFileSync(join(directory, 'devices.json'), 'utf8');
  assert.ok(disk.includes(deviceId));
  assert.ok(!disk.includes(token));
});

test('pairing code is one-use, expires, and locks after five failed attempts', async (t) => {
  let time = 100000;
  const { url, gateway } = await setup(t, { now: () => time });
  const exchange = (code) => fetch(`${url}/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, name: 'Phone' }) });
  let code = gateway.issuePairing().code;
  assert.equal((await exchange(code)).status, 200);
  assert.equal((await exchange(code)).status, 401);
  code = gateway.issuePairing({ ttlMs: 100 }).code;
  time += 100;
  assert.equal((await exchange(code)).status, 401);
  code = gateway.issuePairing().code;
  time += 60000;
  for (let n = 0; n < 5; n++) assert.equal((await exchange('wrong')).status, 401);
  assert.equal((await exchange(code)).status, 401);
});

test('pairing rate and JSON body limits apply before issuing credentials', async (t) => {
  const { url, gateway } = await setup(t);
  const { code } = gateway.issuePairing();
  const post = (body, contentType = 'application/json') => fetch(`${url}/pair`, {
    method: 'POST', headers: { 'Content-Type': contentType }, body });
  assert.equal((await post('x'.repeat(2049))).status, 413);
  assert.equal((await post(JSON.stringify({ code, name: 'Phone' }), 'text/plain')).status, 415);
  assert.equal((await post('{')).status, 400);
  for (let n = 0; n < 7; n++) await post('{}');
  assert.equal((await post(JSON.stringify({ code, name: 'Phone' }))).status, 429);
  assert.equal(gateway.devices.list().length, 0);
});

test('exact origins and hosts are checked and forwarding headers cannot bypass them', async (t) => {
  const { url, pair } = await setup(t, { publicOrigin: 'https://pc.example.ts.net' });
  const { token } = await pair();
  for (const origin of ['https://evil.test', 'null', 'http://localhost:5188', 'https://pc.example.ts.net.evil.test']) {
    assert.equal((await fetch(`${url}/state`, { headers: { ...auth(token), Origin: origin } })).status, 403);
  }
  const allowed = await fetch(`${url}/state`, { headers: { ...auth(token), Origin: 'capacitor://localhost' } });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'capacitor://localhost');
  assert.equal(allowed.headers.get('access-control-allow-credentials'), null);
  const raw = (host) => new Promise((resolve, reject) => {
    const req = request(`${url}/state`, { headers: { ...auth(token), Host: host,
      'X-Forwarded-Host': 'pc.example.ts.net' } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject); req.end();
  });
  assert.equal(await raw('evil.test'), 403);
  assert.equal(await raw('pc.example.ts.net'), 200);
});

test('preflight only allows explicit methods, origins and headers', async (t) => {
  const { url } = await setup(t);
  const headers = { Origin: 'capacitor://localhost', 'Access-Control-Request-Method': 'GET',
    'Access-Control-Request-Headers': 'authorization,content-type' };
  assert.equal((await fetch(`${url}/state`, { method: 'OPTIONS', headers })).status, 204);
  assert.equal((await fetch(`${url}/state`, { method: 'OPTIONS', headers: { ...headers,
    'Access-Control-Request-Headers': 'x-forwarded-host' } })).status, 403);
  assert.equal((await fetch(`${url}/state`, { method: 'OPTIONS', headers: { ...headers,
    'Access-Control-Request-Method': 'DELETE' } })).status, 403);
});

test('revocation takes effect for persisted credentials without restarting gateway', async (t) => {
  const { url, directory, pair } = await setup(t);
  const device = await pair();
  new DeviceStore(directory).revoke(device.deviceId);
  assert.equal((await fetch(`${url}/state`, { headers: auth(device.token) })).status, 401);
  const second = await pair();
  const response = await fetch(`${url}/disconnect`, { method: 'POST', headers: auth(second.token) });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { revoked: true });
  assert.equal((await fetch(`${url}/state`, { headers: auth(second.token) })).status, 401);
});

test('credential mutations share an exclusive lock so pairing cannot resurrect a revoked device', async (t) => {
  const { directory, gateway, pair } = await setup(t);
  const oldDevice = await pair();
  const otherProcess = new DeviceStore(directory);
  const readDevices = gateway.devices.devices.bind(gateway.devices);
  let concurrentAttempted = false;
  gateway.devices.devices = () => {
    const records = readDevices();
    concurrentAttempted = true;
    assert.throws(() => otherProcess.revoke(oldDevice.deviceId), /busy/);
    return records;
  };
  const code = gateway.issuePairing().code;
  const newDevice = gateway.devices.pair(code, 'Second phone');
  gateway.devices.devices = readDevices;
  assert.equal(concurrentAttempted, true);
  assert.equal(otherProcess.revoke(oldDevice.deviceId), true);
  assert.equal(gateway.devices.authenticate(oldDevice.token), null);
  assert.equal(gateway.devices.authenticate(newDevice.token).id, newDevice.deviceId);
});

test('interrupted credential mutation is held instead of silently taking over its lock', async (t) => {
  const { directory, gateway } = await setup(t);
  writeFileSync(join(directory, 'credentials.lock'), JSON.stringify({ pid: 0, createdAt: 0 }));
  assert.throws(() => gateway.issuePairing(), /busy/);
  assert.equal(readFileSync(join(directory, 'credentials.lock'), 'utf8'), '{"pid":0,"createdAt":0}');
});

test('complete audio retained from desktop plays after upstream finishes; repeated snapshot not duplicated', async (t) => {
  const { url, pair, feed, gateway } = await setup(t);
  const { token } = await pair();
  feed.playback('one'); feed.playback('one');
  await gateway.settled();
  assert.equal(feed.fetches, 1);
  feed.state = 'disconnected';
  const state = await (await fetch(`${url}/state`, { headers: auth(token) })).json();
  assert.equal(state.connection, 'disconnected');
  assert.equal(state.replies.length, 1);
  assert.equal(state.replies[0].text, '<b>safe text</b>');
  assert.equal(state.replies[0].duration, 0.1);
  assert.equal(state.replies[0].audio, undefined);
  const response = await fetch(`${url}/audio/${state.replies[0].id}`, { headers: auth(token) });
  assert.equal(response.headers.get('content-type'), 'audio/wav');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), feed.audio);
});

test('expired reply returns explicit 410 and new desktop instance distinguishes reused IDs', async (t) => {
  let time = 1000;
  const { url, pair, feed, gateway } = await setup(t, { now: () => time, replyLimits: { ttlMs: 100 } });
  const { token } = await pair();
  feed.playback('same-id'); await gateway.settled();
  const [reply] = gateway.replies.list();
  feed.emit('snapshot', { instance: 'desktop-b', channel: 'playback', snapshot: {
    state: 'playing', id: 'same-id', audioBytes: feed.audio.length } });
  await gateway.settled();
  assert.equal(gateway.replies.list().length, 2);
  time += 100;
  assert.equal((await fetch(`${url}/audio/${reply.id}`, { headers: auth(token) })).status, 410);
  assert.deepEqual(gateway.replies.list(), []);
});

test('missing, truncated and oversized audio are unavailable, never partially retained', async (t) => {
  const { feed, gateway } = await setup(t);
  const original = feed.audio;
  feed.audio = null; feed.playback('missing'); await gateway.settled();
  feed.audio = original.subarray(0, original.length - 1); feed.playback('truncated'); await gateway.settled();
  feed.audio = original; feed.playback('too-big', { audioBytes: 17 * 1024 * 1024 }); await gateway.settled();
  assert.equal(gateway.replies.list().length, 0);
  assert.equal(gateway.replies.unavailable.length, 3);
  assert.equal(feed.fetches, 2);
});

test('retention evicts entire replies by count and bytes, preserving remaining WAVs', () => {
  const bytes = wav();
  const store = new ReplyStore({ maxReplies: 2, maxBytes: bytes.length * 2 });
  const first = store.add({}, bytes);
  const second = store.add({}, bytes);
  const third = store.add({}, bytes);
  assert.equal(store.get(first), undefined);
  assert.equal(store.bytes, bytes.length * 2);
  assert.deepEqual(store.get(second).audio, bytes);
  assert.deepEqual(store.get(third).audio, bytes);
  assert.throws(() => store.add({}, Buffer.alloc(bytes.length * 3)), /limit/);
});

test('concurrent audio completion preserves desktop observation order', async (t) => {
  const { feed, gateway } = await setup(t);
  const callbacks = new Map();
  feed.fetchAudio = (id) => new Promise((resolve) => callbacks.set(id, resolve));
  feed.playback('first', { text: 'First' });
  feed.playback('second', { text: 'Second' });
  callbacks.get('second')(feed.audio);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(gateway.replies.list().length, 0);
  feed.playback('third', { text: 'Third' });
  assert.equal(callbacks.has('third'), false, 'withheld completed audio counts toward the capture bound');
  callbacks.get('first')(feed.audio);
  await gateway.settled();
  assert.deepEqual(gateway.replies.list().map((reply) => reply.text), ['First', 'Second']);
  gateway.replies.maxReplies = 1;
  assert.deepEqual(gateway.replies.list().map((reply) => reply.text), ['Second']);
});

test('failed earlier capture releases a later complete reply without blocking the queue', async (t) => {
  const { feed, gateway } = await setup(t);
  const callbacks = new Map();
  feed.fetchAudio = (id) => new Promise((resolve) => callbacks.set(id, resolve));
  feed.playback('missing', { text: 'Missing' });
  feed.playback('ready', { text: 'Ready' });
  callbacks.get('ready')(feed.audio);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(gateway.replies.list().length, 0);
  callbacks.get('missing')(null);
  await gateway.settled();
  assert.deepEqual(gateway.replies.list().map((reply) => reply.text), ['Ready']);
  assert.equal(gateway.replies.unavailable.length, 1);
});

test('pending and in-progress provider activity is working rather than idle', async (t) => {
  const { url, pair, feed } = await setup(t);
  const { token } = await pair();
  for (const status of ['pending', 'started', 'in_progress']) {
    feed.emit('snapshot', { instance: 'pc', channel: 'grok-activity', snapshot: {
      entries: [{ status }], sessions: [], selectedSessionId: null,
    } });
    const state = await (await fetch(`${url}/state`, { headers: auth(token) })).json();
    assert.equal(state.activity['grok-activity'].status, 'working');
  }
});

test('WAV rejects malformed duration metadata and trailing incomplete data', () => {
  const bytes = wav();
  assert.equal(wavDuration(bytes), 0.1);
  const badRate = Buffer.from(bytes); badRate.writeUInt32LE(0, 28);
  assert.throws(() => wavDuration(badRate), /format/);
  assert.throws(() => wavDuration(Buffer.concat([bytes, Buffer.from([0])])), /Incomplete/);
  const unsupportedRate = Buffer.from(bytes);
  unsupportedRate.writeUInt32LE(192000, 24); unsupportedRate.writeUInt32LE(384000, 28);
  assert.throws(() => wavDuration(unsupportedRate), /format/);
});

test('Unicode and escaped captions keep the complete state below the phone limit', () => {
  const store = new ReplyStore();
  for (let n = 0; n < 20; n++) store.add({ text: '\ud83d\ude42\\\n'.repeat(10000) }, wav());
  const records = store.list();
  assert.equal(records.length, 20);
  assert.ok(records.every((record) => record.textTruncated));
  assert.ok(Buffer.byteLength(JSON.stringify({ replies: records })) < 384 * 1024);
});

test('unknown control/proxy paths and traversal cannot reach any desktop method', async (t) => {
  const { url, pair } = await setup(t);
  const { token } = await pair();
  for (const path of ['/prompt', '/v1/call', '/audio/%2e%2e%2fdevices.json', '/audio/../../devices.json', '/state?token=secret']) {
    assert.equal((await fetch(`${url}${path}`, { headers: auth(token) })).status, 404);
  }
});

test('credential corruption fails closed and does not reset devices', async (t) => {
  const { url, directory, pair } = await setup(t);
  const { token } = await pair();
  const file = join(directory, 'devices.json');
  writeFileSync(file, '{damaged');
  assert.equal((await fetch(`${url}/state`, { headers: auth(token) })).status, 503);
  assert.equal(readFileSync(file, 'utf8'), '{damaged');
});

test('gateway public origin is restricted to an exact private Tailscale HTTPS origin', () => {
  for (const publicOrigin of ['http://pc.example.ts.net', 'https://example.com', 'https://pc.example.ts.net/',
    'https://user@pc.example.ts.net', 'https://pc.example.ts.net/path']) {
    assert.throws(() => createGateway({ directory: 'unused', upstream: new FakeFeed(), publicOrigin }), /origin/);
  }
});
