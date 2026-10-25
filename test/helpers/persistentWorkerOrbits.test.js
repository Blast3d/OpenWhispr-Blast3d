const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const THREE=require('../../src/public/readback-visualizer/three.min.js');
const read=name=>fs.readFileSync(path.join(__dirname,'../../examples/readback-avatar',name),'utf8');
const orbitSource=read('worker-orbits.js');
const {position,metrics,bound,limits}=new Function(`${orbitSource};return {position:workerOrbitPosition,metrics:workerOrbitMetrics,bound:workerSurfaceRadius,limits:WORKER_ORBIT};`)();
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);

test('settled bands maintain analytic separation across phases, controls and 32 workers',()=>{
  for(const radius of [1.7,3,8,16])for(const time of [0,.1,1,10,71,300,3600,1e6]) {
    const points=Array.from({length:32},(_,i)=>position(i,time,1,radius));
    for(let i=0;i<points.length;i++) {
      assert.ok(Math.hypot(points[i].x,points[i].y,points[i].z)>=radius+limits.helperRadius+.16);
      for(let j=0;j<i;j++)assert.ok(distance(points[i],points[j])>=2*limits.helperRadius+limits.gap-1e-10);
    }
  }
});

test('birth corridors clear every established band and clear the parent after detachment',()=>{
  for(const radius of [1.7,6,16])for(const index of [1,3,4,8,13,31])for(const time of [0,1,33,600]) {
    const settled=Array.from({length:index},(_,i)=>position(i,time,1,radius));
    for(let step=0;step<=200;step++) {
      const progress=step/200,point=position(index,time,progress,radius);
      for(const other of settled)assert.ok(distance(point,other)>=2*limits.helperRadius+limits.gap-1e-10);
      if(progress>=.3)assert.ok(Math.hypot(point.x,point.y,point.z)>=radius+limits.helperRadius+.16);
    }
  }
});

test('paths vary gently by identity and time while reduced motion is stationary',()=>{
  assert.notDeepEqual(position(0,0),position(1,0));assert.notDeepEqual(position(0,0),position(0,30));
  assert.deepEqual(position(0,0,1,1.7,false),position(0,300,1,1.7,false));
  assert.ok(metrics(1.7).band>2*limits.helperRadius);
});

function harness(reduced=false) {
  let now=0;
  const scene=new THREE.Scene(),rig=new THREE.Group(),geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute([1,0,0,0,1,0,0,0,1],3));
  const uniforms=Object.fromEntries(['uPulse','uFlow','uSpark','uSpikeEnergy','uNucleusPulse','uMorph','uSpikes','uSize','uModelScale','uCameraScale'].map(key=>[key,{value:0}]));
  uniforms.uMorph.value=uniforms.uSpikes.value=uniforms.uSize.value=1;
  uniforms.uColor={value:new THREE.Color('#42ed98')};uniforms.uHighlight={value:new THREE.Color('#c6ffe0')};
  const material=()=>new THREE.ShaderMaterial({uniforms});
  const glyphs=new THREE.Points(geometry,material()),glow=new THREE.Points(geometry,material());
  const mask=new THREE.Mesh(geometry,material()),nucleus=new THREE.Mesh(geometry,material()),orbits=new THREE.Group();
  rig.add(glyphs,glow,mask,orbits);scene.add(rig,nucleus);
  const camera=new THREE.PerspectiveCamera(32,1.7,.1,40);camera.position.z=7.5;
  const controls={motion:{checked:true},response:{value:'100'},activityPanel:{hidden:true},claudeActivityPanel:{hidden:true}};
  const api=new Function('THREE','scene','rig','nucleus','geometry','uniforms','glyphs','glow','mask','orbits','palettes','reduced','camera','$','innerWidth','FRAG','performance','restingCameraDistance',
    `${orbitSource}\n${read('speaker-state.js')}\n${read('speaker-visuals.js')}\nreturn speakerVisuals;`)(THREE,scene,rig,nucleus,geometry,uniforms,glyphs,glow,mask,orbits,
    [{color:'#42ed98',highlight:'#c6ffe0'},{color:'#6ab5ff',highlight:'#e5f5ff'},{color:'#ab78ff',highlight:'#eadcff'}],reduced,camera,id=>controls[id],1200,'uniform vec3 uColor,uHighlight; vec3 color=mix(uColor,uHighlight,vHeat);',{now:()=>now},7.5);
  const step=seconds=>{now+=seconds*1000;api.update();};
  return {api,step,scene,uniforms,controls,camera,geometry};
}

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

test('legacy packets share one stable unknown worker across different utterances',()=>{
  const h=harness();for(let i=0;i<50;i++){h.api.begin('helper',i);h.step(.03);h.api.end();}
  assert.equal(h.api.helpers.length,1);assert.equal(h.api.helper.id,'helper:unknown');h.step(10);
  assert.equal(h.api.helper.root.visible,true);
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
    for(let i=0;i<visible.length;i++)for(let j=0;j<i;j++)assert.ok(visible[i].root.position.distanceTo(visible[j].root.position)>=1.65-1e-8);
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
  }
});
