const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const THREE=require('../../src/public/readback-visualizer/three.min.js');
const read=name=>fs.readFileSync(path.join(__dirname,'../../ui/readback-avatar',name),'utf8');
const orbitSource=read('worker-orbits.js');
const {position,metrics,bound,limits,reach}=new Function(`${orbitSource};return {position:workerOrbitPosition,metrics:workerOrbitMetrics,bound:workerSurfaceRadius,limits:WORKER_ORBIT,reach:workerOrbitReach};`)();
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const pair=2*limits.helperRadius+limits.gap;
// Repeatable stand-in for orbit clocks that have drifted apart: each worker pauses whenever it speaks.
const driftedClocks=seed=>{let state=seed>>>0;return()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296*4000;};};
const renderedRadius=(h,helper)=>Math.min(helper.uniforms.uBodyLimit.value+.12*h.uniforms.uSize.value,bound({morph:h.uniforms.uMorph.value,
  response:Number(h.controls.response.value)/100,spikes:h.uniforms.uSpikes.value,
  size:h.uniforms.uSize.value}))*Math.max(...helper.root.scale.toArray());

test('settled lanes maintain analytic separation for any mix of orbit clocks, controls and 32 workers',()=>{
  for(const radius of [1.7,3,8,16]) {
    const next=driftedClocks(radius*97);
    const layouts=[0,.1,1,10,71,300,3600,1e6].map(time=>Array.from({length:32},(_,i)=>position(i,time,1,radius)));
    for(let trial=0;trial<200;trial++) {
      const shell=next();layouts.push(Array.from({length:32},(_,i)=>position(i,next(),1,radius,true,shell)));
    }
    for(const points of layouts)for(let i=0;i<points.length;i++) {
      assert.ok(Math.hypot(points[i].x,points[i].y,points[i].z)>=radius+limits.helperRadius+.16);
      for(let j=0;j<i;j++)assert.ok(distance(points[i],points[j])>=pair-1e-10);
    }
  }
});

test('birth paths clear every flying worker on any clock and settle clear of the parent',()=>{
  for(const radius of [1.7,6,16]) {
    const next=driftedClocks(radius*31);
    for(const index of [0,1,3,4,8,13,31])for(let trial=0;trial<12;trial++) {
      const shell=next(),own=next(),flying=Array.from({length:32},(_,i)=>position(i,next(),1,radius,true,shell));
      for(let step=0;step<=200;step++) {
        const progress=step/200,point=position(index,own,progress,radius,true,shell);
        for(let other=0;other<flying.length;other++)if(other!==index)assert.ok(distance(point,flying[other])>=pair-1e-10);
        if(progress>=.8)assert.ok(Math.hypot(point.x,point.y,point.z)>=radius+limits.helperRadius+.16);
      }
    }
  }
});

test('paths vary gently by identity and time while reduced motion is stationary',()=>{
  assert.notDeepEqual(position(0,0),position(1,0));assert.notDeepEqual(position(0,0),position(0,30));
  assert.deepEqual(position(0,0,1,1.7,false),position(0,300,1,1.7,false,500));
  assert.ok(metrics(1.7).band>2*limits.helperRadius);
});

test('workers glide around the main body without sudden turns or a fixed angle to their neighbors',()=>{
  const angle=(p)=>Math.atan2(p.z,p.x);
  const difference=t=>angle(position(1,t))-angle(position(0,t));
  assert.ok(Math.abs(difference(10)-difference(0))>.01);
  for(let i=0;i<8;i++)for(let t=.1;t<120;t+=.1) {
    const before=position(i,t-.1,1,1.7,true,t-.1),at=position(i,t,1,1.7,true,t),after=position(i,t+.1,1,1.7,true,t+.1);
    assert.ok(distance(at,after)<(i<4?.5:.95),'flight keeps a steady cruising speed');
    const bend=Math.hypot(before.x-2*at.x+after.x,before.y-2*at.y+after.y,before.z-2*at.z+after.z)/.01;
    assert.ok(bend<(i<4?6:11),'paths curve gently, with no sudden turn or stop');
  }
});

test('workers circle the main body in three dimensions, neighboring lanes in opposite directions',()=>{
  const angle=p=>Math.atan2(p.z,p.x);
  const turned=(index,from,to)=>{
    let total=0,previous=angle(position(index,from));
    for(let t=from+.02;t<=to+1e-9;t+=.02) {
      const next=angle(position(index,t));total+=Math.atan2(Math.sin(next-previous),Math.cos(next-previous));previous=next;
    }
    return total;
  };
  for(let index=0;index<8;index++) {
    const samples=Array.from({length:121},(_,step)=>position(index,step/10));
    for(const axis of ['x','y','z']) {
      const values=samples.map(p=>p[axis]);
      assert.ok(Math.max(...values)-Math.min(...values)>.6,`worker ${index} visibly changes ${axis} within twelve seconds`);
    }
    const circuit=turned(index,0,20);
    assert.ok(Math.abs(circuit)>=2*Math.PI,`worker ${index} completes a slower circuit within twenty seconds`);
    assert.ok(Math.abs(turned(index,0,8))<2*Math.PI,'avoid racing through an orbit');
    for(let t=0;t<60;t+=.5)assert.ok(turned(index,t,t+.5)*circuit>0,`worker ${index} keeps flying forward along its lane`);
  }
  for(const [a,b] of [[0,1],[0,2],[1,3],[0,4]])
    assert.ok(turned(a,0,10)*turned(b,0,10)<0,'neighboring lanes and shells fly opposite ways instead of as a rigid convoy');
});

test('both birth and reverse return paths clear all thirty-two flying workers',()=>{
  for(const radius of [1.7,6,16])for(const time of [0,1,5,13,31,73,601,1e6]) {
    const settled=Array.from({length:32},(_,index)=>position(index,time,1,radius));
    for(const index of [0,3,4,8,13,31])for(let step=0;step<=100;step++) {
      for(const progress of [step/100,1-step/100]) {
        const moving=position(index,time,progress,radius);
        for(let other=0;other<settled.length;other++)if(other!==index)
          assert.ok(distance(moving,settled[other])>=pair-1e-8,'a body in transit clears workers in every lane and shell');
      }
    }
  }
});

test('birth and return meet flying paths continuously and at rest at each path boundary',()=>{
  for(const index of [0,3,4,13,31])for(const time of [0,7,31]) {
    for(let step=1;step<400;step++)
      assert.ok(distance(position(index,time,step/400-1e-5,6),position(index,time,step/400,6))<1e-2,'the path has no jump');
    for(const join of index<limits.slots?[.8,1]:[.3,.8,1]) {
      const left=position(index,time,join-1e-5,6),at=position(index,time,join,6),right=position(index,time,join+1e-5,6);
      assert.ok(distance(left,at)<1e-6&&distance(at,right)<1e-6,'position and progress tangent stay continuous');
    }
  }
});

test('the shared rocking moves every lane as one rigid frame',()=>{
  const still=Array.from({length:12},(_,i)=>position(i,17+i,1,3));
  for(const shell of [3,40,900]) {
    const rocked=Array.from({length:12},(_,i)=>position(i,17+i,1,3,true,shell));
    assert.ok(distance(rocked[0],still[0])>.01,'the lanes visibly rock over time');
    for(let i=0;i<rocked.length;i++) {
      assert.ok(Math.abs(Math.hypot(rocked[i].x,rocked[i].y,rocked[i].z)-Math.hypot(still[i].x,still[i].y,still[i].z))<1e-9);
      for(let j=0;j<i;j++)assert.ok(Math.abs(distance(rocked[i],rocked[j])-distance(still[i],still[j]))<1e-9);
    }
  }
});

test('lane reach bounds every flying position across the rocking, for framing that holds steady',()=>{
  for(const index of [0,1,2,3,6]) {
    const limit={x:0,y:0,z:0};
    reach(index,2.5,(x,y,z)=>{limit.x=Math.max(limit.x,Math.abs(x));limit.y=Math.max(limit.y,Math.abs(y));limit.z=Math.max(limit.z,Math.abs(z));});
    for(let t=0;t<2000;t+=.61) {
      const point=position(index,t,1,2.5,true,t*1.7);
      for(const axis of ['x','y','z'])assert.ok(Math.abs(point[axis])<=limit[axis]*1.005,`lane ${index} stays inside its framed ${axis} extent`);
    }
  }
});

function harness(reduced=false,immersive=false) {
  let now=0;
  const scene=new THREE.Scene(),rig=new THREE.Group(),geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute([1,0,0,0,1,0,0,0,1],3));
  const uniforms=Object.fromEntries(['uPulse','uFlow','uSpark','uSpikeEnergy','uNucleusPulse','uMorph','uSpikes','uSize','uModelScale','uCameraScale'].map(key=>[key,{value:0}]));
  uniforms.uBodyLimit={value:0};uniforms.uAtlas={value:null};
  uniforms.uTime={value:0};uniforms.uBend={value:new THREE.Vector3()};
  uniforms.uMorph.value=uniforms.uSpikes.value=uniforms.uSize.value=1;
  uniforms.uColor={value:new THREE.Color('#42ed98')};uniforms.uHighlight={value:new THREE.Color('#c6ffe0')};
  const material=()=>new THREE.ShaderMaterial({uniforms});
  const glyphs=new THREE.Points(geometry,material()),glow=new THREE.Points(geometry,material());
  const skin=new THREE.Mesh(geometry,material()),mask=new THREE.Mesh(geometry,material()),nucleus=new THREE.Mesh(geometry,material()),orbits=new THREE.Group();
  rig.add(glyphs,glow,mask,skin,orbits);scene.add(rig,nucleus);
  const camera=new THREE.PerspectiveCamera(32,1.7,.1,40);camera.position.z=7.5;
  const controls={motion:{checked:true},response:{value:'100'},activityPanel:{hidden:true},claudeActivityPanel:{hidden:true}};
  for(const key of ['flow','workerSpeed','workerFlow','workerSize','workerLiquid'])controls[key]={value:'100'};
  const api=new Function('THREE','scene','rig','nucleus','geometry','uniforms','glyphs','glow','mask','skin','orbits','palettes','reduced','camera','$','innerWidth','FRAG','performance','restingCameraDistance','renderer',
    `const drag={pitch:0,yaw:0};\n${orbitSource}\n${read('speaker-state.js')}\n${read('worker-physics.js')}\n${read('code-streams.js')}\n${read('speaker-visuals.js')}\nreturn speakerVisuals;`)(THREE,scene,rig,nucleus,geometry,uniforms,glyphs,glow,mask,skin,orbits,
    [{color:'#42ed98',highlight:'#c6ffe0'},{color:'#6ab5ff',highlight:'#e5f5ff'},{color:'#ab78ff',highlight:'#eadcff'}],reduced,camera,id=>controls[id],1200,'uniform vec3 uColor,uHighlight; vec3 color=mix(uColor,uHighlight,vHeat);',{now:()=>now},7.5,{xr:{isPresenting:immersive}});
  const step=(seconds,speechDistance=7.5)=>{
    now+=seconds*1000;
    if(controls.motion.checked&&!reduced)uniforms.uTime.value+=seconds;
    camera.position.z=speechDistance;api.update();
  };
  return {api,step,scene,uniforms,controls,camera,geometry};
}

test('each speaker lights its own surface only during the visible pass',()=>{
  const h=harness();h.api.begin('helper','clip-1',0,{id:'a',name:'A'});h.step(2);
  const {main,active}=h.api;
  assert.notEqual(main.skin,active.skin);
  assert.notEqual(main.skin.material,active.skin.material);
  assert.equal(main.skin.geometry,active.skin.geometry);
  for(const depth of [true,false]) {
    h.api.depthPass(depth);
    for(const speaker of [main,active]) {
      assert.equal(speaker.mask.visible,depth);
      assert.equal(speaker.skin.visible,!depth);
    }
  }
});

test('actual registry reuses clip-independent identities and distinct slots after idle recall',()=>{
  const h=harness();h.api.begin('helper','clip-1',0,{id:'a',name:'A'});h.step(2);
  const a=h.api.active,palette=a.state.palette;
  h.api.end();h.step(61.1);assert.equal(h.api.helpers.length,1);assert.equal(a.root.visible,false);
  h.api.begin('helper','clip-2',0,{id:'b',name:'B'});h.step(2);
  const b=h.api.active;assert.notEqual(a,b);assert.equal(h.api.helpers.length,2);
  assert.equal(a.root.visible,false);assert.equal(b.root.visible,true);
  for(let clip=0;clip<100;clip++){h.api.end();h.api.begin('helper',`later-${clip}`,0,{id:'a',name:'A'});h.step(.02);}
  assert.equal(h.api.helpers.length,2);assert.equal(h.api.active,a);assert.equal(a.state.palette,palette);
  assert.notDeepEqual(a.root.position,b.root.position);
});

test('dispatch snapshots animate all four families independently of speech and card selection',()=>{
  const h=harness(),names={codex:'Codex',claude:'Claude Code',gemini:'Antigravity',grok:'Grok'};
  const jobs=Object.keys(names).map((provider,index)=>({provider,id:String(index+1).repeat(32),
    status:'in_progress',startedAt:'2026-06-01T12:00:00Z',updatedAt:'2026-06-01T12:00:01Z'}));
  function send(job,observedSince=Infinity){h.api.syncWorkers(job.provider,names[job.provider],[{worker:job}],observedSince);}
  for(const job of jobs)send(job);
  for(let frame=0;frame<90;frame++)h.step(.1);
  assert.equal(h.api.helpers.length,4);assert.ok(h.api.helpers.every(item=>item.root.visible));
  assert.equal(h.api.active,h.api.main);assert.equal(h.api.suppressMainSpeech,false);
  const [codex,claude,gemini,grok]=h.api.helpers;
  h.api.begin('helper','spoken',0,{id:'another-speaker'});const speaking=h.api.active;
  send({...jobs[0],updatedAt:'2026-06-01T12:00:02Z'},0);h.step(.1);
  assert.ok(codex.uniforms.uNucleusPulse.value>0);
  send({...jobs[0],updatedAt:'2026-06-01T12:00:02Z'});h.step(1);
  assert.equal(codex.uniforms.uNucleusPulse.value,0,'a duplicated snapshot cannot repeat a pulse');
  assert.equal(h.api.active,speaking);
  send({...jobs[1],status:'failed'});send({...jobs[2],status:'finished'});h.api.syncWorkers('grok','Grok',[],Infinity);
  for(let frame=0;frame<700;frame++)h.step(.1);
  assert.equal(codex.root.visible,true);assert.ok([claude,gemini,grok].every(item=>!item.root.visible));
  send({...jobs[0],status:'finished'});h.step(62);
  const fresh={...jobs[0],id:'f'.repeat(32)};
  send(fresh);h.step(2);
  assert.equal(h.api.helpers.length,5,'expired dispatch slots can be reused while spoken identities keep theirs');
  assert.equal(h.api.helpers.filter(item=>item.id==='orchestrator:'+fresh.id&&item.root.visible).length,1);
});

test('first sight of a terminal job animates only an actual short live dispatch',()=>{
  const h=harness(true),started='2026-10-01T00:00:00Z';
  const job={provider:'grok',id:'a'.repeat(32),startedAt:started,updatedAt:started,status:'finished'};
  const send=(worker,since)=>h.api.syncWorkers('grok','Grok',[{worker}],since);
  send(job,Infinity);send({...job,restored:true},0);send(job,Date.parse(started)+1);
  send({...job,provider:'codex'},0);send({...job,id:'nope'},0);
  assert.equal(h.api.helpers.length,0,'old and invalid records do not spawn helpers');
  send(job,Date.parse(started)-1);h.step(1);
  assert.equal(h.api.helpers.length,1);assert.equal(h.api.helper.root.visible,true);
  assert.equal(h.api.active,h.api.main);const deadline=h.api.helper.state.idleUntil;
  for(let i=0;i<3;i++){send(job,0);h.step(10);}
  assert.equal(h.api.helper.state.idleUntil,deadline);
  h.step(31);assert.equal(h.api.helper.root.visible,false);
});

test('an active job restored on reconnect is visible without replaying a progress pulse',()=>{
  const h=harness(),job={provider:'codex',id:'b'.repeat(32),status:'in_progress',restored:true};
  h.api.syncWorkers('codex','Codex',[{worker:job}],0);h.step(.2);
  assert.equal(h.api.helper.root.visible,true);assert.equal(h.api.helper.uniforms.uNucleusPulse.value,0);
});

test('a dispatcher readback speaks through its existing orbit and releases it after work and speech both end',()=>{
  const h=harness(),job={id:'e'.repeat(32),provider:'claude',status:'in_progress',updatedAt:'2026-10-01T12:00:00Z'};
  const sync=()=>h.api.syncWorkers('claude','Claude Code',[{worker:job}],Infinity);
  const speak=()=>h.api.begin('helper','clip',0,{id:'orchestrator:'+job.id,name:'Claude Code'});
  sync();h.step(2);const orbit=h.api.helper;
  speak();assert.equal(h.api.active,orbit);h.api.end();h.step(120);
  assert.equal(orbit.root.visible,true,'ongoing work outlasts an earlier readback');
  speak();job.status='finished';sync();h.step(120);
  assert.equal(orbit.root.visible,true);assert.equal(orbit.state.idleUntil,null,'speaking holds a finished job in orbit');
  h.api.end();h.step(61.2);assert.equal(orbit.root.visible,false);
  speak();h.step(2);assert.equal(h.api.active,orbit);assert.equal(h.api.helpers.length,1);
  h.api.end();h.step(61.2);assert.equal(orbit.root.visible,false);
});

test('legacy packets share one stable unknown worker across different utterances',()=>{
  const h=harness();for(let i=0;i<50;i++){h.api.begin('helper',i);h.step(.03);h.api.end();}
  assert.equal(h.api.helpers.length,1);assert.equal(h.api.helper.id,'helper:unknown');h.step(10);
  assert.equal(h.api.helper.root.visible,true);
});

test('worker clocks glide through speed changes without jumping at 30, 60 and 120 fps',()=>{
  const advance=new Function(orbitSource+';return advanceWorkerClock')();
  const endpoints=[30,60,120].map(fps=>{
    const clock={time:30,rate:.7};
    assert.equal(advance(clock,1.8,0),0);
    assert.deepEqual(clock,{time:30,rate:.7});
    for(const speed of [1.8,.15,1]){
      for(let i=0;i<fps;i++){
        const before=clock.time;
        assert.ok(advance(clock,speed,1/fps)>0);
        assert.ok(clock.time>before&&clock.time-before<=1.801/fps);
      }
    }
    return clock;
  });
  for(const c of endpoints){
    assert.ok(Math.abs(c.time-endpoints[0].time)<1e-9);
    assert.ok(Math.abs(c.rate-endpoints[0].rate)<1e-9);
  }
});

test('worker profiles have independent moving lobes, orientations and rates, even during speech',()=>{
  const h=harness();
  for(let i=0;i<4;i++)h.api.begin('helper','clip',2,{id:'worker'+i});
  h.step(.02);
  const bodies=h.api.helpers;
  const start=bodies.map(b=>b.uniforms.uTime.value);
  const bends=bodies.map(b=>b.uniforms.uBend.value.clone());
  for(let i=0;i<90;i++)h.step(1/60);
  const shifts=bodies.map((b,i)=>b.uniforms.uTime.value-start[i]);
  for(const [i,b] of bodies.entries()){
    assert.ok(b.uniforms.uBend.value.distanceTo(bends[i])>.03);
    for(let j=0;j<i;j++){
      assert.ok(Math.abs(shifts[i]-shifts[j])>.01);
      assert.ok(b.rig.quaternion.angleTo(bodies[j].rig.quaternion)>.05);
      assert.ok(b.uniforms.uBend.value.distanceTo(bodies[j].uniforms.uBend.value)>.03);
    }
  }
  assert.equal(h.api.active.orbitClock,0);
  assert.equal(h.uniforms.uBend.value.length(),0);
  const time=bodies[0].uniforms.uTime.value;
  const orientation=bodies[0].rig.quaternion.clone();
  h.api.main.rig.rotation.set(.5,.2,.3);
  h.controls.motion.checked=false;h.step(3);
  assert.equal(bodies[0].uniforms.uTime.value,time);
  assert.deepEqual(bodies[0].rig.quaternion.toArray(),orientation.toArray());
});

test('the preview is isolated and worker-only size and liquid updates are immediate',()=>{
  const h=harness(),sample=h.api.createSample();
  h.camera.aspect=2;h.camera.updateProjectionMatrix(); // room for both sizes without edge compression
  h.step(.01);h.api.prepareSample(sample);
  assert.equal(h.api.helpers.length,0);assert.equal(h.api.active,h.api.main);
  assert.equal(h.api.streams.pending,false);
  assert.equal(h.api.streams.layer,undefined);
  const radius=sample.root.scale.x;
  h.api.begin('helper','clip',2,{id:'real'});h.step(.01);
  const real=h.api.active,realSize=real.root.scale.z;
  h.controls.workerSize.value='60';h.controls.workerLiquid.value='145';
  h.step(0);h.api.prepareSample(sample);
  assert.equal(sample.root.scale.x,.6*radius);
  assert.ok(Math.abs(real.root.scale.z/realSize-.6)<1e-7);
  for(const b of [real,sample])assert.equal(b.uniforms.uMorph.value,1.45);
  assert.equal(h.uniforms.uMorph.value,1);
  assert.equal(h.api.helpers.length,1);assert.equal(h.api.active,real);
  assert.notEqual(sample.uniforms.uBend.value,real.uniforms.uBend.value);
});

test('four workers keep a slow pace and rounded turns through projected contacts',()=>{
  const h=harness();
  for(let i=0;i<4;i++)h.api.begin('helper','clip-'+i,2,{id:'steady-'+i});
  h.api.end();
  const previous=[];
  let speed=0,peak=0,samples=0;
  for(let i=0;i<42*60;i++){
    h.step(1/60);
    for(const b of h.api.helpers) {
      const p=b.root.position.clone().project(h.camera).multiply(new THREE.Vector3(480,300,0));
      const last=previous[b.index],v=last?p.clone().sub(last.p).multiplyScalar(60):null;
      if(i>120){
        speed+=v.length();samples++;
        peak=Math.max(peak,v.distanceTo(last.v)*60);
      }
      previous[b.index]={p,v};
    }
  }
  assert.ok(speed/samples>35&&speed/samples<100,'visible movement at a relaxed pace');
  assert.ok(peak<1300,'no sharp contact reversals, peak pixels per second squared '+peak);
});

test('changing orbit speed and flow independently never repositions or rewinds a worker',()=>{
  const slow=harness(),fast=harness();
  for(const h of [slow,fast]){
    h.api.begin('helper','clip',2,{id:'live'});h.api.end();
    for(let i=0;i<300;i++)h.step(1/60);
  }
  const a=slow.api.helper,b=fast.api.helper,p=a.root.position.clone(),time=a.uniforms.uTime.value;
  slow.controls.workerSpeed.value='15';
  fast.controls.workerFlow.value='20';
  slow.step(0);
  assert.ok(p.distanceTo(a.root.position)<1e-9);
  assert.equal(a.uniforms.uTime.value,time);
  for(let i=0;i<120;i++){slow.step(1/60);fast.step(1/60);}
  assert.ok(b.orbitClock-a.orbitClock>1.5);
  assert.ok(a.uniforms.uTime.value-b.uniforms.uTime.value>1);
  assert.equal(fast.uniforms.uTime.value,slow.uniforms.uTime.value);
  const pausedClock=a.orbitClock;
  slow.step(12);
  assert.ok(a.orbitClock-pausedClock<.02,'a suspended frame cannot launch a helper across the window');
});

test('worker spawn keeps the main camera and glyph scale fixed',()=>{
  const h=harness();
  h.uniforms.uCameraScale.value=1;
  h.api.begin('helper','clip',0,{id:'a'});h.step(2);
  assert.equal(h.camera.position.z,7.5,'a new worker cannot zoom out the main body');
  assert.equal(h.uniforms.uCameraScale.value,1);
  assert.ok(h.api.helper.uniforms.uCameraScale.value<1,'only the worker glyphs follow its fitted scale');
});

test('a speaking worker eases to a halt, holds still, then flies again while quiet workers fly on',()=>{
  const h=harness();h.api.begin('helper','first',0,{id:'a'});
  for(let i=0;i<120;i++)h.step(1/60);
  const a=h.api.active;
  assert.equal(a.orbitClock,0,'a newborn stays where it emerged while it speaks');
  h.api.end();for(let i=0;i<180;i++)h.step(1/60);
  assert.ok(a.orbitClock>1.5,'a quiet worker flies at its full pace');
  h.api.begin('helper','other',0,{id:'b'});for(let i=0;i<180;i++)h.step(1/60);
  const b=h.api.active;h.api.end();for(let i=0;i<120;i++)h.step(1/60);
  h.api.begin('helper','again',0,{id:'a'});
  let advance=Infinity,clock=a.orbitClock;
  for(let i=0;i<90;i++) {
    h.step(1/60);const step=a.orbitClock-clock;clock=a.orbitClock;
    assert.ok(step>=0&&step<=advance+1e-12,'the stop only ever slows down');advance=step;
  }
  assert.equal(advance,0,'speaking brings the worker to a complete halt');
  const held=a.root.position.clone(),other=b.root.position.clone();
  for(let i=0;i<300;i++) {
    h.step(1/60);assert.ok(a.root.position.distanceTo(held)<1e-9,'the speaker holds still for its whole speech');
  }
  assert.ok(b.root.position.distanceTo(other)>.05,'quiet workers keep flying around a speaker');
  h.api.end();
  let previous=a.root.position.clone();const speeds=[];
  for(let i=0;i<180;i++){h.step(1/60);speeds.push(a.root.position.distanceTo(previous)*60);previous=a.root.position.clone();}
  assert.ok(speeds[0]<speeds[60]*.2&&speeds[179]>0,'it eases back into flight instead of jumping to speed');
  assert.equal(h.camera.position.z,7.5);
});

test('main speech no longer shakes the workers around it',()=>{
  const quiet=harness(),loud=harness();
  for(const h of [quiet,loud]) {
    for(let i=0;i<4;i++)h.api.begin('helper','clip-'+i,2,{id:'steady-'+i});
    h.api.end();h.step(2);h.api.begin('main','parent');
  }
  for(let frame=0;frame<240;frame++) {
    for(const key of ['uPulse','uFlow','uSpark','uSpikeEnergy'])loud.uniforms[key].value=frame%14<7?1:0;
    quiet.step(1/60);loud.step(1/60);
    loud.api.helpers.forEach((helper,index)=>assert.ok(
      helper.root.position.distanceTo(quiet.api.helpers[index].root.position)<1e-9,'worker routes ignore each syllable of the main voice'));
  }
});

test('flying workers keep a steady framing and glide without kinks underneath contact motion',()=>{
  const h=harness();h.controls.activityPanel.hidden=false;h.uniforms.uCameraScale.value=1;
  for(let i=0;i<4;i++)h.api.begin('helper','clip-'+i,2,{id:'glide-'+i});
  h.api.end();for(let i=0;i<300;i++)h.step(1/60);
  const scale=h.api.helpers[0].uniforms.uCameraScale.value;
  const place=helper=>{
    const p=helper.root.position.clone(),c=helper.contact;
    if(c){p.x-=c.shiftX/c.zoom;p.y-=c.shiftY/c.zoom;}
    p.project(h.camera);p.z=0;return p;
  };
  let previous=h.api.helpers.map(place),sharpest=0;const velocity=h.api.helpers.map(()=>null);
  for(let frame=0;frame<2400;frame++) {
    h.step(1/60);
    h.api.helpers.forEach((helper,index)=>{
      assert.ok(Math.abs(helper.uniforms.uCameraScale.value-scale)<1e-9,'framing no longer resizes workers as they move');
      const point=place(helper),moved=point.clone().sub(previous[index]).multiplyScalar(60);
      if(velocity[index])sharpest=Math.max(sharpest,moved.distanceTo(velocity[index])*60);
      velocity[index]=moved;previous[index]=point;
    });
  }
  assert.ok(sharpest<3,'on-screen velocity changes gradually, measured '+sharpest.toFixed(2));
});

test('a settled helper is five times its former linear size where space permits',()=>{
  const h=harness();h.api.begin('helper','clip',2,{id:'a'});h.step(.1);
  const helper=h.api.helper;
  const fit=(helper.root.position.z-h.camera.position.z/2)/
    position(0,0,1,bound({response:0,spikeEnergy:0})*1.1).z;
  const previous=fit*Math.min(.45,limits.helperRadius/bound());
  assert.ok(Math.abs(helper.root.scale.z/previous-5)<.01);
});

test('soft hits squash along contact, rebound and damp out at different frame rates',()=>{
  const step=new Function(read('worker-physics.js')+';return stepCellContacts;')();
  for(const rate of [30,60,120]) {
    const body=()=>({root:new THREE.Group(),state:{progress:1}});
    const main=body(),a=body(),b=body();
    const tick=(gap,moving=true)=>{
      main.root.position.set(0,-6,0);main.root.scale.setScalar(1);
      a.root.position.set(-gap/2,0,0);b.root.position.set(gap/2,0,0);
      a.root.scale.setScalar(.5);b.root.scale.setScalar(.5);
      step(main,[a,b],null,7.5,1/rate,moving);
    };
    for(let i=0;i<rate/10;i++)tick(.93);
    assert.ok(a.contact.x<-.025&&a.contact.x>-.3);
    assert.equal(b.contact.x,-a.contact.x);
    assert.ok(a.root.scale.x<.5&&a.root.scale.y>.5);
    assert.ok(Math.abs(a.root.scale.x*a.root.scale.y-.25)<1e-9);
    let bounced=false,jiggled=false;
    for(let i=0;i<rate*2;i++){
      tick(2);bounced||=a.contact.x>0;jiggled||=a.contact.jiggle<0;
    }
    assert.ok(bounced&&jiggled);
    assert.ok(Math.abs(a.contact.x)<.001&&Math.abs(a.contact.jiggle)<.001);
    a.state.progress=.5;tick(.92);
    assert.equal(Math.abs(a.contact.shiftX),0,'a returning cell can pass through');
    tick(.92,false);assert.equal(a.contact,null);
  }
});

test('division starts inside the lead, never inverts the waist, and closes on recall',()=>{
  const h=harness();h.api.begin('helper','clip',0,{id:'a'});h.step(.01);
  const worker=h.api.helper,neck=h.api.neck.uniforms;
  assert.ok(worker.root.position.length()<.01);
  let open=0;
  for(let i=0;i<110;i++){
    h.step(.01);
    if(h.api.neck.root.visible){
      const span=neck.uEnd.value.clone().sub(neck.uStart.value);
      assert.ok(span.dot(worker.root.position)>0);
      open++;
    }
  }
  assert.ok(open>65);assert.equal(h.api.neck.root.visible,false);
  h.api.end();h.step(60);h.step(.55);assert.equal(h.api.neck.root.visible,true);
  h.step(.54);assert.ok(worker.root.position.length()<.01);
  h.step(.02);assert.ok(!worker.root.visible&&!h.api.neck.root.visible);
});

test('desktop code uses alternating subtitle flights with a live landing point and no GL layer',()=>{
  const h=harness(),streams=h.api.streams,main=h.api.main;
  const worker={id:'b'.repeat(32),provider:'codex',updatedAt:'2026-12-12T00:00:00Z'};
  const send=status=>h.api.syncWorkers('codex','Codex',[{worker:{...worker,status}}],0);
  send('in_progress');h.step(1.2);
  const target=h.api.helper,launches=[],landings=[];
  const subtitles={
    duration:.48,
    destination(char,to){return {to,initial:to.root.position.clone()};},
    makeFlight(char,to,start,end,from,code) {
      assert.ok(code);assert.ok(Math.abs(end-start-.48)<1e-9);
      launches.push([from,to.to]);
      return {char,to,start,end};
    },
    follow(flight,receiver) {
      assert.equal(receiver,flight.to.to);
      flight.point=receiver.root.position.clone();
    },
    drawFlight(ctx,flight,time,size,accent){
      assert.equal(size,24);
      assert.ok(flight.point.equals(flight.to.to.root.position));
      assert.match(accent,/^#[a-f0-9]{6}$/);
      if(time>=flight.end)landings.push(flight);
    },
  };
  let frames=0;
  for(let i=0;i<180;i++){
    h.step(1/60);
    if(streams.draw({},subtitles,24))frames++;
  }
  assert.equal(streams.layer,undefined);
  assert.ok(frames>90&&frames<165,'intermittent pulses');
  assert.ok(launches.some(([from,to])=>from===main&&to===target));
  assert.ok(launches.some(([from,to])=>from===target&&to===main));
  assert.ok(landings.some(f=>f.to.to===target&&f.to.initial.distanceTo(f.point)>.001));
  h.controls.motion.checked=false;h.step(.02);assert.equal(streams.pending,false);
  h.controls.motion.checked=true;h.step(.02);assert.equal(streams.pending,true);
  send('finished');h.step(.02);assert.equal(streams.pending,false);
  h.api.begin('helper','clip',2,{id:'speaking'});h.step(.02);assert.equal(streams.pending,true);
  h.api.reset();assert.equal(streams.pending,false);
  const quiet=harness(true);
  quiet.api.begin('helper','clip',2,{id:'speaker'});quiet.step(1);
  assert.equal(quiet.api.streams.pending,false);
});

test('immersive VR retains intermittent spatial glyphs and terminal snapshots stop them',()=>{
  const worker={id:'a'.repeat(32),provider:'claude',status:'in_progress',updatedAt:'2026-12-12T00:00:00Z'};
  for(const reduced of [false,true]){
    const h=harness(reduced,true);
    const send=status=>h.api.syncWorkers('claude','Claude',[{worker:{...worker,status}}],0);
    send('in_progress');h.step(1.2);
    const layer=h.api.streams.layer;
    let frames=0,rests=0;const positions=new Set();
    for(let i=0;i<180;i++) {
      h.step(1/30);
      if(layer?.visible){
        frames++;assert.ok(layer.geometry.drawRange.count>0);
        positions.add(layer.geometry.attributes.position.getX(0));
        h.api.depthPass(true);assert.ok(!layer.visible);
        h.api.depthPass(false);assert.ok(layer.visible);
      }else rests++;
    }
    if(reduced)assert.equal(frames,0);
    else assert.ok(frames>100&&rests>5&&positions.size>80);
    send('finished');send('in_progress');h.step(.1);
    assert.ok(!h.api.helper.dispatch.active&&!layer?.visible);
    h.api.reset();if(layer)assert.equal(layer.geometry.drawRange.count,0);
  }
});

test('worker links carry only successful live results to their own active synthesis',()=>{
  const links=new Function(read('code-streams.js')+';return communicationLinks;')();
  const h=harness(),base={teamId:'f'.repeat(32),startedAt:'2026-12-12T00:00:00Z'};
  for(const [index,teamRole] of ['child','synthesis'].entries()){
    const provider=index?'claude':'grok';
    const worker={...base,id:String(index).repeat(32),provider,teamRole,status:index?'in_progress':'finished'};
    h.api.syncWorkers(provider,provider,[{worker}],0);h.step(2);
  }
  const [child,parent]=h.api.helpers;
  const peers=()=>links(h.api.main,h.api.helpers,null).filter(l=>l.oneWay);
  const [link]=peers();assert.equal(link.from,child);assert.equal(link.to,parent);
  for(const change of [{teamId:'0'.repeat(32)},{restored:true},{status:'failed'},{startedAt:'2026-12-13T00:00:00Z'}]){
    const orig=child.dispatch;child.dispatch={...orig,...change};assert.equal(peers().length,0);child.dispatch=orig;
  }
  parent.dispatch.active=false;assert.equal(peers().length,0);
});

test('worker emergence never changes camera distance',()=>{
  const h=harness();h.api.begin('helper','clip',0,{id:'a'});
  for(let i=0;i<180;i++){h.step(1/60);assert.equal(h.camera.position.z,7.5);}
});

test('worker framing keeps the speech camera distance at either frame rate',()=>{
  const cameras=[30,120].map(rate=>{
    const h=harness();h.api.begin('helper','clip',2,{id:'a'});
    for(let i=0;i<rate/2;i++)h.step(1/rate);
    return h;
  });
  assert.ok(Math.abs(cameras[0].camera.position.z-cameras[1].camera.position.z)<1e-8);
  cameras[0].step(1/60,30);
  assert.equal(cameras[0].camera.position.z,30,'worker easing cannot override a farther speech camera');
});

test('worker return leaves the camera unchanged while the body disappears',()=>{
  const h=harness();h.api.begin('helper','clip',0,{id:'a'});h.step(2);h.api.end();h.step(59.9);
  assert.equal(h.camera.position.z,7.5);
  for(let i=0;i<80&&h.api.helper.root.visible;i++) {
    h.step(1/60);assert.equal(h.camera.position.z,7.5);
  }
  assert.equal(h.api.helper.root.visible,false);
});

test('reduced motion also keeps the worker camera fixed',()=>{
  const h=harness(true);h.api.begin('helper','clip',0,{id:'a'});h.step(1/60);
  assert.equal(h.camera.position.z,7.5);h.step(1/60);assert.equal(h.camera.position.z,7.5);
  h.api.end();h.step(60);assert.equal(h.api.helper.root.visible,false);assert.equal(h.camera.position.z,7.5);
});

test('the first eased emergence keeps its worker body inside the view and clear of the activity column',()=>{
  for(const strong of [false,true]) {
    const h=harness();h.controls.activityPanel.hidden=false;
    if(strong) {h.uniforms.uMorph.value=1.4;h.uniforms.uSpikes.value=1.6;h.controls.response.value='180';}
    h.api.begin('helper','clip',0,{id:'fit'});
      for(let frame=0;frame<72;frame++) {
        h.step(1/60);
        for(const helper of h.api.helpers.filter(item=>item.root.visible)) {
          const radius=renderedRadius(h,helper);
          for(const x of [-1,0,1])for(const y of [-1,0,1])for(const z of [-1,0,1]) {
            const corner=helper.root.position.clone().add(new THREE.Vector3(x,y,z).normalize().multiplyScalar(radius)).project(h.camera);
            assert.ok((corner.x+1)*600>=350,'worker clears the visible activity column during emergence');
            assert.ok(corner.x<=1&&Math.abs(corner.y)<=1&&corner.z<=1,'worker remains inside the frustum during emergence');
          }
        }
      }
  }
});

test('worker framing reserves the visible activity column rather than hiding orbit slots behind it',()=>{
  const h=harness();h.controls.activityPanel.hidden=false;
  for(let i=0;i<4;i++)h.api.begin('helper','clip-'+i,0,{id:'visible-'+i});
  for(let i=0;i<20;i++)h.step(1);
  for(const helper of h.api.helpers) {
    const edge=helper.root.position.clone();edge.x-=renderedRadius(h,helper);
    const pixel=(edge.project(h.camera).x+1)*600;
    assert.ok(pixel>=350,'leftmost worker clears the activity panels');
  }
});

test('quiet workers stay near the actual main body and independently approach and recede',()=>{
  const h=harness();
  for(let i=0;i<4;i++)h.api.begin('helper','clip-'+i,2,{id:'near-'+i});
  h.api.end();h.step(2);const radii=h.api.helpers.map(()=>[]);
  for(let frame=0;frame<300;frame++) {
    h.step(.1);
    h.api.helpers.forEach((helper,index)=>{
      const worker=helper.root.position.clone().project(h.camera);
      const parent=h.api.main.root.position.clone().project(h.camera);
      const radius=Math.hypot(worker.x-parent.x,worker.y-parent.y);radii[index].push(radius);
      assert.ok(radius<1.5,'quiet workers stay near the main body on screen');
    });
  }
  for(const values of radii)assert.ok(Math.max(...values)-Math.min(...values)>.12,'each worker visibly moves toward and away from the main body');
});

test('parent-to-helper speech transitions ease inward instead of collapsing worker routes',()=>{
  const h=harness();h.api.begin('helper','clip',2,{id:'a'});h.step(2);h.api.begin('main','parent');
  for(const key of ['uPulse','uFlow','uSpark','uSpikeEnergy'])h.uniforms[key].value=1;
  h.step(1,12.375);const before=h.api.helper.root.position.clone().project(h.camera);
  h.api.begin('helper','next',0,{id:'a'});h.step(1/60);
  const after=h.api.helper.root.position.clone().project(h.camera);
  assert.ok(before.distanceTo(after)<.4,'the first quiet frame cannot collapse a visible speech orbit');
  for(let i=0;i<180;i++)h.step(1/60);
  assert.equal(h.camera.position.z,7.5,'quiet routes do not change camera scale');
});

test('realistic main-speech growth keeps roaming workers visible without extra camera zoom',()=>{
  const h=harness();h.controls.activityPanel.hidden=false;
  for(let i=0;i<8;i++)h.api.begin('helper','clip-'+i,2,{id:'speech-'+i});
  h.step(2);h.api.begin('main','parent');let level=0,energy=0;
  for(let frame=0;frame<180;frame++) {
    level+=(1-level)*.55;energy+=(level-energy)*(1-Math.exp(-9/60));
    h.uniforms.uPulse.value=h.uniforms.uFlow.value=h.uniforms.uSpark.value=level;h.uniforms.uSpikeEnergy.value=energy;
    h.step(1/60,7.5*(1+energy*.65));
    assert.equal(h.camera.position.z,7.5*(1+energy*.65));
    for(const helper of h.api.helpers) {
      const radius=renderedRadius(h,helper);
      for(const x of [-1,0,1])for(const y of [-1,0,1])for(const z of [-1,0,1]) {
        const point=helper.root.position.clone().add(new THREE.Vector3(x,y,z).normalize().multiplyScalar(radius)).project(h.camera);
        assert.ok((point.x+1)*600>=350&&point.x<=1&&Math.abs(point.y)<=1&&point.z<=1,'expanding speech cannot push settled workers out of view');
      }
    }
  }
});

test('each worker owns plucks, materials and energy while sharing immutable positions',()=>{
  const h=harness();h.api.begin('helper','one',0,{id:'a'});h.step(2);
  h.api.begin('helper','two',0,{id:'b'});h.uniforms.uPulse.value=1;h.uniforms.uNucleusPulse.value=1;h.step(2);
  const [a,b]=h.api.helpers;
  assert.equal(a.geometry.attributes.position,h.geometry.attributes.position);
  assert.notEqual(a.geometry.attributes.aPluckedAt,b.geometry.attributes.aPluckedAt);
  assert.notEqual(a.glyphs.material,b.glyphs.material);assert.notEqual(a.uniforms.uColor,b.uniforms.uColor);
  assert.equal(a.uniforms.uPulse.value,0);assert.equal(b.uniforms.uPulse.value,1);assert.equal(h.uniforms.uPulse.value,0);
  h.api.depthPass(false);assert.equal(a.nucleus.visible,false);assert.equal(a.orbits.visible,false);assert.equal(b.nucleus.visible,true);
  h.api.end();h.step(.1);h.api.depthPass(false);assert.equal(b.nucleus.visible,false);
});

test('burst arrivals serialize formation, remain separated, and dispose owned resources only on reset',()=>{
  const h=harness();for(let i=0;i<12;i++)h.api.begin('helper',i,0,{id:`worker-${i}`});
  for(let frame=0;frame<1400;frame++){
    h.step(.01);const visible=h.api.helpers.filter(worker=>worker.root.visible);
    for(let i=0;i<visible.length;i++)for(let j=0;j<i;j++)assert.ok(visible[i].root.position.distanceTo(visible[j].root.position)>=renderedRadius(h,visible[i])+renderedRadius(h,visible[j])-1e-8);
  }
  assert.ok(h.api.helpers.every(worker=>worker.root.visible&&worker.state.progress===1));
  let disposed=0,reset=0;for(const worker of h.api.helpers)worker.geometry.addEventListener('dispose',()=>{
    assert.deepEqual(Object.keys(worker.geometry.attributes),['aPluckedAt']);disposed++;
  });
  h.api.onReset(()=>reset++);h.api.reset();assert.equal(disposed,12);assert.equal(reset,1);
  assert.equal(h.api.helpers.length,0);assert.equal(h.api.helper,null);assert.equal(h.scene.children.includes(h.api.main.root),true);
  assert.equal(h.api.main.geometry.attributes.position.count,3);assert.equal(h.camera.far,40);
});

test('reduced motion stays detached during speech and idle-motion pause does not pause recall',()=>{
  const reduced=harness(true);reduced.api.begin('helper','clip',0,{id:'a'});reduced.step(.1);
  const p=reduced.api.helper.root.position.clone();reduced.step(3600);assert.deepEqual(reduced.api.helper.root.position,p);
  reduced.api.end();reduced.step(60);assert.equal(reduced.api.helper.root.visible,false);
  const h=harness();h.api.begin('helper','clip',0,{id:'a'});h.step(2);h.controls.motion.checked=false;
  const paused=h.api.helper.root.position.clone();h.step(3600);assert.deepEqual(h.api.helper.root.position,paused);
  h.api.end();h.step(59.9);assert.equal(h.api.helper.root.visible,true);h.step(1.2);assert.equal(h.api.helper.root.visible,false);
});

test('two workers have independent completion deadlines and speaking ownership cannot expire',()=>{
  const h=harness();h.api.begin('helper','a1',0,{id:'a'});h.step(2);const a=h.api.active;h.api.end();h.step(10);
  h.api.begin('helper','b1',0,{id:'b'});h.step(2);const b=h.api.active;h.api.end();h.step(48);
  assert.equal(a.state.recalling,true);assert.equal(b.state.recalling,false);assert.equal(b.root.visible,true);
  h.step(1.1);assert.equal(a.root.visible,false);assert.equal(b.root.visible,true);h.step(10.9);assert.equal(b.state.recalling,true);
  h.api.begin('helper','b2',0,{id:'b'});h.step(120);assert.equal(b.root.visible,true);assert.equal(b.state.role,'helper');assert.equal(h.api.helpers.length,2);
});

test('simultaneous idle returns share the division corridor and a renewed return safely reverses it',()=>{
  const h=harness();for(let i=0;i<3;i++)h.api.begin('helper',i,0,{id:'w'+i});h.step(4);h.api.end();h.step(60);
  assert.equal(h.api.helpers.filter(item=>item.state.recalling).length,1);
  h.step(.4);const first=h.api.helpers.find(item=>item.state.recalling);assert.ok(first.state.progress>0&&first.state.progress<1);
  h.api.begin('helper','renewed',0,{id:first.id});h.api.begin('helper','new',0,{id:'new'});
  for(let i=0;i<40;i++) {
    h.step(.1);const forming=h.api.helpers.filter(item=>item.state.progress>0&&item.state.progress<1);
    assert.ok(forming.length<=1,'one body occupies the shared division corridor');
  }
  assert.equal(h.api.helpers.length,4);assert.equal(h.api.helpers.find(item=>item.id==='new').root.visible,true);
  const worker=first,index=first.index,geometry=first.geometry,palette=first.state.palette;
  h.api.end();h.step(120);for(let i=0;i<100;i++)h.step(.1);
  assert.ok(h.api.helpers.every(item=>!item.root.visible));
  h.api.begin('helper','again',0,{id:worker.id});h.step(2);
  assert.equal(h.api.active,worker);assert.equal(worker.index,index);assert.equal(worker.geometry,geometry);assert.equal(worker.state.palette,palette);
  assert.equal(h.api.helpers.length,4);
});

test('recall retains reusable resources until reset, and reset clears pending recalls without reviving old roots',()=>{
  const h=harness();h.api.begin('helper','a',0,{id:'a'});h.step(2);const helper=h.api.active;
  let disposed=0;helper.geometry.addEventListener('dispose',()=>disposed++);h.api.end();h.step(61.1);
  assert.equal(helper.root.visible,false);assert.equal(disposed,0);h.step(1000);assert.equal(helper.root.visible,false);
  h.api.reset();assert.equal(disposed,1);assert.equal(helper.state.idleUntil,null);assert.equal(helper.root.visible,false);
  h.step(120);assert.equal(helper.root.visible,false);assert.equal(h.api.helpers.length,0);
  h.api.begin('helper','fresh',0,{id:'a'});h.step(2);assert.notEqual(h.api.active,helper);assert.equal(h.api.helpers.length,1);
  assert.equal(h.api.main.geometry.attributes.position.count,3);
});

test('expired queued births stay hidden and cannot leave a stale reservation delaying a renewed worker',()=>{
  const h=harness();for(let i=0;i<80;i++)h.api.begin('helper',i,0,{id:'queued-'+i});
  for(let i=0;i<900;i++)h.step(.01);h.api.end();
  for(let i=0;i<509;i++)h.step(.1);
  const unborn=h.api.helpers.filter(item=>item.state.idleUntil<=60000&&item.state.progress===0).slice(1);assert.ok(unborn.length>0);
  h.step(.11);assert.ok(unborn.every(item=>!item.root.visible&&!item.state.present),'expired queued bodies never emerge');
  for(let i=0;i<30;i++)h.step(.1);
  const worker=h.api.helpers[0],geometry=worker.geometry;assert.equal(worker.root.visible,false);
  h.api.begin('helper','renewed',0,{id:'queued-0'});for(let i=0;i<30;i++)h.step(.1);
  assert.equal(h.api.active,worker);assert.equal(worker.root.visible,true);assert.equal(worker.geometry,geometry);assert.equal(h.api.helpers.length,80);
  assert.ok(unborn.every(item=>!item.root.visible));
});

test('deformation bounds contain sampled approved surface and needle geometry at control extremes',()=>{
  const count=80,attributes={},values={aAxis:[],aEdgeA:[],aEdgeB:[],aWeights:[],aCell:[]};
  for(let i=0;i<count;i++) {
    const axis=new THREE.Vector3(Math.sin(i*7.3),Math.cos(i*3.1),Math.sin(i*.7)+.1).normalize();
    for(const key of ['aAxis','aEdgeA','aEdgeB'])values[key].push(...axis.clone().applyAxisAngle(new THREE.Vector3(0,1,0),key==='aAxis'?0:key==='aEdgeA'?.25:-.25).toArray());
    values.aWeights.push(1,0,0);values.aCell.push(i);
  }
  for(const key of Object.keys(values))attributes[key]=new THREE.Float32BufferAttribute(values[key],key==='aCell'?1:3);
  for(const controls of [{morph:1,response:1,spikes:1,size:1},{morph:1.4,response:1.8,spikes:1.6,size:1.5},{morph:.3,response:0,spikes:0,size:.65}]) {
    const uniforms={};for(const [key,value] of Object.entries({uMorph:controls.morph,uPulse:controls.response,uFlow:controls.response,uSpark:controls.response,uSpikes:controls.spikes,uSpikeEnergy:controls.response,uTime:0}))uniforms[key]={value};
    const sample=new Function('THREE','clamp',`${read('surface-sampler.js')};return createSurfaceSampler;`)(THREE,(x,a,b)=>Math.max(a,Math.min(b,x)))({attributes},uniforms);
    for(const time of [0,1,13,51]) {
      uniforms.uTime.value=time;
      for(let i=0;i<count;i++)for(const weights of [new THREE.Vector3(1,0,0),new THREE.Vector3(0,1,0),new THREE.Vector3(0,0,1),new THREE.Vector3(.2,.3,.5)])assert.ok(sample(i,weights).length()<=bound(controls)+1e-6);
    }
    uniforms.uBodyLimit={value:1.65};
    uniforms.uBend={value:new THREE.Vector3(.36,-.31,.26)};
    uniforms.uMorph.value*=1.6;
    for(let i=0;i<count;i++)assert.ok(sample(i).length()<=1.650001);
  }
});
