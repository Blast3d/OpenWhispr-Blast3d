const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const THREE=require('../../src/public/readback-visualizer/three.min.js');
const source=fs.readFileSync(path.join(__dirname,'../../examples/readback-avatar/vr-glyph-flights.js'),'utf8');
const create=new Function(`${source};return createVisualizerGlyphFlights;`)();
const near=(actual,expected)=>assert.ok(actual.distanceTo(expected)<1e-6,`${actual.toArray()} != ${expected.toArray()}`);

function fixture(options={}) {
  const atlas=new THREE.Texture(),uniforms={uAtlas:{value:atlas},uViewH:{value:1600},uPixelRatio:{value:1}};
  const flights=create({THREE,uniforms,...options}),points=flights.root.children[0];
  const from=new THREE.Vector3(0,1,-2),to=new THREE.Vector3(1,1,-3);
  const position=index=>new THREE.Vector3().fromBufferAttribute(points.geometry.attributes.position,index);
  const world=index=>flights.root.localToWorld(position(index));
  return {flights,points,geometry:points.geometry,material:points.material,atlas,uniforms,from,to,position,world,
    emit:overrides=>flights.emit({text:'A',from,to,...overrides})};
}

test('VR letters use one fixed shared-atlas pool and skip bursts when the pool is full',()=>{
  const h=fixture({capacity:4});h.flights.update(0);
  assert.equal(THREE.REVISION,'128');assert.equal(h.points.isPoints,true);assert.equal(h.flights.root.children.length,1);
  assert.equal(h.emit({text:'ABCD',duration:.5,stagger:0}),4);assert.equal(h.emit(),0);
  assert.equal(h.flights.activeCount,4);assert.equal(h.geometry.attributes.position.count,4);
  assert.equal(h.material.uniforms.uAtlas.value,h.atlas);assert.equal(h.material.depthTest,false);
  assert.equal(h.material.depthWrite,false);assert.equal(h.material.blending,THREE.AdditiveBlending);
  assert.equal(h.points.frustumCulled,false);assert.equal(h.points.renderOrder,26);
  h.flights.update(.5);assert.equal(h.flights.activeCount,0);assert.equal(h.flights.root.visible,false);
  assert.equal(h.emit({text:'EFGH',stagger:0}),4);h.flights.update(.6);assert.equal(h.flights.root.visible,true);
});

test('repeated bursts and updates reuse all geometry, materials, attributes and uniform records',()=>{
  const h=fixture({capacity:8}),geometry=h.geometry,material=h.material;
  const attributes=Object.entries(geometry.attributes),records=Object.entries(material.uniforms);
  for(let cycle=0;cycle<200;cycle++) {
    const now=cycle*2;h.flights.update(now);assert.equal(h.emit({text:'ABCDE',duration:.5}),5);
    for(let frame=0;frame<20;frame++)h.flights.update(now+frame/20);
  }
  assert.equal(h.points.geometry,geometry);assert.equal(h.points.material,material);
  for(const [name,attribute] of attributes){assert.equal(geometry.attributes[name],attribute);assert.equal(attribute.count,8);}
  for(const [name,record] of records)assert.equal(material.uniforms[name],record);
  assert.equal(h.flights.root.children.length,1);
});

test('world endpoints stay correct under translated, rotated and scaled ancestors',()=>{
  const h=fixture(),parent=new THREE.Group();parent.position.set(7,2,-4);parent.rotation.y=.7;parent.scale.setScalar(2);
  parent.add(h.flights.root);h.flights.root.position.set(.5,-.5,1);h.flights.update(0);
  h.emit({duration:1,stagger:0});h.flights.update(.5);const before=h.world(0);
  assert.ok(before.distanceTo(h.from)>.1);assert.ok(before.distanceTo(h.to)>.1);
  const translation=new THREE.Vector3(-2,3,4);h.from.add(translation);h.to.add(translation);
  parent.position.set(-5,1,8);parent.rotation.y=-.4;parent.scale.setScalar(.65);
  h.flights.update(.5);near(h.world(0),before.add(translation));
});

test('moving source and target callbacks receive original character slots and caller-owned output vectors',()=>{
  const h=fixture(),calls=[];let offset=0;
  const from=(index,char,count,out)=>{calls.push([index,char,count]);return out.set(offset,1,-2);};
  const to=(index,_char,_count,out)=>{out.set(offset+index,2,-3);};
  h.flights.update(10);assert.equal(h.emit({text:'A B',from,to,duration:1,stagger:0}),2);
  h.flights.update(10.5);const first=h.position(0),second=h.position(1);
  assert.ok(second.x>first.x);assert.ok(calls.some(call=>call[0]===2&&call[1]==='B'&&call[2]===3));
  offset=3;h.flights.update(10.5);near(h.position(0),first.add(new THREE.Vector3(3,0,0)));
});

test('subtitle cancellation leaves activity letters intact and sequence baselines reject replayed events',()=>{
  const h=fixture();h.flights.update(0);
  assert.equal(h.emit({stream:'subtitle',sequence:4}),1);assert.equal(h.emit({stream:'subtitle',sequence:4}),0);
  assert.equal(h.emit({stream:'subtitle',sequence:3}),0);assert.equal(h.emit({stream:'codex',sequence:1}),1);
  assert.equal(h.emit({stream:'claude',sequence:1}),1);h.flights.clear('subtitle');assert.equal(h.flights.activeCount,2);
  assert.equal(h.emit({stream:'subtitle',sequence:0}),1);h.flights.clear('unknown');assert.equal(h.flights.activeCount,3);
  h.flights.clear();assert.equal(h.flights.activeCount,0);
});

test('invalid or disappearing endpoints and singular parent transforms cancel without moving letters to invalid positions',()=>{
  const h=fixture();h.flights.update(0);
  for(const from of [null,{},new THREE.Vector3(NaN,1,2),()=>{throw Error('gone');},()=>undefined])assert.equal(h.emit({from}),0);
  let visible=true;const to=(_index,_char,_count,out)=>visible?out.copy(h.to):null;
  assert.equal(h.emit({to,duration:1}),1);h.flights.update(.25);visible=false;h.flights.update(.3);
  assert.equal(h.flights.activeCount,0);assert.equal(h.flights.root.visible,false);
  assert.equal(h.emit({duration:1}),1);h.flights.root.scale.set(0,1,1);h.flights.update(.4);
  assert.equal(h.flights.activeCount,0);
  assert.ok(Array.from(h.geometry.attributes.position.array).every(Number.isFinite));
});

test('existing caller time owns starts, expiry and rewind; old events never resurrect',()=>{
  const h=fixture();h.flights.update(5);
  assert.equal(h.emit({at:1,duration:.5}),0);assert.equal(h.emit({at:6,duration:.5,sequence:2}),1);
  h.flights.update(5.5);assert.equal(h.geometry.attributes.aAlpha.getX(0),0);
  h.flights.update(6);near(h.position(0),h.from);assert.ok(h.geometry.attributes.aAlpha.getX(0)>0);
  h.flights.update(6.5);assert.equal(h.flights.activeCount,0);
  h.emit({duration:1,sequence:3});h.flights.update(1);assert.equal(h.flights.activeCount,0);
  assert.equal(h.emit({sequence:0}),1);
  const before=h.position(1);h.flights.update(NaN);h.flights.update(Infinity);near(h.position(1),before);
});

test('motion pause freezes letters and refuses new bursts, then resumes without a position jump',()=>{
  const h=fixture();h.flights.update(0);h.emit({duration:1});h.flights.update(.25);const before=h.position(0);
  h.flights.update(.5,{motion:false});near(h.position(0),before);assert.equal(h.emit(),0);
  h.from.set(20,20,20);h.flights.update(.75,{motion:false});near(h.position(0),before);h.from.set(0,1,-2);
  h.flights.update(1,{motion:true});near(h.position(0),before);
  h.flights.update(1.25);assert.ok(h.position(0).distanceTo(before)>.05);
});

test('inactive and reduced-motion layers keep no pending flights; disabling never replays old activity',()=>{
  const h=fixture();h.flights.update(0);h.emit();h.flights.update(.1,{active:false});assert.equal(h.flights.activeCount,0);
  assert.equal(h.emit(),0);h.flights.update(.2,{active:true});assert.equal(h.emit(),1);
  h.flights.setEnabled(false);assert.equal(h.flights.activeCount,0);assert.equal(h.emit(),0);
  h.flights.setEnabled(true);assert.equal(h.flights.activeCount,0);assert.equal(h.flights.root.visible,false);
  const reduced=fixture({reduced:true});reduced.flights.update(100);assert.equal(reduced.emit(),0);
  assert.equal(reduced.flights.activeCount,0);assert.equal(reduced.flights.root.visible,false);
});

test('character atlas mapping, bounded options and disposal do not mutate or dispose borrowed resources',()=>{
  const h=fixture({capacity:99999});assert.equal(h.flights.capacity,512);h.flights.update(0);
  assert.equal(h.emit({text:'!A~☃ ',color:'#ff3344',duration:99,size:99,stagger:99}),4);
  assert.deepEqual(Array.from(h.geometry.attributes.aChar.array.slice(0,4)),[0,32,93,30]);
  const red=new THREE.Color('#ff3344');near(new THREE.Vector3().fromArray(h.geometry.attributes.aColor.array),new THREE.Vector3(red.r,red.g,red.b));
  assert.equal(h.emit({text:'a'.repeat(4097)}),0);assert.equal(h.emit({stream:'unbounded-stream'}),0);
  assert.equal(h.emit({sequence:-1}),0);assert.equal(h.emit({duration:0}),0);
  let geometry=0,material=0,atlas=0;h.geometry.addEventListener('dispose',()=>geometry++);h.material.addEventListener('dispose',()=>material++);h.atlas.addEventListener('dispose',()=>atlas++);
  h.flights.dispose();h.flights.dispose();h.flights.update(1);h.flights.setEnabled(true);assert.equal(h.emit(),0);
  assert.equal(h.flights.activeCount,0);assert.equal(h.flights.root.visible,false);assert.equal(geometry,1);assert.equal(material,1);assert.equal(atlas,0);
  assert.equal(h.uniforms.uViewH.value,1600);assert.equal(h.uniforms.uPixelRatio.value,1);
});
