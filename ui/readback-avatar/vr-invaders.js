// eslint-disable-next-line no-unused-vars -- The VR builder injects this factory beside its caller.
function createVisualizerInvaders({THREE,room,onChange,reduced=false,rng=Math.random}) {
  // All gameplay coordinates are room-local: recentered eye height is Y=0.
  // The caller positions the existing code blob with getPlayerPosition(out).
  const Z=-3.3,HALF_W=1.9,HALF_H=1.25,PLAYER_RADIUS=.1,GAIN=2.4,FIRE_INTERVAL=.2;
  const root=new THREE.Group();root.name='OpenWhisprSpaceInvaders';root.visible=false;
  if(room)room.add(root);
  const geometries=[],materials=[],aliens=[],shots=[];
  const player={x:0,y:-.95,z:Z},baseline={x:0,y:0,playerX:0,playerY:-.95};
  let calibrated=false,disposed=false,state='idle',score=0,lives=3,level=1,enemies=55;
  let direction=1,elapsed=0,fireCooldown=0,enemyCooldown=1.8,invulnerability=0,frame=0;
  const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
  const ownGeometry=geometry=>{geometries.push(geometry);return geometry;};
  const material=color=>{
    const value=new THREE.MeshBasicMaterial({color,side:THREE.DoubleSide,depthTest:false,depthWrite:false});
    materials.push(value);return value;
  };
  const alienMaterials=[material('#ff4e73'),material('#baffd0'),material('#35ff77')];
  const shotMaterials=[material('#effff5'),material('#ff304c')];
  const patterns=[
    [
      ['00011011000','00111111100','01101110110','11111111111','11011111011','10010001001','00100100100','01000000010'],
      ['00011011000','00111111100','01101110110','11111111111','11011111011','00110001100','01001010010','10000000001']
    ],
    [
      ['00100000100','00010001000','00111111100','01101110110','11111111111','10111111101','10100000101','00011011000'],
      ['00100000100','00010001000','10111111101','11101110111','11111111111','01111111110','00100000100','01000000010']
    ],
    [
      ['00011111000','01111111110','11101110111','11111111111','00111111100','01001001010','10010001001','00100000100'],
      ['00011111000','01111111110','11101110111','11111111111','00111111100','00100100100','01001001010','10000000001']
    ]
  ];
  function pixelGeometry(rows) {
    const positions=[],pixel=.016;
    for(let y=0;y<rows.length;y++)for(let x=0;x<rows[y].length;x++)if(rows[y][x]==='1') {
      const left=(x-5.5)*pixel,right=left+pixel,top=(4-y)*pixel,bottom=top-pixel;
      positions.push(left,bottom,0,right,bottom,0,right,top,0,left,bottom,0,right,top,0,left,top,0);
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.computeBoundingSphere();
    return ownGeometry(geometry);
  }
  const sprites=patterns.map(frames=>frames.map(pixelGeometry));
  const playerShotGeometry=ownGeometry(new THREE.PlaneGeometry(.025,.12));
  const enemyShotGeometry=ownGeometry(new THREE.PlaneGeometry(.022,.09));
  for(let index=0;index<55;index++) {
    const row=Math.floor(index/11),type=row===0?0:row<3?1:2;
    const mesh=new THREE.Mesh(sprites[type][0],alienMaterials[type]);
    mesh.name=`InvaderAlien${index}`;mesh.position.z=Z;mesh.renderOrder=27;mesh.visible=false;root.add(mesh);
    aliens.push({mesh,row,column:index%11,type,alive:false});
  }
  for(let index=0;index<64;index++) {
    const kind=index<48?'player':'enemy',enemy=kind==='enemy';
    const mesh=new THREE.Mesh(enemy?enemyShotGeometry:playerShotGeometry,shotMaterials[enemy?1:0]);
    mesh.name=`InvaderShot${index}`;mesh.userData.kind=kind;mesh.visible=false;mesh.position.z=Z;mesh.renderOrder=28;root.add(mesh);
    shots.push({mesh,kind,active:false});
  }
  const borderGeometry=ownGeometry(new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-HALF_W,-HALF_H,0),new THREE.Vector3(HALF_W,-HALF_H,0),
    new THREE.Vector3(HALF_W,HALF_H,0),new THREE.Vector3(-HALF_W,HALF_H,0)
  ]));
  const borderMaterial=new THREE.LineBasicMaterial({color:'#23583b',depthTest:false,depthWrite:false});materials.push(borderMaterial);
  const border=new THREE.LineLoop(borderGeometry,borderMaterial);border.name='InvaderBoard';border.position.z=Z;border.renderOrder=26;root.add(border);

  function snapshot() {
    let count=0;for(const shot of shots)if(shot.active)count++;
    return {state,score,lives,level,player:{x:player.x,y:player.y,z:Z},enemies,shots:count};
  }
  function notify(){if(onChange)onChange(snapshot());}
  function clearShots(){for(const shot of shots){shot.active=false;shot.mesh.visible=false;}}
  function resetPlayer(){player.x=0;player.y=-.95;calibrated=false;}
  function wave() {
    enemies=55;direction=1;enemyCooldown=1.8;elapsed=0;frame=0;clearShots();
    for(const alien of aliens) {
      alien.alive=true;alien.mesh.visible=true;alien.mesh.geometry=sprites[alien.type][0];
      alien.mesh.position.set((alien.column-5)*.27,1.05-alien.row*.2,Z);
    }
  }
  function restart() {
    if(disposed)return;
    score=0;lives=3;level=1;fireCooldown=0;invulnerability=0;resetPlayer();wave();
    state='playing';root.visible=true;notify();
  }
  function start(){if(!disposed&&state==='idle')restart();}
  function stop() {
    if(disposed||state==='idle')return;
    state='idle';root.visible=false;calibrated=false;clearShots();notify();
  }
  function spawnShot(kind,x,y) {
    for(const shot of shots)if(shot.kind===kind&&!shot.active) {
      shot.active=true;shot.mesh.visible=true;shot.mesh.position.set(x,y,Z);return true;
    }
    return false;
  }
  function fire() {
    if(disposed||state!=='playing'||fireCooldown>1e-8)return false;
    if(!spawnShot('player',player.x,player.y+.16))return false;
    fireCooldown=FIRE_INTERVAL;return true;
  }
  function endGame(){state='gameover';clearShots();notify();}
  function hurt() {
    if(invulnerability>0)return;
    lives--;clearShots();resetPlayer();invulnerability=1.1;
    if(lives===0)endGame();else notify();
  }
  function shootEnemy() {
    const column=clamp(Math.floor(rng()*11),0,10);let shooter=null;
    for(const alien of aliens)if(alien.alive&&alien.column===column)shooter=alien;
    if(!shooter)for(const alien of aliens)if(alien.alive&&(!shooter||alien.mesh.position.y<shooter.mesh.position.y))shooter=alien;
    if(shooter)spawnShot('enemy',shooter.mesh.position.x,shooter.mesh.position.y-.11);
  }
  function moveAliens(dt) {
    let left=Infinity,right=-Infinity;
    for(const alien of aliens)if(alien.alive) {
      left=Math.min(left,alien.mesh.position.x);right=Math.max(right,alien.mesh.position.x);
    }
    let dx=(.16+level*.025+(1-enemies/55)*.27)*dt*direction,drop=0;
    const edge=HALF_W-.11;
    if(right+dx>edge){dx=edge-right;direction=-1;drop=.12;}
    else if(left+dx< -edge){dx=-edge-left;direction=1;drop=.12;}
    const nextFrame=reduced?0:Math.floor(elapsed/.4)%2;
    for(const alien of aliens)if(alien.alive) {
      const position=alien.mesh.position;position.x+=dx;position.y-=drop;
      if(nextFrame!==frame)alien.mesh.geometry=sprites[alien.type][nextFrame];
      if(position.y-.064<=-HALF_H+.12){endGame();return;}
      if(Math.abs(position.x-player.x)<.088+PLAYER_RADIUS&&Math.abs(position.y-player.y)<.064+PLAYER_RADIUS)hurt();
      if(state==='gameover')return;
    }
    frame=nextFrame;
  }
  function moveShots(dt) {
    for(const shot of shots)if(shot.active) {
      const position=shot.mesh.position,oldY=position.y;
      position.y+=(shot.kind==='player'?2.7:-(.78+level*.04))*dt;
      if(shot.kind==='player') {
        let hit=null;
        for(const alien of aliens)if(alien.alive) {
          const target=alien.mesh.position;
          if(Math.abs(target.x-position.x)<=.101&&oldY-.06<=target.y+.064&&position.y+.06>=target.y-.064&&
            (!hit||target.y<hit.mesh.position.y))hit=alien;
        }
        if(hit) {
          hit.alive=false;hit.mesh.visible=false;enemies--;score+=hit.row===0?30:hit.row<3?20:10;
          shot.active=false;shot.mesh.visible=false;notify();
        }
      } else if(Math.abs(position.x-player.x)<=PLAYER_RADIUS+.011&&oldY+.045>=player.y-PLAYER_RADIUS&&position.y-.045<=player.y+PLAYER_RADIUS)hurt();
      if(position.y>HALF_H+.2||position.y< -HALF_H-.2){shot.active=false;shot.mesh.visible=false;}
      if(state==='gameover')return;
    }
    if(enemies===0){level++;resetPlayer();wave();invulnerability=1.1;notify();}
  }
  // dt is supplied by the caller's animation loop. No timers, audio or wall clock.
  // Missing controller tracking and explicit pause freeze the complete simulation.
  function update(dt,{controllerPosition,trigger=false,paused=false}={}) {
    if(disposed||state==='idle'||state==='gameover'||!Number.isFinite(dt)||dt<0)return;
    const valid=controllerPosition&&Number.isFinite(controllerPosition.x)&&Number.isFinite(controllerPosition.y)&&Number.isFinite(controllerPosition.z);
    if(paused||!valid) {
      calibrated=false;if(state!=='paused'){state='paused';notify();}return;
    }
    if(!calibrated) {
      baseline.x=controllerPosition.x;baseline.y=controllerPosition.y;baseline.playerX=player.x;baseline.playerY=player.y;calibrated=true;
    }
    player.x=clamp(baseline.playerX+(controllerPosition.x-baseline.x)*GAIN,-HALF_W+PLAYER_RADIUS,HALF_W-PLAYER_RADIUS);
    player.y=clamp(baseline.playerY+(controllerPosition.y-baseline.y)*GAIN,-HALF_H+PLAYER_RADIUS,HALF_H-PLAYER_RADIUS);
    if(state==='paused'){state='playing';notify();}
    const step=Math.min(dt,.1);elapsed+=step;fireCooldown=Math.max(0,fireCooldown-step);invulnerability=Math.max(0,invulnerability-step);
    if(trigger)fire();
    moveAliens(step);if(state!=='playing')return;
    moveShots(step);if(state!=='playing')return;
    enemyCooldown-=step;if(enemyCooldown<=0){shootEnemy();enemyCooldown=Math.max(.8,1.8-level*.06);}
  }
  function dispose() {
    if(disposed)return;
    disposed=true;state='idle';root.visible=false;clearShots();if(root.parent)root.parent.remove(root);
    for(const geometry of geometries)geometry.dispose();for(const value of materials)value.dispose();
  }
  return {root,start,stop,restart,update,fire,dispose,
    get active(){return !disposed&&state!=='idle';},get snapshot(){return snapshot();},
    getPlayerPosition(out=new THREE.Vector3()){return out.set(player.x,player.y,Z);}};
}
