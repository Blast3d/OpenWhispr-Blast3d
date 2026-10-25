const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

class Element {
  constructor() { this.listeners = new Map(); this.children = []; this.textContent = ''; }
  appendChild(child) { this.children.push(child); }
  setAttribute(key, value) { this[key] = value; }
  addEventListener(type, callback) { this.listeners.set(type, callback); }
  removeEventListener(type) { this.listeners.delete(type); }
  click() { return this.listeners.get('click')?.(); }
}
const flush = () => new Promise(setImmediate);
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function fixture(bridge) {
  const entry = new Element(); let now = 10000;
  const create = vm.runInNewContext(fs.readFileSync(require.resolve('../../examples/readback-avatar/vr-recording-controls.js'), 'utf8') + '\ncreateVisualizerRecordingControls;');
  const controls = create({document: {createElement: () => new Element()}, entry, bridge, now: () => now});
  return { controls, entry, advance(ms) { now += ms; } };
}

test('recording requires a deliberate click in VR; polling never starts capture', async () => {
  let starts = 0;
  const h = fixture({getRecordingStatus: async () => ({state:'idle'}), startRecording: async () => { starts++; return {state:'recording',startedAt:new Date(10000).toISOString()}; }, stopRecording: async () => ({state:'saved',filename:'headset-test.mp4'})});
  h.controls.update({presenting:false}); await flush();
  assert.equal(h.controls.button.disabled, true); assert.equal(starts, 0);
  h.controls.update({presenting:true}); await h.controls.toggle();
  assert.equal(starts,1); assert.equal(h.controls.snapshot().state,'recording');
  assert.equal(h.controls.button.textContent,'Stop recording');
  assert.match(h.controls.label.textContent,/microphone/i);
  await h.controls.toggle();
  assert.equal(h.controls.snapshot().state,'saved'); assert.match(h.controls.label.textContent,/headset-test.mp4/);
});

test('late status responses cannot overwrite a newer start; duplicate clicks coalesce', async () => {
  const read = deferred(), start = deferred(); let starts=0;
  const h=fixture({getRecordingStatus:()=>read.promise,startRecording:()=>{starts++;return start.promise;},stopRecording:async()=>({state:'saved'})});
  h.controls.update({presenting:true});
  const first=h.controls.toggle(), second=h.controls.toggle();
  assert.equal(starts,1); assert.equal(h.controls.button.disabled,true);
  read.resolve({state:'idle'}); await flush();
  assert.equal(h.controls.snapshot().state,'starting');
  start.resolve({state:'recording',startedAt:new Date(10000).toISOString()}); await Promise.all([first,second]);
  assert.equal(h.controls.snapshot().state,'recording');
});

test('leaving VR while start is pending stops the eventual job once and never restarts', async () => {
  const start=deferred();let stops=0;
  const h=fixture({getRecordingStatus:async()=>({state:'idle'}),startRecording:()=>start.promise,stopRecording:async()=>{stops++;return {state:'saved',filename:'headset-test.mp4'};}});
  h.controls.update({presenting:true}); const pending=h.controls.toggle();
  h.controls.update({presenting:false});
  start.resolve({state:'recording'}); await pending; await flush();
  assert.equal(stops,1);assert.equal(h.controls.snapshot().state,'saved');
  h.controls.update({presenting:false}); await flush(); assert.equal(stops,1);
});

test('errors remain readable and retryable without injecting arbitrary server text into UI', async () => {
  let starts=0;
  const h=fixture({getRecordingStatus:async()=>({state:'idle'}),startRecording:async()=>{starts++;if(starts===1)throw Error('private command C:/secret');return {state:'error',error:'microphone_unavailable',filename:'../../secret'};},stopRecording:async()=>({state:'idle'})});
  h.controls.update({presenting:true});await h.controls.toggle();
  assert.equal(h.controls.snapshot().state,'error');assert.equal(h.controls.button.disabled,false);
  assert.doesNotMatch(h.controls.label.textContent,/private|secret/);
  await h.controls.toggle(); assert.match(h.controls.label.textContent,/microphone/i);assert.doesNotMatch(h.controls.label.textContent,/secret/);
  h.controls.dispose();assert.equal(h.controls.button.disabled,true);
});

test('a failed start after VR exit cannot stop a fresh explicit recording on re-entry',async()=>{
  const first=deferred();let starts=0,stops=0;
  const h=fixture({getRecordingStatus:async()=>({state:'idle'}),startRecording:()=>{starts++;return starts===1?first.promise:Promise.resolve({state:'recording'});},
    stopRecording:async()=>{stops++;return {state:'saved'};}});
  h.controls.update({presenting:true});const pending=h.controls.toggle();h.controls.update({presenting:false});
  first.resolve({state:'error',error:'microphone_unavailable'});await pending;
  h.controls.update({presenting:true});await h.controls.toggle();
  assert.equal(starts,2);assert.equal(stops,0);assert.equal(h.controls.snapshot().state,'recording');
});
