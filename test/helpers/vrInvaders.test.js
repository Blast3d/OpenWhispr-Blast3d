const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const THREE=require('../../src/public/readback-visualizer/three.min.js');
const source=fs.readFileSync(path.join(__dirname,'../../examples/readback-avatar/vr-invaders.js'),'utf8');
const create=new Function(`${source};return createVisualizerInvaders;`)();

function fixture(options={}) {
  const room=new THREE.Group(),changes=[];
  const game=create({THREE,room,onChange:value=>changes.push(value),rng:()=>.5,...options});
  const pose=new THREE.Vector3(0,0,0);
  const aliens=()=>game.root.children.filter(mesh=>mesh.name.startsWith('InvaderAlien'));
  const shots=()=>game.root.children.filter(mesh=>mesh.name.startsWith('InvaderShot'));
  return {game,room,changes,pose,aliens,shots,
    step:(dt=1/60,extra={})=>game.update(dt,{controllerPosition:pose,...extra})};
}

test('the eye-level board starts with 55 pixel aliens and uses the existing blob as its player',()=>{
  const h=fixture();assert.equal(THREE.REVISION,'128');assert.equal(h.game.active,false);
  assert.equal(h.game.root.parent,h.room);assert.equal(h.game.root.visible,false);
  assert.equal(h.aliens().length,55);assert.equal(h.shots().length,64);
  h.game.start();assert.deepEqual(h.game.snapshot.player,{x:0,y:-.95,z:-3.3});
  assert.equal(h.game.snapshot.state,'playing');assert.equal(h.game.snapshot.enemies,55);
  assert.equal(h.game.snapshot.lives,3);assert.equal(h.game.snapshot.level,1);
  assert.ok(!h.game.root.children.some(mesh=>/player/iu.test(mesh.name)));
  assert.ok(h.aliens().every(mesh=>mesh.position.y>=.2&&mesh.position.y<=1.1));
  const out=new THREE.Vector3();assert.equal(h.game.getPlayerPosition(out),out);
  assert.deepEqual(out.toArray(),[0,-.95,-3.3]);h.game.dispose();
});

test('controller displacement moves only X/Y, clamps within the board and uses room-local coordinates',()=>{
  const h=fixture();h.room.position.set(4,3,8);h.room.rotation.y=.7;h.room.scale.setScalar(.6);
  h.game.start();h.pose.set(10,5,100);h.step(0);
  h.pose.set(10.2,5.1,-100);h.step(0);
  assert.ok(Math.abs(h.game.snapshot.player.x-.48)<1e-9);
  assert.ok(Math.abs(h.game.snapshot.player.y+.71)<1e-9);
  assert.equal(h.game.snapshot.player.z,-3.3);
  h.pose.set(100,100,0);h.step(0);const upper=h.game.snapshot.player;
  assert.ok(upper.x<=1.81&&upper.y<=1.16);
  h.pose.set(-100,-100,0);h.step(0);const lower=h.game.snapshot.player;
  assert.ok(lower.x>=-1.81&&lower.y>=-1.16);
  for(let i=0;i<100;i++)h.step(.05,{trigger:true});
  assert.ok(h.game.root.children.every(mesh=>mesh.position.z===-3.3));h.game.dispose();
});

test('player shots sweep upward into aliens, award score and share a five-per-second fire limit',()=>{
  const h=fixture();h.game.start();h.step(0);
  assert.equal(h.game.fire(),true);assert.equal(h.game.fire(),false);
  let fired=1;
  for(let i=0;i<20;i++){h.step(.05);if(h.game.fire())fired++;}
  assert.ok(fired<=6);assert.ok(fired>=5);
  assert.ok(h.game.snapshot.score>=10);assert.ok(h.game.snapshot.enemies<55);
  assert.ok(h.game.snapshot.shots<=64);h.game.dispose();
});

test('held trigger repeats within the same fire limit without requiring separate edge events',()=>{
  const h=fixture();h.game.start();h.step(0,{trigger:true});
  for(let i=0;i<10;i++)h.step(.02,{trigger:true});
  const playerShots=h.shots().filter(mesh=>mesh.visible&&mesh.userData.kind==='player');
  assert.equal(playerShots.length,2);assert.ok(playerShots[0].position.y>playerShots[1].position.y);
  h.game.stop();assert.equal(h.game.fire(),false);assert.equal(h.game.root.visible,false);
  assert.equal(h.game.snapshot.shots,0);h.game.dispose();
});

test('pause and tracking loss freeze gameplay and rebase the controller on return',()=>{
  const h=fixture();h.game.start();h.step(0);h.game.fire();h.step(.05);
  const before=h.game.root.children.map(mesh=>mesh.position.clone()),player=h.game.snapshot.player;
  h.pose.set(100,100,100);h.step(5,{paused:true,trigger:true});
  assert.equal(h.game.snapshot.state,'paused');assert.equal(h.game.fire(),false);
  h.game.root.children.forEach((mesh,index)=>assert.ok(mesh.position.equals(before[index])));
  assert.deepEqual(h.game.snapshot.player,player);
  h.step(0);assert.equal(h.game.snapshot.state,'playing');assert.deepEqual(h.game.snapshot.player,player);
  h.step(1,{controllerPosition:null});assert.equal(h.game.snapshot.state,'paused');
  h.pose.set(0,0,0);h.step(0);assert.deepEqual(h.game.snapshot.player,player);
  h.pose.x=.1;h.step(0);assert.ok(Math.abs(h.game.snapshot.player.x-player.x-.24)<1e-9);
  h.game.dispose();
});

test('bad deltas do not move anything and huge frame gaps advance by at most 100ms',()=>{
  const h=fixture();h.game.start();h.step(0);h.game.fire();
  const before=h.shots()[0].position.y;
  for(const dt of [NaN,Infinity,-1])h.step(dt);
  assert.equal(h.shots()[0].position.y,before);h.step(100);
  assert.ok(h.shots()[0].position.y-before>0&&h.shots()[0].position.y-before<=.28);
  h.game.dispose();
});

test('descending enemies reach game over, restart resets the wave and stopped games stay idle',()=>{
  const h=fixture();h.game.start();h.step(0);
  let descended=false,lastY=h.aliens()[0].position.y;
  for(let i=0;i<16000&&h.game.snapshot.state!=='gameover';i++) {
    h.step(.1);const current=h.aliens()[0].position.y;
    if(current<lastY)descended=true;lastY=current;
  }
  assert.equal(descended,true);assert.equal(h.game.snapshot.state,'gameover');assert.equal(h.game.active,true);
  assert.equal(h.game.fire(),false);const ended=h.game.snapshot;
  h.step(100,{trigger:true});assert.deepEqual(h.game.snapshot,ended);
  h.game.restart();assert.equal(h.game.snapshot.state,'playing');assert.equal(h.game.snapshot.lives,3);
  assert.equal(h.game.snapshot.enemies,55);assert.equal(h.game.snapshot.score,0);
  assert.equal(h.game.snapshot.level,1);assert.deepEqual(h.game.snapshot.player,{x:0,y:-.95,z:-3.3});
  h.game.stop();h.step(.1,{trigger:true});assert.equal(h.game.snapshot.state,'idle');
  assert.equal(h.game.active,false);h.game.dispose();
});

test('enemy projectiles remove lives, reset the player and end the game after three hits',()=>{
  const h=fixture();h.game.start();h.step(0);
  for(let remaining=2;remaining>=0;remaining--) {
    let projectile;
    for(let frame=0;frame<100&&!projectile;frame++) {
      h.step(.05);projectile=h.shots().find(mesh=>mesh.visible&&mesh.userData.kind==='enemy');
    }
    assert.ok(projectile);const before=h.game.snapshot.player;
    h.pose.x+=(projectile.position.x-before.x)/2.4;
    h.pose.y+=(projectile.position.y-.25-before.y)/2.4;
    for(let frame=0;frame<15&&h.game.snapshot.lives>remaining;frame++)h.step(.05);
    assert.equal(h.game.snapshot.lives,remaining);
    assert.deepEqual(h.game.snapshot.player,{x:0,y:-.95,z:-3.3});
    assert.equal(h.game.snapshot.shots,0);h.step(0);
  }
  assert.equal(h.game.snapshot.state,'gameover');h.game.dispose();
});

test('a complete playable wave awards 990 points and starts a fresh level below the formation',()=>{
  const h=fixture({rng:()=>.99});h.game.start();h.step(0);
  for(let frame=0;frame<1000&&h.game.snapshot.level===1&&h.game.snapshot.state!=='gameover';frame++) {
    const living=h.aliens().filter(mesh=>mesh.visible).sort((a,b)=>a.position.y-b.position.y);
    const threats=h.shots().filter(mesh=>mesh.visible&&mesh.userData.kind==='enemy');
    const target=living.find(alien=>!threats.some(shot=>Math.abs(shot.position.x-alien.position.x)<.2))||living[0];
    const before=h.game.snapshot;
    h.pose.x+=(target.position.x-before.player.x)/2.4;
    h.pose.y+=(living[0].position.y-.24-before.player.y)/2.4;
    h.step(.05,{trigger:true});
    if(before.lives!==h.game.snapshot.lives)h.step(0);
  }
  assert.equal(h.game.snapshot.state,'playing');assert.equal(h.game.snapshot.level,2);
  assert.equal(h.game.snapshot.score,990);assert.equal(h.game.snapshot.enemies,55);
  assert.equal(h.game.snapshot.shots,0);assert.ok(h.game.snapshot.lives>0);
  assert.deepEqual(h.game.snapshot.player,{x:0,y:-.95,z:-3.3});h.game.dispose();
});

test('all pools, geometry and materials are reused across restarts and disposed exactly once',()=>{
  const h=fixture(),children=[...h.game.root.children],geometries=new Set(),materials=new Set();
  h.game.start();h.step(0);
  for(let cycle=0;cycle<50;cycle++) {
    h.game.restart();h.step(0);
    for(let i=0;i<15;i++) {
      h.step(.05,{trigger:true});
      for(const mesh of children){geometries.add(mesh.geometry);materials.add(mesh.material);}
    }
    assert.deepEqual(h.game.root.children,children);assert.ok(h.game.snapshot.shots<=64);
  }
  assert.equal(geometries.size,9);assert.equal(materials.size,6);
  const counts=new Map();for(const resource of [...geometries,...materials]) {
    counts.set(resource,0);resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1));
  }
  h.game.dispose();h.game.dispose();h.game.start();h.game.restart();h.step(.1,{trigger:true});
  assert.equal(h.game.active,false);assert.equal(h.game.root.parent,null);assert.equal(h.game.root.visible,false);
  assert.equal(h.game.fire(),false);for(const count of counts.values())assert.equal(count,1);
});

test('reduced motion suppresses decorative frame changes without disabling deliberate gameplay',()=>{
  const h=fixture({reduced:true});h.game.start();h.step(0);
  const geometry=h.aliens()[0].geometry,x=h.aliens()[0].position.x;
  for(let i=0;i<10;i++)h.step(.05,{trigger:true});
  assert.equal(h.aliens()[0].geometry,geometry);assert.ok(h.aliens()[0].position.x>x);
  assert.ok(h.game.snapshot.shots>0);h.game.dispose();
});
