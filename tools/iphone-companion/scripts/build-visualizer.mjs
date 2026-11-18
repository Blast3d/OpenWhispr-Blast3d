import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

function between(source, start, end) {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw new Error(`Shared visualizer boundary changed: ${start}`);
  return source.slice(a, b);
}

export async function buildVisualizer({
  repoRoot = path.resolve(here, "../../.."),
  outputDir = path.resolve(here, "../public/visualizer"),
} = {}) {
  const sourceDir = path.join(repoRoot, "examples/readback-avatar");
  const desktopAssets = path.join(repoRoot, "src/public/readback-visualizer");
  let liquid;
  try {
    liquid = await fs.readFile(path.join(sourceDir, "liquid.js"), "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    // A companion-only Mac handoff includes these reproducible vendored assets.
    // Verify them rather than downloading dependencies or silently changing art.
    const manifest = JSON.parse(await fs.readFile(path.join(outputDir, "manifest.json"), "utf8"));
    const required = ["index.html", "renderer.js", "three.min.js", "THREE-LICENSE.txt", "JetBrainsMono.woff2", "FONT-LICENSE.txt"];
    for (const name of required) {
      if (sha256(await fs.readFile(path.join(outputDir, name))) !== manifest.files?.[name]) {
        throw new Error(`Vendored visualizer failed integrity check: ${name}`);
      }
    }
    return { ...manifest, source: "verified-vendored" };
  }
  const mesh = await fs.readFile(path.join(sourceDir, "liquid-mesh.js"), "utf8");
  const cells = await fs.readFile(path.join(sourceDir, "spike-cells.json"), "utf8");
  JSON.parse(cells);
  const sharedRenderer = between(liquid, "  const scene =", "  new ResizeObserver(resize)")
    .replace("__LIQUID_MESH__", mesh.replace(
      "const source=($('liquid-src').textContent).replace(/\\s+/g,' ');",
      "const source=JSON.parse($('code-text').textContent).replace(/\\s+/g,' ');",
    ));
  if (sharedRenderer.includes("__LIQUID_MESH__") || sharedRenderer.includes("$('liquid-src')")) {
    throw new Error("Shared visualizer mesh adapter boundary changed");
  }
  const palettes = between(liquid, "  const palettes=[", "  function selectPalette(p)");
  const renderer = `(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const clamp = (v,a,b) => Math.min(b,Math.max(a,v));
  const channel='openwhispr-phone-visualizer-v1';
  const nonce=location.hash.slice(1);
  const parentOrigin=location.origin;
  const targetOrigin=parentOrigin==='null'?'*':parentOrigin;
  const report=(type)=>parent.postMessage({channel,nonce,type},targetOrigin);
  let initialized=false;
  const canvas=$('view');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({canvas,antialias:true,alpha:true,powerPreference:'low-power'});
  } catch(error) { $('nogl').hidden=false;report('error');return; }
  renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));
  renderer.setClearColor(0x000000,0);
${sharedRenderer}
${palettes}
  geometry.setAttribute('aPluckedAt',new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count).fill(-100),1));
  const observer=new ResizeObserver(resize);observer.observe(canvas);
  let state={speaker:'vesper',level:0,currentTime:0,duration:0,playing:false,reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches};
  let lastSequence=0,lastMessage=0,activePalette='';
  const finite=(v,max)=>typeof v==='number'&&Number.isFinite(v)?clamp(v,0,max):0;
  addEventListener('message',event=>{
    if(event.source!==parent||event.origin!==parentOrigin)return;
    const message=event.data;
    if(!message||message.channel!==channel||message.nonce!==nonce)return;
    if(message.type==='hello'){report(initialized?'ready':'loading');return;}
    if(message.type!=='state'||!Number.isSafeInteger(message.sequence)||message.sequence<=lastSequence||!message.state)return;
    const next=message.state;
    if(typeof next.speaker!=='string'||typeof next.playing!=='boolean'||typeof next.reducedMotion!=='boolean')return;
    lastSequence=message.sequence;lastMessage=performance.now();
    state={speaker:next.speaker.slice(0,80),level:finite(next.level,1),currentTime:finite(next.currentTime,86400),duration:finite(next.duration,86400),playing:next.playing,reducedMotion:next.reducedMotion};
  });
  canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();$('nogl').hidden=false;report('error');});
  canvas.addEventListener('webglcontextrestored',()=>location.reload());
  function paletteFor(speaker) {
    const key=speaker.toLowerCase();
    return palettes.find(p=>p.id===key)||palettes[key.includes('claude')?3:key.includes('gemini')||key.includes('antigravity')?2:key.includes('grok')?1:0];
  }
  let liquidTime=0,level=0,spikeEnergy=0,lastFrame=0;
  let animation=0;
  function frame(now) {
    animation=requestAnimationFrame(frame);
    if(document.hidden||now-lastFrame<1000/30)return;
    const dt=Math.min((now-lastFrame)/1000,.05);lastFrame=now;
    const target=now-lastMessage>1500?0:state.level;
    level+=(target-level)*(1-Math.exp(-dt*(target>level?32:12)));
    if(!state.reducedMotion)liquidTime+=dt;
    const pulse=level*(state.reducedMotion?.35:1);
    const palette=paletteFor(state.speaker);
    if(activePalette!==palette.id){activePalette=palette.id;uniforms.uColor.value.set(palette.color);uniforms.uHighlight.value.set(palette.highlight);uniforms.uRain.value=palette.rain;}
    uniforms.uTime.value=liquidTime;
    uniforms.uCaptionClock.value=state.currentTime;
    uniforms.uPulse.value=pulse;
    uniforms.uFlow.value=level*.8;
    uniforms.uSpark.value=level*.35;
    uniforms.uNucleusPulse.value=pulse;
    spikeEnergy+=(pulse-spikeEnergy)*(1-Math.exp(-dt*(pulse>spikeEnergy?9:4.5)));
    uniforms.uSpikeEnergy.value=spikeEnergy;
    camera.position.z=restingCameraDistance*(1+Math.min(1.1,spikeEnergy*(camera.aspect<1?.80:.65)));
    uniforms.uCameraScale.value=camera.position.z/restingCameraDistance;
    rig.rotation.set(.16*Math.sin(liquidTime*.21),liquidTime*.14,.12*Math.sin(liquidTime*.17));
    for(const orbit of orbitPlanes){orbit.plane.rotation.x=orbit.tilt+liquidTime*orbit.speed;orbit.plane.rotation.y=orbit.phase+liquidTime*orbit.speed*.7;if(!state.reducedMotion)orbit.head.value=(orbit.head.value+dt*orbit.travel*(1+pulse*.55))%(Math.PI*2);}
    glyphs.visible=glow.visible=nucleus.visible=orbits.visible=false;
    renderer.setRenderTarget(depthTarget);renderer.render(scene,camera);
    glyphs.visible=glow.visible=nucleus.visible=orbits.visible=true;
    renderer.setRenderTarget(null);renderer.render(scene,camera);
  }
  addEventListener('pagehide',()=>{cancelAnimationFrame(animation);observer.disconnect();renderer.dispose();depthTarget.dispose();},{once:true});
  async function boot(){
    try{await Promise.race([document.fonts.load('500 44px "JetBrains Mono"'),new Promise(resolve=>setTimeout(resolve,1500))]);}catch{}
    uniforms.uAtlas.value=buildAtlas();resize();initialized=true;report('ready');animation=requestAnimationFrame(frame);
  }
  boot().catch(()=>{$('nogl').hidden=false;report('error');});
})();\n`;
  new Function(renderer);
  const jsonForHtml = (value) => JSON.stringify(value).replaceAll("<", "\\u003c");
  const html = `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'"><title>OpenWhispr visualizer</title>
<style>@font-face{font-family:'JetBrains Mono';src:url('./JetBrainsMono.woff2') format('woff2');font-weight:500;font-display:swap}*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#050e15}#view{display:block;width:100%;height:100%;pointer-events:none}#nogl{position:absolute;inset:35% 10% auto;text-align:center;color:#a4bdc5;font:14px/1.5 system-ui}#nogl[hidden]{display:none}</style></head>
<body><canvas id="view" aria-hidden="true"></canvas><p id="nogl" role="status" hidden>The visualizer is unavailable on this device. Audio controls still work.</p>
<script type="application/json" id="spike-cell-data">${cells.replaceAll("<", "\\u003c")}</script>
<script type="application/json" id="code-text">${jsonForHtml(liquid)}</script>
<script src="./three.min.js"></script><script src="./renderer.js"></script></body></html>\n`;
  const files = { "index.html": Buffer.from(html), "renderer.js": Buffer.from(renderer) };
  for (const name of ["three.min.js", "THREE-LICENSE.txt", "JetBrainsMono.woff2", "FONT-LICENSE.txt"]) {
    files[name] = await fs.readFile(path.join(desktopAssets, name));
  }
  const manifest = {
    schema: 1, source: "desktop-liquid-code", rendererVersion: "1",
    sources: { "liquid.js": sha256(liquid), "liquid-mesh.js": sha256(mesh), "spike-cells.json": sha256(cells) },
    sharedShapeSha256: sha256(between(liquid, "  const SHAPE =", "  const VERT =")),
    files: Object.fromEntries(Object.entries(files).map(([name, data]) => [name, sha256(data)])),
  };
  await fs.mkdir(outputDir, { recursive: true });
  for (const [name, data] of Object.entries(files)) await fs.writeFile(path.join(outputDir, name), data);
  await fs.writeFile(path.join(outputDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = await buildVisualizer();
  console.log(`Visualizer ready: ${result.source}; ${Object.keys(result.files).length} local assets.`);
}
