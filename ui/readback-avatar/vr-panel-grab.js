// eslint-disable-next-line no-unused-vars -- The VR builder injects the factory beside its caller.
function createVisualizerPanelGrab({THREE,minScale=.55,maxScale=2.2,minSeparation=.025}) {
  if(!Number.isFinite(minScale)||!Number.isFinite(maxScale)||minScale<=0||maxScale<minScale||
     !Number.isFinite(minSeparation)||minSeparation<=0)throw new RangeError('Invalid panel grab bounds');
  const authored=new WeakMap(),keys=[null,null],unit=new THREE.Vector3(1,1,1);
  const hands=Array.from({length:2},()=>({position:new THREE.Vector3(),quaternion:new THREE.Quaternion(),matrix:new THREE.Matrix4()}));
  const parentInverse=new THREE.Matrix4(),world=new THREE.Matrix4(),local=new THREE.Matrix4();
  const localPosition=new THREE.Vector3(),localQuaternion=new THREE.Quaternion(),localScale=new THREE.Vector3();
  const midpoint=new THREE.Vector3(),position=new THREE.Vector3(),size=new THREE.Vector3();
  const basis=[new THREE.Vector3(),new THREE.Vector3(),new THREE.Vector3()];
  let state=null,count=0;
  const finiteVector=value=>value&&[value.x,value.y,value.z].every(Number.isFinite);
  function poseValid(pose) {
    const q=pose?.quaternion;
    return pose?.valid!==false&&finiteVector(pose?.position)&&q&&
      [q.x,q.y,q.z,q.w].every(Number.isFinite)&&q.x*q.x+q.y*q.y+q.z*q.z+q.w*q.w>1e-12;
  }
  function readPose(index,pose) {
    if(!poseValid(pose))return false;
    const hand=hands[index];hand.position.copy(pose.position);hand.quaternion.copy(pose.quaternion).normalize();
    hand.matrix.compose(hand.position,hand.quaternion,unit);return true;
  }
  function visible(mesh) {
    for(let item=mesh;item;item=item.parent)if(item.visible===false)return false;
    return true;
  }
  function parentValid(mesh) {
    const parent=mesh.parent;
    if(!parent){parentInverse.identity();return true;}
    parent.updateWorldMatrix(true,false);
    const matrix=parent.matrixWorld,determinant=matrix.determinant();
    if(!Number.isFinite(determinant)||determinant<=1e-12)return false;
    for(let i=0;i<3;i++)basis[i].setFromMatrixColumn(matrix,i);
    const length=basis[0].length();
    if(!Number.isFinite(length)||length<=1e-6)return false;
    const tolerance=length*1e-5;
    if(Math.abs(basis[1].length()-length)>tolerance||Math.abs(basis[2].length()-length)>tolerance)return false;
    for(const vector of basis)vector.divideScalar(length);
    if(Math.abs(basis[0].dot(basis[1]))>1e-5||Math.abs(basis[0].dot(basis[2]))>1e-5||Math.abs(basis[1].dot(basis[2]))>1e-5)return false;
    parentInverse.copy(matrix).invert();return true;
  }
  function meshValid(mesh) {
    return mesh?.isObject3D&&finiteVector(mesh.position)&&finiteVector(mesh.scale)&&
      mesh.scale.x>0&&mesh.scale.y>0&&mesh.scale.z>0&&visible(mesh)&&parentValid(mesh);
  }
  function snapshot() {
    const mesh=state.mesh;mesh.updateWorldMatrix(true,false);
    mesh.matrixWorld.decompose(state.position,state.quaternion,state.scale);
    return finiteVector(state.position)&&finiteVector(state.scale);
  }
  function rebaseSingle() {
    if(!snapshot())return false;
    state.offset.copy(hands[0].matrix).invert().multiply(state.mesh.matrixWorld);return true;
  }
  function rebaseTwo() {
    const distance=hands[0].position.distanceTo(hands[1].position);
    if(distance<minSeparation||!snapshot())return false;
    state.midpoint.copy(hands[0].position).add(hands[1].position).multiplyScalar(.5);
    state.position.sub(state.midpoint);state.distance=distance;
    state.scaleFactor=state.mesh.scale.x/state.authored.x;return true;
  }
  function writeWorld() {
    local.copy(parentInverse).multiply(world);local.decompose(localPosition,localQuaternion,localScale);
    if(!finiteVector(localPosition)||!finiteVector(localScale)||localScale.x<=0||localScale.y<=0||localScale.z<=0||
       ![localQuaternion.x,localQuaternion.y,localQuaternion.z,localQuaternion.w].every(Number.isFinite))return false;
    state.mesh.position.copy(localPosition);state.mesh.quaternion.copy(localQuaternion);state.mesh.scale.copy(localScale);
    state.mesh.updateMatrix();state.mesh.updateWorldMatrix(false,true);return true;
  }
  function begin(key,surface,pose) {
    const mesh=surface?.card?.mesh;
    if(key===null||key===undefined||keys.includes(key)||count===2||!poseValid(pose)||!meshValid(mesh)||
       (state&&state.mesh!==mesh))return false;
    if(!readPose(count,pose))return false;
    if(count===0) {
      if(!authored.has(mesh))authored.set(mesh,mesh.scale.clone());
      state={surface,mesh,parent:mesh.parent,authored:authored.get(mesh),offset:new THREE.Matrix4(),
        position:new THREE.Vector3(),quaternion:new THREE.Quaternion(),scale:new THREE.Vector3(),midpoint:new THREE.Vector3(),distance:0,scaleFactor:1};
      if(!rebaseSingle()){state=null;return false;}
    } else if(!rebaseTwo())return false;
    keys[count++]=key;return true;
  }
  function cancelAll() {
    const active=count>0;count=0;state=null;keys[0]=keys[1]=null;return active;
  }
  function update(poses) {
    if(!count)return false;
    if(state.mesh.parent!==state.parent||!meshValid(state.mesh)||typeof poses?.get!=='function')return cancelAll(),false;
    for(let index=0;index<count;index++)if(!readPose(index,poses.get(keys[index])))return cancelAll(),false;
    if(count===1)world.multiplyMatrices(hands[0].matrix,state.offset);
    else {
      const requested=state.scaleFactor*hands[0].position.distanceTo(hands[1].position)/state.distance;
      const factor=Math.max(minScale,Math.min(maxScale,requested))/state.scaleFactor;
      midpoint.copy(hands[0].position).add(hands[1].position).multiplyScalar(.5);
      position.copy(state.position).multiplyScalar(factor).add(midpoint);size.copy(state.scale).multiplyScalar(factor);
      world.compose(position,state.quaternion,size);
    }
    if(!writeWorld())return cancelAll(),false;
    return true;
  }
  function end(key) {
    const index=keys.indexOf(key);if(index<0||index>=count)return false;
    if(count===1){cancelAll();return true;}
    const remaining=1-index;keys[0]=keys[remaining];keys[1]=null;
    if(remaining){hands[0].position.copy(hands[1].position);hands[0].quaternion.copy(hands[1].quaternion);hands[0].matrix.copy(hands[1].matrix);}
    count=1;
    if(state.mesh.parent!==state.parent||!meshValid(state.mesh)||!rebaseSingle())cancelAll();
    return true;
  }
  return {begin,update,end,cancelAll,isActive:key=>key===undefined?count>0:(count>0&&keys[0]===key)||(count>1&&keys[1]===key),
    get activePanel(){return state?.surface||null;},get count(){return count;}};
}
