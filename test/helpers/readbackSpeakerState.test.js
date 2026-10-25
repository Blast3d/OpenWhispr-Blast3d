const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../../examples/readback-avatar/speaker-state.js'), 'utf8');
const create = new Function(`${source}\nreturn createSpeakerState;`)();
const palettes = ['green', 'blue', 'violet', 'amber'].map(id => ({id, color:id}));
function fixture(reduced=false) {
  let time=0;const state=create(palettes,reduced,()=>time);
  return {state,step(seconds,options){time+=seconds*1000;state.update(seconds,options);},setTime(value){time=value;},get time(){return time;}};
}

test('helper starts recall after sixty idle seconds and hides after the existing division duration', () => {
  const {state,step}=fixture();
  state.begin('helper','worker-a','green');step(.2);
  assert.ok(state.split>0&&state.split<1);
  const palette=state.palette;
  step(2);assert.equal(state.split,1);state.end();
  step(59.999);assert.equal(state.split,1);assert.equal(state.recalling,false);
  step(.001);assert.equal(state.recalling,true);assert.equal(state.progress,1);
  step(.55);assert.ok(Math.abs(state.progress-.5)<1e-9);
  step(.55);assert.equal(state.progress,0);assert.equal(state.present,false);
  step(3600);assert.equal(state.split,0);assert.equal(state.role,'main');assert.equal(state.palette,palette);
});

test('repeated worker ownership preserves its palette and completed emergence', () => {
  const state=create(palettes);
  state.begin('helper','worker-a','green');state.update(2);const palette=state.palette;
  state.end();state.begin('helper','worker-a','green');state.update(.1);
  assert.equal(state.palette,palette);assert.equal(state.split,1);
});

test('same worker reopened mid-playback starts at the elapsed division position', () => {
  const first=create(palettes),reopened=create(palettes);
  first.begin('helper','worker-a','green');first.update(2);
  reopened.begin('helper','worker-a','green',2);
  assert.equal(first.palette.id,reopened.palette.id);assert.equal(reopened.split,1);
});

test('changing main palette preserves distinct helper color without restarting division', () => {
  const state=create(palettes);state.begin('helper','worker-a','green');state.update(1.1);
  const old=state.palette.color;state.ensureContrast(old);
  assert.notEqual(state.palette.color,old);assert.equal(state.split,1);
});

test('main speech releases ownership without absorbing the established worker', () => {
  const state=create(palettes);state.begin('helper','worker-a','green');state.update(2);
  state.begin('main',2,'green');state.update(2);
  assert.equal(state.role,'main');assert.equal(state.split,1);
  state.begin('helper','worker-a','green');assert.equal(state.role,'helper');assert.equal(state.split,1);
});

test('reduced motion skips division and recalls without decorative return motion', () => {
  const {state,step}=fixture(true);state.begin('helper','worker-a','green');
  assert.equal(state.split,1);assert.equal(state.division.neck,0);
  state.end();step(59.999);assert.equal(state.split,1);
  step(.001);assert.equal(state.split,0);assert.equal(state.division.neck,0);assert.equal(state.present,false);
});

test('division still grows, stretches a connected waist and pinches before separation', () => {
  const state=create(palettes);state.begin('helper','worker-a','green');state.update(.22);
  assert.ok(state.division.growth>0&&state.division.growth<1);
  assert.ok(state.division.neck>.99);assert.ok(state.division.waist>0);
  const first=state.division.waist;state.update(.33);
  assert.ok(state.division.stretch>.99);assert.ok(state.division.waist>first);
  state.update(.44);assert.equal(state.division.growth,1);assert.ok(state.division.waist<.001);
  state.update(.11);assert.equal(state.split,1);assert.equal(state.division.neck,0);
});

test('an interrupted emergence completes rather than retracting into the parent', () => {
  const state=create(palettes);state.begin('helper','worker-a','green');state.update(.33);
  const split=state.split;state.end();state.update(.22);
  assert.ok(state.split>split);state.update(2);assert.equal(state.split,1);assert.equal(state.division.neck,0);
});

test('queued birth delay excludes time before its slot while hidden-window elapsed time completes it', () => {
  const state=create(palettes);state.wait=1.1;state.begin('helper','worker-b','green');
  state.update(.5);assert.equal(state.progress,0);
  state.update(.7);assert.ok(state.progress>0&&state.progress<.1);
  state.update(30);assert.equal(state.progress,1);
  state.update(NaN);state.update(-1);assert.equal(state.progress,1);
});

test('active speech survives a long interval and only the first end arms its deadline',()=>{
  const h=fixture(),{state}=h;state.begin('helper','a','green');h.step(3600);
  assert.equal(state.progress,1);assert.equal(state.role,'helper');assert.equal(state.idleUntil,null);
  state.end();const deadline=state.idleUntil;h.step(50);state.end();assert.equal(state.idleUntil,deadline);
  h.step(10);assert.equal(state.recalling,true);h.step(1.1);assert.equal(state.present,false);
});

test('another invocation cancels pending or running recall and starts a fresh deadline on completion',()=>{
  const h=fixture(),{state}=h;state.begin('helper','a','green');h.step(2);const palette=state.palette;
  state.end();h.step(59);state.begin('helper','a','green');h.step(100);
  assert.equal(state.progress,1);assert.equal(state.idleUntil,null);
  state.end();h.step(60.4);assert.ok(state.progress>0&&state.progress<1);
  state.begin('helper','a','green');h.step(1.1);assert.equal(state.progress,1);assert.equal(state.palette,palette);
  state.end();h.step(59.9);assert.equal(state.progress,1);h.step(1.2);assert.equal(state.present,false);
  state.begin('helper','a','green');h.step(1.1);assert.equal(state.progress,1);assert.equal(state.palette,palette);
});

test('idle deadlines use the monotonic clock independently of animation delta and reset clears them',()=>{
  const h=fixture(),{state}=h;state.begin('helper','a','green');h.step(2);state.end();const deadline=state.idleUntil;
  state.update(3600);assert.equal(state.progress,1,'a large decorative delta cannot expire an unchanged clock');
  h.setTime(-10000);state.update(1);assert.equal(state.idleUntil,deadline);assert.equal(state.recalling,false);
  h.setTime(deadline+1100);state.update(0);assert.equal(state.present,false,'hidden-window clock catch-up finishes recall');
  state.begin('helper','a','green');state.end();state.reset();h.setTime(deadline+1e8);state.update(1e8);
  assert.equal(state.present,false);assert.equal(state.progress,0);assert.equal(state.idleUntil,null);assert.equal(state.recalling,false);
});
