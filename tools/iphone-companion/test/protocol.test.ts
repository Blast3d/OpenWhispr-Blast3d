import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeEndpoint, parseState, ReplyTracker, captionAt} from '../src/protocol.ts';

const reply = (id: string) => ({id, text:'A private reply', speaker:'codex', createdAt:'2026-11-07T00:00:00Z'});
test('credentials can only target a clean HTTPS origin or local development gateway', () => {
  assert.equal(normalizeEndpoint(' https://my-pc.example.ts.net/ '), 'https://my-pc.example.ts.net');
  assert.equal(normalizeEndpoint('http://127.0.0.1:5188'), 'http://127.0.0.1:5188');
  for (const url of ['http://192.168.1.2', 'https://user:pass@host.test', 'https://host.test/private', 'https://host.test/?token=secret', 'file:///tmp/audio']) {
    assert.throws(() => normalizeEndpoint(url));
  }
});
test('gateway metadata rejects traversal and duplicate IDs before fetching audio', () => {
  for (const replies of [[reply('../secret')], [reply('a'),reply('a')], [{...reply('a'), text:'x'.repeat(24001)}]]) {
    assert.throws(() => parseState({instanceId:'one',connection:'connected',replies}));
  }
});
test('gateway millisecond timestamps and unavailable notices are accepted', () => {
  const state = parseState({instanceId:'one',connection:'connected',
    replies:[{...reply('a'),createdAt:1794009600000}], unavailable:[{reason:'audio_unavailable'}]});
  assert.equal(state.replies[0].createdAt, new Date(1794009600000).toISOString());
  assert.equal(state.unavailable, 1);
});
test('reconnect baseline and gateway restart do not replay old audio', () => {
  const tracker = new ReplyTracker();
  const state = (instanceId:string, ids:string[]) => ({instanceId,connection:'connected',replies:ids.map(reply)});
  assert.deepEqual(tracker.update(state('one',['a'])), []);
  assert.deepEqual(tracker.update(state('one',['a','b'])).map(r=>r.id), ['b']);
  assert.deepEqual(tracker.update(state('one',['a','b'])), []);
  assert.deepEqual(tracker.update(state('two',['a','b'])), []);
  tracker.reset();
  assert.deepEqual(tracker.update(state('two',['b','c'])), []);
});
test('caption phrases follow the local playhead including pause and end boundaries', () => {
  const text = Array.from({length:30},(_,i)=>String(i)).join(' ');
  assert.equal(captionAt(text, 0, 30), '0 1 2 3 4 5 6 7 8 9 10 11');
  assert.equal(captionAt(text, 15, 30), '12 13 14 15 16 17 18 19 20 21 22 23');
  assert.equal(captionAt(text, 30, 30), '24 25 26 27 28 29');
  assert.equal(captionAt('', 1, 2), '');
});
