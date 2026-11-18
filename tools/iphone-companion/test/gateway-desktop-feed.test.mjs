import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DesktopFeed, MAX_DESKTOP_JSON_BYTES } from '../gateway/desktop-feed.mjs';

async function fixture(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); if (server.listening) await new Promise((resolve) => server.close(resolve)); });
  return { server, port: server.address().port };
}

test('desktop adapter keeps bearer on loopback and rejects declared oversized audio', async (t) => {
  const { port } = await fixture(t, (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer pc-only-token');
    assert.equal(req.headers.origin, undefined);
    assert.equal(req.headers.host, `127.0.0.1:${port}`);
    res.writeHead(200, { 'Content-Length': '2048' }); res.end(Buffer.alloc(2048));
  });
  const feed = new DesktopFeed({ linkFile: 'unused', maxAudioBytes: 1024 });
  await assert.rejects(feed.fetch({ port, token: 'pc-only-token' }, '/v1/audio?id=1', { binary: true }), /unavailable/);
});

test('desktop adapter bounds streamed audio and JSON without Content-Length', async (t) => {
  const { port } = await fixture(t, (_req, res) => {
    res.writeHead(200); res.write(Buffer.alloc(MAX_DESKTOP_JSON_BYTES)); res.end(Buffer.alloc(1));
  });
  const feed = new DesktopFeed({ linkFile: 'unused', maxAudioBytes: 1024 });
  await assert.rejects(feed.fetch({ port, token: 'secret' }, '/v1/audio', { binary: true }), /large/);
  await assert.rejects(feed.fetch({ port, token: 'secret' }, '/v1/changes'), /large/);
});

test('desktop adapter aborts incomplete response and enforces a request deadline', async (t) => {
  const { port } = await fixture(t, (req, res) => {
    if (req.url === '/incomplete') {
      res.writeHead(200, { 'Content-Length': '50' }); res.write('abc');
      setImmediate(() => res.destroy());
    }
  });
  const feed = new DesktopFeed({ linkFile: 'unused' });
  await assert.rejects(feed.fetch({ port, token: 'secret' }, '/incomplete'), /Incomplete|reset|hang up/);
  await assert.rejects(feed.fetch({ port, token: 'secret' }, '/wait', { timeoutMs: 30 }), /timed out/);
});

test('desktop adapter polls recognized channels and stops in-flight long poll', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'ow-feed-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let polls = 0;
  let heldPoll;
  const held = new Promise((resolve) => { heldPoll = resolve; });
  const { port } = await fixture(t, (req, res) => {
    if (req.url === '/v1/health') { res.end('{}'); return; }
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/v1/changes') {
      if (++polls === 1) {
        assert.equal(url.searchParams.get('wait'), '25000');
        res.end(JSON.stringify({ instance: 'pc-instance', channels: { playback: { sequence: 7, state: 'idle' } } }));
      } else {
        assert.equal(url.searchParams.get('instance'), 'pc-instance');
        assert.equal(url.searchParams.get('playback'), '7');
        heldPoll();
      }
    }
  });
  const linkFile = join(directory, 'link.json');
  writeFileSync(linkFile, JSON.stringify({ port, token: 'pc-only' }));
  const feed = new DesktopFeed({ linkFile });
  t.after(() => feed.stop());
  const snapshot = once(feed, 'snapshot');
  feed.start();
  const [event] = await snapshot;
  assert.equal(event.instance, 'pc-instance');
  assert.equal(event.snapshot.sequence, 7);
  await held;
  await feed.stop();
  assert.equal(feed.state, 'disconnected');
  assert.equal(feed.running, null);
});
