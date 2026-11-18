const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {spawn}=require('node:child_process');
const {createEdgeLaunchRegistry,FINGERPRINT_FILES}=require('../../tools/vr-visualizer/edge-launch-registry.cjs');

async function fixture(t,options={}) {
  const parent=fs.realpathSync.native(os.tmpdir()),rootDir=fs.mkdtempSync(path.join(parent,'ow-vr-edge-registry-'));
  const outputRoot=path.join(rootDir,'output/vr-visualizer');fs.mkdirSync(outputRoot,{recursive:true});
  for(const file of FINGERPRINT_FILES){const target=path.join(rootDir,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,file);}
  const secret='a'.repeat(43),instance='b'.repeat(32),requests=[];
  const server=http.createServer((req,res)=>{
    requests.push({path:req.url,host:req.headers.host,secret:req.headers['x-openwhispr-vr-launcher'],cookie:req.headers.cookie});
    if(options.health)return options.health(req,res);
    if(req.headers['x-openwhispr-vr-launcher']!==secret){res.writeHead(401);res.end('{}');return;}
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({kind:'openwhispr-vr',instance,pid:process.pid}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=server.address().port,origin=`http://127.0.0.1:${port}`;
  const info={instance,pid:process.pid,port,origin,url:`${origin}/#bootstrap=${secret}`,bootstrapExpiresAt:Date.now()+300000};
  const registry=createEdgeLaunchRegistry({rootDir,outputRoot,waitMs:80,pollMs:5,healthTimeoutMs:100,...options.registry});
  const launchDirectory=path.join(outputRoot,instance);fs.mkdirSync(launchDirectory);
  const launchFile=path.join(launchDirectory,'launch.json');fs.writeFileSync(launchFile,JSON.stringify(info));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));const resolved=fs.realpathSync.native(rootDir);assert.equal(path.dirname(resolved),parent);assert.ok(path.basename(resolved).startsWith('ow-vr-edge-registry-'));fs.rmSync(resolved,{recursive:true,force:true});});
  return {registry,rootDir,outputRoot,info,launchFile,requests,server};
}

test('a matching live host is discovered through fixed metadata and authenticated loopback health',async t=>{
  const h=await fixture(t),hash=h.registry.fingerprint();
  const release=await h.registry.acquire();h.registry.register(h.info,hash);release();release();
  const metadata=JSON.parse(fs.readFileSync(path.join(h.outputRoot,'current.json'),'utf8'));
  assert.deepEqual(Object.keys(metadata).sort(),['instance','pid','port','runtimeHash']);
  assert.equal(JSON.stringify(metadata).includes('bootstrap'),false);
  assert.deepEqual(await h.registry.findReusable(hash),h.info);
  assert.equal(h.requests[0].path,'/health');assert.equal(h.requests[0].host,`127.0.0.1:${h.info.port}`);
  assert.equal(h.requests[0].secret,'a'.repeat(43));assert.equal(h.requests[0].cookie,undefined);
});

test('source and generated asset changes invalidate reuse without stopping the previous host',async t=>{
  const h=await fixture(t),hash=h.registry.fingerprint();h.registry.register(h.info,hash);
  for(const file of ['tools/vr-visualizer/host.cjs','src/public/readback-visualizer-vr/index.html']) {
    fs.appendFileSync(path.join(h.rootDir,file),' changed');
    const next=h.registry.fingerprint();assert.notEqual(next,hash);assert.equal(await h.registry.findReusable(next),null);
  }
  assert.equal(h.requests.length,0);assert.equal(h.server.listening,true);
  fs.unlinkSync(path.join(h.rootDir,FINGERPRINT_FILES[0]));assert.throws(()=>h.registry.fingerprint(),{code:'vr_runtime_unavailable'});
});

test('invalid, oversized and arbitrary-target discovery records fail closed before HTTP',async t=>{
  const h=await fixture(t),hash=h.registry.fingerprint(),current=path.join(h.outputRoot,'current.json');
  h.registry.register(h.info,hash);const valid=fs.readFileSync(current,'utf8');
  for(const value of ['x'.repeat(2049),'null','[]',JSON.stringify({instance:'../private',pid:process.pid,port:h.info.port,runtimeHash:hash}),
    JSON.stringify({...JSON.parse(valid),url:h.info.url}),JSON.stringify({...JSON.parse(valid),port:65536}),JSON.stringify({...JSON.parse(valid),pid:-1})]) {
    fs.writeFileSync(current,value);assert.equal(await h.registry.findReusable(hash),null);
  }
  fs.writeFileSync(current,valid);
  for(const override of [{origin:`http://localhost:${h.info.port}`},{url:h.info.url.replace('127.0.0.1','localhost')},
    {url:h.info.url.replace('/#','/world#')},{url:h.info.url.replace('http:','https:')},{url:h.info.url+'&extra=1'},
    {instance:'c'.repeat(32)},{pid:process.pid+1},{port:h.info.port+1},{proof:'x'.repeat(43)}]) {
    fs.writeFileSync(h.launchFile,JSON.stringify({...h.info,...override}));assert.equal(await h.registry.findReusable(hash),null);
  }
  fs.writeFileSync(h.launchFile,'x'.repeat(4097));assert.equal(await h.registry.findReusable(hash),null);
  assert.equal(h.requests.length,0);assert.equal(h.server.listening,true);
});

test('health must authenticate the private secret and exactly match both instance and PID',async t=>{
  const variants=[{kind:'other',instance:'b'.repeat(32),pid:process.pid},
    {kind:'openwhispr-vr',instance:'c'.repeat(32),pid:process.pid},{kind:'openwhispr-vr',instance:'b'.repeat(32),pid:process.pid+1}];
  for(const body of variants) {
    const h=await fixture(t,{health(_req,res){res.end(JSON.stringify(body));}}),hash=h.registry.fingerprint();
    h.registry.register(h.info,hash);assert.equal(await h.registry.findReusable(hash),null);
  }
  const h=await fixture(t),hash=h.registry.fingerprint();h.registry.register(h.info,hash);
  fs.writeFileSync(h.launchFile,JSON.stringify({...h.info,url:h.info.url.replace('a'.repeat(43),'z'.repeat(43))}));
  assert.equal(await h.registry.findReusable(hash),null);assert.equal(h.requests[0].secret,'z'.repeat(43));
});

test('oversized, redirected and never-finished health responses are bounded and never followed',async t=>{
  for(const reply of [(req,res)=>res.end('x'.repeat(2049)),(req,res)=>{res.writeHead(302,{Location:'http://elsewhere.invalid'});res.end();},
    (req,res)=>{res.writeHead(200);res.write('{');}]) {
    const h=await fixture(t,{health:reply,registry:{healthTimeoutMs:30}}),hash=h.registry.fingerprint();h.registry.register(h.info,hash);
    const started=Date.now();assert.equal(await h.registry.findReusable(hash),null);assert.ok(Date.now()-started<300);
    assert.equal(h.requests.length,1);
  }
});

test('a dead host PID is rejected before probing a reused local port and is never terminated',async t=>{
  const probes=[],h=await fixture(t,{registry:{pidExists:pid=>{probes.push(pid);return false;}}});
  const hash=h.registry.fingerprint();h.registry.register(h.info,hash);assert.equal(await h.registry.findReusable(hash),null);
  assert.deepEqual(probes,[process.pid]);assert.equal(h.requests.length,0);assert.equal(h.server.listening,true);
});

test('startup wx lock has one owner and a waiting launcher observes the first published host',async t=>{
  const h=await fixture(t),hash=h.registry.fingerprint(),release=await h.registry.acquire();
  const second=createEdgeLaunchRegistry({rootDir:h.rootDir,outputRoot:h.outputRoot,waitMs:200,pollMs:5});
  let acquired=false;const pending=second.acquire().then(value=>{acquired=true;return value;});
  await new Promise(resolve=>setTimeout(resolve,20));assert.equal(acquired,false);
  h.registry.register(h.info,hash);release();const releaseSecond=await pending;
  assert.equal(acquired,true);assert.deepEqual(await second.findReusable(hash),h.info);releaseSecond();
  assert.equal(fs.existsSync(path.join(h.outputRoot,'startup.lock')),false);
});

test('proven dead owners are reclaimed while live and freshly malformed locks remain intact',async t=>{
  const h=await fixture(t,{registry:{pidExists:pid=>pid===process.pid,processStartedAt:()=>null,waitMs:20}}),file=path.join(h.outputRoot,'startup.lock');
  fs.writeFileSync(file,JSON.stringify({pid:2147483647,createdAt:1,nonce:'stale'}));
  const release=await h.registry.acquire();release.assertOwned();release();assert.equal(fs.existsSync(file),false);
  for(const contents of [JSON.stringify({pid:process.pid,createdAt:1,nonce:'live'}),'not JSON','x'.repeat(4097)]) {
    fs.writeFileSync(file,contents);await assert.rejects(h.registry.acquire(),{code:'vr_startup_busy'});assert.equal(fs.readFileSync(file,'utf8'),contents);fs.unlinkSync(file);
  }
});

test('abandoned malformed startup locks recover after a grace period',async t=>{
  const h=await fixture(t),file=path.join(h.outputRoot,'startup.lock');
  for(const contents of ['', '{torn', 'x'.repeat(4097)]) {
    fs.writeFileSync(file,contents);
    const past=new Date(Date.now()-60000);fs.utimesSync(file,past,past);
    const release=await h.registry.acquire();release.assertOwned();release();
    assert.equal(fs.existsSync(file),false);
  }
});

test('a reused live PID cannot keep a previous process startup lock',async t=>{
  const h=await fixture(t,{registry:{pidExists:()=>true,processStartedAt:()=>20000}});
  const file=path.join(h.outputRoot,'startup.lock');
  fs.writeFileSync(file,JSON.stringify({pid:12345,createdAt:1000,nonce:'old-owner'}));
  const release=await h.registry.acquire();release.assertOwned();release();
  assert.equal(fs.existsSync(file),false);
});

test('release cannot remove a replaced lock, and shutdown clears only its own current instance',async t=>{
  const h=await fixture(t),hash=h.registry.fingerprint(),file=path.join(h.outputRoot,'startup.lock');
  const release=await h.registry.acquire();fs.writeFileSync(file,JSON.stringify({pid:process.pid,createdAt:2,nonce:'replacement'}));
  assert.throws(()=>release.assertOwned(),{code:'vr_startup_lock_lost'});release();assert.equal(fs.existsSync(file),true);fs.unlinkSync(file);
  h.registry.register(h.info,hash);assert.equal(await h.registry.clear('c'.repeat(32)),false);
  assert.equal(fs.existsSync(path.join(h.outputRoot,'current.json')),true);
  assert.equal(await h.registry.clear(h.info.instance),true);assert.equal(await h.registry.clear(h.info.instance),false);
  assert.equal(fs.existsSync(h.launchFile),true,'private per-instance record belongs to the original host and is retained');
});

test('separate Node launchers reclaim one dead lock without overlapping their startup sections',async t=>{
  const h=await fixture(t),sentinel=path.join(h.outputRoot,'exclusive-test');
  fs.writeFileSync(path.join(h.outputRoot,'startup.lock'),JSON.stringify({pid:2147483647,createdAt:1,nonce:'dead-process'}));
  const script=`const fs=require('node:fs'),path=require('node:path');
    const [moduleFile,rootDir,outputRoot]=process.argv.slice(1);
    (async()=>{const registry=require(moduleFile).createEdgeLaunchRegistry({rootDir,outputRoot,waitMs:5000,pollMs:2});
      const release=await registry.acquire(),sentinel=path.join(outputRoot,'exclusive-test');
      const fd=fs.openSync(sentinel,'wx');fs.closeSync(fd);
      await new Promise(resolve=>setTimeout(resolve,25));
      fs.unlinkSync(sentinel);release();process.stdout.write('completed');
    })().catch(error=>{process.stderr.write(error.code||'failure');process.exitCode=1;});`;
  const results=await Promise.all(Array.from({length:4},()=>new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['-e',script,require.resolve('../../tools/vr-visualizer/edge-launch-registry.cjs'),h.rootDir,h.outputRoot],
      {windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']});let output='',error='';
    child.stdout.on('data',chunk=>{output+=chunk;});child.stderr.on('data',chunk=>{error+=chunk;});
    child.once('error',reject);child.once('close',code=>resolve({code,output,error}));
  })));
  for(const result of results)assert.deepEqual(result,{code:0,output:'completed',error:''});
  assert.equal(fs.existsSync(sentinel),false);assert.equal(fs.existsSync(path.join(h.outputRoot,'startup.lock')),false);
  assert.ok(fs.readdirSync(h.outputRoot).every(name=>!name.startsWith('reclaim-')));
});
