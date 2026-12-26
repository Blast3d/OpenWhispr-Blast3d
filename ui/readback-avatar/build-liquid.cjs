const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const original=read('original/preview.html');
const clips=original.match(/<script type="application\/json" id="clip-data">([\s\S]*?)<\/script>/)[1];
const originalScript=original.match(/<script id="avatar-src">([\s\S]*?)<\/script>/)[1];
const audio=originalScript.slice(originalScript.indexOf('  // ---------- Audio and lip sync'),originalScript.indexOf('  // ---------- Frame loop'));
const captionFunction=/  function setCaption\(text, title\) \{[\s\S]*?\n  let tbuf/;
if(!captionFunction.test(audio))throw Error('Original caption boundary changed');
const audioWithCaptions=audio
  .replace("let words = [], saidCount = -1, activeClip = null;","let activeClip = null;")
  .replace('setCaption(text, title);','setCaption(text, title, buf);')
  .replace('  function stop(quiet) {','  function stop(quiet) {\n    speakerVisuals.end();\n    subtitleFlight.clear();')
  .replace("    for (const w of words) w.classList.add('said');",'    speakerVisuals.end();\n    subtitleFlight.clear();')
  .replace(captionFunction,'  function setCaption(text, title, buffer) {\n    subtitleFlight.start(text, buffer, playStart);\n  }\n\n  let tbuf')
  .replace("[['level', 'Level'], ['open', 'Open'], ['wide', 'Wide'], ['round', 'Round'], ['hiss', 'Hiss']]","[['level', 'Pulse'], ['open', 'Flow'], ['wide', 'Upper'], ['round', 'Lower'], ['hiss', 'Spark']]");
const liquid=read('liquid.js').replace('__LIQUID_MESH__',()=>read('liquid-mesh.js'))
  .replace('__SPEAKERS__',()=>['worker-orbits.js','speaker-state.js','worker-physics.js','code-streams.js','speaker-visuals.js'].map(read).join('\n'))
  .replace('__SPOTIFY__',()=>['spotify-cracktro.js','spotify-styles.js','spotify-equalizer.js'].map(read).join('\n'))
  .replace('__AUDIO__',()=>audioWithCaptions)
  .replace('__SUBTITLES__',()=>read('surface-sampler.js')+'\n'+read('subtitle-timing.js')+'\n'+read('subtitle-flight.js'))
  .replace('__DASHBOARD_ORBIT__',()=>read('dashboard-orbit.js'))
  .replace('__WORKER_INSPECTOR__',()=>read('worker-inspector.js'))
  .replace('__WORKER_PREVIEW__',()=>read('worker-preview.js'))
  .replace('__ACTIVITY__',()=>read('activity-console.js'))
  .replace('__CONTROLS__',()=>read('control-state.js'));
new Function(liquid);
const dashboards=read('dashboard-tabs.js');
new Function(dashboards);
const {voiceCommandSections}=require('../../src/helpers/voiceCommandCatalog.js');
const commands=read('voice-commands.js').replace('__VOICE_COMMAND_SECTIONS__',
  ()=>voiceCommandSections.toString().replace(/\r?\n/g,'\n  '));
new Function(commands);
const content=read('liquid-template.html')
  .replace('__COMMANDS__',()=>commands)
  .replace('__COMMANDS_CSS__',()=>read('voice-commands.css'))
  .replace('__STUDIO_CSS__',()=>original.match(/<style>([\s\S]*?)<\/style>/)[1])
  .replace('__CLAWD__',()=>read('clawd.svg').replace('<svg ','<svg class="claude-mascot" aria-hidden="true" '))
  .replace('__CLIPS__',()=>clips).replace('__SPIKE_CELLS__',()=>read('spike-cells.json')).replace('__DASHBOARDS__',()=>dashboards).replace('__LIQUID__',()=>liquid);
const page='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,"></head><body>'+content+'</body></html>';
const analyser=s=>s.slice(s.indexOf('  function analyse()'),s.indexOf('  const METERS ='));
if(analyser(liquid)!==analyser(originalScript))throw Error('Original audio analyser changed');
const rounded=read('liquid-rounded.html');
const idlePatterns={
  flow:/vec3 flowUnit\(vec3 p\) \{[\s\S]*?return q;\s*\}/,
  surface:/vec3 surface\(vec3 q\) \{[\s\S]*?float r=[^;]*;/,
  offsets:/vec3 p=q\*r\*vec3[\s\S]*?p\.y\+=[^;]*;/,
  // Compare the lead rig. Helpers intentionally have independent rotations.
  rotation:/(?<![\w.])rig\.rotation\.set\([^;]*;/,
  codeRain:/float headY=[\s\S]*?float rain=[^;]*;/,
};
for(const [name,pattern] of Object.entries(idlePatterns)) {
  const before=rounded.match(pattern)?.[0].replace(/\r\n/g,'\n'),after=liquid.match(pattern)?.[0].replace(/\r\n/g,'\n');
  if(!before||before!==after)throw Error(`Approved resting ${name} changed`);
}
fs.writeFileSync(path.join(__dirname,'preview.html'),page);
const evidence={syntax:'passed',originalAudioAnalyserUnchanged:true,originalSampleAudioUnchanged:true,restingFlowSurfaceOffsetsAndRotationUnchanged:true,analyserSha256:crypto.createHash('sha256').update(analyser(liquid)).digest('hex'),bytes:Buffer.byteLength(page)};
fs.writeFileSync(path.join(__dirname,'liquid-preservation-checks.json'),JSON.stringify(evidence,null,2));
console.log(JSON.stringify(evidence,null,2));
