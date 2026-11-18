const fs=require('node:fs');
const path=require('node:path');
const target=path.resolve(__dirname,'../../src/public/readback-visualizer');
fs.mkdirSync(target,{recursive:true});
for(const asset of ['three.min.js','JetBrainsMono.woff2']) {
  if(!fs.existsSync(path.join(target,asset)))throw Error('Missing bundled visualizer asset: '+asset);
}
const adapter=fs.readFileSync(path.join(__dirname,'live-audio.js'),'utf8');
const liveCss=`
  @font-face{font-family:'JetBrains Mono';src:url('./JetBrainsMono.woff2') format('woff2');font-weight:500;font-display:swap;}
  .rail .block:nth-child(2){display:none;}
  #openDashboard{justify-content:center;}
`;
let html=fs.readFileSync(path.join(__dirname,'preview.html'),'utf8')
  .replace(/<script type="application\/json" id="clip-data">[\s\S]*?<\/script>/,'<script type="application/json" id="clip-data">[]</script>')
  .replace(/<link[^>]*(?:fonts.googleapis.com|fonts.gstatic.com)[^>]*>/g,'')
  .replace('https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js','./three.min.js')
  .replace('</style>',liveCss+'</style>')
  .replace(/<title>[^<]*<\/title>/,'<title>OpenWhispr Voice Visualizer</title>')
  .replace(/<header>[\s\S]*?<\/header>/,'')
  .replace('</aside>','<button type="button" class="btn" id="openDashboard">Open dashboard</button><p id="liveError"></p></aside>')
  .replace(/<footer class="notes">[\s\S]*?<\/footer>/,'')
  .replace('Play a voice clip to set the liquid pulsing.','Listening for OpenWhispr readback.')
  .replace('  boot();',()=>adapter+'\n  boot();')
  .replace('<head>','<head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\' \'unsafe-inline\'; style-src \'self\' \'unsafe-inline\'; font-src \'self\'; img-src data:; connect-src \'none\'; media-src blob: data:;">');
// Keep the existing error target visible when the sample-voice panel is hidden.
html=html.replace('<p class="err" id="err" hidden></p>','').replace('<p id="liveError"></p>','<p class="err" id="err" hidden></p>');
fs.writeFileSync(path.join(target,'index.html'),html);
console.log('Built bundled OpenWhispr voice visualizer');
