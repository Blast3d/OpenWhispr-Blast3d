// Run with the repo Electron binary. Uses the production preload, isolated IPC
// and synthetic bands unless --live is explicitly supplied. No audio playback.
const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const SpotifySpectrum = require("../../src/helpers/spotifySpectrum");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const live = process.argv.includes("--live");
const out = process.env.OW_EQ_TEST_DIR || fs.mkdtempSync(path.join(app.getPath("temp"),"vesper-"));
app.setPath("userData", path.join(out, "electron-test-profile"));
let music;
async function check() {
  const win = new BrowserWindow({
    show: false, width: 1080, height: 710, useContentSize: true,
    webPreferences: { preload: path.resolve("src/helpers/readbackVisualizerPreload.js"),
      contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  const wc = win.webContents;
  wc.setAudioMuted(true);
  const errors = [];
  wc.on("console-message", (details) => {
    if (details.level === "error") {
      console.error(details.message);
      errors.push(details.message);
    }
  });
  const idle = { sequence: 0, state: "idle" };
  const settings = { activityOpen:live, claudeActivityOpen:false, antigravityActivityOpen:false, grokActivityOpen:false };
  const handle = (name, result) => ipcMain.handle("readback-visualizer-"+name, () => result);
  handle("settings", settings);
  handle("save-settings", {success:true});
  handle("state", idle);
  for (const prefix of ["","claude-","grok-","antigravity-"])
    handle(prefix+"activity-state", {sequence:0,entries:[],sessions:[]});
  await win.loadFile(path.resolve("src/public/readback-visualizer/index.html"));
  const label = () => wc.executeJavaScript("document.getElementById('view').getAttribute('aria-label')");
  const render = (count) => wc.executeJavaScript(`new Promise(resolve=>{
    let n=${count}; function next(){ if(--n===0)resolve(true);else requestAnimationFrame(next); }
    requestAnimationFrame(next);
  })`);
  const capture = async (name) => {
    fs.writeFileSync(path.join(out,name+".png"), (await wc.capturePage()).toPNG());
  };
  const settle = (phase) => wc.executeJavaScript(`new Promise((resolve,reject)=>{
    const canvas=document.getElementById('view'),start=performance.now();
    function check(){
      if(canvas.dataset.music===${JSON.stringify(phase)})return requestAnimationFrame(()=>resolve(true));
      if(performance.now()-start>30000)return reject(Error('Visualizer stuck at '+canvas.dataset.music));
      requestAnimationFrame(check);
    }
    check();
  })`);
  await sleep(700);
  const resting = await label();
  assert.match(resting,/globule/);
  let frames = 0, previous, changes = 0;
  const send = packet => {
    if (packet.bands) {
      ++frames;
      if (previous && previous.some((n,i)=>packet.bands[i]!==n)) ++changes;
      previous = packet.bands;
    }
    wc.send("readback-visualizer-spotify", packet);
  };
  let timer, sequence=0;
  if (live) {
    music = new SpotifySpectrum(app, console);
    music.on("changed",send);
    music.watch(win,true);
    console.log("Awaiting live Spotify output");
    for(let i=0;i<450 && frames<10;i++) await sleep(100);
    assert.ok(frames>=10 && changes>2,"Missing distinct live frames");
  } else {
    const bands=Array.from({length:32},(_,i)=>Math.round(42+148*Math.abs(Math.cos(i*.24))*Math.exp(-i/46)+40*Math.sin(i*1.51)));
    timer=setInterval(()=>send({sequence:++sequence,bands}),35);
    await settle("morph");
    await sleep(230);
    await capture("morph-in");
  }
  await settle("vesper");
  assert.match(await label(),/Vesper code equalizer/);
  await capture(live?"live":"desktop");
  if (!live) {
    const choose = async (style) => {
      await wc.executeJavaScript(`(() => {
        const control=document.getElementById('spotifyStyle');
        control.value=${JSON.stringify(style)};
        control.dispatchEvent(new Event('change',{bubbles:true}));
      })()`);
      await settle(style);
      assert.match(await label(),new RegExp(style,"i"));
    };
    for (const style of ["prism","orbit","cracktro"]) {
      await choose(style);
      await capture(style);
    }
    win.setContentSize(410,640);
    send({sequence:1,bands:null});
    await render(5);
    assert.match(await label(),/equalizer/);
    await capture("cracktro-narrow");
    await choose("vesper");
    await capture("narrow");
    clearInterval(timer);
    send({sequence:++sequence,bands:null});
    await settle("morph");
    assert.equal(await label(),resting);
    await sleep(130);
    await capture("morph-out");
    timer=setInterval(()=>send({sequence:++sequence,bands:previous}),35);
    await settle("vesper");
    assert.match(await label(),/equalizer/);
    clearInterval(timer);
    await settle("blob");
  } else {
    console.log("Live capture saved");
    for(let i=0;i<450 && (await label())!==resting;i++) await sleep(100);
  }
  assert.equal(await label(),resting);
  await render(2);
  await capture(live?"paused":"restored");
  if (!live) {
    const visible = () => wc.executeJavaScript("document.getElementById('voiceCommands').open");
    const command = async (sequence, show, at = Date.now()) => {
      wc.send("readback-visualizer-commands", { sequence, show, at, feedback:true, readback:true });
      await render(1);
    };
    await command(1, true, Date.now() - 30000);
    assert.equal(await visible(), false);
    await command(2, true);
    assert.equal(await visible(), true);
    await capture("commands-narrow");
    win.setContentSize(980,720);
    await render(2);
    await capture("commands");
    assert.ok(await wc.executeJavaScript("document.querySelectorAll('#commandList dt').length > 50"));
    assert.equal(await wc.executeJavaScript("(() => { const s = document.getElementById('commandSearch'); s.value='switch discord'; s.dispatchEvent(new Event('input')); return document.querySelector('#commandList dt').textContent; })()"), "Clanker switch to Discord");
    await command(1, false);
    assert.equal(await visible(), true);
    await command(3, false);
    assert.equal(await visible(), false);
    await wc.executeJavaScript("document.getElementById('commandsButton').click()");
    assert.equal(await visible(), true);
    await wc.executeJavaScript("document.getElementById('commandSearch').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    assert.equal(await visible(), false);
  }
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({live,frames,changes,restored:true,out}));
}
app.whenReady().then(check).then(()=>app.exit(0)).catch(error=>{
  console.error(error);
  app.exit(1);
}).finally(()=>music?.setEnabled(false));
