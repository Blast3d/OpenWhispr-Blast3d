// eslint-disable-next-line no-unused-vars -- The VR builder injects this factory beside its caller.
function createVisualizerGlyphFlights({THREE,uniforms={},reduced=false,capacity=192}) {
  capacity=Number.isSafeInteger(capacity)?Math.max(1,Math.min(512,capacity)):192;
  const positions=new Float32Array(capacity*3),characters=new Float32Array(capacity);
  const alphas=new Float32Array(capacity),sizes=new Float32Array(capacity),colors=new Float32Array(capacity*3);
  const geometry=new THREE.BufferGeometry();
  for(const [name,array,itemSize] of [['position',positions,3],['aChar',characters,1],['aAlpha',alphas,1],['aSize',sizes,1],['aColor',colors,3]]) {
    const attribute=new THREE.BufferAttribute(array,itemSize);attribute.setUsage(THREE.DynamicDrawUsage);geometry.setAttribute(name,attribute);
  }
  const values={uAtlas:{value:uniforms.uAtlas?.value||null},uViewH:{value:uniforms.uViewH?.value||1000},
    uPixelRatio:{value:uniforms.uPixelRatio?.value||1},uSize:{value:1}};
  const material=new THREE.ShaderMaterial({uniforms:values,transparent:true,depthTest:false,depthWrite:false,
    blending:THREE.AdditiveBlending,
    vertexShader:`
      uniform float uViewH,uPixelRatio,uSize;
      attribute float aChar,aAlpha,aSize;
      attribute vec3 aColor;
      varying float vChar,vAlpha;
      varying vec3 vColor;
      void main() {
        vChar=aChar;vAlpha=aAlpha;vColor=aColor;
        vec4 mv=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*mv;
        gl_PointSize=clamp(aSize*uSize*projectionMatrix[1][1]*uViewH*.5/max(.08,-mv.z)*uPixelRatio,3.,128.);
        if(aAlpha<=0.){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;}
      }
    `,
    fragmentShader:`
      uniform sampler2D uAtlas;
      varying float vChar,vAlpha;
      varying vec3 vColor;
      float glyph(vec2 point) {
        if(any(lessThan(point,vec2(.012)))||any(greaterThan(point,vec2(.988))))return 0.;
        float c=floor(vChar+.5);
        vec2 uv=vec2((mod(c,16.)+point.x)/16.,1.-(floor(c/16.)+point.y)/8.);
        return texture2D(uAtlas,uv).a;
      }
      void main() {
        vec2 p=gl_PointCoord;
        float core=glyph(p);
        float halo=(glyph(p+vec2(.035,0.))+glyph(p-vec2(.035,0.))+
          glyph(p+vec2(0.,.035))+glyph(p-vec2(0.,.035)))*.25;
        float alpha=(core+halo*.75)*vAlpha;
        if(alpha<.005)discard;
        gl_FragColor=vec4(vColor*(1.+core*.45),min(1.,alpha));
      }
    `,
  });
  const root=new THREE.Group(),points=new THREE.Points(geometry,material);
  root.name='OpenWhisprVRGlyphFlights';points.name='OpenWhisprVRFlyingLetters';points.frustumCulled=false;points.renderOrder=26;
  root.add(points);root.visible=false;
  const streams=new Map(['default','subtitle','codex','claude'].map(name=>[name,{sequence:-1}]));
  const slots=Array.from({length:capacity},()=>({active:false,from:null,to:null,stream:'',index:0,count:0,char:'',
    start:0,end:0,size:.045,source:new THREE.Vector3(),target:new THREE.Vector3(),color:new THREE.Color()}));
  const inverse=new THREE.Matrix4(),delta=new THREE.Vector3(),side=new THREE.Vector3(),c1=new THREE.Vector3(),c2=new THREE.Vector3(),point=new THREE.Vector3();
  let disposed=false,enabled=true,active=true,paused=false,clock=null,cursor=0,count=0;
  const finitePoint=value=>value&&Number.isFinite(value.x)&&Number.isFinite(value.y)&&Number.isFinite(value.z);
  const endpoint=(value,slot,out)=>{
    try {
      out.set(NaN,NaN,NaN);
      const result=typeof value==='function'?value(slot.index,slot.char,slot.count,out):value;
      const selected=result===undefined?out:result;
      if(!finitePoint(selected))return false;
      if(selected!==out)out.copy(selected);
      return true;
    }catch{return false;}
  };
  function release(index) {
    const slot=slots[index];if(!slot.active)return;
    slot.active=false;slot.from=slot.to=null;slot.stream='';alphas[index]=0;count--;
  }
  function changed() {
    for(const name of ['position','aChar','aAlpha','aSize','aColor'])geometry.attributes[name].needsUpdate=true;
    root.visible=!disposed&&enabled&&active&&count>0;
  }
  function clear(stream) {
    if(stream!==undefined&&!streams.has(stream))return;
    for(let i=0;i<capacity;i++)if(stream===undefined||slots[i].stream===stream)release(i);
    for(const [name,state] of streams)if(stream===undefined||name===stream)state.sequence=-1;
    changed();
  }
  function emit({text,from,to,color,stream='default',sequence,at=clock??0,duration=stream==='subtitle'?.42:.7,stagger=.012,size=.045}={}) {
    if(disposed||!enabled||!active||paused||reduced||!streams.has(stream)||typeof text!=='string'||!text||text.length>4096||
      !Number.isFinite(at)||!Number.isFinite(duration)||duration<=0||!Number.isFinite(stagger)||stagger<0||!Number.isFinite(size)||size<=0||
      (sequence!==undefined&&(!Number.isSafeInteger(sequence)||sequence<0||sequence<=streams.get(stream).sequence)))return 0;
    duration=Math.max(.12,Math.min(1.8,duration));stagger=Math.min(.04,stagger);size=Math.max(.015,Math.min(.15,size));
    const letters=Array.from(text).slice(0,Math.min(96,capacity));
    if(clock!==null&&at+duration+letters.length*stagger<=clock)return 0;
    if(sequence!==undefined)streams.get(stream).sequence=sequence;
    let accepted=0;
    for(let index=0;index<letters.length;index++) {
      const char=letters[index];if(/\s/u.test(char))continue;
      let available=-1;
      for(let attempt=0;attempt<capacity;attempt++){const candidate=(cursor+attempt)%capacity;if(!slots[candidate].active){available=candidate;break;}}
      if(available<0)break;
      const slot=slots[available];slot.index=index;slot.count=letters.length;slot.char=char;
      if(!endpoint(from,slot,slot.source)||!endpoint(to,slot,slot.target))continue;
      slot.active=true;slot.from=from;slot.to=to;slot.stream=stream;slot.start=at+index*stagger;slot.end=slot.start+duration;slot.size=size;
      if(color?.isColor)slot.color.copy(color);
      else if((typeof color==='number'&&Number.isFinite(color))||(typeof color==='string'&&/^#[\da-f]{3}(?:[\da-f]{3})?$/iu.test(color)))slot.color.set(color);
      else slot.color.set(index%4===0?'#ff626e':'#67ffac');
      const code=char.codePointAt(0);characters[available]=code>=33&&code<=126?code-33:30;
      slot.color.toArray(colors,available*3);alphas[available]=0;sizes[available]=size;
      count++;accepted++;cursor=(available+1)%capacity;
    }
    changed();return accepted;
  }
  function update(time,{active:show=true,motion=true}={}) {
    if(disposed||!Number.isFinite(time))return;
    if(clock!==null&&time<clock)clear();
    const elapsed=clock===null?0:Math.max(0,time-clock);clock=time;active=show===true;
    if(!active||!enabled||reduced){clear();paused=motion===false;return;}
    if(paused||motion===false)for(const slot of slots)if(slot.active){slot.start+=elapsed;slot.end+=elapsed;}
    paused=motion===false;if(paused){changed();return;}
    root.updateWorldMatrix(true,false);
    const determinant=root.matrixWorld.determinant();
    if(!Number.isFinite(determinant)||Math.abs(determinant)<1e-10){clear();return;}
    inverse.copy(root.matrixWorld).invert();
    const atlas=uniforms.uAtlas?.value;if(atlas)values.uAtlas.value=atlas;
    for(const key of ['uViewH','uPixelRatio']){const value=uniforms[key]?.value;if(Number.isFinite(value)&&value>0)values[key].value=value;}
    for(let i=0;i<capacity;i++) {
      const slot=slots[i];if(!slot.active)continue;
      if(time>=slot.end){release(i);continue;}
      if(time<slot.start){alphas[i]=0;continue;}
      if(!endpoint(slot.from,slot,slot.source)||!endpoint(slot.to,slot,slot.target)){release(i);continue;}
      const t=(time-slot.start)/(slot.end-slot.start),n=1-t;
      delta.subVectors(slot.target,slot.source);const distance=delta.length();
      side.set(-delta.z,0,delta.x);if(side.lengthSq()<1e-8)side.set(1,0,0);else side.normalize();
      const bend=(slot.index%2?-1:1)*Math.min(.55,.1+distance*.13);
      c1.copy(slot.source).addScaledVector(delta,.25).addScaledVector(side,bend);c1.y+=.15+distance*.15;
      c2.copy(slot.source).addScaledVector(delta,.75).addScaledVector(side,-bend*.4);c2.y+=.1+distance*.08;
      point.copy(slot.source).multiplyScalar(n*n*n).addScaledVector(c1,3*n*n*t).addScaledVector(c2,3*n*t*t).addScaledVector(slot.target,t*t*t).applyMatrix4(inverse);
      geometry.attributes.position.setXYZ(i,point.x,point.y,point.z);
      alphas[i]=Math.min(1,(t+.08)*7)*Math.min(1,(1-t)*8);sizes[i]=slot.size*(1+Math.sin(t*Math.PI)*.25);
    }
    changed();
  }
  function setEnabled(value){if(disposed)return;enabled=value===true;if(!enabled)clear();else changed();}
  function dispose(){if(disposed)return;clear();disposed=true;enabled=false;root.visible=false;geometry.dispose();material.dispose();}
  return {root,emit,update,clear,setEnabled,dispose,get activeCount(){return count;},get capacity(){return capacity;}};
}
