// eslint-disable-next-line no-unused-vars -- The VR builder injects this factory beside its caller.
function createVisualizerCodeRain({THREE,uniforms,speakerVisuals,reduced=false}) {
  const columns=256,rows=32,count=columns*rows,innerRadius=3,outerRadius=12,bottom=-2,top=11;
  const positions=new Float32Array(count*3),seeds=new Float32Array(count),phases=new Float32Array(count);
  const speeds=new Float32Array(count),characters=new Float32Array(count),rowIndices=new Float32Array(count),tints=new Float32Array(count);
  let seed=20007;
  const random=()=>{seed=seed*16807%2147483647;return(seed-1)/2147483646;};
  for(let column=0;column<columns;column++) {
    // A golden-angle prefix keeps low density distributed around the whole room.
    const angle=column*Math.PI*(3-Math.sqrt(5))+(random()-.5)*.08;
    const radius=Math.sqrt(innerRadius*innerRadius+random()*(outerRadius*outerRadius-innerRadius*innerRadius));
    const x=Math.cos(angle)*radius,z=Math.sin(angle)*radius,phase=random(),speed=.035+random()*.04,columnSeed=random();
    for(let row=0;row<rows;row++) {
      const i=column*rows+row;
      positions[i*3]=x;positions[i*3+1]=top-row/rows*(top-bottom);positions[i*3+2]=z;
      seeds[i]=columnSeed;phases[i]=phase;speeds[i]=speed;characters[i]=Math.floor(random()*94);rowIndices[i]=row;
      tints[i]=column%3===1?1:0;
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
  for(const [name,array] of Object.entries({aSeed:seeds,aPhase:phases,aSpeed:speeds,aChar:characters,aRow:rowIndices,aTint:tints}))
    geometry.setAttribute(name,new THREE.BufferAttribute(array,1));
  geometry.boundingBox=new THREE.Box3(new THREE.Vector3(-outerRadius,bottom,-outerRadius),new THREE.Vector3(outerRadius,top,outerRadius));
  geometry.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,(top+bottom)/2,0),Math.hypot(outerRadius,(top-bottom)/2));
  const values={
    uAtlas:{value:uniforms.uAtlas?.value||null},
    uColor:{value:new THREE.Color('#00ff66')},uHighlight:{value:new THREE.Color('#caffdc')},
    uRed:{value:new THREE.Color('#ff2035')},uRedHighlight:{value:new THREE.Color('#ffd3d8')},
    uTime:{value:0},uEnergy:{value:0},uViewH:{value:700},uPixelRatio:{value:1},
  };
  const material=new THREE.ShaderMaterial({
    uniforms:values,transparent:true,depthTest:true,depthWrite:false,
    blending:THREE.AdditiveBlending,
    fragmentShader:`
      uniform sampler2D uAtlas;
      uniform vec3 uColor,uHighlight,uRed,uRedHighlight;
      varying float vChar,vAlpha,vHeat,vTint;
      float glyph(vec2 point) {
        float c=floor(vChar+.5);
        vec2 p=clamp(point,vec2(.015),vec2(.985));
        vec2 uv=vec2((mod(c,16.)+p.x)/16.,1.-(floor(c/16.)+p.y)/8.);
        return texture2D(uAtlas,uv).a;
      }
      void main() {
        vec2 p=gl_PointCoord;
        float core=glyph(p);
        float halo=(glyph(p+vec2(.075,0.))+glyph(p-vec2(.075,0.))+
          glyph(p+vec2(0.,.075))+glyph(p-vec2(0.,.075)))*.25;
        float alpha=(core+halo*.7)*vAlpha;
        if(alpha<.004)discard;
        vec3 color=mix(mix(uColor,uRed,vTint),mix(uHighlight,uRedHighlight,vTint),vHeat*.65);
        gl_FragColor=vec4(color*(1.+core*.3+vHeat*.35),min(alpha,1.));
      }
    `,
    vertexShader:`
      uniform float uTime,uEnergy,uViewH,uPixelRatio;
      attribute float aSeed,aPhase,aSpeed,aChar,aRow,aTint;
      varying float vChar,vAlpha,vHeat,vTint;
      void main() {
        float head=fract(aPhase+uTime*aSpeed);
        vec3 p=vec3(position.x,11.-fract(head-aRow/32.)*13.,position.z);
        vec4 mv=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*mv;
        float trail=exp(-aRow*.105);
        float brightHead=1.-step(.5,aRow);
        float edge=smoothstep(-2.,-1.2,p.y)*(1.-smoothstep(10.2,11.,p.y));
        float nearFade=smoothstep(1.,2.,length(mv.xyz));
        vAlpha=trail*(.4+uEnergy*.1+brightHead*.65)*edge*nearFade;
        vHeat=clamp(brightHead*.85+uEnergy*.18+trail*.12,0.,1.);
        vTint=aTint;
        vChar=mod(aChar+floor(uTime*(1.5+aSeed*2.5)+aRow*.17),94.);
        gl_PointSize=clamp(.12*projectionMatrix[1][1]*uViewH*.5/max(.15,-mv.z)*uPixelRatio,3.,52.);
      }
    `,
  });
  const points=new THREE.Points(geometry,material),root=new THREE.Group();
  root.name='OpenWhisprCodeRain';points.name='OpenWhisprCodeRainGlyphs';points.renderOrder=1;root.add(points);
  let enabled=!reduced,density=.65,disposed=false;
  const refresh=()=>{
    const drawCount=Math.round(density*columns)*rows;
    geometry.setDrawRange(0,drawCount);root.visible=enabled&&drawCount>0&&!disposed;
  };
  function update(dt,{motion=true}={}) {
    if(disposed)return;
    const source=speakerVisuals?.active?.uniforms||uniforms;
    const atlas=source.uAtlas?.value||uniforms.uAtlas?.value||null;
    values.uAtlas.value=atlas;
    let energy=0;
    for(const key of ['uPulse','uFlow','uSpark','uSpikeEnergy','uNucleusPulse']) {
      const value=source[key]?.value;
      if(Number.isFinite(value))energy=Math.max(energy,value);
    }
    values.uEnergy.value=reduced?0:Math.max(0,Math.min(2,energy));
    const height=uniforms.uViewH?.value,ratio=uniforms.uPixelRatio?.value;
    if(Number.isFinite(height)&&height>0)values.uViewH.value=height;
    if(Number.isFinite(ratio)&&ratio>0)values.uPixelRatio.value=ratio;
    if(enabled&&geometry.drawRange.count>0&&!reduced&&motion&&Number.isFinite(dt))
      values.uTime.value+=Math.min(.1,Math.max(0,dt));
  }
  function setEnabled(value){if(!disposed){enabled=value===true;refresh();}}
  function setDensity(value){if(!disposed&&Number.isFinite(value)){density=Math.max(0,Math.min(1,value));refresh();}}
  function dispose(){if(disposed)return;disposed=true;enabled=false;root.visible=false;geometry.dispose();material.dispose();}
  refresh();update(0);
  return {root,update,setEnabled,setDensity,dispose,get enabled(){return enabled;},get density(){return density;}};
}
