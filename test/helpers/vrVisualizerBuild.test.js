const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {composeVR,shaderFingerprints}=require('../../examples/readback-avatar/build-vr.cjs');
const page=fs.readFileSync(path.join(__dirname,'../../src/public/readback-visualizer/index.html'),'utf8');

test('VR derivative preserves the actual desktop shape, glyph shaders and source assets',()=>{
  const result=composeVR(page,'function createVisualizerVR(){return {update(){},renderFrame(){return false;}};}');
  assert.deepEqual(shaderFingerprints(result),shaderFingerprints(page));
  assert.match(result,/renderer\.setAnimationLoop\(frame\)/);
  assert.doesNotMatch(result,/requestAnimationFrame\(frame\)/);
  assert.ok(result.indexOf('browser-bridge.js')<result.indexOf('<script id="liquid-src">'));
  assert.match(result,/connect-src 'self'/);
  assert.match(page,/connect-src 'none'/);
  assert.match(result,/if\(!xrWorld\.renderFrame\(\)\)/);
  assert.match(result,/function frame\(_time,xrFrame\)/);
  assert.match(result,/xrWorld\.update\(dt,xrFrame\)/);
  assert.match(result,/#vrEntryControls\{[^}]*display:flex/);
  assert.match(result,/openWhisprSpatialSubtitle\?\.emitSubtitleGlyph\(\{char:letter.char,node,remaining:letter.arrival-time/);
  assert.match(result,/openWhisprSpatialSubtitle\?\.clearSubtitleGlyphs\(\)/);
  assert.doesNotMatch(page,/openWhisprSpatialSubtitle/);
});

test('VR build refuses an unknown frame hook instead of silently changing desktop behavior',()=>{
  assert.throws(()=>composeVR(page.replace('const clock=new THREE.Clock();','const renamedClock=new THREE.Clock();'),'function createVisualizerVR(){}'),/frame hooks changed/);
  assert.throws(()=>composeVR(page.replace('function frame() {','function renamedFrame() {'),'function createVisualizerVR(){}'),/frame hooks changed/);
  assert.throws(()=>composeVR(page,'function createVisualizerVR('),SyntaxError);
  assert.throws(()=>composeVR(page.replace('const flight=makeFlight(letter.char,to,time,letter.arrival);','const flight=null;'),'function createVisualizerVR(){}'),/subtitle flight hooks changed/);
});
