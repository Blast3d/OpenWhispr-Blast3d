const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const THREE=require('../../src/public/readback-visualizer/three.min.js');
const source=fs.readFileSync(path.join(__dirname,'../../examples/readback-avatar/vr-panel-grab.js'),'utf8');
const create=new Function(`${source};return createVisualizerPanelGrab;`)();
const close=(actual,expected,epsilon=1e-8)=>assert.ok(actual.distanceTo(expected)<epsilon,`${actual.toArray()} != ${expected.toArray()}`);
const rotationClose=(actual,expected)=>assert.ok(1-Math.abs(actual.dot(expected))<1e-8);
const pose=(x=0,y=0,z=0,angle=0)=>({position:new THREE.Vector3(x,y,z),quaternion:new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),angle)});
function harness(options={}) {
  const scene=new THREE.Scene(),parent=new THREE.Group(),mesh=new THREE.Group();scene.add(parent);parent.add(mesh);
  mesh.position.set(0,1,-2);const surface={id:'codex',card:{mesh}},left={},right={},grab=create({THREE,...options});
  const poses=new Map([[left,pose(-.5,1,0)],[right,pose(.5,1,0)]]);
  return {scene,parent,mesh,surface,left,right,grab,poses,worldPosition:()=>mesh.getWorldPosition(new THREE.Vector3()),worldQuaternion:()=>mesh.getWorldQuaternion(new THREE.Quaternion())};
}

test('one grip preserves the initial offset, then moves and rotates the panel with the hand',()=>{
  const h=harness(),start=h.worldPosition(),hand=h.poses.get(h.left);
  assert.equal(THREE.REVISION,'128');assert.equal(h.grab.begin(h.left,h.surface,hand),true);
  assert.equal(h.grab.activePanel,h.surface);assert.equal(h.grab.count,1);assert.equal(h.grab.update(h.poses),true);close(h.worldPosition(),start);
  const next=pose(.5,2,0,Math.PI/2);h.poses.set(h.left,next);h.grab.update(h.poses);
  const expected=start.clone().sub(hand.position).applyQuaternion(next.quaternion).add(next.position);
  close(h.worldPosition(),expected);rotationClose(h.worldQuaternion(),next.quaternion);close(h.mesh.scale,new THREE.Vector3(1,1,1));
});

test('world grip motion is converted through a translated, rotated and uniformly scaled parent',()=>{
  const h=harness();h.parent.position.set(2,3,-5);h.parent.rotation.y=.8;h.parent.scale.setScalar(1.7);h.mesh.rotation.x=.3;
  const start=h.worldPosition(),orientation=h.worldQuaternion(),hand=h.poses.get(h.left);
  h.grab.begin(h.left,h.surface,hand);h.poses.set(h.left,pose(.4,1.3,.5,.6));h.grab.update(h.poses);
  const current=h.poses.get(h.left),expected=start.clone().sub(hand.position).applyQuaternion(current.quaternion).add(current.position);
  close(h.worldPosition(),expected);rotationClose(h.worldQuaternion(),current.quaternion.clone().multiply(orientation));close(h.mesh.scale,new THREE.Vector3(1,1,1));
});

test('second grip begins resizing without a jump, then follows separation and midpoint movement',()=>{
  const h=harness();h.grab.begin(h.left,h.surface,h.poses.get(h.left));const before=h.mesh.matrixWorld.clone();
  h.grab.begin(h.right,h.surface,h.poses.get(h.right));h.grab.update(h.poses);
  assert.equal(h.grab.count,2);assert.ok(h.mesh.matrixWorld.elements.every((value,i)=>Math.abs(value-before.elements[i])<1e-9));
  h.poses.set(h.left,pose(0,2,0));h.poses.set(h.right,pose(2,2,0));h.grab.update(h.poses);
  close(h.mesh.scale,new THREE.Vector3(2,2,2));close(h.worldPosition(),new THREE.Vector3(1,2,-4));
  rotationClose(h.worldQuaternion(),new THREE.Quaternion());
});

test('releasing either controller rebases the remaining hand without a jump',()=>{
  for(const releaseLeft of [true,false]) {
    const h=harness();h.grab.begin(h.left,h.surface,h.poses.get(h.left));h.grab.begin(h.right,h.surface,h.poses.get(h.right));
    h.poses.set(h.left,pose(-1,2,0));h.poses.set(h.right,pose(1,2,0));h.grab.update(h.poses);
    const before=h.worldPosition(),scale=h.mesh.scale.clone(),remaining=releaseLeft?h.right:h.left;
    assert.equal(h.grab.end(releaseLeft?h.left:h.right),true);assert.equal(h.grab.count,1);h.grab.update(h.poses);
    close(h.worldPosition(),before);close(h.mesh.scale,scale);assert.equal(h.grab.isActive(remaining),true);
    const next=h.poses.get(remaining).position.clone().add(new THREE.Vector3(.2,.1,.3));h.poses.set(remaining,pose(next.x,next.y,next.z));h.grab.update(h.poses);
    close(h.worldPosition(),before.clone().add(new THREE.Vector3(.2,.1,.3)));close(h.mesh.scale,scale);
  }
});

test('scale bounds remain relative to authored panel size across repeated resize gestures',()=>{
  const h=harness({minScale:.5,maxScale:2});h.mesh.scale.set(1.5,2,.75);
  h.grab.begin(h.left,h.surface,h.poses.get(h.left));h.grab.begin(h.right,h.surface,h.poses.get(h.right));
  h.poses.set(h.left,pose(-20,1,0));h.poses.set(h.right,pose(20,1,0));h.grab.update(h.poses);close(h.mesh.scale,new THREE.Vector3(3,4,1.5));
  h.grab.cancelAll();h.grab.begin(h.left,h.surface,h.poses.get(h.left));h.grab.begin(h.right,h.surface,h.poses.get(h.right));
  h.poses.set(h.left,pose(-.01,1,0));h.poses.set(h.right,pose(.01,1,0));h.grab.update(h.poses);close(h.mesh.scale,new THREE.Vector3(.75,1,.375));
});

test('coincident start grips are rejected, while hands meeting during resize safely clamp',()=>{
  const h=harness({minScale:.5});h.poses.set(h.right,pose(-.5,1,0));
  h.grab.begin(h.left,h.surface,h.poses.get(h.left));assert.equal(h.grab.begin(h.right,h.surface,h.poses.get(h.right)),false);assert.equal(h.grab.count,1);
  h.poses.set(h.right,pose(.5,1,0));assert.equal(h.grab.begin(h.right,h.surface,h.poses.get(h.right)),true);
  h.poses.set(h.left,pose());h.poses.set(h.right,pose());assert.equal(h.grab.update(h.poses),true);close(h.mesh.scale,new THREE.Vector3(.5,.5,.5));
});

test('a second grip must pick the same visible panel and duplicate squeeze events do not rebase',()=>{
  const h=harness(),other={card:{mesh:new THREE.Group()}};h.parent.add(other.card.mesh);
  assert.equal(h.grab.begin(h.left,h.surface,h.poses.get(h.left)),true);
  assert.equal(h.grab.begin(h.left,h.surface,h.poses.get(h.left)),false);assert.equal(h.grab.begin(h.right,other,h.poses.get(h.right)),false);
  assert.equal(h.grab.count,1);assert.equal(h.grab.end({}),false);assert.equal(h.grab.activePanel,h.surface);
});

test('invalid or missing tracked poses cancel immediately and preserve the last valid transform',()=>{
  for(const bad of [null,{position:{x:NaN,y:0,z:0},quaternion:new THREE.Quaternion()},pose(0,0,0)]) {
    const h=harness();if(bad?.position?.isVector3)bad.quaternion.set(0,0,0,0);
    assert.equal(h.grab.begin(h.left,h.surface,bad),false);h.grab.begin(h.left,h.surface,h.poses.get(h.left));
    h.poses.set(h.left,pose(1,2,3));h.grab.update(h.poses);const before=h.mesh.matrix.clone();
    h.poses.set(h.left,bad);assert.equal(h.grab.update(h.poses),false);assert.equal(h.grab.count,0);assert.deepEqual(h.mesh.matrix.elements,before.elements);
  }
  const h=harness();h.grab.begin(h.left,h.surface,h.poses.get(h.left));h.grab.begin(h.right,h.surface,h.poses.get(h.right));
  h.poses.delete(h.right);assert.equal(h.grab.update(h.poses),false);assert.equal(h.grab.isActive(),false);
});

test('hidden panels, hidden ancestors, and reparenting end manipulation without stale motion',()=>{
  for(const change of [h=>{h.mesh.visible=false;},h=>{h.parent.visible=false;},h=>{h.scene.add(h.mesh);}]) {
    const h=harness();h.grab.begin(h.left,h.surface,h.poses.get(h.left));const before=h.mesh.position.clone();change(h);
    h.poses.set(h.left,pose(9,9,9));assert.equal(h.grab.update(h.poses),false);close(h.mesh.position,before);assert.equal(h.grab.activePanel,null);
  }
});

test('nonuniform, sheared, reflected or singular parents are rejected instead of distorting the panel',()=>{
  for(const configure of [parent=>parent.scale.set(2,1,1),parent=>parent.scale.set(0,0,0),parent=>parent.scale.set(-1,1,1),parent=>{
    parent.matrixAutoUpdate=false;parent.matrix.set(1,.2,0,0,0,1,0,0,0,0,1,0,0,0,0,1);
  }]) {
    const h=harness();configure(h.parent);assert.equal(h.grab.begin(h.left,h.surface,h.poses.get(h.left)),false);assert.equal(h.grab.count,0);
  }
  const h=harness();h.grab.begin(h.left,h.surface,h.poses.get(h.left));h.parent.scale.set(2,1,1);
  assert.equal(h.grab.update(h.poses),false);assert.equal(h.grab.isActive(),false);
});

test('cancel and final release preserve the last pose, and input objects remain unmodified',()=>{
  const h=harness(),original=h.poses.get(h.left),position=original.position.clone(),quaternion=original.quaternion.clone();
  h.grab.begin(h.left,h.surface,original);h.grab.update(h.poses);close(original.position,position);assert.deepEqual(original.quaternion.toArray(),quaternion.toArray());
  const before=h.mesh.matrix.clone();assert.equal(h.grab.cancelAll(),true);assert.equal(h.grab.cancelAll(),false);assert.equal(h.grab.update(h.poses),false);
  assert.deepEqual(h.mesh.matrix.elements,before.elements);h.grab.begin(h.left,h.surface,original);assert.equal(h.grab.end(h.left),true);assert.equal(h.grab.count,0);
  assert.throws(()=>create({THREE,minScale:0}),RangeError);assert.throws(()=>create({THREE,minScale:2,maxScale:1}),RangeError);
});
