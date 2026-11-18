import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';
import { DesktopFeed } from '../gateway/desktop-feed.mjs';
import { createGateway } from '../gateway/server.mjs';
import { parseState } from '../src/protocol.ts';

const require = createRequire(import.meta.url);
const desktopLinkPath = new URL('../../../src/helpers/visualizerLink.js', import.meta.url);
const desktopSourcePath = new URL('../../../src/helpers/readbackVisualizer.js', import.meta.url);

function wav() {
  const result = Buffer.alloc(44 + 3200);
  result.write('RIFF'); result.writeUInt32LE(result.length - 8, 4);
  result.write('WAVEfmt ', 8); result.writeUInt32LE(16, 16);
  result.writeUInt16LE(1, 20); result.writeUInt16LE(1, 22);
  result.writeUInt32LE(16000, 24); result.writeUInt32LE(32000, 28);
  result.writeUInt16LE(2, 32); result.writeUInt16LE(16, 34);
  result.write('data', 36); result.writeUInt32LE(3200, 40);
  return result;
}

async function desktopFixture(t, activityText = '') {
  // Load the actual desktop snapshot implementation without instantiating Electron,
  // audio, watchers or runtime stores. Only snapshot() is exercised on supplied data.
  let source;
  try {
    source = await readFile(desktopSourcePath, 'utf8');
    await readFile(desktopLinkPath, 'utf8');
  }
  catch (error) {
    if (error.code === 'ENOENT') { t.skip('Desktop source absent in companion-only Mac handoff'); return null; }
    throw error;
  }
  const module = { exports: {} };
  vm.runInNewContext(source, { module, require: () => ({}), Buffer });
  const readback = Object.create(module.exports.prototype);
  readback.sequence = 7;
  readback.playback = {
    id: 71, audio: wav(), startedAt: 123456, durationMs: 100,
    text: 'Source-shaped desktop readback.', speakerRole: 'helper',
    speakerId: `helper:${'a'.repeat(64)}`, speakerName: 'Claude', speakerKind: 'claude-code',
  };
  const directory = await mkdtemp(join(tmpdir(), 'iphone-contract-'));
  const linkFile = join(directory, 'visualizer-link.json');
  const feeds = Object.fromEntries(['activity', 'claude-activity', 'antigravity-activity', 'grok-activity'].map((name) => {
    const feed = new EventEmitter();
    feed.snapshot = () => ({ sequence: 4, selectedSessionId: 'session-a', autoSelect: true,
      sessions: [{ id: 'session-a', label: 'Bounded test session', updatedAt: '2026-11-07T12:00:00Z' }],
      entries: activityText ? Array.from({ length: 10 }, (_, index) => ({
        id: String(index), text: activityText, kind: 'commentary', timestamp: '2026-11-07T12:00:00Z', status: '',
      })) : [],
    });
    return [name, feed];
  }));
  const VisualizerLink = require(fileURLToPath(desktopLinkPath));
  const desktop = new VisualizerLink(readback, {
    port: 0, linkFile, feeds,
    logger: { info() {}, warn() {}, debug() {} },
  });
  await desktop.start();
  t.after(async () => { await desktop.stop(); await rm(directory, { recursive: true, force: true }); });
  return { desktop, readback, linkFile, directory };
}

test('actual desktop snapshot and VisualizerLink transport produce phone-parseable retained audio', async (t) => {
  const fixture = await desktopFixture(t);
  if (!fixture) return;
  const { desktop, readback, linkFile, directory } = fixture;
  const upstream = new DesktopFeed({ linkFile });
  const gateway = createGateway({ directory: join(directory, 'devices'), upstream, port: 0 });
  const { url } = await gateway.listen();
  t.after(() => gateway.close());
  const code = gateway.issuePairing().code;
  const pairResponse = await fetch(`${url}/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, name: 'Contract test phone' }) });
  assert.equal(pairResponse.status, 200);
  const { token } = await pairResponse.json();
  const headers = { Authorization: `Bearer ${token}` };
  const deadline = Date.now() + 2000;
  while (gateway.replies.list().length === 0 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  const response = await fetch(`${url}/state`, { headers });
  const emitted = await response.json();
  assert.equal(emitted.connection, 'connected');
  assert.equal(emitted.replies.length, 1);
  const phone = parseState(emitted);
  assert.equal(phone.replies.length, 1);
  assert.equal(phone.replies[0].speaker, 'Claude');
  assert.equal(phone.replies[0].text, readback.playback.text);
  assert.equal(phone.replies[0].duration, .1);
  assert.equal(Number.isFinite(Date.parse(phone.replies[0].createdAt)), true);
  assert.ok(!JSON.stringify(emitted).includes(desktop.token), 'desktop credential remains PC-only');
  const audio = await fetch(`${url}/audio/${phone.replies[0].id}`, { headers });
  assert.equal(audio.headers.get('content-type'), 'audio/wav');
  assert.deepEqual(Buffer.from(await audio.arrayBuffer()), readback.playback.audio);
  gateway.replies.missed('audio_unavailable');
  const missed = parseState(await (await fetch(`${url}/state`, { headers })).json());
  assert.equal(missed.unavailable, 1);
  await gateway.close();
});

test('valid multi-provider desktop activity cannot starve the playback transport', async (t) => {
  // Each real desktop activity feed allows 120,000 text characters. Ten 12k CJK
  // entries per channel stay within that contract while exceeding 512 KiB total.
  const fixture = await desktopFixture(t, '界'.repeat(12000));
  if (!fixture) return;
  const { desktop, linkFile } = fixture;
  const upstream = new DesktopFeed({ linkFile });
  const response = await upstream.fetch({ port: desktop.port, token: desktop.token }, '/v1/changes?wait=0');
  assert.equal(response.channels.playback.state, 'playing');
  assert.equal(response.channels.playback.audioBytes, 3244);
  assert.equal(Object.keys(response.channels).length, 5);
});

test('a later audio download is withheld until the earlier desktop readback settles', async (t) => {
  const fixture = await desktopFixture(t);
  if (!fixture) return;
  const { desktop, readback, linkFile, directory } = fixture;
  const upstream = new DesktopFeed({ linkFile });
  const fetchAudio = upstream.fetchAudio.bind(upstream);
  let releaseFirst;
  let firstDownloaded;
  let secondDownloaded;
  const holdFirst = new Promise(resolve => { releaseFirst = resolve; });
  const first = new Promise(resolve => { firstDownloaded = resolve; });
  const second = new Promise(resolve => { secondDownloaded = resolve; });
  upstream.fetchAudio = async (id) => {
    const bytes = await fetchAudio(id);
    if (id === '71') { firstDownloaded(); await holdFirst; }
    else secondDownloaded();
    return bytes;
  };
  const gateway = createGateway({ directory: join(directory, 'devices'), upstream, port: 0 });
  await gateway.listen();
  t.after(async () => { releaseFirst(); await gateway.close(); });
  const timeout = () => new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new Error('Contract capture timed out')), 2000);
    timer.unref();
  });
  await Promise.race([first, timeout()]);
  readback.playback = { ...readback.playback, id: 72, text: 'Second desktop readback.' };
  readback.sequence++;
  desktop.notify(['playback']);
  await Promise.race([second, timeout()]);
  await new Promise(resolve => setImmediate(resolve));
  const prematurelyVisible = gateway.replies.list();
  releaseFirst();
  await gateway.settled();
  assert.equal(prematurelyVisible.length, 0, 'a polling phone must not start the later reply ahead of the first');
  assert.deepEqual(gateway.replies.list().map(reply => reply.text), ['Source-shaped desktop readback.', 'Second desktop readback.']);
  await gateway.close();
});
