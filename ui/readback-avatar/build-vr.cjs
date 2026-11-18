const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const desktopDir = path.resolve(__dirname, '../../src/public/readback-visualizer');
const outputDir = path.resolve(__dirname, '../../src/public/readback-visualizer-vr');
const marker = '  const clock=new THREE.Clock();';
const desktopDraw = [
  '    speakerVisuals.depthPass(true);',
  '    renderer.setRenderTarget(depthTarget);renderer.render(scene,camera);',
  '    speakerVisuals.depthPass(false);',
  '    renderer.setRenderTarget(null);renderer.render(scene,camera);',
].join('\n');

function shaderFingerprints(html) {
  const result = {};
  for (const name of ['SHAPE', 'VERT', 'FRAG']) {
    const pattern = new RegExp('  const '+name+' = [^`]*`([\\s\\S]*?)`;');
    const source = html.replace(/\r\n/g, '\n').match(pattern)?.[1];
    if (!source) throw new Error('Missing shared '+name+' shader');
    result[name] = crypto.createHash('sha256').update(source).digest('hex');
  }
  return result;
}

function composeVR(desktop, runtime) {
  const base = desktop.replace(/\r\n/g, '\n');
  if (!base.includes(marker) || !base.includes(desktopDraw) || !base.includes('  function frame() {') || !base.includes('resize();requestAnimationFrame(frame);'))
    throw new Error('Shared visualizer frame hooks changed; review the VR adapter.');
  new Function(runtime);
  const subtitleHook='const flight=makeFlight(letter.char,to,time,letter.arrival);if(flight)flights.set(letter.index,flight);';
  const subtitleClear='letters=[];pages=[];pageIndex=-1;nodes.clear();flights.clear();captionEl.replaceChildren();';
  if(!base.includes(subtitleHook)||!base.includes(subtitleClear))throw new Error('Shared subtitle flight hooks changed; review the spatial adapter.');
  let result = base
    .replace("connect-src 'none'", "connect-src 'self'")
    .replace('<title>OpenWhispr Voice Visualizer</title>', '<title>OpenWhispr VR World</title>')
    .replace('</head>', '<script src="./browser-bridge.js"></script></head>')
    .replace('</style>', '#vrEntryControls{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:20;display:flex;gap:9px}#vrEntryControls button{padding:12px 20px;border:1px solid #62df9e;border-radius:24px;background:#071b12;color:#d3ffe8;font:500 16px sans-serif;cursor:pointer;white-space:nowrap}#vrEntryControls button:disabled{opacity:.55;cursor:default}#vrEntryControls button:focus-visible{outline:2px solid #c6ffe0;outline-offset:3px}#vrStatus{position:fixed;right:18px;bottom:64px;z-index:10;max-width:340px;padding:8px 12px;background:#071b12dd;color:#c4e8d5;border-radius:8px;font:13px sans-serif;pointer-events:none}</style>')
    .replace(subtitleHook,'const flight=makeFlight(letter.char,to,time,letter.arrival);if(flight)flights.set(letter.index,flight);window.openWhisprSpatialSubtitle?.emitSubtitleGlyph({char:letter.char,node,remaining:letter.arrival-time,surfaceIndex:flight?.from.index});')
    .replace(subtitleClear,'window.openWhisprSpatialSubtitle?.clearSubtitleGlyphs();'+subtitleClear)
    .replace(marker, runtime+'\n  const xrWorld=createVisualizerVR({THREE,renderer,scene,camera,speakerVisuals,uniforms,FRAG,depthTarget,unlockAudio:audio,createCodeRain:createVisualizerCodeRain,createPanels:createVisualizerPanels,createPanelGrab:createVisualizerPanelGrab,createGlyphFlights:createVisualizerGlyphFlights,createSampler:createSurfaceSampler,createRecordingControls:createVisualizerRecordingControls,createBrowserPanel:createVisualizerBrowserPanel,createInvaders:createVisualizerInvaders});\n  window.openWhisprSpatialSubtitle=xrWorld;\n'+marker)
    .replace('</style>', '#vrEntryControls{flex-wrap:wrap;justify-content:center;max-width:96vw}#vrEntryControls button[aria-pressed="true"]{background:#58182a;border-color:#ff6b87;color:#ffe5eb}#vrRecordingStatus{position:absolute;bottom:60px;left:50%;transform:translateX(-50%);width:max-content;max-width:90vw;padding:7px 12px;border-radius:8px;background:#071b12ee;color:#d3ffe8;font:13px sans-serif;text-align:center}</style>')
    .replace('  function frame() {', '  function frame(_time,xrFrame) {')
    .replace(desktopDraw, '    xrWorld.update(dt,xrFrame);\n    if(!xrWorld.renderFrame()) {\n'+desktopDraw+'\n    }')
    .replace('    requestAnimationFrame(frame);', '')
    .replace('resize();requestAnimationFrame(frame);', 'resize();renderer.setAnimationLoop(frame);');
  const before = shaderFingerprints(base), after = shaderFingerprints(result);
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('VR build changed the desktop shaders');
  const liquid = result.match(/<script id="liquid-src">([\s\S]*?)<\/script>/)?.[1];
  if (!liquid) throw new Error('VR build lost the shared scene');
  new Function(liquid);
  return result;
}

function buildVR() {
  require('./build.cjs');
  const runtime = ['vr-code-rain.js','vr-panels.js','vr-panel-grab.js','vr-glyph-flights.js','vr-recording-controls.js','vr-browser-panel.js','vr-invaders.js','vr-runtime.js'].map(name=>fs.readFileSync(path.join(__dirname,name),'utf8')).join('\n');
  const desktop = fs.readFileSync(path.join(desktopDir, 'index.html'), 'utf8');
  const html = composeVR(desktop, runtime);
  fs.mkdirSync(outputDir, {recursive:true});
  fs.writeFileSync(path.join(outputDir, 'index.html'), html);
  for (const name of ['three.min.js', 'JetBrainsMono.woff2']) fs.copyFileSync(path.join(desktopDir,name),path.join(outputDir,name));
  const evidence = {sharedShaders:shaderFingerprints(html), desktopSceneReused:true, separateEntry:true};
  fs.writeFileSync(path.join(outputDir, 'build-evidence.json'), JSON.stringify(evidence,null,2)+'\n');
  return {pageDir:outputDir,...evidence};
}

module.exports = {composeVR,shaderFingerprints,buildVR};
if (require.main === module) console.log(JSON.stringify(buildVR(),null,2));
