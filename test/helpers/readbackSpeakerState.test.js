const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../../examples/readback-avatar/speaker-state.js'), 'utf8');
const create = new Function(`${source}\nreturn createSpeakerState;`)();
const palettes = ['green', 'blue', 'violet', 'amber'].map(id => ({id, color:id}));

test('helper splits, keeps its palette for the clip, and merges back on completion', () => {
  const state = create(palettes);
  state.begin('helper', 7, 'green');
  assert.equal(state.role, 'helper');
  assert.notEqual(state.palette.color, 'green');
  state.update(.2);
  assert.ok(state.split > 0 && state.split < 1);
  const palette = state.palette;
  state.update(2);
  assert.equal(state.split, 1);
  assert.equal(state.palette, palette);
  state.end();
  state.update(.1);
  assert.ok(state.split > 0 && state.split < 1);
  state.update(2);
  assert.equal(state.split, 0);
  assert.equal(state.role, 'main');
});

test('same helper clip reopened mid-playback keeps palette and split position', () => {
  const first = create(palettes), reopened = create(palettes);
  first.begin('helper', 42, 'green');
  first.update(2);
  reopened.begin('helper', 42, 'green', 2);
  assert.equal(first.palette.id, reopened.palette.id);
  assert.equal(reopened.split, 1);
});

test('changing the main palette keeps an active helper visually distinct without restarting its split', () => {
  const state=create(palettes);
  state.begin('helper', 7, 'green');state.update(1.1);
  const chosen=state.palette.color;
  state.ensureContrast(chosen);
  assert.notEqual(state.palette.color,chosen);
  assert.equal(state.split,1);
  assert.equal(state.role,'helper');
});

test('main speech cancels helper ownership without disturbing subsequent helper clips', () => {
  const state = create(palettes);
  state.begin('helper', 1, 'green');
  state.update(1.1);
  state.begin('main', 2, 'green');
  assert.equal(state.role, 'main');
  state.update(1.1);
  assert.equal(state.split, 0);
  state.begin('helper', 3, 'green');
  state.update(1.1);
  assert.equal(state.role, 'helper');
  assert.equal(state.split, 1);
});

test('reduced motion switches positions immediately and all palette choices remain available', () => {
  const state = create(palettes, true), seen = new Set();
  for(let id=0;id<50;id++) {
    state.begin('helper', id, 'green');
    assert.equal(state.split, 1);
    assert.equal(state.division.neck, 0);
    seen.add(state.palette.id);
  }
  assert.deepEqual([...seen].sort(), ['amber','blue','violet']);
  state.end();
  assert.equal(state.split, 0);
});

test('division grows at the surface, stretches a connected waist, then pinches before separation', () => {
  const state=create(palettes);
  state.begin('helper', 4, 'green');
  state.update(.22);
  assert.ok(state.division.growth>0&&state.division.growth<1);
  assert.ok(state.division.neck>.99);
  assert.ok(state.division.waist>0);
  const firstWaist=state.division.waist;
  state.update(.33);
  assert.ok(state.division.stretch>.99);
  assert.ok(state.division.waist>firstWaist);
  state.update(.44);
  assert.equal(state.division.growth,1);
  assert.ok(state.division.waist<.001);
  assert.ok(state.division.neck>0);
  state.update(.11);
  assert.equal(state.split,1);
  assert.equal(state.division.neck,0);
  assert.ok(state.division.stretch<1e-12);
});

test('interrupted division retraces the same geometry and restores the resting body', () => {
  const state=create(palettes);
  state.begin('helper', 5, 'green');state.update(.33);
  const before={split:state.split,...state.division};
  state.update(.22);state.end();state.update(.22);
  for(const [key,value] of Object.entries(before)) {
    const actual=key==='split'?state.split:state.division[key];
    assert.ok(Math.abs(actual-value)<1e-12,`${key} retraces without a jump`);
  }
  state.update(2);
  assert.equal(state.split,0);
  assert.deepEqual(state.division,{growth:0,stretch:0,waist:0,neck:0});
});
