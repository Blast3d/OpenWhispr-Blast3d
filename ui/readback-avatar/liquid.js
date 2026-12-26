(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const clamp = (v,a,b) => Math.min(b,Math.max(a,v));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canvas = $('view');
  function showControls(open) {
    $('controlsPanel').hidden=!open;
    if(open)$('controlsPanel').scrollTop=0;
    $('toggleControls').setAttribute('aria-expanded',String(open));
  }
  $('toggleControls').addEventListener('click',()=>showControls($('controlsPanel').hidden));
  addEventListener('keydown',event=>{
    if(event.key==='Escape'&&$('workerDetail').hidden&&!$('controlsPanel').hidden){showControls(false);$('toggleControls').focus();}
  });
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({canvas,antialias:true,alpha:true});
  } catch (error) {
    $('nogl').hidden = false;
    return;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1,2));
  renderer.setClearColor(0x000000,0);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32,1,.1,40);
  const rig = new THREE.Group();
  scene.add(rig);
  const uniforms = {
    uTime:{value:0},uBend:{value:new THREE.Vector3()},uPulse:{value:0},uFlow:{value:0},uSpark:{value:0},uSpikes:{value:1},uSpikeEnergy:{value:0},
    uMorph:{value:.8},uSize:{value:1},uViewH:{value:700},uPixelRatio:{value:1},uCameraScale:{value:1},
    uRain:{value:1},uAtlas:{value:null},uDepth:{value:null},uNucleusPulse:{value:0},uCaptionClock:{value:0},uModelScale:{value:1},
    uColor:{value:new THREE.Color('#42ed98')},uHighlight:{value:new THREE.Color('#c6ffe0')},uBodyLimit:{value:0},
  };

  // Both the visible characters and their depth mask use this same fluid surface.
  const SHAPE = `
    uniform float uTime,uPulse,uFlow,uSpark,uSpikes,uSpikeEnergy,uMorph,uSize,uViewH,uPixelRatio,uRain;
    mat2 rotate(float a) { return mat2(cos(a),-sin(a),sin(a),cos(a)); }
    float needleRandom(float fi) { return fract(sin(fi*127.1+37.7)*43758.5453); }
    float needleLength(float fi) {
      float size=.30+1.45*pow(needleRandom(fi+7.),1.7);
      float movement=.72+.28*(.5+.5*sin(uTime*(.65+needleRandom(fi)*.55)+fi*2.17));
      return size*movement*(1.1+.45*uFlow+.20*uSpark);
    }
    vec3 flowUnit(vec3 p) {
      vec3 q=normalize(p);
      q.xz=rotate(uTime*.18+.65*sin(q.y*2.4-uTime*.35))*q.xz;
      return q;
    }
    float liquidRadius(vec3 q, float t, float morph, float level, float vowel, float air) {
      float a=0.32*t;
      float c=cos(a), s=sin(a);
      float u=q.x*c-q.z*s, v=q.x*s+q.z*c;
      float l1=sin(2.4*u+2.0*q.y-0.55*t), l2=cos(2.3*v-2.1*q.y+0.43*t);
      float p=0.48*u+0.80*q.y+0.36*v, p2=-0.80*u+0.36*q.y+0.48*v;
      float lobe=(1.0-morph)*(0.55*l1+0.45*l2)+morph*(0.5*l1*l2+2.0*u*q.y*v+0.4*(u*u-v*v));
      return 1.27+0.06*level+(0.13+0.08*level)*lobe
        +0.11*level*sin((4.2+2.2*vowel)*p-3.6*t)*(1.0-0.35*p*p)
        +0.04*air*(0.25+0.75*level)*cos(7.5*p2-5.2*t)
        +(0.04+0.08*level)*(0.5-vowel)*(1.5*q.y*q.y-0.5);
    }
    vec3 surface(vec3 q) {
      float t=uTime;
      float wave=.26*sin(q.y*3.2+t*.48)*cos(q.x*2.7-t*.23)
                +.22*sin(q.z*3.3-t*.36)*cos(q.y*2.6+t*.31)
                +.13*cos(q.x*4.1+t*.27)*sin(q.z*2.7+t*.19);
      float ripple=.045*uPulse*sin(q.y*10.+q.x*5.-t*7.)
                  +.025*uSpark*cos(q.z*18.+t*9.);
      float r=1.27+wave*uMorph*(1.+.45*uFlow)+ripple;
      // Fold the formants into the resting waves as the speaker gets louder.
      float strength=smoothstep(.04,.85,uPulse);
      if(strength>0.) {
        float voiced=liquidRadius(q,t,clamp(.6*uMorph,0.,1.),uPulse,min(1.,uFlow),min(1.,uSpark));
        r=mix(r,voiced,.46*strength);
      }
      float voice=smoothstep(.08,1.1,uPulse)*uSpikes;
      r-=voice*.055;
      vec3 p=q*r*vec3(1.06,1.0,.98);
      p.x+=.12*uMorph*sin(q.y*2.7+t*.37);
      p.y+=.08*uMorph*sin(q.z*3.1-t*.26);
      return p*(1.+uPulse*.055);
    }
    attribute vec3 aAxis,aEdgeA,aEdgeB,aWeights;
    attribute float aCell;
    float morphAmount() { return smoothstep(.04,.88,uSpikeEnergy)*min(1.,uSpikes)*(.30+.45*max(0.,uSpikes-1.)); }
    uniform float uBodyLimit;
    uniform vec3 uBend;
    vec3 rawMorphPoint(vec3 weights) {
      vec3 q=flowUnit(normalize(aAxis*weights.x+aEdgeA*weights.y+aEdgeB*weights.z));
      if(morphAmount()<=0.)return surface(q);
      vec3 axis=flowUnit(aAxis);
      vec3 tip=surface(axis)+normalize(axis*vec3(1.06,1.,.98))*needleLength(aCell)*uSpikes;
      vec3 spike=tip*weights.x+surface(flowUnit(aEdgeA))*weights.y+surface(flowUnit(aEdgeB))*weights.z;
      return mix(surface(q),spike,morphAmount()*smoothstep(.0,.88,weights.x));
    }
    // Only a helper approaching a neighbor or a screen edge compresses its longest tips.
    vec3 morphPoint(vec3 weights) {
      vec3 p=rawMorphPoint(weights);
      if(uBodyLimit<=0.)return p;
      // Bend opposing lobes on each axis independently, before edge compression.
      vec3 q=p/max(1.,length(p));
      p+=uBend*(q.yzx*q.yzx-q.zxy*q.zxy);
      float r=length(p),start=.8*uBodyLimit,tail=uBodyLimit-start;
      if(r<=start)return p;
      return p*((start+tail*(1.-exp((start-r)/tail)))/r);
    }
  `;
  const VERT = SHAPE + `
    uniform sampler2D uDepth;
    uniform float uCameraScale,uCaptionClock,uModelScale;
    attribute float aChar,aSeed,aColumn,aTip,aPluckedAt;
    varying float vChar,vAlpha,vHeat;
    void liquidGlyph() {
      vec3 q=flowUnit(position);
      vec3 p=morphPoint(aWeights);
      vec3 dp=morphPoint(aWeights+vec3(-.001,.001,0.))-p;
      vec3 dq=morphPoint(aWeights+vec3(-.001,0.,.001))-p;
      vec3 n=normalize(normalMatrix*normalize(cross(dp,dq)));
      vec4 mv=modelViewMatrix*vec4(p,1.);
      gl_Position=projectionMatrix*mv;
      float facing=max(n.z,0.);
      float light=.36+.71*max(dot(n,normalize(vec3(-.4,.6,1.))),0.);
      float rim=pow(1.-facing,2.2);
      float headY=1.5-fract(uTime*(.16+aColumn*.3)+aColumn*13.7)*3.9;
      float d=p.y-headY;
      float trail=step(0.,d)*exp(-d*3.);
      float drop=exp(-abs(d)*40.);
      float rain=mix(1.,.45+trail*1.4+drop*2.4,uRain);
      float current=.5+.5*sin(q.y*10.+atan(q.z,q.x)*2.-uTime*1.6);
      vAlpha=(light+.30*rim)*rain*(.97+uPulse*.42)*smoothstep(-.1,.16,n.z);
      vAlpha*=mix(1.,morphAmount(),aTip);
      vAlpha*=smoothstep(.12,.7,uCaptionClock-aPluckedAt);
      vec3 screen=gl_Position.xyz/gl_Position.w*.5+.5;
      vAlpha*=step(screen.z-.0001,texture2D(uDepth,screen.xy).r);
      vHeat=clamp(.40*rim+drop*.65*uRain+uPulse*.23+current*.18,0.,1.);
      float tick=floor(uTime*3.+aSeed*7.);
      float change=step(.94,fract(sin(tick*12.9+aSeed*78.2)*4375.5));
      vChar=mod(aChar+change*floor(aSeed*93.),94.);
      float px=.054*uSize*projectionMatrix[1][1]*uViewH*.5/-mv.z*uPixelRatio*uCameraScale;
      px*=mix(1.,.45,aTip)*uModelScale;
    #ifdef GLOW
      px*=2.5;
    #endif
      gl_PointSize=px;
    }
    #ifndef MUSIC_GLYPHS
      void main() { liquidGlyph(); }
    #endif
  `;
  const FRAG = `
    uniform sampler2D uAtlas;
    uniform vec3 uColor,uHighlight;
    #ifdef MUSIC_GLYPHS
      uniform float uMusicMix;
      uniform vec3 uMusicColor,uMusicHighlight;
    #endif
    varying float vChar,vAlpha,vHeat;
    void main() {
      vec3 color=mix(uColor,uHighlight,vHeat);
      #ifdef MUSIC_GLYPHS
        color=mix(color,mix(uMusicColor,uMusicHighlight,vHeat),smoothstep(.10,.89,uMusicMix));
      #endif
    #ifdef GLOW
      vec2 q=gl_PointCoord-.5;
      float alpha=exp(-dot(q,q)*15.)*vAlpha*.055;
    #else
      float c=floor(vChar+.5);
      vec2 uv=vec2((mod(c,16.)+gl_PointCoord.x)/16.,1.-(floor(c/16.)+gl_PointCoord.y)/8.);
      float alpha=texture2D(uAtlas,uv).a*vAlpha;
    #endif
      if(alpha<.004) discard;
      gl_FragColor=vec4(color,min(alpha,1.));
    }
  `;
  __LIQUID_MESH__

  // Draw transmitted inner light behind the code, independently of its depth mask.
  const nucleus=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,depthTest:false,blending:THREE.AdditiveBlending,
    vertexShader:`
      uniform float uNucleusPulse,uModelScale;
      varying vec2 vUv;
      void main() {
        vUv=uv;
        vec4 center=modelViewMatrix*vec4(0.,0.,0.,1.);
        center.xy+=position.xy*(.80+.75*pow(uNucleusPulse,.7))*uModelScale;
        gl_Position=projectionMatrix*center;
      }
    `,
    fragmentShader:`
      uniform float uNucleusPulse,uTime;
      varying vec2 vUv;
      void main() {
        vec2 p=vUv*2.-1.;
        float r=length(p);
        float energy=pow(uNucleusPulse,.8)*smoothstep(.008,.035,uNucleusPulse);
        float intensity=.7+4.3*pow(uNucleusPulse,1.2);
        float swirl=1.+.07*sin(atan(p.y,p.x)*3.+r*16.-uTime*2.);
        float core=exp(-r*r*24.)*swirl;
        float halo=exp(-r*r*7.5)*.43;
        float alpha=(1.-exp(-(core+halo)*energy*intensity))*(1.-smoothstep(.65,1.,r));
        if(alpha<.002)discard;
        vec3 color=mix(vec3(.76,.012,.035),vec3(1.,.54,.18),core*core);
        gl_FragColor=vec4(color,min(alpha,1.));
      }
    `,
  }));
  nucleus.renderOrder=0;nucleus.frustumCulled=false;scene.add(nucleus);

  const orbits=new THREE.Group();
  rig.add(orbits);
  const orbitVertex=`
    uniform float uNucleusPulse;
    varying float vAngle,vDepth;
    void main() {
      vAngle=uv.x*6.2831853;
      vec4 center=modelViewMatrix*vec4(0.,0.,0.,1.);
      vec4 p=modelViewMatrix*vec4(position*(1.+uNucleusPulse*.06),1.);
      vDepth=p.z-center.z;
      gl_Position=projectionMatrix*p;
    }
  `;
  const orbitFragment=`
    uniform float uNucleusPulse,uOrbitHead,uOrbitDirection;
    varying float vAngle,vDepth;
    void main() {
      float speech=smoothstep(.008,.12,uNucleusPulse);
      float behind=mod((uOrbitHead-vAngle)*uOrbitDirection+6.2831853,6.2831853);
      float trail=exp(-behind/.55)*(1.-smoothstep(1.5,2.2,behind));
      float depth=.70+.25*clamp(vDepth,-1.,1.);
      float alpha=speech*(.45+.55*sqrt(uNucleusPulse))*(.10+trail*1.4)*depth;
      vec3 color=mix(vec3(.9,.025,.035),vec3(1.,.20,.12),trail);
    #ifdef GLOW
      alpha*=.28;
    #endif
      gl_FragColor=vec4(color,alpha);
    }
  `;
  const particleGeometry=new THREE.BufferGeometry();
  particleGeometry.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0],3));
  const particleVertex=`
    uniform float uOrbitHead,uOrbitRadius,uNucleusPulse,uViewH,uPixelRatio,uModelScale;
    void main() {
      vec3 p=vec3(cos(uOrbitHead),sin(uOrbitHead),0.)*uOrbitRadius*(1.+uNucleusPulse*.06);
      vec4 mv=modelViewMatrix*vec4(p,1.);
      gl_Position=projectionMatrix*mv;
      gl_PointSize=(.12+.035*uNucleusPulse)*projectionMatrix[1][1]*uViewH*.5/-mv.z*uPixelRatio*uModelScale;
    }
  `;
  const particleFragment=`
    uniform float uNucleusPulse;
    void main() {
      vec2 p=gl_PointCoord-.5;
      float r2=dot(p,p);
      float core=exp(-r2*160.);
      float halo=exp(-r2*18.)*.55;
      float alpha=(core+halo)*smoothstep(.008,.12,uNucleusPulse)*(.85+.45*uNucleusPulse);
      if(r2>.25||alpha<.003)discard;
      gl_FragColor=vec4(mix(vec3(1.,.008,.025),vec3(1.,.42,.35),core),min(alpha,1.));
    }
  `;
  const orbitPlanes=[];
  for(let i=0;i<6;i++) {
    const plane=new THREE.Group();
    const radius=.62+i*.095;
    const direction=i%2?1:-1;
    const orbitUniforms={...uniforms,uOrbitHead:{value:i*2.399963},uOrbitRadius:{value:radius},uOrbitDirection:{value:direction}};
    const material={uniforms:orbitUniforms,vertexShader:orbitVertex,fragmentShader:orbitFragment,
      transparent:true,depthWrite:false,depthTest:false,blending:THREE.AdditiveBlending};
    for(const halo of [true,false]) {
      const ring=new THREE.Mesh(new THREE.TorusGeometry(radius,halo?.024:.0038,6,192),
        new THREE.ShaderMaterial({...material,defines:halo?{GLOW:1}:{}}));
      ring.renderOrder=.5;ring.frustumCulled=false;plane.add(ring);
    }
    const particle=new THREE.Points(particleGeometry,new THREE.ShaderMaterial({
      ...material,vertexShader:particleVertex,fragmentShader:particleFragment,
    }));
    particle.renderOrder=.7;particle.frustumCulled=false;plane.add(particle);
    const tilt=.35+(Math.sin(i*8.73)*.5+.5)*1.9;
    plane.rotation.set(tilt,i*2.399963,i*1.618);
    orbitPlanes.push({plane,tilt,phase:i*2.399963,speed:direction*(.035+i*.009),head:orbitUniforms.uOrbitHead,travel:direction*(5.2+i*.75)});
    orbits.add(plane);
  }

  const depthTarget=new THREE.WebGLRenderTarget(1,1);
  depthTarget.depthTexture=new THREE.DepthTexture(1,1);
  uniforms.uDepth.value=depthTarget.depthTexture;

  function buildAtlas() {
    const atlas=document.createElement('canvas');
    atlas.width=1024;atlas.height=512;
    const ctx=atlas.getContext('2d');
    ctx.fillStyle='#fff';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.font='500 44px "JetBrains Mono", Consolas, monospace';
    charset.forEach((ch,i)=>ctx.fillText(ch,(i%16+.5)*64,(Math.floor(i/16)+.54)*64));
    const tex=new THREE.CanvasTexture(atlas);
    tex.minFilter=THREE.LinearMipmapLinearFilter;tex.magFilter=THREE.LinearFilter;
    return tex;
  }
  let restingCameraDistance=7.5,hasViewport=false;
  function resize() {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    hasViewport=w>0&&h>0;
    if(!hasViewport)return;
    renderer.setSize(w,h,false);
    const drawingSize=renderer.getDrawingBufferSize(new THREE.Vector2());
    depthTarget.setSize(drawingSize.x,drawingSize.y);
    camera.aspect=w/h;
    restingCameraDistance=Math.max(7.5,2.15/(Math.tan(THREE.MathUtils.degToRad(16))*camera.aspect));
    camera.position.set(0,0,restingCameraDistance);
    camera.lookAt(0,0,0);camera.updateProjectionMatrix();
    uniforms.uViewH.value=h;uniforms.uPixelRatio.value=renderer.getPixelRatio();
  }
  new ResizeObserver(resize).observe(canvas);
  const palettes=[
    {id:'vesper',name:'Vesper',color:'#42ed98',highlight:'#c6ffe0',rain:1,description:'Green code rain'},
    {id:'halcyon',name:'Halcyon',color:'#43cfff',highlight:'#d2f8ff',rain:0,description:'Glacial blue'},
    {id:'nyx',name:'Nyx',color:'#a387ff',highlight:'#f1d8ff',rain:0,description:'Violet current'},
    {id:'aurelia',name:'Aurelia',color:'#ffb34d',highlight:'#fff1cc',rain:0,description:'Molten amber'},
  ];
  function selectPalette(p) {
    uniforms.uColor.value.set(p.color);uniforms.uHighlight.value.set(p.highlight);uniforms.uRain.value=p.rain;
    document.documentElement.style.setProperty('--accent',p.color);
    $('hudName').textContent=p.name;
    for(const button of $('palettes').children) button.setAttribute('aria-checked',String(button.id===p.id));
  }
  palettes.forEach(p=>{
    const button=document.createElement('button');
    button.type='button';button.className='face';button.id=p.id;button.setAttribute('role','radio');
    button.style.setProperty('--swatch',p.color);
    button.innerHTML=`<span class="row1"><span class="sw"></span><span class="nm">${p.name}</span></span><span class="bl">${p.description}</span>`;
    button.addEventListener('click',()=>selectPalette(p));$('palettes').append(button);
  });
  selectPalette(palettes[0]);
  for(const id of ['flow','morph','response','spikes','size']) {
    $(id).addEventListener('input',()=>{$(id+'Out').textContent=($(id).value/100).toFixed(2)+'×';});
  }
  $('motion').checked=!reduced;
  const drag={active:false,yaw:0,pitch:0,x:0,y:0};
  canvas.addEventListener('pointerdown',e=>{
    drag.active=true;drag.x=e.clientX;drag.y=e.clientY;
    canvas.setPointerCapture(e.pointerId);canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove',e=>{
    if(!drag.active)return;
    drag.yaw+=(e.clientX-drag.x)*.008;drag.pitch=clamp(drag.pitch+(e.clientY-drag.y)*.005,-1.4,1.4);
    drag.x=e.clientX;drag.y=e.clientY;
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(event,()=>{drag.active=false;canvas.classList.remove('dragging');});

  __SPEAKERS__

  __WORKER_PREVIEW__
  const workerPreview=createWorkerPreview(THREE,$('workerPreview'),speakerVisuals.createSample,speakerVisuals.prepareSample);

  __AUDIO__

  __SUBTITLES__

  __DASHBOARD_ORBIT__

  __WORKER_INSPECTOR__

  __ACTIVITY__

  __CONTROLS__

  __SPOTIFY__

  const clock=new THREE.Clock();
  function stepSpeechEnv(env, raw, dt, reduced=false) {
    const x=Math.max(0, raw);
    const knee=x<=0.6 ? x : 1-0.16/(x-0.2);
    const target=reduced ? 0.65*knee : knee;
    const tau=target>env ? (reduced ? 0.22 : 0.045) : (reduced ? 0.55 : 0.22);
    return env+(target-env)*(1-Math.exp(-Math.max(0, dt)/tau));
  }
  const signal={...QUIET};
  let liquidTime=0,frameNumber=0,speechEnv=0,spikeEnergy=0,nucleusPulse=0;
  const consoles=[activityConsole,claudeActivityConsole,antigravityActivityConsole,grokActivityConsole];
  let lastDraw=null;
  function desktopFrameDue(now,preview) {
    if(document.hidden||!hasViewport){lastDraw=null;return false;}
    const phase=$('dashboardsWorkspace').dataset.phase;
    const active=speaking||drag.active||preview||phase==='opening'||phase==='closing'||
      (canvas.dataset.music&&canvas.dataset.music!=='blob')||
      speakerVisuals.helpers.some(helper=>helper.state.present)||consoles.some(panel=>panel.pending);
    // Carry fractional display frames forward (e.g. 144 Hz) without replaying a backlog.
    const interval=1000/(active?60:30);
    if(lastDraw!==null&&now-lastDraw<interval-.5)return false;
    lastDraw=lastDraw===null||now-lastDraw>=2*interval?now:lastDraw+interval;
    return true;
  }
  function frame() {
    // The VR builder replaces this callback with the headset's animation loop.
    requestAnimationFrame(frame);
    const preview=!$('controlsPanel').hidden&&!window.visualizerDashboardMenu?.open;
    if(!renderer.xr.isPresenting&&!desktopFrameDue(arguments[0],preview))return;
    const dt=Math.min(clock.getDelta(),.05);
    const target=speaking&&analyser?analyse():QUIET;
    for(const key of Object.keys(signal)) {
      const rate=target[key]>signal[key] ? .55 : .18;
      signal[key]+=(target[key]-signal[key])*(1-Math.pow(1-rate,dt*60));
    }
    if($('motion').checked)liquidTime+=dt*($('flow').value/100);
    const response=$('response').value/100;
    // Linear audio amplitude preserves syllable contrast lost in the body meter's log scale.
    let nucleusTarget=0;
    if(speaking&&analyser&&tbuf) {
      let sum=0;
      for(const sample of tbuf)sum+=sample*sample;
      const amplitude=Math.sqrt(sum/tbuf.length)/Math.max(.003,Math.pow(10,peakDb/20));
      nucleusTarget=clamp((amplitude-.015)/.985,0,1)*response;
    }
    nucleusPulse+=(nucleusTarget-nucleusPulse)*(1-Math.exp(-dt*(nucleusTarget>nucleusPulse?38:18)));
    uniforms.uNucleusPulse.value=clamp(nucleusPulse,0,1.4)*(reduced?.35:1);
    uniforms.uTime.value=liquidTime;
    uniforms.uCaptionClock.value=performance.now()/1000;
    speechEnv=stepSpeechEnv(speechEnv,target.level*response,dt,reduced);
    uniforms.uPulse.value=speechEnv;
    uniforms.uFlow.value=signal.open*response*(reduced?.35:1);
    uniforms.uSpark.value=signal.hiss*response*(reduced?.35:1);
    uniforms.uSpikes.value=$('spikes').value/100;
    spikeEnergy+=(uniforms.uPulse.value-spikeEnergy)*(1-Math.exp(-dt*(uniforms.uPulse.value>spikeEnergy?9:4.5)));
    uniforms.uSpikeEnergy.value=spikeEnergy;
    uniforms.uMorph.value=$('morph').value/100;
    uniforms.uSize.value=$('size').value/100;
    const cameraEnergy=speakerVisuals.suppressMainSpeech?0:spikeEnergy;
    camera.position.z=restingCameraDistance*(1.+Math.min(1.1,cameraEnergy*uniforms.uSpikes.value*(camera.aspect<1?.38:.29)));
    uniforms.uCameraScale.value=camera.position.z/restingCameraDistance;
    rig.rotation.set(.16*Math.sin(liquidTime*.21)+drag.pitch,liquidTime*.14+drag.yaw,.12*Math.sin(liquidTime*.17));
    for(const orbit of orbitPlanes) {
      orbit.plane.rotation.x=orbit.tilt+liquidTime*orbit.speed;
      orbit.plane.rotation.y=orbit.phase+liquidTime*orbit.speed*.7;
      if($('motion').checked)orbit.head.value=(orbit.head.value+dt*($('flow').value/100)*orbit.travel*(1.+uniforms.uNucleusPulse.value*.55))%(Math.PI*2);
    }
    speakerVisuals.update(dt);
    workerPreview.update(preview,dt);
    spotifyEqualizer.update(dt);
    workerInspector.update();
    dashboardOrbit.update(performance.now());
    subtitleFlight.update(speaking&&actx?actx.currentTime:null);
    // update() clears a full-screen canvas. Its final flight also clears the last glyph.
    for(const panel of consoles)if(panel.pending)panel.update(performance.now()/1000);
    if(preview&&++frameNumber%3===0)for(const [key] of METERS) {
      meterEls[key].bar.style.transform=`scaleX(${signal[key].toFixed(3)})`;
      meterEls[key].v.textContent=signal[key].toFixed(2);
    }
    // Test occlusion at each character's center so the surface never slices a glyph.
    speakerVisuals.depthPass(true);
    renderer.setRenderTarget(depthTarget);renderer.render(scene,camera);
    speakerVisuals.depthPass(false);
    renderer.setRenderTarget(null);renderer.render(scene,camera);
  }
  async function boot() {
    await visualizerControls.ready;
    try {await Promise.race([document.fonts.load('500 44px "JetBrains Mono"'),new Promise(r=>setTimeout(r,1500))]);}catch(error){}
    uniforms.uAtlas.value=buildAtlas();resize();requestAnimationFrame(frame);
  }
  boot();
})();
