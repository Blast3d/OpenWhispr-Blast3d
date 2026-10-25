"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createOpenVRLauncher, resolveLaunch, OPEN_VR_ERROR } = require("../../tools/vscode-voice-visualizer/src/openVR");

function fixture(t) {
  const base=fs.realpathSync.native(os.tmpdir()),directory=fs.mkdtempSync(path.join(base,"openwhispr-vr-launch-test-"));
  const root=path.join(directory,"source & space"),programFiles=path.join(directory,"program files"),home=path.join(directory,"home");
  fs.mkdirSync(path.join(root,"tools/vr-visualizer"),{recursive:true});
  fs.writeFileSync(path.join(root,"package.json"),JSON.stringify({name:"open-whispr"}));
  fs.writeFileSync(path.join(root,"tools/vr-visualizer/run.cjs"),"// Fixed test launcher; never executed.\n");
  fs.mkdirSync(path.join(programFiles,"nodejs"),{recursive:true});fs.writeFileSync(path.join(programFiles,"nodejs/node.exe"),"fake node; never executed");
  t.after(()=>{const resolved=fs.realpathSync.native(directory);assert.equal(path.dirname(resolved),base);assert.ok(path.basename(resolved).startsWith("openwhispr-vr-launch-test-"));fs.rmSync(resolved,{recursive:true,force:true});});
  return {root,programFiles,home,options:{platform:"win32",projectRoot:root,env:{ProgramFiles:programFiles},home}};
}

test("Open VR resolves only a verified checkout and the fixed installed node.exe",t=>{
  const h=fixture(t),launch=resolveLaunch(h.options);
  assert.equal(launch.root,fs.realpathSync(h.root));
  assert.equal(launch.script,path.join(launch.root,"tools/vr-visualizer/run.cjs"));
  assert.equal(launch.node,path.join(h.programFiles,"nodejs/node.exe"));
});

test("Open VR source-page inference and development checkout avoid workspace-folder discovery",t=>{
  const h=fixture(t);
  for(const selector of [{pagePath:path.join(h.root,"src/public/readback-visualizer")},{extensionPath:path.join(h.root,"tools/vscode-voice-visualizer")}]) {
    const launch=resolveLaunch({...h.options,projectRoot:undefined,...selector});assert.equal(launch.root,fs.realpathSync(h.root));
  }
});

test("Open VR defaults to the saved home checkout when installed assets are bundled",t=>{
  const h=fixture(t);const home=path.dirname(h.root),canonical=path.join(home,"openwhispr");
  fs.renameSync(h.root,canonical);
  const launch=resolveLaunch({...h.options,projectRoot:undefined,home,extensionPath:path.join(home,".vscode/extensions/visualizer-0.1.7")});
  assert.equal(launch.root,fs.realpathSync(canonical));
});

test("Open VR refuses missing or unrelated projects and never falls through an explicit bad root",t=>{
  const h=fixture(t);
  assert.throws(()=>resolveLaunch({...h.options,platform:"linux"}),{message:OPEN_VR_ERROR});
  assert.throws(()=>resolveLaunch({...h.options,projectRoot:".",extensionPath:path.join(h.root,"tools/extension")}),{message:OPEN_VR_ERROR});
  assert.throws(()=>resolveLaunch({...h.options,projectRoot:path.join(h.root,"missing"),extensionPath:path.join(h.root,"tools/extension")}),{message:OPEN_VR_ERROR});
  fs.writeFileSync(path.join(h.root,"package.json"),JSON.stringify({name:"unrelated"}));
  assert.throws(()=>resolveLaunch(h.options),{message:OPEN_VR_ERROR});
});

test("Open VR refuses a missing script, Node.js or oversized package metadata",t=>{
  const h=fixture(t),script=path.join(h.root,"tools/vr-visualizer/run.cjs"),node=path.join(h.programFiles,"nodejs/node.exe");
  fs.unlinkSync(script);assert.throws(()=>resolveLaunch(h.options),{message:OPEN_VR_ERROR});fs.writeFileSync(script,"fixed");
  fs.unlinkSync(node);assert.throws(()=>resolveLaunch(h.options),{message:OPEN_VR_ERROR});fs.writeFileSync(node,"fixed");
  fs.writeFileSync(path.join(h.root,"package.json")," ".repeat(65537));assert.throws(()=>resolveLaunch(h.options),{message:OPEN_VR_ERROR});
});

test("Open VR launches exactly run.cjs --edge hidden and detached without shell or secret-bearing pipes",async t=>{
  const h=fixture(t),calls=[];let child,clock=100;
  const launcher=createOpenVRLauncher({...h.options,now:()=>clock,spawn(binary,args,options){calls.push({binary,args,options});child=new EventEmitter();child.unref=()=>{child.unreferenced=true;};queueMicrotask(()=>child.emit("spawn"));return child;}});
  t.after(()=>launcher.dispose());
  const a=launcher.open(),b=launcher.open();assert.equal(a,b);
  assert.deepEqual(await a,{success:true,state:"launch-requested"});
  assert.deepEqual(calls[0],{binary:path.join(h.programFiles,"nodejs/node.exe"),args:[path.join(fs.realpathSync(h.root),"tools/vr-visualizer/run.cjs"),"--edge"],options:{cwd:fs.realpathSync(h.root),windowsHide:true,shell:false,detached:true,stdio:"ignore"}});
  assert.equal(child.unreferenced,true);await launcher.open();assert.equal(calls.length,1);
  clock+=2000;await launcher.open();assert.equal(calls.length,2);
});

test("Open VR rereads application configuration and coalesces only immediate repeated requests",async t=>{
  const h=fixture(t);let configuration={projectRoot:h.root},clock=100,calls=0;
  const launcher=createOpenVRLauncher({...h.options,projectRoot:undefined,getConfiguration:()=>configuration,now:()=>clock,
    spawn(){calls++;const child=new EventEmitter();child.unref=()=>{};queueMicrotask(()=>child.emit("spawn"));return child;}});
  t.after(()=>launcher.dispose());await launcher.open();configuration={projectRoot:path.join(h.root,"bad")};clock+=2001;
  await assert.rejects(launcher.open(),{message:OPEN_VR_ERROR});assert.equal(calls,1);
});

test("Open VR startup failures never expose executable paths, bootstrap data or raw process errors",async t=>{
  const h=fixture(t),messages=[];let child;
  const launcher=createOpenVRLauncher({...h.options,onError:message=>messages.push(message),spawn(){child=new EventEmitter();child.unref=()=>{};queueMicrotask(()=>child.emit("error",new Error("PRIVATE #bootstrap=secret")));return child;}});
  t.after(()=>launcher.dispose());await assert.rejects(launcher.open(),{message:OPEN_VR_ERROR});assert.equal(messages.length,0);
});

test("late launcher failure is reported safely; disposal leaves the user's VR host running",async t=>{
  const h=fixture(t),messages=[];let child;
  const launcher=createOpenVRLauncher({...h.options,onError:message=>messages.push(message),spawn(){child=new EventEmitter();child.unref=()=>{};child.kill=()=>assert.fail("extension must never kill user's VR host");queueMicrotask(()=>child.emit("spawn"));return child;}});
  await launcher.open();child.emit("exit",1);assert.deepEqual(messages,[OPEN_VR_ERROR]);
  launcher.dispose();child.emit("error",new Error("private"));assert.equal(messages.length,1);
  await assert.rejects(launcher.open(),{message:OPEN_VR_ERROR});
});
