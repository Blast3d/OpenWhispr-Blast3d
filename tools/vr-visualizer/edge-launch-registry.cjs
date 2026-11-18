"use strict";

const fs=require("node:fs");
const path=require("node:path");
const http=require("node:http");
const crypto=require("node:crypto");
const {performance}=require("node:perf_hooks");
const {spawnSync}=require("node:child_process");
const {validateLaunchURL}=require("./open-edge.cjs");

const FINGERPRINT_FILES=Object.freeze([
  "tools/vr-visualizer/host.cjs","tools/vr-visualizer/browser-bridge.js","tools/vr-visualizer/recorder.cjs",
  "tools/vr-visualizer/firefox.cjs","tools/vr-visualizer/run.cjs","tools/vr-visualizer/edge-launch-registry.cjs",
  "tools/vr-visualizer/open-edge.cjs","tools/vscode-voice-visualizer/src/feedClient.js",
  "tools/vscode-voice-visualizer/src/feedState.js","tools/vscode-voice-visualizer/api-manifest.json",
  "tools/vr-visualizer/workspace-files.cjs","src/public/readback-visualizer-vr/index.html",
  "src/public/readback-visualizer-vr/three.min.js","src/public/readback-visualizer-vr/JetBrainsMono.woff2",
]);
const failure=code=>Object.assign(new Error(code),{code});
const plain=value=>value&&typeof value==="object"&&!Array.isArray(value);
const instanceValid=value=>typeof value==="string"&&/^[a-f0-9]{32}$/u.test(value);
const pidValid=value=>Number.isInteger(value)&&value>0&&value<=2147483647;
const portValid=value=>Number.isInteger(value)&&value>0&&value<=65535;
const hashValid=value=>typeof value==="string"&&/^[a-f0-9]{64}$/u.test(value);
function boundedJSON(file,limit=4096) {
  let descriptor;
  try {
    if(!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())return null;
    descriptor=fs.openSync(file,"r");const info=fs.fstatSync(descriptor);
    if(!info.isFile()||info.size<1||info.size>limit)return null;
    const bytes=Buffer.alloc(limit+1),count=fs.readSync(descriptor,bytes,0,bytes.length,0);
    if(count>limit)return null;
    return JSON.parse(bytes.toString("utf8",0,count));
  } catch {return null;} finally {if(descriptor!==undefined)fs.closeSync(descriptor);}
}
function metadataValid(value) {
  return plain(value)&&Object.keys(value).sort().join(",")==="instance,pid,port,runtimeHash"&&
    instanceValid(value.instance)&&pidValid(value.pid)&&portValid(value.port)&&hashValid(value.runtimeHash);
}
function processExists(pid) {
  try {process.kill(pid,0);return true;}catch(error){return error.code==="EPERM";}
}
function processStartedAt(pid) {
  if(pid===process.pid)return Date.now()-process.uptime()*1000;
  if(process.platform!=="win32")return null;
  const executable=path.join(process.env.SystemRoot||"C:\\Windows","System32/WindowsPowerShell/v1.0/powershell.exe");
  const result=spawnSync(executable,["-NoProfile","-NonInteractive","-Command",
    `[DateTimeOffset]::new((Get-Process -Id ${pid} -ErrorAction Stop).StartTime).ToUnixTimeMilliseconds()`],
    {windowsHide:true,shell:false,encoding:"utf8",timeout:2000,maxBuffer:4096});
  const value=Number(result.stdout?.trim());
  return result.status===0&&Number.isFinite(value)&&value>0?value:null;
}
function health(info,timeout) {
  return new Promise(resolve=>{
    let settled=false,request,timer;
    const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);resolve(value);};
    try {
      request=http.get({hostname:"127.0.0.1",port:info.port,path:"/health",agent:false,
        headers:{"X-OpenWhispr-VR-Launcher":new URL(info.url).hash.slice(11)}},response=>{
        if(response.statusCode!==200){finish(false);response.destroy();return;}
        const chunks=[];let size=0;
        response.on("data",chunk=>{size+=chunk.length;if(size>2048){finish(false);request.destroy();}else chunks.push(chunk);});
        response.on("error",()=>finish(false));response.on("aborted",()=>finish(false));
        response.on("end",()=>{
          try {
            const value=JSON.parse(Buffer.concat(chunks).toString("utf8"));
            finish(plain(value)&&Object.keys(value).sort().join(",")==="instance,kind,pid"&&
              value.kind==="openwhispr-vr"&&value.instance===info.instance&&value.pid===info.pid);
          }catch{finish(false);}
        });
      });
      request.on("error",()=>finish(false));
      timer=setTimeout(()=>{finish(false);request.destroy();},timeout);
    }catch{finish(false);}
  });
}

function createEdgeLaunchRegistry(options={}) {
  const rootDir=path.resolve(options.rootDir||path.join(__dirname,"../.."));
  const outputRoot=path.resolve(options.outputRoot||path.join(rootDir,"output/vr-visualizer"));
  const currentFile=path.join(outputRoot,"current.json"),lockFile=path.join(outputRoot,"startup.lock");
  const pidExists=options.pidExists||processExists,now=options.now||(()=>performance.now());
  const getProcessStart=options.processStartedAt||processStartedAt,processStarts=new Map();
  const waitMs=Math.max(0,Math.min(options.waitMs??150000,180000));
  const pollMs=Math.max(1,Math.min(options.pollMs??100,1000)),healthTimeoutMs=Math.max(10,Math.min(options.healthTimeoutMs??1500,5000));
  const lockRecord=()=>({pid:process.pid,createdAt:Date.now(),nonce:crypto.randomBytes(16).toString("hex")});
  const matches=(file,record)=>{const current=boundedJSON(file);return current?.pid===record.pid&&current?.createdAt===record.createdAt&&current?.nonce===record.nonce;};
  function writeExclusive(file,record) {
    const descriptor=fs.openSync(file,"wx",0o600);let written=false;
    try {fs.writeFileSync(descriptor,JSON.stringify(record)+"\n");written=true;}
    finally {fs.closeSync(descriptor);if(!written)fs.unlinkSync(file);}
  }
  function readLock(file) {
    const record=boundedJSON(file);
    if(plain(record)&&pidValid(record.pid)&&Number.isSafeInteger(record.createdAt)&&typeof record.nonce==="string")return record;
    try {
      const info=fs.lstatSync(file);
      // A creator can be descheduled between wx and writing JSON. Leave a
      // fresh partial file alone and compare its identity again under reclaim.
      if(!info.isFile()||info.isSymbolicLink()||Date.now()-info.mtimeMs<10000)return null;
      return {malformed:{dev:info.dev,ino:info.ino,size:info.size,mtime:info.mtimeMs,ctime:info.ctimeMs,birth:info.birthtimeMs}};
    }catch{return null;}
  }
  function dead(record){
    if(record?.malformed)return true;
    if(!plain(record)||!pidValid(record.pid)||!Number.isSafeInteger(record.createdAt))return false;
    if(!pidExists(record.pid))return true;
    let sample=processStarts.get(record.pid);
    if(!sample||now()-sample.at>2000){sample={at:now(),start:getProcessStart(record.pid)};processStarts.set(record.pid,sample);}
    return Number.isFinite(sample.start)&&sample.start>record.createdAt+1000;
  }
  function reclaim(file,previous,depth=0) {
    // A second wx guard serializes dead-owner removal. Without it two stale
    // readers could both unlink, with the later unlink stealing a fresh lock.
    const identity=crypto.createHash("sha256").update(path.basename(file)+"\0"+JSON.stringify(previous)).digest("hex");
    const guard=path.join(outputRoot,`reclaim-${identity}.lock`),record=lockRecord();
    try {writeExclusive(guard,record);}
    catch(error) {
      if(error.code!=="EEXIST")throw error;
      const oldGuard=readLock(guard);
      if(depth<4&&dead(oldGuard))reclaim(guard,oldGuard,depth+1);
      return false;
    }
    try {
      const current=readLock(file);
      if(current&&JSON.stringify(current)===JSON.stringify(previous)&&dead(current)) {
        try {fs.unlinkSync(file);}catch(error){if(error.code!=="ENOENT")throw error;}
        return true;
      }
      return false;
    }finally {if(matches(guard,record))fs.unlinkSync(guard);}
  }
  function fingerprint() {
    const hash=crypto.createHash("sha256"),buffer=Buffer.alloc(65536);
    try {
      for(const file of FINGERPRINT_FILES) {
        const descriptor=fs.openSync(path.join(rootDir,file),"r");
        try {
          const before=fs.fstatSync(descriptor);if(!before.isFile()||before.size>32*1024*1024)throw failure("vr_runtime_unavailable");
          hash.update(file+"\0"+before.size+"\0");let size=0,count;
          while((count=fs.readSync(descriptor,buffer,0,buffer.length,null))>0){size+=count;if(size>32*1024*1024)throw failure("vr_runtime_unavailable");hash.update(buffer.subarray(0,count));}
          const after=fs.fstatSync(descriptor);if(size!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs)throw failure("vr_runtime_unavailable");
        }finally{fs.closeSync(descriptor);}
      }
      return hash.digest("hex");
    }catch{throw failure("vr_runtime_unavailable");}
  }
  function readLaunch(metadata) {
    const directory=path.join(outputRoot,metadata.instance);
    try {if(fs.realpathSync(directory).toLowerCase()!==directory.toLowerCase())return null;}catch{return null;}
    const value=boundedJSON(path.join(directory,"launch.json"));
    if(!plain(value)||Object.keys(value).sort().join(",")!=="bootstrapExpiresAt,instance,origin,pid,port,url"||
      value.instance!==metadata.instance||value.pid!==metadata.pid||value.port!==metadata.port||
      value.origin!==`http://127.0.0.1:${metadata.port}`||!Number.isSafeInteger(value.bootstrapExpiresAt)||value.bootstrapExpiresAt<1)return null;
    try {if(new URL(validateLaunchURL(value.url)).origin!==value.origin)return null;}catch{return null;}
    return value;
  }
  async function findReusable(runtimeHash) {
    if(!hashValid(runtimeHash))return null;
    const metadata=boundedJSON(currentFile,2048);
    if(!metadataValid(metadata)||metadata.runtimeHash!==runtimeHash||!pidExists(metadata.pid))return null;
    const launch=readLaunch(metadata);
    return launch&&await health(launch,healthTimeoutMs)?launch:null;
  }
  async function acquire() {
    fs.mkdirSync(outputRoot,{recursive:true,mode:0o700});const started=now();let attempts=0;
    for(;;) {
      const record=lockRecord();
      try {
        writeExclusive(lockFile,record);let released=false;
        const owned=()=>matches(lockFile,record);
        const release=()=>{if(released)return;released=true;if(owned())fs.unlinkSync(lockFile);};
        release.assertOwned=()=>{if(released||!owned())throw failure("vr_startup_lock_lost");};
        return release;
      }catch(error) {
        if(error.code!=="EEXIST")throw error;
        if(attempts++&&now()-started>=waitMs)throw failure("vr_startup_busy");
        const previous=readLock(lockFile);
        if(dead(previous)&&reclaim(lockFile,previous))continue;
        if(now()-started>=waitMs)throw failure("vr_startup_busy");
        await new Promise(resolve=>setTimeout(resolve,pollMs));
      }
    }
  }
  function register(info,runtimeHash) {
    const metadata={instance:info?.instance,pid:info?.pid,port:info?.port,runtimeHash};
    if(!metadataValid(metadata)||!readLaunch(metadata))throw failure("vr_launch_invalid");
    const temporary=path.join(outputRoot,`current-${process.pid}-${crypto.randomBytes(8).toString("hex")}.tmp`);
    try {fs.writeFileSync(temporary,JSON.stringify(metadata)+"\n",{flag:"wx",mode:0o600});fs.renameSync(temporary,currentFile);}
    finally{try{fs.unlinkSync(temporary);}catch(error){if(error.code!=="ENOENT")throw error;}}
  }
  async function clear(instance,{lockHeld=false}={}) {
    if(!instanceValid(instance))return false;
    const release=lockHeld?null:await acquire();
    try {const current=boundedJSON(currentFile,2048);if(metadataValid(current)&&current.instance===instance){fs.unlinkSync(currentFile);return true;}return false;}
    finally{release?.();}
  }
  return {acquire,fingerprint,findReusable,register,clear};
}

module.exports={createEdgeLaunchRegistry,FINGERPRINT_FILES};
