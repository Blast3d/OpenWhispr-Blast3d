const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const THREE = require('../../src/public/readback-visualizer/three.min.js');
const source = fs.readFileSync(require.resolve('../../examples/readback-avatar/vr-runtime.js'), 'utf8');
const recorderControlsSource = fs.readFileSync(require.resolve('../../examples/readback-avatar/vr-recording-controls.js'), 'utf8');
const invadersSource = fs.readFileSync(require.resolve('../../examples/readback-avatar/vr-invaders.js'), 'utf8');
const browserPanelSource = fs.readFileSync(require.resolve('../../examples/readback-avatar/vr-browser-panel.js'), 'utf8');
const rainSource = fs.readFileSync(require.resolve('../../examples/readback-avatar/vr-code-rain.js'), 'utf8');
const panelsSource = fs.readFileSync(require.resolve('../../examples/readback-avatar/vr-panels.js'), 'utf8');
const grabSource = fs.readFileSync(require.resolve('../../examples/readback-avatar/vr-panel-grab.js'), 'utf8');
const flightsSource = fs.readFileSync(require.resolve('../../examples/readback-avatar/vr-glyph-flights.js'), 'utf8');

class Element {
  constructor(tag = '') {
    this.tag = tag; this.style = {}; this.listeners = new Map(); this.events = []; this.children=[]; this.textContent = '';
    this.context = { texts: [], positions: [], clearRect() {}, fillRect() {}, drawImage() {}, measureText: value => ({ width: value.length * 25 }),
      fillText(value,x,y) { this.texts.push(value);this.positions.push({value,x,y}); } };
  }
  getContext() { return this.context; }
  setAttribute() {}
  addEventListener(type, callback) { this.listeners.set(type, callback); }
  removeEventListener(type, callback) { if (this.listeners.get(type) === callback) this.listeners.delete(type); }
  dispatchEvent(event) { this.events.push(event.type); this.listeners.get(event.type)?.(event); return true; }
  appendChild(element) { this.children.push(element);return element; }
  click() { this.dispatchEvent({ type: 'click' }); }
}

function harness(options = {}) {
  const elements = Object.fromEntries(['vrEntryControls', 'enterVR', 'recenterVR', 'toggleVRMenu', 'vrStatus', 'caption', 'settingsStatus', 'motion', 'vesper', 'halcyon', 'nyx', 'aurelia', 'flow', 'morph', 'response', 'spikes', 'size'].map(id => [id, new Element()]));
  for (const id of ['flow', 'morph', 'response', 'spikes', 'size']) elements[id].value = id === 'flow' ? '80' : '100';
  elements.motion.checked = true; elements.caption.textContent = 'Al'; elements.caption.style.opacity = '1';
  const canvases = [], windowListeners = new Map(), requests = [], sessions = [], rendered = [], controllers = [new THREE.Group(), new THREE.Group()], grips = [new THREE.Group(), new THREE.Group()];
  const mainUniforms = { uDepth: { value: 'desktop-depth' }, uViewH: { value: 700 }, uPixelRatio: { value: 2 }, uCameraScale: { value: 1.7 }, uModelScale: { value: 1 } };
  mainUniforms.uCaptionClock = { value: 0 };
  const helperUniforms = Object.fromEntries(Object.entries(mainUniforms).map(([key, record]) => [key, { value: record.value }]));
  helperUniforms.uModelScale.value = .4;
  const neckUniforms = { ...mainUniforms };
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(32, 1.6, .1, 40);
  camera.position.set(1, 2, 7.5); camera.updateMatrixWorld(true);
  const main = new THREE.Group(), helper = new THREE.Group(), neck = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.ShaderMaterial({ uniforms: mainUniforms, vertexShader: 'original-vertex', fragmentShader: 'original-fragment' }));
  main.add(body, new THREE.Mesh(body.geometry, new THREE.ShaderMaterial({ uniforms: { ...mainUniforms }, vertexShader: 'original-glow', fragmentShader: 'original-fragment' })));
  helper.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.ShaderMaterial({ uniforms: helperUniforms })));
  neck.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.ShaderMaterial({ uniforms: neckUniforms })));
  scene.add(main, helper, neck);
  const speakerVisuals = { main: { root: main, uniforms: mainUniforms }, helpers: [{ root: helper, uniforms: helperUniforms }], neck: { root: neck, uniforms: neckUniforms },
    depth: false, depthPass(value) { this.depth = value; }, reset() { this.helpers = []; scene.remove(helper); } };
  const eyes = [new THREE.PerspectiveCamera(), new THREE.PerspectiveCamera()];
  eyes.forEach((eye, index) => { eye.viewport = new THREE.Vector4(index * 800, 0, 800, 900); eye.matrix.makeTranslation(index ? .032 : -.032, 1.6, 0); eye.matrixWorld.copy(eye.matrix); eye.matrixWorldInverse.copy(eye.matrix).invert(); });
  const viewport = new THREE.Vector4(7, 9, 400, 500), scissor = new THREE.Vector4(11, 13, 300, 400);
  const referenceSpace = {};
  const xr = { enabled: false, isPresenting: false, reference: '', getController: index => controllers[index], getControllerGrip: index => grips[index], getCamera: () => ({ cameras: eyes }), getReferenceSpace: () => referenceSpace,
    setReferenceSpaceType(value) { this.reference = value; },
    async setSession(session) { if (options.setupFailure) throw Object.assign(new Error('private-renderer-detail'), { name: 'OperationError' }); this.isPresenting = true; controllers.forEach((controller,index) => { controller.visible = grips[index].visible = true; controller.dispatchEvent({ type: 'connected', data: session.inputSources[index] }); }); this.session = session; } };
  const renderer = { xr, autoClear: true, target: null, scissorTest: false,
    getPixelRatio: () => 2,
    getRenderTarget() { return this.target; }, setRenderTarget(value) { this.target = value; },
    getViewport: value => value.copy(viewport), getScissor: value => value.copy(scissor),
    setViewport(...args) { viewport.copy(args[0]?.isVector4 ? args[0] : new THREE.Vector4(...args)); },
    setScissor(...args) { scissor.copy(args[0]?.isVector4 ? args[0] : new THREE.Vector4(...args)); },
    getScissorTest() { return this.scissorTest; }, setScissorTest(value) { this.scissorTest = value; }, clear() {},
    render(_scene, eye) {
      rendered.push({ target: this.target, eye, depth: speakerVisuals.depth, texture: mainUniforms.uDepth.value, helperTexture: helperUniforms.uDepth.value,
        model: mainUniforms.uModelScale.value, helperModel: helperUniforms.uModelScale.value, neckScale: neckUniforms.uCameraScale.value,
        viewHeight: mainUniforms.uViewH.value, ratio: mainUniforms.uPixelRatio.value, cameraScale: mainUniforms.uCameraScale.value,
        viewport: viewport.toArray(), scissor: scissor.toArray(), scissorTest: this.scissorTest, auto: eye.matrixAutoUpdate, xr: xr.enabled });
      if (options.renderFailure && rendered.length === 4) throw new Error('render failed');
    } };
  function makeSession() {
    const listeners = new Map();
    const session = { visibilityState: 'visible', inputSources: [{ gamepad: { axes: [0, 0, 0, 0] } }, { gamepad: { axes: [0, 0, 0, 0] } }], endCount: 0,
      addEventListener(type, callback) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(callback); },
      removeEventListener(type, callback) { listeners.get(type)?.delete(callback); },
      emit(type) { for (const callback of [...(listeners.get(type) || [])]) callback({ type }); },
      async requestReferenceSpace(type) { if (options.noReferences || (options.noFloor && type === 'local-floor')) throw Object.assign(new Error('No space'), { name: 'NotSupportedError' }); return { type }; },
      async end() { this.endCount++; xr.isPresenting = false; controllers.forEach(controller => { controller.visible = false; }); this.emit('end'); } };
    sessions.push(session); return session;
  }
  const navigator = { userAgent: options.userAgent || '', ...(options.noXR ? {} : { xr: {
    isSessionSupported: async () => { if (options.supportFailure) throw Object.assign(new Error('Support blocked'), { name: 'SecurityError' }); return options.supported !== false; },
    requestSession: async (...args) => {
      requests.push(args);
      if (options.requestFailure) throw Object.assign(new Error('Session rejected'), { name: 'NotAllowedError' });
      return options.requestSession ? options.requestSession(makeSession) : makeSession();
    } } }) };
  const panelCallbacks={},panelStops=[];
  const emptyActivity={sequence:0,sessions:[],entries:[],autoSelect:true,selectedSessionId:null};
  const panelBridge={getActivity:async()=>emptyActivity,getClaudeActivity:async()=>emptyActivity,
    onActivity(callback){panelCallbacks.codex=callback;return()=>panelStops.push('codex');},
    onClaudeActivity(callback){panelCallbacks.claude=callback;return()=>panelStops.push('claude');},
    listWorkspaceFiles:async()=>({path:'',entries:[{name:'example.js',path:'example.js',type:'file'}],nextCursor:null}),
    readWorkspaceFile:async()=>({path:'example.js',text:'const example = true;',byteLength:21,language:'javascript'}),...options.recorderBridge,...options.browserBridge};
  const context = { THREE, document: { getElementById: id => elements[id] || null, body: new Element(),
      createElement(tag) { const result = new Element(tag); if (tag === 'canvas') canvases.push(result); return result; } },
    window: { isSecureContext: options.secure !== false, addEventListener: (type, callback) => windowListeners.set(type, callback), openWhisprVisualizer: options.worldFeatures?panelBridge:{} },
    navigator, Date: { now: options.now || Date.now }, Event: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    AudioContext: class { constructor() { assert.fail('VR must not create audio capture or playback'); } } };
  const create = vm.runInNewContext(source + '\ncreateVisualizerVR;', context);
  const createCodeRain=options.worldFeatures?vm.runInNewContext(rainSource+'\ncreateVisualizerCodeRain;',{THREE}):options.createCodeRain;
  const createPanels=options.worldFeatures?vm.runInNewContext(panelsSource+'\ncreateVisualizerPanels;',{THREE}):options.createPanels;
  const createPanelGrab=options.worldFeatures?vm.runInNewContext(grabSource+'\ncreateVisualizerPanelGrab;',{THREE}):undefined;
  const createGlyphFlights=options.worldFeatures?vm.runInNewContext(flightsSource+'\ncreateVisualizerGlyphFlights;',{THREE}):undefined;
  const createRecordingControls=options.recorderBridge?vm.runInNewContext(recorderControlsSource+'\ncreateVisualizerRecordingControls;'):undefined;
  const createInvaders=options.gameFeatures?vm.runInNewContext(invadersSource+'\ncreateVisualizerInvaders;'):undefined;
  let browserAPI;
  const browserFactory=options.browserBridge?vm.runInNewContext(browserPanelSource+'\ncreateVisualizerBrowserPanel;'):null;
  const createBrowserPanel=browserFactory?(args)=>{browserAPI=browserFactory(args);return browserAPI;}:undefined;
  const runtime = create({ THREE, renderer, scene, camera, speakerVisuals, uniforms: mainUniforms, FRAG:'void main(){gl_FragColor=vec4(1.);}',depthTarget: { depthTexture: 'desktop-depth' }, unlockAudio: options.unlockAudio, createCodeRain, createPanels, createPanelGrab, createGlyphFlights,createRecordingControls,createInvaders,createBrowserPanel });
  const menu = scene.getObjectByName('OpenWhisprVRWorld').children.find(object => object.material?.map?.image?.width === 1024);
  function point(index, x, y) {
    pointSurface(index,menu,x,y,1024,1024);
  }
  function pointSurface(index,surface,x,y,width,height) {
    scene.updateMatrixWorld(true);
    const target = new THREE.Vector3((x / width - .5) * surface.geometry.parameters.width, (.5 - y / height) * surface.geometry.parameters.height, 0).applyMatrix4(surface.matrixWorld);
    const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(surface.getWorldQuaternion(new THREE.Quaternion()));
    controllers[index].position.copy(target).add(normal);
    controllers[index].quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(controllers[index].position, target, new THREE.Vector3(0, 1, 0)));
    controllers[index].visible = true; scene.updateMatrixWorld(true);
    grips[index].position.copy(controllers[index].position);grips[index].quaternion.copy(controllers[index].quaternion);grips[index].visible=true;scene.updateMatrixWorld(true);
  }
  return { runtime, elements, canvases, requests, sessions, rendered, renderer, xr, scene, camera, main, helper, neck, body, window: context.window,
    eyes, controllers, grips, speakerVisuals, mainUniforms, helperUniforms, neckUniforms, viewport, scissor, point,pointSurface,panelCallbacks,panelStops,
    browserAPI,frame: poseFrame(new THREE.Vector3(0, 1.6, 0)) };
}

function poseFrame(position, yaw = 0, pitch = 0, roll = 0) {
  const orientation = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
  return { getViewerPose: () => ({ transform: { position, orientation } }) };
}

test('spatial Record VR selection and companion button share the real recorder state without capturing audio in-browser',async()=>{
  const calls=[];
  const h=harness({worldFeatures:true,recorderBridge:{getRecordingStatus:async()=>({state:'idle'}),
    startRecording:async()=>{calls.push('start');return {state:'recording',startedAt:new Date().toISOString()};},
    stopRecording:async()=>{calls.push('stop');return {state:'saved',filename:'headset-test.mp4'};}}});
  await h.runtime.ready;await h.runtime.enter();h.runtime.update(.01,h.frame);
  await new Promise(setImmediate);
  h.point(0,200,936);h.controllers[0].dispatchEvent({type:'selectstart'});h.controllers[0].dispatchEvent({type:'selectend'});
  await new Promise(setImmediate);h.runtime.update(.01,h.frame);
  assert.deepEqual(calls,['start']);
  const companion=h.elements.vrEntryControls.children.find(child=>child.id==='recordVR');
  assert.equal(companion.textContent,'Stop recording');
  companion.click();await new Promise(setImmediate);
  assert.deepEqual(calls,['start','stop']);assert.equal(companion.textContent,'Record VR');
  h.runtime.dispose();assert.equal(companion.disabled,true);
});

async function startInvaders(h) {
  await h.runtime.ready;await h.runtime.enter();h.runtime.update(.01,h.frame);
  for(let i=0;i<3;i++){h.point(0,800,60);h.controllers[0].dispatchEvent({type:'selectstart'});h.controllers[0].dispatchEvent({type:'selectend'});}
  h.point(0,400,410);h.controllers[0].dispatchEvent({type:'selectstart'});h.controllers[0].dispatchEvent({type:'selectend'});
  h.runtime.update(.01,h.frame);
}
test('the game uses the approved blob on its fixed plane and restores per-eye scale after rendering',async()=>{
  const h=harness({worldFeatures:true,gameFeatures:true});await startInvaders(h);
  assert.equal(h.runtime.diagnostics().game.state,'playing');assert.equal(h.runtime.diagnostics().menuOpen,false);
  const core=h.scene.getObjectByName('OpenWhisprSharedCore');near(core.scale.x,.10);
  h.runtime.renderFrame();assert.ok(h.rendered.every(render=>Math.abs(render.model-.10)<1e-9));
  assert.equal(h.mainUniforms.uModelScale.value,1);
  const before=h.runtime.diagnostics().game.player;h.grips[0].position.x+=.1;h.grips[0].position.z+=1;h.runtime.update(.01,h.frame);
  const after=h.runtime.diagnostics().game.player;assert.ok(after.x>before.x);near(after.z,-3.3);
  h.runtime.dispose();
});
test('recenter and same-frame controller replacement rebase game movement and cancel held fire',async()=>{
  const h=harness({worldFeatures:true,gameFeatures:true});await startInvaders(h);
  h.grips[0].position.set(0,1.3,1);h.controllers[0].position.copy(h.grips[0].position);h.controllers[0].quaternion.identity();
  h.runtime.update(.01,h.frame);const before=h.runtime.diagnostics().game.player;
  h.controllers[0].dispatchEvent({type:'selectstart'});h.runtime.update(.25,h.frame);
  h.controllers[0].dispatchEvent({type:'disconnected'});h.grips[0].position.x+=.3;
  h.controllers[0].dispatchEvent({type:'connected',data:{handedness:'right',gamepad:{axes:[0,0,0,0]}}});h.runtime.update(.01,h.frame);
  near(h.runtime.diagnostics().game.player.x,before.x);
  h.elements.recenterVR.click();h.runtime.update(.01,poseFrame(new THREE.Vector3(2,1.6,0),.5));
  near(h.runtime.diagnostics().game.player.x,before.x);
  h.runtime.dispose();
});

test('Firefox runtime routes scaled-panel ray clicks and docking through the existing grip controls',async()=>{
  const inputs=[];
  const h=harness({worldFeatures:true,browserBridge:{openFirefox:async()=>({state:'open'}),closeFirefox:async()=>({state:'closed'}),
    getFirefoxFrame:async()=>({image:{width:1280,height:720,close(){}},width:1280,height:720,sequence:1}),
    sendFirefoxInput:async input=>{inputs.push(input);return {success:true};}}});
  await h.runtime.ready;await h.runtime.enter();h.runtime.update(.01,h.frame);
  h.browserAPI.setVisible(true);await new Promise(setImmediate);h.runtime.update(.2,h.frame);await new Promise(setImmediate);
  const surface=h.browserAPI.surfaces[0],content=surface.regions.find(region=>region.id.endsWith(':content'));
  assert.ok(content);surface.card.mesh.scale.setScalar(1.4);
  h.pointSurface(0,surface.card.mesh,content.x+content.w/2,content.y+content.h/2,surface.width,surface.height);
  h.controllers[0].dispatchEvent({type:'selectstart'});h.controllers[0].dispatchEvent({type:'selectend'});await new Promise(setImmediate);
  assert.equal(inputs.length,1);assert.equal(inputs[0].type,'click');near(inputs[0].x,.5);near(inputs[0].y,.5);
  const dock=surface.regions.find(region=>region.id.endsWith(':dock'));assert.ok(dock);dock.action();assert.equal(surface.grabbable,false);
  h.controllers[0].dispatchEvent({type:'squeezestart'});assert.equal(h.runtime.diagnostics().grips,0);
  h.runtime.dispose();
});

test('semantic grips move, resize and release a panel using tracked grip-space poses',async()=>{
  const h=harness({worldFeatures:true});await h.runtime.ready;await h.runtime.enter();h.runtime.update(.01,h.frame);
  const panel=h.scene.getObjectByName('OpenWhisprPanel:codex');
  h.pointSurface(0,panel,512,500,1024,1100);h.controllers[0].dispatchEvent({type:'squeezestart'});
  assert.equal(h.runtime.diagnostics().grips,1);
  const before=panel.getWorldPosition(new THREE.Vector3());h.grips[0].position.x+=.25;h.runtime.update(.01,h.frame);
  near(panel.getWorldPosition(new THREE.Vector3()).x,before.x+.25);
  h.pointSurface(1,panel,850,500,1024,1100);h.controllers[1].dispatchEvent({type:'squeezestart'});
  assert.equal(h.runtime.diagnostics().grips,2);
  h.grips[1].position.sub(h.grips[0].position).multiplyScalar(2).add(h.grips[0].position);h.runtime.update(.01,h.frame);
  near(panel.scale.x,2);
  const held=panel.matrixWorld.clone();h.controllers[0].dispatchEvent({type:'squeezeend'});h.runtime.update(.01,h.frame);
  assert.equal(h.runtime.diagnostics().grips,1);panel.matrixWorld.elements.forEach((value,index)=>near(value,held.elements[index]));
  h.grips[1].visible=false;h.runtime.update(.01,h.frame);assert.equal(h.runtime.diagnostics().grips,0);
  panel.matrixWorld.elements.forEach((value,index)=>near(value,held.elements[index]));h.runtime.dispose();
});

test('starting a panel grip cancels other-hand slider previews and works with idle motion paused',async()=>{
  const h=harness({worldFeatures:true});await h.runtime.ready;await h.runtime.enter();h.runtime.update(.01,h.frame);
  const original=h.elements.flow.value;h.point(1,450,260);h.controllers[1].dispatchEvent({type:'selectstart'});
  assert.notEqual(h.elements.flow.value,original);
  h.elements.motion.checked=false;
  const panel=h.scene.getObjectByName('OpenWhisprPanel:codex');h.pointSurface(0,panel,512,500,1024,1100);
  h.controllers[0].dispatchEvent({type:'squeezestart'});assert.equal(h.runtime.diagnostics().grips,1);assert.equal(h.elements.flow.value,original);
  h.controllers[1].dispatchEvent({type:'selectend'});h.controllers[0].dispatchEvent({type:'squeezeend'});
  h.controllers[1].dispatchEvent({type:'selectend'});assert.deepEqual(h.elements.flow.events,[]);
  h.runtime.dispose();
});

test('live activity creates spatial flights only for its own panel and session baseline',async()=>{
  const h=harness({worldFeatures:true});await h.runtime.ready;await h.runtime.enter();await new Promise(setImmediate);h.runtime.update(.01,h.frame);
  const packet=(sequence,text,session=null)=>({sequence,selectedSessionId:session,sessions:[],entries:[{id:'entry-'+sequence,text,kind:'commentary'}]});
  h.panelCallbacks.codex(packet(1,'ALPHA'));assert.equal(h.runtime.diagnostics().flyingGlyphs,5);
  h.panelCallbacks.codex(packet(1,'DUPLICATE'));assert.equal(h.runtime.diagnostics().flyingGlyphs,5);
  h.panelCallbacks.claude(packet(1,'BETA'));assert.equal(h.runtime.diagnostics().flyingGlyphs,9);
  h.panelCallbacks.codex(packet(2,'HISTORY','another-session'));assert.equal(h.runtime.diagnostics().flyingGlyphs,4);
  h.mainUniforms.uCaptionClock.value=.2;h.runtime.update(.01,h.frame);
  const flights=h.scene.getObjectByName('OpenWhisprVRFlyingLetters');assert.ok(flights.geometry.attributes.aAlpha.array.some(value=>value>0));
  h.runtime.clearSubtitleGlyphs();assert.equal(h.runtime.diagnostics().flyingGlyphs,4);
  await h.runtime.exit();assert.equal(h.runtime.diagnostics().flyingGlyphs,0);h.runtime.dispose();
});

test('spatial subtitle flights use original reveal slots once and never reveal text themselves',async()=>{
  const h=harness({worldFeatures:true});await h.runtime.ready;await h.runtime.enter();h.runtime.update(.01,h.frame);
  const caption=h.elements.caption,row={children:[]};const node={style:{width:'20px'},textContent:'',parentElement:row};
  row.children=[node,{style:{width:'20px'},textContent:'',parentElement:row}];caption.children=[row];caption.textContent='';
  assert.equal(h.runtime.emitSubtitleGlyph({char:'A',node,remaining:.4}),1);
  assert.equal(h.runtime.emitSubtitleGlyph({char:'A',node,remaining:.4}),0);
  assert.equal(caption.textContent,'');h.mainUniforms.uCaptionClock.value=.2;h.runtime.update(.01,h.frame);assert.equal(caption.textContent,'');
  node.textContent='A';caption.textContent='A';h.runtime.update(.01,h.frame);assert.ok(h.canvases[1].context.texts.includes('A'));
  h.runtime.clearSubtitleGlyphs();assert.equal(h.runtime.diagnostics().flyingGlyphs,0);h.runtime.dispose();
});

test('same-text subtitle reflow repaints the same reserved slots used by flight targets',async()=>{
  const h=harness({worldFeatures:true});await h.runtime.ready;await h.runtime.enter();h.runtime.update(.01,h.frame);
  const row={children:[{style:{width:'20px'},textContent:'A'},{style:{width:'20px'},textContent:''}]};
  h.elements.caption.children=[row];h.elements.caption.textContent='A';h.runtime.update(.01,h.frame);
  const context=h.canvases[1].context;near(context.positions.filter(item=>item.value==='A').at(-1).x,738);
  row.children[1].style.width='60px';h.runtime.update(.01,h.frame);
  near(context.positions.filter(item=>item.value==='A').at(-1).x,708);h.runtime.dispose();
});

test('spatial glyph shaders receive each eye viewport and restore their shared records after rendering',async()=>{
  const h=harness({worldFeatures:true});await h.runtime.ready;await h.runtime.enter();h.runtime.update(.01,h.frame);
  const material=h.scene.getObjectByName('OpenWhisprVRFlyingLetters').material,values=material.uniforms;
  const before=values.uViewH.value,ratio=values.uPixelRatio.value,render=h.renderer.render,seen=[];
  h.eyes[1].viewport.w=1050;
  h.renderer.render=(...args)=>{seen.push([values.uViewH.value,values.uPixelRatio.value]);return render(...args);};
  h.runtime.renderFrame();assert.deepEqual(seen,[[900,1],[900,1],[1050,1],[1050,1]]);
  near(values.uViewH.value,before);near(values.uPixelRatio.value,ratio);h.runtime.dispose();
});
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} should equal ${expected}`);

test('XR support is capability-gated and never starts without an explicit request', async () => {
  for (const options of [{ noXR: true }, { secure: false }, { supported: false }]) {
    const h = harness(options); assert.equal(await h.runtime.ready, false); assert.equal(await h.runtime.enter(), false);
    assert.equal(h.requests.length, 0); assert.equal(h.main.parent, h.scene); assert.equal(h.runtime.renderFrame(), false);
    assert.equal(h.scene.getObjectByName('OpenWhisprVRWorld').visible, false); h.runtime.dispose();
  }
  const h = harness(); await h.runtime.ready; assert.equal(h.requests.length, 0); assert.equal(h.elements.enterVR.disabled, false); h.runtime.dispose();
});

test('visible diagnostics distinguish missing Firefox WebXR, insecure context and unsupported hardware', async () => {
  const firefox = harness({ noXR: true, userAgent: 'Mozilla/5.0 Firefox/144.0' }); await firefox.runtime.ready;
  assert.equal(firefox.runtime.diagnostics().browser, 'Firefox'); assert.equal(firefox.runtime.diagnostics().stage, 'missing-xr');
  assert.match(firefox.elements.vrStatus.textContent, /Firefox: WebXR API is unavailable/u); assert.equal(firefox.requests.length, 0); firefox.runtime.dispose();
  const insecure = harness({ secure: false, userAgent: 'Mozilla/5.0 Chrome/142.0 Edg/142.0' }); await insecure.runtime.ready;
  assert.equal(insecure.runtime.diagnostics().browser, 'Edge'); assert.equal(insecure.runtime.diagnostics().stage, 'insecure-context');
  assert.match(insecure.elements.vrStatus.textContent, /secure page context/u); insecure.runtime.dispose();
  const unsupported = harness({ supported: false }); await unsupported.runtime.ready;
  assert.equal(unsupported.runtime.diagnostics().stage, 'unsupported'); assert.equal(unsupported.runtime.diagnostics().hasXR, true);
  assert.equal(unsupported.runtime.diagnostics().lastError, null); unsupported.runtime.dispose();
});

test('diagnostics retain the failing boundary and safe exception name through session cleanup', async () => {
  const failures = [
    [{ supportFailure: true }, 'capability-check', 'SecurityError', /VR support check failed \(SecurityError\)/u],
    [{ requestFailure: true }, 'request-session', 'NotAllowedError', /VR session request failed \(NotAllowedError\)/u],
    [{ noReferences: true }, 'local-reference', 'NotSupportedError', /seated reference space failed \(NotSupportedError\)/u],
    [{ setupFailure: true }, 'renderer-setup', 'OperationError', /VR renderer setup failed \(OperationError\)/u],
  ];
  for (const [options, stage, name, message] of failures) {
    const h = harness(options); await h.runtime.ready; await h.runtime.enter();
    const diagnostic = h.runtime.diagnostics();
    assert.equal(diagnostic.stage, 'failed'); assert.equal(diagnostic.lastError.stage, stage); assert.equal(diagnostic.lastError.name, name);
    assert.deepEqual(Object.keys(diagnostic.lastError).sort(), ['name', 'stage']); assert.match(h.elements.vrStatus.textContent, message);
    assert.doesNotMatch(h.elements.vrStatus.textContent, /private-renderer-detail|Session rejected|No space|Support blocked/u); h.runtime.dispose();
  }
});

test('a successful retry clears a previous failure without losing normal exit status', async () => {
  const options = { setupFailure: true }, h = harness(options); await h.runtime.ready;
  assert.equal(await h.runtime.enter(), false); assert.equal(h.runtime.diagnostics().lastError.name, 'OperationError');
  options.setupFailure = false;
  assert.equal(await h.runtime.enter(), true); assert.equal(h.runtime.diagnostics().stage, 'active'); assert.equal(h.runtime.diagnostics().lastError, null);
  await h.runtime.exit(); assert.equal(h.runtime.diagnostics().stage, 'desktop'); assert.equal(h.elements.vrStatus.textContent, 'Desktop view ready.'); h.runtime.dispose();
});

test('the bound Enter VR button requests the session synchronously and changes visible status', async () => {
  const h = harness(); await h.runtime.ready;
  h.elements.enterVR.click();
  assert.equal(h.requests.length, 1); assert.match(h.elements.vrStatus.textContent, /requesting immersive VR/u);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.runtime.presenting, true); assert.equal(h.elements.enterVR.textContent, 'Exit VR'); h.runtime.dispose();
});

test('disposal replaces a stale ready label with a refresh instruction', async () => {
  const h = harness(); await h.runtime.ready; assert.match(h.elements.vrStatus.textContent, /ready for VR/u);
  h.runtime.dispose();
  assert.equal(h.elements.enterVR.disabled, true); assert.equal(h.elements.enterVR.textContent, 'VR preview closed');
  assert.match(h.elements.vrStatus.textContent, /VR preview closed\. Refresh this page/u);
  h.elements.enterVR.click(); assert.equal(h.requests.length, 0);
});

test('readback diagnostics redraw the spatial menu without requiring a visible caption', async () => {
  const h = harness(); h.elements.caption.textContent = '';
  h.window.openWhisprVisualizer.readbackDiagnostics = { state: 'waiting', connected: false };
  let audio = { state: 'waiting', contextState: 'suspended' };
  h.window.getOpenWhisprAudioDiagnostics = () => audio;
  await h.runtime.ready; await h.runtime.enter();
  const menu = h.canvases[0], before = menu.context.texts.length;
  h.window.openWhisprVisualizer.readbackDiagnostics = { state: 'audio-ready', connected: true };
  audio = { state: 'playing', contextState: 'running' }; h.runtime.update(.01, h.frame);
  const changed = menu.context.texts.slice(before);
  assert.ok(changed.includes('Readback: connected / wave ready')); assert.ok(changed.includes('Voice: playing / running'));
  assert.equal(h.canvases[1].context.texts.length, 0);
  const diagnostic = h.runtime.diagnostics().readback;
  assert.equal(diagnostic.transportState, 'audio-ready'); assert.equal(diagnostic.playbackState, 'playing'); assert.equal(diagnostic.contextState, 'running');
  const after = menu.context.texts.length; h.runtime.update(.01, h.frame); assert.equal(menu.context.texts.length, after);
  h.window.openWhisprVisualizer.readbackDiagnostics = { state: 'audio-failed', connected: true };
  audio = { state: 'sync-failed', contextState: 'running' }; h.runtime.update(.01, h.frame);
  assert.ok(menu.context.texts.slice(after).includes('Readback: connected / wave failed'));
  assert.ok(menu.context.texts.slice(after).includes('Voice: sync failed / running')); h.runtime.dispose();
});

test('readback diagnostic labels discard arbitrary state strings and expose only fixed fields', async () => {
  const h = harness(); h.window.openWhisprVisualizer.readbackDiagnostics = { state: 'private-transport-detail', connected: 'private' };
  h.window.getOpenWhisprAudioDiagnostics = () => ({ state: 'private-playback-detail', contextState: 'private-context-detail' });
  await h.runtime.ready; await h.runtime.enter();
  const diagnostic = h.runtime.diagnostics().readback;
  assert.equal(diagnostic.connected, null); assert.equal(diagnostic.transportState, 'waiting');
  assert.equal(diagnostic.playbackState, 'waiting'); assert.equal(diagnostic.contextState, 'unavailable');
  assert.deepEqual(Object.keys(diagnostic).sort(), ['connected', 'contextState', 'playbackState', 'transportState']);
  assert.ok(h.canvases[0].context.texts.every(value => !value.includes('private'))); h.runtime.dispose();
});

test('VR uses the original scene objects and restores them after exit and re-entry', async () => {
  const h = harness(); await h.runtime.ready;
  const position = h.camera.position.clone(), projection = h.camera.projectionMatrix.clone();
  assert.equal(await h.runtime.enter(), true); assert.equal(h.runtime.presenting, true);
  assert.equal(h.main.parent.name, 'OpenWhisprSharedCore'); assert.equal(h.main.parent.scale.x, .45);
  assert.equal(h.body.material.vertexShader, 'original-vertex');
  h.camera.position.set(20, 30, 40);
  await h.runtime.exit(); assert.equal(h.main.parent, h.scene); assert.ok(h.camera.position.equals(position)); assert.ok(h.camera.projectionMatrix.equals(projection));
  assert.equal(h.xr.enabled, false); assert.equal(h.runtime.presenting, false);
  assert.equal(await h.runtime.enter(), true); await h.runtime.exit(); assert.equal(h.sessions.length, 2); h.runtime.dispose();
});

test('local-floor rejection selects an explicit seated local reference', async () => {
  const h = harness({ noFloor: true }); await h.runtime.ready; await h.runtime.enter();
  assert.equal(h.xr.reference, 'local'); assert.equal(h.runtime.diagnostics().referenceSpace, 'local');
  assert.equal(h.main.parent.position.y, 0); assert.match(h.elements.vrStatus.textContent, /seated/); h.runtime.dispose();
});

test('first valid pose aligns the upright world at head height without moving the camera or controllers', async () => {
  const h = harness(); await h.runtime.ready; await h.runtime.enter();
  const cameraPosition = h.camera.position.clone(), cameraProjection = h.camera.projectionMatrix.clone();
  const controllerPosition = h.controllers[0].position.clone();
  const energyKeys = ['uPulse', 'uFlow', 'uSpark', 'uSpikeEnergy', 'uNucleusPulse'];
  for (const key of energyKeys) { h.mainUniforms[key] = { value: .8 }; h.helperUniforms[key] = { value: .4 }; }
  h.main.position.set(.85, 0, 0);
  const head = new THREE.Vector3(2, 1.82, 3), yaw = Math.PI / 3;
  h.runtime.update(.01, poseFrame(head, yaw, .65, .2));
  const anchor = h.scene.getObjectByName('OpenWhisprVRAnchor'), room = h.scene.getObjectByName('OpenWhisprVRWorld'), floor = room.children[0];
  const center = h.main.getWorldPosition(new THREE.Vector3());
  near(center.x, head.x - Math.sin(yaw) * 4); near(center.y, head.y); near(center.z, head.z - Math.cos(yaw) * 4);
  near(anchor.rotation.x, 0); near(anchor.rotation.y, yaw); near(anchor.rotation.z, 0);
  near(floor.getWorldPosition(new THREE.Vector3()).y, 0);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(floor.getWorldQuaternion(new THREE.Quaternion()));
  near(up.x, 0); near(up.y, 1); near(up.z, 0);
  for (const [width, expected] of [[1024, new THREE.Vector3(1.25, -.1, -2.3)], [1536, new THREE.Vector3(0, -.65, -2.6)]]) {
    const card = room.children.find(object => object.material?.map?.image?.width === width);
    const offset = card.getWorldPosition(new THREE.Vector3()).sub(head).applyAxisAngle(new THREE.Vector3(0, 1, 0), -yaw);
    assert.ok(offset.distanceTo(expected) < 1e-9);
  }
  assert.ok(h.camera.position.equals(cameraPosition)); assert.ok(h.camera.projectionMatrix.equals(cameraProjection));
  assert.equal(h.controllers[0].parent, h.scene); assert.ok(h.controllers[0].position.equals(controllerPosition));
  for (const key of energyKeys) { assert.equal(h.mainUniforms[key].value, .8); assert.equal(h.helperUniforms[key].value, .4); }
  h.main.position.x = .3; h.runtime.update(.01, poseFrame(head, yaw, .65, .2));
  assert.ok(h.main.getWorldPosition(new THREE.Vector3()).distanceTo(center) < 1e-9);
  const worldPosition = anchor.position.clone(), worldQuaternion = anchor.quaternion.clone();
  assert.equal(h.runtime.recenter(), true); assert.equal(h.runtime.recenter(), true);
  assert.ok(anchor.position.equals(worldPosition)); assert.ok(anchor.quaternion.equals(worldQuaternion));
  assert.equal(h.runtime.diagnostics().recenterCount, 3); assert.equal(h.sessions.length, 1); h.runtime.dispose();
});

test('recenter buttons work on both spatial pages and cancel a pending slider without committing it', async () => {
  const h = harness(); await h.runtime.ready; await h.runtime.enter();
  const frame = poseFrame(new THREE.Vector3(1, 1.7, -2), .6); h.runtime.update(.01, frame);
  h.point(0, 600, 60); h.controllers[0].dispatchEvent({ type: 'selectstart' }); h.controllers[0].dispatchEvent({ type: 'selectend' });
  assert.equal(h.runtime.diagnostics().recenterCount, 2);
  h.point(0, 800, 60); h.controllers[0].dispatchEvent({ type: 'selectstart' }); h.controllers[0].dispatchEvent({ type: 'selectend' });
  assert.equal(h.runtime.diagnostics().menuPage, 1);
  h.point(0, 600, 60); h.controllers[0].dispatchEvent({ type: 'selectstart' }); h.controllers[0].dispatchEvent({ type: 'selectend' });
  assert.equal(h.runtime.diagnostics().recenterCount, 3);
  h.point(0, 800, 60); h.controllers[0].dispatchEvent({ type: 'selectstart' }); h.controllers[0].dispatchEvent({ type: 'selectend' });
  h.point(0, 800, 60); h.controllers[0].dispatchEvent({ type: 'selectstart' }); h.controllers[0].dispatchEvent({ type: 'selectend' });
  h.point(0, 800, 60); h.controllers[0].dispatchEvent({ type: 'selectstart' }); h.controllers[0].dispatchEvent({ type: 'selectend' });
  h.point(0, 800, 260); h.controllers[0].dispatchEvent({ type: 'selectstart' }); assert.notEqual(h.elements.flow.value, '80');
  const moved = new THREE.Vector3(-3, 1.9, 4); h.runtime.update(.01, poseFrame(moved, -1.1));
  const anchor = h.scene.getObjectByName('OpenWhisprVRAnchor'); assert.ok(!anchor.position.equals(moved));
  h.elements.recenterVR.click(); assert.ok(anchor.position.equals(moved)); near(anchor.rotation.y, -1.1);
  assert.equal(h.elements.flow.value, '80'); h.controllers[0].dispatchEvent({ type: 'selectend' }); assert.equal(h.elements.flow.events.length, 0);
  assert.equal(h.sessions.length, 1); h.runtime.dispose();
});

test('menus close and reopen through a persistent spatial handle and the companion button',async()=>{
  const h=harness();await h.runtime.ready;await h.runtime.enter();h.runtime.update(.01,h.frame);
  const select=()=>{h.controllers[0].dispatchEvent({type:'selectstart'});h.controllers[0].dispatchEvent({type:'selectend'});};
  h.point(0,920,60);select();assert.equal(h.runtime.diagnostics().menuOpen,false);
  const handle=h.scene.getObjectByName('OpenWhisprMenuHandle');assert.equal(handle.visible,true);
  h.pointSurface(0,handle,256,64,512,128);select();assert.equal(h.runtime.diagnostics().menuOpen,true);assert.equal(handle.visible,false);
  h.elements.toggleVRMenu.click();assert.equal(h.runtime.diagnostics().menuOpen,false);
  h.elements.toggleVRMenu.click();assert.equal(h.runtime.diagnostics().menuOpen,true);
  await h.runtime.exit();assert.equal(h.elements.toggleVRMenu.disabled,true);h.runtime.dispose();
});

test('world controls operate the actual rain and activity panels through shared controller hit testing',async()=>{
  const h=harness({worldFeatures:true});await h.runtime.ready;await h.runtime.enter();await new Promise(setImmediate);h.runtime.update(.01,h.frame);
  const select=()=>{h.controllers[0].dispatchEvent({type:'selectstart'});h.controllers[0].dispatchEvent({type:'selectend'});};
  const rain=h.scene.getObjectByName('OpenWhisprCodeRain'),codex=h.scene.getObjectByName('OpenWhisprPanel:codex');
  assert.equal(rain.visible,true);assert.equal(codex.visible,true);
  h.point(0,800,60);select();h.point(0,800,60);select();assert.equal(h.runtime.diagnostics().menuPage,2);
  h.point(0,300,180);select();assert.equal(rain.visible,false);h.point(0,300,180);select();assert.equal(rain.visible,true);
  h.point(0,300,470);select();assert.equal(codex.visible,false);h.point(0,300,470);select();h.runtime.update(.01,h.frame);assert.equal(codex.visible,true);
  h.pointSurface(0,codex,960,45,1024,1100);select();assert.equal(codex.visible,false);
  h.point(0,300,690);select();await new Promise(setImmediate);h.runtime.update(.01,h.frame);
  assert.equal(h.scene.getObjectByName('OpenWhisprPanel:code').visible,true);
  h.point(0,300,830);select();assert.equal(h.runtime.diagnostics().menuOpen,false);
  assert.equal(h.scene.getObjectByName('OpenWhisprPanel:code').visible,false);
  const glyphs=h.scene.getObjectByName('OpenWhisprCodeRainGlyphs');const heights=[];
  const record=glyphs.material.uniforms.uViewH;let height=record.value;
  Object.defineProperty(record,'value',{get:()=>height,set:value=>{height=value;heights.push(value);},configurable:true});
  h.runtime.renderFrame();assert.ok(heights.includes(900));assert.equal(height,700);
  h.runtime.dispose();assert.deepEqual(h.panelStops.sort(),['claude','codex']);
});

test('a selection cannot move between different panel surfaces and activate on release',async()=>{
  const h=harness({worldFeatures:true});await h.runtime.ready;await h.runtime.enter();await new Promise(setImmediate);h.runtime.update(.01,h.frame);
  const codex=h.scene.getObjectByName('OpenWhisprPanel:codex'),claude=h.scene.getObjectByName('OpenWhisprPanel:claude');
  h.pointSurface(0,codex,960,45,1024,1100);h.controllers[0].dispatchEvent({type:'selectstart'});
  h.pointSurface(0,claude,960,45,1024,1100);h.controllers[0].dispatchEvent({type:'selectend'});
  assert.equal(codex.visible,true);assert.equal(claude.visible,true);h.runtime.dispose();
});

test('recenter refuses missing or lost poses and exit restores desktop state before another alignment', async () => {
  const h = harness(); await h.runtime.ready; assert.equal(h.runtime.recenter(), false);
  const cameraPosition = h.camera.position.clone(); await h.runtime.enter(); assert.equal(h.runtime.recenter(), false);
  h.runtime.update(.01, poseFrame(new THREE.Vector3(4, 2, -3), .9)); assert.equal(h.elements.recenterVR.disabled, false);
  h.sessions[0].visibilityState = 'visible-blurred'; h.sessions[0].emit('visibilitychange');
  assert.equal(h.runtime.recenter(), false); assert.equal(h.elements.recenterVR.disabled, true);
  h.sessions[0].visibilityState = 'visible';
  h.runtime.update(.01, { getViewerPose: () => null }); assert.equal(h.runtime.recenter(), false);
  h.runtime.update(.01, { getViewerPose: () => { throw new Error('Tracking unavailable'); } }); assert.equal(h.runtime.recenter(), false);
  h.runtime.update(.01, poseFrame(new THREE.Vector3(NaN, 2, 0))); assert.equal(h.runtime.recenter(), false);
  await h.runtime.exit(); assert.ok(h.camera.position.equals(cameraPosition)); assert.equal(h.main.parent, h.scene); assert.equal(h.runtime.recenter(), false);
  await h.runtime.enter(); const next = new THREE.Vector3(-1, 1.65, 2); h.runtime.update(.01, poseFrame(next, -.4));
  assert.ok(h.scene.getObjectByName('OpenWhisprVRAnchor').position.equals(next)); assert.equal(h.runtime.diagnostics().recenterCount, 2);
  h.runtime.dispose(); assert.equal(h.runtime.recenter(), false); assert.equal(h.scene.getObjectByName('OpenWhisprVRAnchor'), undefined);
});

test('seated recenter keeps a level floor 1.6 meters below the current head', async () => {
  const h = harness({ noFloor: true }); await h.runtime.ready; await h.runtime.enter();
  h.runtime.update(.01, poseFrame(new THREE.Vector3(1, .4, 2), .2, Math.PI / 2));
  const anchor = h.scene.getObjectByName('OpenWhisprVRAnchor'), floor = h.scene.getObjectByName('OpenWhisprVRWorld').children[0];
  near(floor.getWorldPosition(new THREE.Vector3()).y, -1.2); near(anchor.rotation.x, 0); near(anchor.rotation.z, 0);
  assert.equal(h.runtime.diagnostics().tracking, true); h.runtime.dispose();
});

test('lost head tracking cancels slider input and hides stale rays until a new valid pose', async () => {
  const h = harness(); await h.runtime.ready; await h.runtime.enter(); h.runtime.update(.01, h.frame);
  const controller = h.controllers[0], line = controller.children.find(object => object.isLine), dot = controller.getObjectByName('OpenWhisprAimDot');
  const anchor = h.scene.getObjectByName('OpenWhisprVRAnchor'), position = anchor.position.clone(), orientation = anchor.quaternion.clone();
  h.point(0, 800, 260); h.runtime.update(.01, h.frame); controller.dispatchEvent({ type: 'selectstart' });
  assert.notEqual(h.elements.flow.value, '80'); assert.equal(dot.visible, true);
  h.runtime.update(.01, { getViewerPose: () => null });
  assert.equal(h.elements.flow.value, '80'); assert.equal(h.elements.flow.events.length, 0);
  assert.equal(dot.visible, false); assert.equal(line.visible, false); assert.equal(h.runtime.recenter(), false);
  controller.dispatchEvent({ type: 'selectend' }); assert.equal(h.elements.flow.events.length, 0);
  h.point(0, 100, 160); controller.dispatchEvent({ type: 'selectstart' }); controller.dispatchEvent({ type: 'selectend' });
  assert.equal(h.elements.vesper.events.length, 0, 'a stale controller pose cannot activate buttons');
  h.runtime.update(.01, poseFrame(new THREE.Vector3(2, 1.8, 3), .7));
  assert.equal(dot.visible, true); assert.equal(line.visible, true); assert.equal(h.elements.recenterVR.disabled, false);
  assert.ok(anchor.position.equals(position)); assert.ok(anchor.quaternion.equals(orientation));
  controller.dispatchEvent({ type: 'selectstart' }); controller.dispatchEvent({ type: 'selectend' });
  assert.deepEqual(h.elements.vesper.events, ['click']); h.runtime.dispose();
});

test('controller ray and aim dot draw after the menu and hide on misses, tracking loss and exit', async () => {
  const h = harness(); await h.runtime.ready; await h.runtime.enter(); h.runtime.update(.01, h.frame);
  const controller = h.controllers[0], line = controller.children.find(object => object.isLine), dot = controller.getObjectByName('OpenWhisprAimDot');
  const menu = h.scene.getObjectByName('OpenWhisprVRWorld').children.find(object => object.material?.map?.image?.width === 1024);
  for (const object of [line, dot]) {
    assert.equal(object.material.transparent, true); assert.equal(object.material.depthTest, false); assert.equal(object.material.depthWrite, false);
    assert.ok(object.renderOrder > menu.renderOrder);
  }
  assert.ok(dot.renderOrder > line.renderOrder);
  h.point(0, 100, 160); h.runtime.update(.01, h.frame); assert.equal(dot.visible, true); near(dot.position.z, -.996); near(line.scale.z, .996);
  h.point(0, 20, 500); h.runtime.update(.01, h.frame); assert.equal(dot.visible, true, 'surface aim feedback also covers menu padding');
  controller.dispatchEvent({ type: 'selectstart' }); controller.dispatchEvent({ type: 'selectend' });
  menu.visible = false; h.runtime.update(.01, h.frame); assert.equal(dot.visible, false); menu.visible = true;
  controller.position.set(50, 50, 50); controller.quaternion.identity(); h.runtime.update(.01, h.frame); assert.equal(dot.visible, false);
  h.point(0, 100, 160); h.runtime.update(.01, h.frame); assert.equal(dot.visible, true);
  controller.visible = false; h.runtime.update(.01, h.frame); assert.equal(dot.visible, false); assert.equal(line.visible, false);
  h.point(0, 100, 160); h.runtime.update(.01, h.frame); await h.runtime.exit(); assert.equal(dot.visible, false); assert.equal(line.visible, false);
  h.runtime.dispose(); assert.equal(dot.parent, null); assert.equal(line.parent, null);
});

test('enter unlocks existing audio synchronously without delaying the session gesture', async () => {
  let unlocked = 0;
  const h = harness({ unlockAudio: () => { unlocked++; return new Promise(() => {}); } });
  await h.runtime.ready; assert.equal(unlocked, 0);
  const pending = h.runtime.enter();
  assert.equal(unlocked, 1); assert.equal(h.requests.length, 1);
  assert.equal(await pending, true); assert.equal(unlocked, 1); h.runtime.dispose();
  const failure = harness({ unlockAudio: () => { throw new Error('Audio unavailable'); } });
  await failure.runtime.ready; assert.equal(await failure.runtime.enter(), true); failure.runtime.dispose();
});

test('session request and renderer setup failures restore a usable desktop state', async () => {
  for (const options of [{ requestFailure: true }, { setupFailure: true }]) {
    const h = harness(options); await h.runtime.ready; assert.equal(await h.runtime.enter(), false);
    assert.equal(h.runtime.presenting, false); assert.equal(h.main.parent, h.scene); assert.equal(h.elements.enterVR.disabled, false);
    assert.match(h.elements.vrStatus.textContent, /failed/); h.runtime.dispose();
  }
});

test('a late session cannot resurrect a disposed VR world', async () => {
  let finish;
  const h = harness({ requestSession: makeSession => new Promise(resolve => { finish = () => resolve(makeSession()); }) });
  await h.runtime.ready; const pending = h.runtime.enter(); h.runtime.dispose(); finish();
  assert.equal(await pending, false); assert.equal(h.sessions[0].endCount, 1); assert.equal(h.runtime.presenting, false);
  assert.equal(h.runtime.diagnostics().stage, 'disposed'); assert.equal(h.runtime.diagnostics().entering, false);
  assert.equal(h.scene.getObjectByName('OpenWhisprVRWorld'), undefined); assert.equal(h.main.parent, h.scene);
});

test('each eye gets an independent depth texture, real eye camera and pixel viewport', async () => {
  const h = harness(); await h.runtime.ready; await h.runtime.enter();
  const neckScale = h.neckUniforms.uCameraScale;
  assert.equal(h.runtime.renderFrame(), true); assert.equal(h.rendered.length, 4);
  const [leftDepth, leftColor, rightDepth, rightColor] = h.rendered;
  assert.ok(leftDepth.target && rightDepth.target && leftDepth.target !== rightDepth.target);
  assert.notEqual(leftColor.texture, rightColor.texture); assert.equal(leftColor.texture, leftDepth.target.depthTexture);
  assert.equal(rightColor.texture, rightDepth.target.depthTexture); assert.equal(leftColor.helperTexture, leftColor.texture);
  assert.equal(leftDepth.eye, h.eyes[0]); assert.equal(rightDepth.eye, h.eyes[1]);
  assert.deepEqual(leftColor.viewport, [0, 0, 400, 450]); assert.deepEqual(rightColor.viewport, [400, 0, 400, 450]);
  for (const frame of h.rendered) {
    assert.equal(frame.auto, false); assert.equal(frame.xr, false); assert.equal(frame.viewHeight, 900);
    assert.equal(frame.ratio, 1); assert.equal(frame.cameraScale, 1); assert.equal(frame.model, .45); assert.ok(Math.abs(frame.helperModel - .18) < 1e-12);
    assert.equal(frame.neckScale, .45);
  }
  assert.equal(h.mainUniforms.uDepth.value, 'desktop-depth'); assert.equal(h.mainUniforms.uViewH.value, 700);
  assert.equal(h.mainUniforms.uCameraScale.value, 1.7); assert.equal(h.mainUniforms.uModelScale.value, 1);
  assert.equal(h.helperUniforms.uModelScale.value, .4); assert.equal(h.neckUniforms.uCameraScale, neckScale);
  assert.deepEqual(h.viewport.toArray(), [7, 9, 400, 500]); assert.deepEqual(h.scissor.toArray(), [11, 13, 300, 400]);
  assert.equal(h.renderer.scissorTest, false); assert.equal(h.renderer.autoClear, true); assert.equal(h.xr.enabled, true);
  assert.ok(h.eyes.every(eye => eye.matrixAutoUpdate)); h.runtime.dispose();
});

test('render failure still restores shared uniforms, renderer state and eye flags', async () => {
  const h = harness({ renderFailure: true }); await h.runtime.ready; await h.runtime.enter();
  assert.throws(() => h.runtime.renderFrame(), /render failed/);
  assert.equal(h.mainUniforms.uDepth.value, 'desktop-depth'); assert.equal(h.helperUniforms.uModelScale.value, .4);
  assert.equal(h.mainUniforms.uCameraScale.value, 1.7); assert.equal(h.neckUniforms.uCameraScale, h.mainUniforms.uCameraScale);
  assert.equal(h.renderer.target, null); assert.equal(h.xr.enabled, true); assert.equal(h.speakerVisuals.depth, false);
  assert.ok(h.eyes.every(eye => eye.matrixAutoUpdate)); h.runtime.dispose();
});

test('asymmetric eye viewports use full eye depth targets independently of framebuffer offsets', async () => {
  const h = harness(); await h.runtime.ready; await h.runtime.enter();
  h.eyes[1].viewport.set(1000, 120, 640, 700);
  h.runtime.renderFrame();
  const [leftDepth, , rightDepth, rightColor] = h.rendered;
  assert.equal(leftDepth.target.width, 800); assert.equal(leftDepth.target.height, 900);
  assert.equal(rightDepth.target.width, 640); assert.equal(rightDepth.target.height, 700);
  assert.equal(rightColor.viewHeight, 700); assert.deepEqual(rightColor.viewport, [500, 60, 320, 350]);
  assert.equal(rightColor.texture, rightDepth.target.depthTexture);
  for (const name of ['liquid.js', 'speaker-visuals.js']) {
    const shaderSource = fs.readFileSync(require.resolve('../../examples/readback-avatar/' + name), 'utf8');
    assert.match(shaderSource, /screen=gl_Position\.xyz\/gl_Position\.w\*\.5\+\.5/u);
    assert.match(shaderSource, /texture2D\(uDepth,screen\.xy\)/u);
    assert.doesNotMatch(shaderSource, /gl_FragCoord/u);
  }
  h.runtime.dispose();
});

test('the shipped r128 XR manager updates real eye poses before the application frame callback', async () => {
  const bundle = fs.readFileSync(require.resolve('../../src/public/readback-visualizer/three.min.js'), 'utf8');
  // Execute the manager shipped by the pinned bundle, rather than a second camera-update model.
  const start = bundle.indexOf('class xs extends rt{'), end = bundle.indexOf('function _s(', start);
  assert.ok(start > 0 && end > start, 'Review this pinned-manager harness when Three is upgraded');
  let tick; const order = [], framebuffer = {};
  class Animation {
    setAnimationLoop(callback) { tick = callback; }
    setContext() {} start() {} stop() {}
  }
  class Controller {
    getTargetRaySpace() { return new THREE.Group(); }
    update() { order.push('controller'); }
  }
  class Layer {
    constructor() { this.framebuffer = framebuffer; }
    getViewport(view) { return view.viewport; }
  }
  const Manager = vm.runInNewContext('(' + bundle.slice(start, end) + ')', {
    rt: THREE.EventDispatcher, Kn: THREE.PerspectiveCamera, St: THREE.Vector4, fs: THREE.ArrayCamera,
    Lt: THREE.Vector3, oi: Animation, ys: Controller, XRWebGLLayer: Layer,
  });
  const renderer = { state: { bindXRFramebuffer(value) { assert.equal(value, framebuffer); order.push('framebuffer'); } } };
  const manager = new Manager(renderer, { getContextAttributes: () => ({ xrCompatible: true }) });
  const session = { inputSources: [{}], renderState: {}, addEventListener() {},
    updateRenderState(value) { Object.assign(this.renderState, value); }, requestReferenceSpace: async () => ({}) };
  manager.getController(0); await manager.setSession(session);
  const camera = new THREE.PerspectiveCamera(32, 1, .1, 40), projection = new THREE.PerspectiveCamera(83, 1.2, .1, 40).projectionMatrix;
  let y = 1.6, observed;
  const frame = { getViewerPose: () => ({ views: [-.032, .032].map((x, index) => ({
    transform: { matrix: new THREE.Matrix4().makeTranslation(x, y, -1).toArray() }, projectionMatrix: projection.toArray(),
    viewport: { x: index * 900 + 20, y: 30, width: 900, height: 1000 },
  })) }) };
  manager.setAnimationLoop(() => {
    order.push('application');
    observed = manager.getCamera(camera).cameras.map(eye => ({ position: new THREE.Vector3().setFromMatrixPosition(eye.matrixWorld),
      projection: eye.projectionMatrix.clone(), viewport: eye.viewport.toArray() }));
  });
  tick(1000, frame);
  assert.deepEqual(order, ['framebuffer', 'controller', 'application']);
  assert.equal(observed.length, 2); assert.equal(observed[0].position.x, -.032); assert.equal(observed[1].position.x, .032);
  assert.equal(observed[1].position.y, 1.6); assert.ok(observed[1].projection.equals(projection));
  assert.deepEqual(observed[1].viewport, [920, 30, 900, 1000]);
  y = 1.75; tick(1011, frame); assert.equal(observed[1].position.y, 1.75);
});

test('new shared helpers join the world and reset helpers are never restored after disposal', async () => {
  const h = harness(); await h.runtime.ready; await h.runtime.enter();
  const newer = new THREE.Group(); h.scene.add(newer); h.speakerVisuals.helpers.push({ root: newer }); h.runtime.update(.01, h.frame);
  assert.equal(newer.parent.name, 'OpenWhisprSharedCore');
  h.speakerVisuals.reset(); h.runtime.update(.01, h.frame); assert.equal(h.helper.parent, null); assert.equal(newer.parent, null);
  await h.runtime.exit(); assert.equal(h.helper.parent, null); assert.equal(newer.parent, null); assert.equal(h.main.parent, h.scene); h.runtime.dispose();
});

test('spatial captions copy only the currently revealed desktop caption text', async () => {
  const h = harness(); await h.runtime.ready; await h.runtime.enter(); h.runtime.update(.01, h.frame);
  const caption = h.canvases[1]; assert.deepEqual(caption.context.texts, ['Al']);
  h.elements.caption.textContent = 'Alpha'; h.runtime.update(.01, h.frame); assert.deepEqual(caption.context.texts, ['Al', 'Alpha']);
  h.elements.caption.textContent = ''; h.runtime.update(.01, h.frame); h.runtime.dispose();
});

test('controller click forwards the existing palette action only on a matched release', async () => {
  const h = harness(); await h.runtime.ready; await h.runtime.enter(); h.runtime.update(.01, h.frame); h.point(0, 100, 160);
  h.controllers[0].dispatchEvent({ type: 'selectstart' }); assert.equal(h.elements.vesper.events.length, 0);
  h.controllers[0].dispatchEvent({ type: 'selectend' }); assert.deepEqual(h.elements.vesper.events, ['click']);
  h.controllers[0].dispatchEvent({ type: 'selectstart' }); h.sessions[0].visibilityState = 'visible-blurred'; h.sessions[0].emit('visibilitychange');
  h.controllers[0].dispatchEvent({ type: 'selectend' }); assert.deepEqual(h.elements.vesper.events, ['click']); h.runtime.dispose();
});

test('slider previews commit one existing input event and tracking loss cancels without saving', async () => {
  const h = harness(); await h.runtime.ready; await h.runtime.enter(); h.runtime.update(.01, h.frame); h.point(0, 800, 260);
  h.controllers[0].dispatchEvent({ type: 'selectstart' }); assert.notEqual(h.elements.flow.value, '80'); assert.equal(h.elements.flow.events.length, 0);
  h.controllers[0].dispatchEvent({ type: 'selectend' }); assert.deepEqual(h.elements.flow.events, ['input']);
  const previous = h.elements.flow.value; h.point(0, 200, 260); h.controllers[0].dispatchEvent({ type: 'selectstart' });
  h.controllers[0].visible = false; h.runtime.update(.01, h.frame); assert.equal(h.elements.flow.value, previous); assert.deepEqual(h.elements.flow.events, ['input']);
  h.runtime.dispose();
});

test('slider motion over another panel never changes or commits the captured setting', async () => {
  const h=harness({worldFeatures:true});await h.runtime.ready;await h.runtime.enter();await new Promise(setImmediate);h.runtime.update(.01,h.frame);
  const codex=h.scene.getObjectByName('OpenWhisprVRWorld').children.find(object=>object.material?.map?.image?.height===1100);
  h.point(0,800,260);h.controllers[0].dispatchEvent({type:'selectstart'});
  const preview=h.elements.flow.value;assert.notEqual(preview,'80');
  h.pointSurface(0,codex,100,400,1024,1100);h.runtime.update(.01,h.frame);
  assert.equal(h.elements.flow.value,preview);
  h.controllers[0].dispatchEvent({type:'selectend'});
  assert.equal(h.elements.flow.value,'80');assert.deepEqual(h.elements.flow.events,[]);h.runtime.dispose();
});

test('failed client-state reports retry at the frame throttle and deduplicate only after success', async () => {
  let now=1000,attempts=0;const h=harness({now:()=>now});await h.runtime.ready;
  h.window.openWhisprVisualizer.reportVisualizerState=()=>{attempts++;return attempts===1?Promise.reject(new Error('temporary')):Promise.resolve({success:true});};
  h.runtime.update();await new Promise(setImmediate);assert.equal(attempts,1);
  now=1499;h.runtime.update();await new Promise(setImmediate);assert.equal(attempts,1);
  now=1500;h.runtime.update();await new Promise(setImmediate);assert.equal(attempts,2);
  now=2500;h.runtime.update();await new Promise(setImmediate);assert.equal(attempts,2);h.runtime.dispose();
});

test('thumbstick navigation cancels selection rather than activating the item being scrolled', async () => {
  const h = harness(); await h.runtime.ready; await h.runtime.enter(); h.runtime.update(.01, h.frame); h.point(0, 100, 160);
  h.controllers[0].dispatchEvent({ type: 'selectstart' }); h.sessions[0].inputSources[0].gamepad.axes[2] = 1; h.runtime.update(.02, h.frame);
  h.controllers[0].dispatchEvent({ type: 'selectend' }); assert.equal(h.elements.vesper.events.length, 0);
  assert.equal(h.runtime.diagnostics().menuPage, 1); h.runtime.dispose();
});
