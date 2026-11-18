const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {EventEmitter}=require('node:events');
const {createHost}=require('../../tools/vr-visualizer/host.cjs');
class Client extends EventEmitter { async start(){} async stop(){} }
async function fixture(t,options={}) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ow-vr-record-api-'));
  for(const name of ['index.html','three.min.js','JetBrainsMono.woff2'])fs.writeFileSync(path.join(dir,name),'fixture');
  const calls=[],recorder={status:()=>({state:'idle'}),start:async()=>{calls.push('start');return {state:'recording'};},stop:async()=>{calls.push('stop');return {state:'saved',filename:'headset-test.mp4'};},dispose:async()=>{calls.push('dispose');}};
  const host=createHost({pageDir:dir,client:new Client(),recorder,...options}), info=await host.start();
  t.after(async()=>{await host.stop();assert.equal(path.dirname(dir),os.tmpdir());fs.rmSync(dir,{recursive:true,force:true});});
  const origin={Origin:info.origin,'Sec-Fetch-Site':'same-origin'};
  async function request(route,{method='GET',headers=auth,body}={}) {
    const response=await fetch(info.origin+route,{method,headers:{...headers,...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    if(response.headers.get('content-type')?.startsWith('image/'))return {status:response.status,bytes:Buffer.from(await response.arrayBuffer())};
    return {status:response.status,value:await response.json()};
  }
  let auth=origin;
  const pair=await request('/session',{method:'POST',body:{bootstrap:new URL(info.url).hash.slice(11)}});
  auth={...origin,'X-OpenWhispr-VR-Session':pair.value.token,'X-OpenWhispr-VR-Proof':pair.value.proof};
  return {host,recorder,calls,request,origin,auth};
}
test('recorder actions are explicit guarded local operations with no browser paths or commands',async t=>{
  const h=await fixture(t);
  assert.equal((await h.request('/api/recording/status')).value.result.state,'idle');
  assert.deepEqual(h.calls,[]);
  for(const body of [{file:'C:/private.mp4'},{args:['anything']},[],null])
    assert.equal((await h.request('/api/recording/start',{method:'POST',body})).status,400);
  for(const headers of [h.origin,{...h.auth,'X-OpenWhispr-VR-Proof':'x'.repeat(43)}])
    assert.equal((await h.request('/api/recording/start',{method:'POST',headers,body:{}})).status,401);
  for(const headers of [{...h.auth,Origin:'https://other.invalid'},{...h.auth,Origin:undefined}]) {
    const safe=Object.fromEntries(Object.entries(headers).filter(([,value])=>value!==undefined));
    assert.equal((await h.request('/api/recording/start',{method:'POST',headers:safe,body:{}})).status,403);
  }
  assert.deepEqual(h.calls,[]);
  assert.equal((await h.request('/api/recording/start',{method:'POST',body:{}})).status,202);
  assert.deepEqual(h.calls,['start']);
  assert.equal((await h.request('/api/recording/stop',{method:'POST',body:{}})).value.result.state,'saved');
  assert.deepEqual(h.calls,['start','stop']);
  assert.equal((await h.request('/api/recording/start')).status,404);
});
test('logout and host shutdown finalize the owned recording rather than orphaning capture',async t=>{
  const h=await fixture(t);
  await h.request('/api/recording/start',{method:'POST',body:{}});
  await h.request('/session/logout',{method:'POST',body:{}});
  assert.deepEqual(h.calls,['start','stop']);
  await h.host.stop();assert.equal(h.calls.at(-1),'dispose');
});
test('a closed client lease stops capture and status heartbeat keeps a live recording owned',async t=>{
  let now=1000;
  const h=await fixture(t,{clock:()=>now,recordingLeaseMs:30});
  await h.request('/api/recording/start',{method:'POST',body:{}});
  now+=20;await h.request('/api/recording/status');
  await new Promise(resolve=>setTimeout(resolve,22));assert.deepEqual(h.calls,['start']);
  now+=31;await new Promise(resolve=>setTimeout(resolve,35));
  assert.deepEqual(h.calls,['start','stop']);
});

test('logout revokes authorization even when recording cleanup rejects',async t=>{
  const h=await fixture(t);
  await h.request('/api/recording/start',{method:'POST',body:{}});
  h.recorder.stop=async()=>{throw new Error('synthetic cleanup failure');};
  await h.request('/session/logout',{method:'POST',body:{}});
  assert.equal((await h.request('/session')).status,401);
});

test('Firefox frames and fixed input actions require the same paired origin and reject arbitrary targets',async t=>{
  const calls=[],frame={bytes:Buffer.from([255,216,255,217]),width:1280,height:720,sequence:1};
  const firefox={status:()=>({state:'closed'}),open:async()=>{calls.push('open');return {state:'open'};},
    frame:async()=>frame,input:async data=>{calls.push(data);return {success:true};},close:async()=>({state:'closed'}),dispose:async()=>{calls.push('dispose');}};
  const h=await fixture(t,{firefox});
  assert.equal((await h.request('/api/firefox/status')).value.result.state,'closed');
  for(const body of [{type:'click',x:2,y:0},{type:'click',x:0,y:0,hwnd:123},{type:'scroll',delta:721},
    {type:'key',key:'F12'},{type:'text',text:'x'.repeat(257)},{type:'text',text:'line\nline'},{type:'exec',command:'anything'}])
    assert.equal((await h.request('/api/firefox/input',{method:'POST',body})).status,400);
  assert.equal((await h.request('/api/firefox/open',{method:'POST',headers:h.origin,body:{}})).status,401);
  assert.equal((await h.request('/api/firefox/open',{method:'POST',body:{path:'anywhere'}})).status,400);
  assert.deepEqual(calls,[]);
  await h.request('/api/firefox/open',{method:'POST',body:{}});
  const click={type:'click',x:.2,y:.7};await h.request('/api/firefox/input',{method:'POST',body:click});
  assert.deepEqual(calls,['open',click]);
  assert.deepEqual((await h.request('/api/firefox/frame')).bytes,frame.bytes);
  await h.host.stop();assert.equal(calls.at(-1),'dispose');
});

test('a Firefox frame is withheld after session expiry and oversized frames fail closed',async t=>{
  let now=1000,resolveFrame;
  const pending=new Promise(resolve=>{resolveFrame=resolve;});
  const firefox={frame:()=>pending,close:async()=>({state:'closed'}),dispose:async()=>{}};
  const h=await fixture(t,{firefox,clock:()=>now,sessionIdleMs:20});
  const response=h.request('/api/firefox/frame');await new Promise(resolve=>setTimeout(resolve,15));
  now+=21;resolveFrame({bytes:Buffer.from('private pixels'),width:1280,height:720,sequence:1});
  const result=await response;assert.equal(result.status,401);assert.doesNotMatch(JSON.stringify(result),/private pixels/);
  const large=await fixture(t,{firefox:{frame:async()=>({bytes:Buffer.alloc(4*1024*1024+1),width:1280,height:720,sequence:1}),dispose:async()=>{}}});
  assert.equal((await large.request('/api/firefox/frame')).status,503);
});

test('logout during a pending Firefox open releases the capture even after the late open resolves',async t=>{
  let finishOpen,opened=false,closes=0;
  const pending=new Promise(resolve=>{finishOpen=()=>{opened=true;resolve({state:'open'});};});
  const firefox={open:()=>pending,close:async()=>{opened=false;closes++;return {state:'closed'};},dispose:async()=>{}};
  const h=await fixture(t,{firefox});
  const opening=h.request('/api/firefox/open',{method:'POST',body:{}});
  await new Promise(resolve=>setTimeout(resolve,15));
  await h.request('/session/logout',{method:'POST',body:{}});finishOpen();
  assert.equal((await opening).status,401);assert.equal(opened,false);assert.ok(closes>=1);
});
