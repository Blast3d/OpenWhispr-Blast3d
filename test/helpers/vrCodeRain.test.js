const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const THREE=require('../../src/public/readback-visualizer/three.min.js');
const source=fs.readFileSync(path.join(__dirname,'../../examples/readback-avatar/vr-code-rain.js'),'utf8');
const create=new Function(`${source};return createVisualizerCodeRain;`)();
const liquid=fs.readFileSync(path.join(__dirname,'../../examples/readback-avatar/liquid.js'),'utf8');
const FRAG=liquid.match(/ {2}const FRAG = `([\s\S]*?)`;/)[1];

function harness(reduced=false) {
  const atlas=new THREE.Texture(),otherAtlas=new THREE.Texture();
  const main={uAtlas:{value:atlas},uColor:{value:new THREE.Color('#42ed98')},uHighlight:{value:new THREE.Color('#c6ffe0')},
    uPulse:{value:.3},uFlow:{value:.1},uSpark:{value:0},uSpikeEnergy:{value:.25},uNucleusPulse:{value:.2},
    uViewH:{value:1100},uPixelRatio:{value:2},uTime:{value:17},uCaptionClock:{value:35}};
  const helper={...main,uAtlas:{value:otherAtlas},uColor:{value:new THREE.Color('#ab78ff')},
    uHighlight:{value:new THREE.Color('#eadcff')},uPulse:{value:.8},uNucleusPulse:{value:1.2}};
  const speakers={active:{uniforms:main}};
  const rain=create({THREE,uniforms:main,FRAG,speakerVisuals:speakers,reduced});
  const points=rain.root.children[0];
  return {rain,points,geometry:points.geometry,material:points.material,main,helper,speakers,atlas,otherAtlas};
}

test('code rain surrounds the viewer with a bounded Three r128 annulus and overhead glyphs',()=>{
  const h=harness();assert.equal(THREE.REVISION,'128');assert.equal(h.points.isPoints,true);
  assert.equal(h.rain.root.children.length,1);assert.equal(h.geometry.attributes.position.count,8192);
  assert.equal(h.material.depthTest,true);assert.equal(h.material.depthWrite,false);
  assert.equal(h.material.transparent,true);assert.equal(h.material.blending,THREE.AdditiveBlending);
  assert.equal(h.rain.enabled,true);assert.equal(h.rain.density,.65);assert.equal(h.geometry.drawRange.count,5312);
  assert.ok(h.geometry.boundingBox instanceof THREE.Box3);assert.ok(h.geometry.boundingSphere instanceof THREE.Sphere);
  const p=new THREE.Vector3(),quadrants=new Set(),radialBands=[0,0,0,0];let highest=-Infinity;
  for(let i=0;i<8192;i++) {
    p.fromBufferAttribute(h.geometry.attributes.position,i);
    assert.ok(h.geometry.boundingBox.containsPoint(p));assert.ok(h.geometry.boundingSphere.containsPoint(p));
    assert.ok(Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z));
    const radius=Math.hypot(p.x,p.z);assert.ok(radius>=3-1e-6&&radius<=12+1e-6);
    assert.ok(p.y>=-2&&p.y<=11);highest=Math.max(highest,p.y);
    quadrants.add(`${Math.sign(p.x)},${Math.sign(p.z)}`);
    if(i%32===0)radialBands[Math.min(3,Math.floor((radius*radius-9)/135*4))]++;
  }
  assert.equal(quadrants.size,4);assert.ok(highest>8);
  for(const population of radialBands)assert.ok(population>=30&&population<=95,'columns should occupy every equal-area radial band');
});

test('partial density keeps deterministic coverage in every direction and both rain colors',()=>{
  const h=harness(),other=harness(),positions=h.geometry.attributes.position;
  assert.deepEqual(positions.array,other.geometry.attributes.position.array);
  for(const density of [.0625,.25,.65,1]) {
    h.rain.setDensity(density);
    const sectors=new Set(),tints=new Set();
    for(let i=0;i<h.geometry.drawRange.count;i+=32) {
      const angle=(Math.atan2(positions.getZ(i),positions.getX(i))+Math.PI*2)%(Math.PI*2);
      sectors.add(Math.floor(angle/(Math.PI/4)));tints.add(h.geometry.attributes.aTint.getX(i));
    }
    assert.equal(sectors.size,8,`density ${density} should surround rather than fill a front-only wedge`);
    assert.deepEqual(tints,new Set([0,1]));
  }
});

test('rain uses the glyph atlas for sharp green/red letters with a local halo and camera-distance clearance',()=>{
  const h=harness(),values=h.material.uniforms;
  assert.ok(values.uColor.value.equals(new THREE.Color('#00ff66')));
  assert.ok(values.uRed.value.equals(new THREE.Color('#ff2035')));
  assert.notEqual(h.material.fragmentShader,FRAG);
  assert.match(h.material.fragmentShader,/texture2D\(uAtlas,uv\)\.a/);
  assert.match(h.material.fragmentShader,/mod\(c,16\.\)/);assert.match(h.material.fragmentShader,/floor\(c\/16\.\)/);
  assert.match(h.material.fragmentShader,/float core=glyph\(p\)/);
  assert.match(h.material.fragmentShader,/float halo=/);
  assert.match(h.material.fragmentShader,/mix\(uColor,uRed,vTint\)/);
  assert.match(h.material.vertexShader,/nearFade=smoothstep\(1\.,2\.,length\(mv\.xyz\)\)/);
  assert.match(h.material.vertexShader,/3\.,52\./);
});

test('rain follows the active atlas and energy while retaining green/red colors and leaving core state untouched',()=>{
  const h=harness(),values=h.material.uniforms;
  assert.equal(values.uAtlas.value,h.atlas);assert.notEqual(values.uAtlas,h.main.uAtlas);
  assert.notEqual(values.uColor,h.main.uColor);assert.notEqual(values.uColor.value,h.main.uColor.value);
  const green=values.uColor.value.clone(),red=values.uRed.value.clone();assert.equal(values.uEnergy.value,.3);
  h.speakers.active={uniforms:h.helper};h.rain.update(.05);
  assert.equal(values.uAtlas.value,h.otherAtlas);assert.ok(values.uColor.value.equals(green));
  assert.ok(values.uRed.value.equals(red));assert.equal(values.uEnergy.value,1.2);
  assert.equal(h.main.uTime.value,17);assert.equal(h.main.uCaptionClock.value,35);assert.equal(h.main.uPulse.value,.3);
  assert.equal(h.helper.uPulse.value,.8);assert.equal(h.helper.uNucleusPulse.value,1.2);
  h.helper.uColor.value.set('#ffb34d');h.helper.uPulse.value=9;h.rain.update(.05);
  assert.ok(values.uColor.value.equals(green));assert.ok(values.uRed.value.equals(red));assert.equal(values.uEnergy.value,2);
  h.speakers.active={uniforms:h.main};h.rain.update(0);assert.equal(values.uAtlas.value,h.atlas);
  assert.equal(values.uViewH.value,1100);assert.equal(values.uPixelRatio.value,2);
});

test('density and repeated updates reuse every buffer, geometry, material and uniform record',()=>{
  const h=harness(),attributes=Object.entries(h.geometry.attributes),records=Object.entries(h.material.uniforms);
  const arrays=attributes.map(([,attribute])=>attribute.array);
  h.rain.setDensity(-2);assert.equal(h.rain.density,0);assert.equal(h.geometry.drawRange.count,0);assert.equal(h.rain.root.visible,false);
  h.rain.setDensity(4);assert.equal(h.rain.density,1);assert.equal(h.geometry.drawRange.count,8192);
  h.rain.setDensity(.25);assert.equal(h.geometry.drawRange.count,2048);
  h.rain.setDensity(NaN);assert.equal(h.rain.density,.25);
  for(let i=0;i<10000;i++)h.rain.update(1/90,{motion:true});
  assert.equal(h.rain.root.children[0],h.points);assert.equal(h.points.geometry,h.geometry);assert.equal(h.points.material,h.material);
  for(let i=0;i<attributes.length;i++){const [key,attribute]=attributes[i];assert.equal(h.geometry.attributes[key],attribute);assert.equal(attribute.array,arrays[i]);}
  for(const [key,record] of records)assert.equal(h.material.uniforms[key],record);
});

test('enabling, motion pause, invalid deltas and reduced motion have explicit non-timer semantics',()=>{
  const h=harness(),values=h.material.uniforms;
  h.rain.update(.05);assert.equal(values.uTime.value,.05);
  h.rain.update(.08,{motion:false});assert.equal(values.uTime.value,.05);
  h.rain.setEnabled(false);assert.equal(h.rain.enabled,false);assert.equal(h.rain.root.visible,false);
  h.rain.update(60);assert.equal(values.uTime.value,.05);
  h.rain.setEnabled(true);assert.equal(h.rain.root.visible,true);
  h.rain.update(-1);h.rain.update(NaN);h.rain.update(Infinity);assert.equal(values.uTime.value,.05);
  h.rain.update(30);assert.ok(Math.abs(values.uTime.value-.15)<1e-12);
  const reduced=harness(true);assert.equal(reduced.rain.enabled,false);assert.equal(reduced.rain.root.visible,false);
  reduced.rain.setEnabled(true);reduced.rain.update(1);assert.equal(reduced.rain.root.visible,true);assert.equal(reduced.material.uniforms.uTime.value,0);
  assert.equal(reduced.material.uniforms.uEnergy.value,0);
  reduced.main.uPulse.value=2;reduced.rain.update(.05);assert.equal(reduced.material.uniforms.uEnergy.value,0);
});

test('dispose releases only owned resources once, never the borrowed atlas or core colors',()=>{
  const h=harness();let geometry=0,material=0,atlas=0;
  h.geometry.addEventListener('dispose',()=>geometry++);h.material.addEventListener('dispose',()=>material++);
  h.atlas.addEventListener('dispose',()=>atlas++);h.otherAtlas.addEventListener('dispose',()=>atlas++);
  h.rain.dispose();h.rain.dispose();h.rain.update(.05);h.rain.setEnabled(true);h.rain.setDensity(1);
  assert.equal(geometry,1);assert.equal(material,1);assert.equal(atlas,0);
  assert.equal(h.rain.enabled,false);assert.equal(h.rain.root.visible,false);assert.equal(h.rain.density,.65);
  assert.ok(h.main.uColor.value.equals(new THREE.Color('#42ed98')));
});
