  const speakerVisuals=(()=>{
    const root=new THREE.Group();scene.add(root);root.add(rig,nucleus);
    const main={root,rig,geometry,uniforms,glyphs,glow,mask,skin,nucleus,orbits};
    const helpers=[],workers=new Map(),resetListeners=new Set(),baseFar=camera.far;
    const streams=createCodeStreams(THREE,scene,camera,uniforms.uAtlas);
    function makeHelper(id,name,sample=false) {
      const helperGeometry=new THREE.BufferGeometry();
      for(const [key,attribute] of Object.entries(geometry.attributes)) {
        if(key!=='aPluckedAt')helperGeometry.setAttribute(key,attribute);
      }
      const plucked=new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count).fill(-100),1);
      plucked.setUsage(THREE.DynamicDrawUsage);helperGeometry.setAttribute('aPluckedAt',plucked);
      const uniformCopies=new Map(),objectCopies=new Map();
      function copyUniform(original) {
        if(!uniformCopies.has(original)) {
          const value=original.value;
          uniformCopies.set(original,{value:value?.isColor?value.clone():value});
        }
        return uniformCopies.get(original);
      }
      function copyObject(original) {
        const copy=original.clone(false);objectCopies.set(original,copy);
        if(original.material) {
          // Immutable geometry and textures are shared; every worker owns mutable values.
          const material=original.material;
          copy.material=new THREE.ShaderMaterial({
            vertexShader:material.vertexShader,fragmentShader:material.fragmentShader,defines:{...material.defines},
            transparent:material.transparent,depthWrite:material.depthWrite,depthTest:material.depthTest,
            blending:material.blending,side:material.side,colorWrite:material.colorWrite,
            uniforms:Object.fromEntries(Object.entries(original.material.uniforms).map(([key,value])=>[key,copyUniform(value)])),
          });
        }
        if(original===glyphs||original===glow)copy.geometry=helperGeometry;
        for(const child of original.children)copy.add(copyObject(child));
        return copy;
      }
      const helperRoot=copyObject(root);helperRoot.visible=false;
      const helper={id,name,index:sample?0:helpers.length,state:createSpeakerState(palettes,reduced),
        root:helperRoot,rig:objectCopies.get(rig),geometry:helperGeometry,
        uniforms:Object.fromEntries(Object.entries(uniforms).map(([key,value])=>[key,copyUniform(value)])),
        glyphs:objectCopies.get(glyphs),glow:objectCopies.get(glow),mask:objectCopies.get(mask),skin:objectCopies.get(skin),
        nucleus:objectCopies.get(nucleus),orbits:objectCopies.get(orbits),uniformCopies,objectCopies,
        updatedAt:performance.now(),orbitClock:0,orbitPace:{value:0,speed:0},view:'',reach:0,
        bend:new THREE.Vector3()};
      if(!sample) {
        scene.add(helperRoot);
        helpers.push(helper);
        workers.set(id,helper);
      }
      return helper;
    }
    // The flow dial advances one shared timebase. Each body has its own
    // wave speeds, lobe directions and roll, independent of its flight clock.
    function prepareSurface(helper) {
      for(const [original,copy] of helper.uniformCopies) {
        if(original.value?.isColor)copy.value.copy(original.value);else copy.value=original.value;
      }
      helper.uniforms.uColor.value.set(helper.state.palette.color);
      helper.uniforms.uHighlight.value.set(helper.state.palette.highlight);
      for(const [original,copy] of helper.objectCopies)if(original!==rig)copy.quaternion.copy(original.quaternion);
      if(helper!==activeHelper)for(const key of energyKeys)helper.uniforms[key].value=0;
      const phase=(helper.index+1)*2.399963;
      const t=phase*3.7+flowClock.time*(.94+.21*Math.sin(phase));
      helper.uniforms.uTime.value=t+.24*Math.sin(.63*t+phase);
      helper.uniforms.uMorph.value*=liquidity;
      const bend=.19*helper.uniforms.uMorph.value;
      helper.uniforms.uBend.value=helper.bend.set(
        bend*Math.sin(t*.78+phase),
        bend*Math.cos(t*(.65+.16*Math.cos(phase))-phase),
        bend*Math.sin(t*1.04+phase*2));
      // Follow user drags without inheriting the lead's automatic rotation.
      helper.rig.rotation.set(drag.pitch+.55*Math.cos(phase+.34*t),
        drag.yaw+t*.23*Math.cos(phase),phase+.37*Math.sin(.46*t+phase));
    }
    // A sample owns the same materials as a worker but has no activity,
    // speech identity, inspector entry, idle timer or collision slot.
    function createSample() {
      const sample=makeHelper('preview','Worker preview',true);
      sample.state.begin('helper',sample.id,'#'+uniforms.uColor.value.getHexString(),2);
      sample.root.visible=true;
      return sample;
    }
    function prepareSample(sample) {
      sample.state.ensureContrast('#'+uniforms.uColor.value.getHexString());
      prepareSurface(sample);
      sample.uniforms.uBodyLimit.value=2.3;
      sample.root.scale.setScalar(workerSize*.94);
      const angle=flightClock.time*.85;
      sample.root.position.set(.87*Math.sin(angle),.18*Math.sin(2*angle),.24*Math.cos(angle));
    }
    // One reusable sleeve joins the two code surfaces until its waist closes.
    const neckRoot=new THREE.Group();scene.add(neckRoot);neckRoot.visible=false;
    const neckValues=[],neckChars=[],neckSeeds=[],neckIndices=[];
    const neckRows=32,neckColumns=40;
    for(let row=0;row<=neckRows;row++)for(let column=0;column<neckColumns;column++) {
      const angle=column/neckColumns*Math.PI*2;
      neckValues.push(row/neckRows,Math.cos(angle),Math.sin(angle));
      neckChars.push((row*17+column*7)%94);neckSeeds.push(((row*71+column*19)%997)/997);
      if(row<neckRows) {
        const a=row*neckColumns+column,b=row*neckColumns+(column+1)%neckColumns;
        neckIndices.push(a,a+neckColumns,b,b,a+neckColumns,b+neckColumns);
      }
    }
    const neckGeometry=new THREE.BufferGeometry();
    neckGeometry.setAttribute('position',new THREE.Float32BufferAttribute(neckValues,3));
    neckGeometry.setAttribute('aChar',new THREE.Float32BufferAttribute(neckChars,1));
    neckGeometry.setAttribute('aSeed',new THREE.Float32BufferAttribute(neckSeeds,1));
    const neckDepthGeometry=neckGeometry.clone();neckDepthGeometry.setIndex(neckIndices);
    const neckUniforms={...uniforms,
      uStart:{value:new THREE.Vector3()},uEnd:{value:new THREE.Vector3()},
      uSide:{value:new THREE.Vector3()},uUp:{value:new THREE.Vector3()},
      uShoulders:{value:new THREE.Vector2()},uWaist:{value:0},uOpacity:{value:0},
      uDaughterColor:{value:new THREE.Color()},uDaughterHighlight:{value:new THREE.Color()},
    };
    const neckShape=`
      uniform vec3 uStart,uEnd,uSide,uUp;
      uniform vec2 uShoulders;
      uniform float uWaist;
      vec3 neckPoint() {
        float t=position.x;
        float middle=clamp(.5+.22*(uShoulders.x-uShoulders.y)/max(.001,uShoulders.x+uShoulders.y),.32,.68);
        float s=pow(t,-.69314718/log(middle));
        float pinch=pow(max(0.,sin(s*3.14159265)),1.35);
        float radius=mix(uShoulders.x,uShoulders.y,smoothstep(0.,1.,t))*(1.-pinch*(1.-uWaist));
        return mix(uStart,uEnd,t)+(uSide*position.y+uUp*position.z)*radius;
      }
    `;
    const neckVertex=neckShape+`
      uniform sampler2D uDepth;
      uniform float uTime,uSize,uViewH,uPixelRatio,uCameraScale,uRain,uOpacity;
      attribute float aChar,aSeed;
      varying float vChar,vAlpha,vHeat,vAlong;
      void main() {
        vec3 p=neckPoint();
        vec3 n=normalize(normalMatrix*(uSide*position.y+uUp*position.z));
        vec4 mv=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*mv;
        float facing=max(n.z,0.);
        float rim=pow(1.-facing,2.2);
        float light=.27+.62*max(dot(n,normalize(vec3(-.4,.6,1.))),0.);
        float headY=1.5-fract(uTime*(.16+aSeed*.3)+aSeed*13.7)*3.9;
        float d=p.y-headY;
        float trail=step(0.,d)*exp(-d*3.);
        float drop=exp(-abs(d)*40.);
        float rain=mix(1.,.45+trail*1.4+drop*2.4,uRain);
        vAlpha=(light+.30*rim)*rain*smoothstep(-.1,.16,n.z)*uOpacity;
        vec3 screen=gl_Position.xyz/gl_Position.w*.5+.5;
        vAlpha*=step(screen.z-.0001,texture2D(uDepth,screen.xy).r);
        vHeat=clamp(.40*rim+drop*.65*uRain,0.,1.);
        float tick=floor(uTime*3.+aSeed*7.);
        float change=step(.94,fract(sin(tick*12.9+aSeed*78.2)*4375.5));
        vChar=mod(aChar+change*floor(aSeed*93.),94.);vAlong=position.x;
        float px=.054*uSize*projectionMatrix[1][1]*uViewH*.5/-mv.z*uPixelRatio*uCameraScale;
      #ifdef GLOW
        px*=2.5;
      #endif
        gl_PointSize=px;
      }
    `;
    const neckFragment=FRAG.replace('uniform vec3 uColor,uHighlight;',
      'uniform vec3 uColor,uHighlight,uDaughterColor,uDaughterHighlight; varying float vAlong;')
      .replace('vec3 color=mix(uColor,uHighlight,vHeat);',
        'float blend=smoothstep(.15,.85,vAlong); vec3 color=mix(mix(uColor,uDaughterColor,blend),mix(uHighlight,uDaughterHighlight,blend),vHeat);');
    const neckOptions={uniforms:neckUniforms,vertexShader:neckVertex,fragmentShader:neckFragment,
      transparent:true,depthWrite:false,depthTest:false,blending:THREE.AdditiveBlending};
    const neckGlyphs=new THREE.Points(neckGeometry,new THREE.ShaderMaterial(neckOptions));
    const neckGlow=new THREE.Points(neckGeometry,new THREE.ShaderMaterial({...neckOptions,defines:{GLOW:1}}));
    const neckMask=new THREE.Mesh(neckDepthGeometry,new THREE.ShaderMaterial({uniforms:neckUniforms,
      vertexShader:neckShape+'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(neckPoint(),1.);}',
      fragmentShader:'void main(){gl_FragColor=vec4(0.);}',colorWrite:false,depthWrite:true,side:THREE.DoubleSide}));
    neckGlyphs.renderOrder=2;neckGlow.renderOrder=1;neckMask.renderOrder=-1;
    for(const object of [neckMask,neckGlow,neckGlyphs]){object.frustumCulled=false;neckRoot.add(object);}
    const axis=new THREE.Vector3(),side=new THREE.Vector3(),up=new THREE.Vector3(),forward=new THREE.Vector3(0,0,1);
    const energyKeys=['uPulse','uFlow','uSpark','uSpikeEnergy','uNucleusPulse'];
    let suppressMainSpeech=false,activeHelper=null;
    // Critically damped easing: exact for any frame length, with no jump in speed.
    function ease(state,target,stiffness,seconds) {
      const offset=state.value-target,pull=(state.speed+stiffness*offset)*seconds,fade=Math.exp(-stiffness*seconds);
      state.value=target+(offset+pull)*fade;state.speed=(state.speed-stiffness*pull)*fade;
    }
    // Round the crossover when a different surface becomes the nearest limit.
    // The blend stays below both bounds and never extrapolates through an edge.
    function softLimit(a,b,width) {
      const overlap=Math.max(0,width-Math.abs(a-b));
      return Math.min(a,b)-overlap*overlap/(4*width);
    }
    function showHelper(workerId,name,offset=0) {
      offset=Number.isFinite(offset)?Math.max(0,offset):0;
      let helper=workers.get(workerId);
      if(!helper&&workerId.startsWith('orchestrator:')) {
        // A dispatch has a new ID every time. Reuse its orbit and GPU buffers once it has returned.
        helper=helpers.find(item=>item.dispatch&&!item.state.present);
        if(helper) {
          workers.delete(helper.id);helper.state.reset();
          helper.id=workerId;helper.name=name;helper.dispatch=null;helper.orbitClock=0;helper.contact=null;
          helper.orbitPace.value=helper.orbitPace.speed=0;workers.set(workerId,helper);
        }
      }
      if(!helper)helper=makeHelper(workerId,name);
      else {
        const now=performance.now();
        helper.state.update(Math.max(0,(now-helper.updatedAt)/1000),{recall:false});helper.updatedAt=now;
      }
      if(!helper.state.present)helper.state.wait=0;
      helper.state.begin('helper',workerId,'#'+uniforms.uColor.value.getHexString(),offset);
      return helper;
    }
    function begin(role,id,offset=0,identity) {
      suppressMainSpeech=role==='helper';
      end();
      if(role!=='helper')return;
      const workerId=typeof identity?.id==='string'&&identity.id.trim()&&identity.id.length<=256?identity.id:'helper:unknown';
      activeHelper=showHelper(workerId,typeof identity?.name==='string'?identity.name.slice(0,80):'Worker',offset);
    }
    function end() {
      if(activeHelper&&!activeHelper.dispatch?.active)activeHelper.state.end();
      activeHelper=null;
    }
    function syncWorkers(provider,name,sessions,observedSince) {
      const running=new Set(),now=performance.now();
      for(const session of sessions) {
        const job=session?.worker;
        if(job?.provider!==provider||typeof job.id!=='string'||!/^[a-f\d]{32}$/.test(job.id))continue;
        const id='orchestrator:'+job.id;
        const active=job.status==='in_progress';
        if(!active&&job.status!=='finished'&&job.status!=='failed')continue;
        let helper=workers.get(id);
        const prior=helper?.dispatch;
        if(prior&&(Date.parse(job.updatedAt)<Date.parse(prior.updatedAt)||
            (active&&prior.status!=='in_progress'&&job.updatedAt===prior.updatedAt))) {
          if(prior.active)running.add(id);
          continue;
        }
        if(active)running.add(id);
        if(!helper) {
          // Recover running work on connection. Only animate a first-seen terminal job if it
          // actually started between live snapshots (a fast job can finish between two polls).
          if(!active&&(job.restored||!(Date.parse(job.startedAt)>=observedSince)))continue;
          helper=showHelper(id,name);
        } else if(active&&!helper.dispatch?.active)showHelper(id,name);
        const teamId=/^[a-f0-9]{32}$/.test(job.teamId||'')?job.teamId:null;
        const teamRole=teamId?job.teamRole:null;
        if(prior?.active===active&&prior.status===job.status&&prior.updatedAt===job.updatedAt&&
           prior.teamId===teamId&&prior.teamRole===teamRole)continue;
        helper.dispatch={provider,active,status:job.status,startedAt:job.startedAt,updatedAt:job.updatedAt,teamId,teamRole,
          restored:!!job.restored,
          pulseAt:job.restored||!Number.isFinite(observedSince)?-Infinity:now};
        if(!active&&helper!==activeHelper)helper.state.end();
      }
      for(const helper of helpers) {
        const job=helper.dispatch;
        if(job?.provider===provider&&job.active&&!running.has(helper.id)) {
          job.active=false;
          if(helper!==activeHelper)helper.state.end();
        }
      }
    }
    let lastUpdate=performance.now(),workerFit=null,shellClock=0;
    const shellPace={value:1,speed:0};
    const flightClock={time:0,rate:1},flowClock={time:0,rate:1};
    let workerSize=1,liquidity=1;
    function update() {
      const now=performance.now(),frameSeconds=Math.max(0,(now-lastUpdate)/1000);lastUpdate=now;
      const orbitMotion=!reduced&&$('motion').checked;
      const dt=orbitMotion?Math.min(frameSeconds,.065):0;
      const travel=advanceWorkerClock(flightClock,$('workerSpeed').value/100,dt);
      advanceWorkerClock(flowClock,$('workerFlow').value/100,dt*$('flow').value/100);
      workerSize=$('workerSize').value/100;
      liquidity=$('workerLiquid').value/100;
      // The lanes' shared rocking pauses with a speaking worker, so that worker holds truly still.
      const rocking=shellPace.value;
      ease(shellPace,activeHelper?0:1,activeHelper?9:3.5,frameSeconds);
      if(activeHelper&&shellPace.value<.002){shellPace.value=0;shellPace.speed=0;}
      shellClock+=travel*(rocking+shellPace.value)/2;
      const mainColor='#'+uniforms.uColor.value.getHexString();
      const envelope=workerSurfaceRadius({morph:uniforms.uMorph.value,response:$('response').value/100,
        spikes:uniforms.uSpikes.value,size:uniforms.uSize.value});
      // Lanes clear the resting body. Following live speech shoved every worker on each syllable.
      const mainRadius=workerSurfaceRadius({morph:uniforms.uMorph.value,response:0,spikeEnergy:0,
        spikes:uniforms.uSpikes.value,size:uniforms.uSize.value})*1.1;
      let forming=null;
      const pendingBirth=helpers.find(helper=>helper.state.present&&helper.state.progress===0&&(helper.state.idleUntil===null||helper.state.idleUntil>now))||null;
      let transition=helpers.find(helper=>helper.state.recalling||helper.state.progress>0&&helper.state.progress<1)||pendingBirth;
      for(const helper of helpers) {
        const elapsed=Math.max(0,(now-helper.updatedAt)/1000);
        // Birth and return reuse one corridor; a renewed invocation can reverse it safely.
        if(transition&&transition!==helper&&helper.state.progress===0)helper.state.wait=Math.max(helper.state.wait,elapsed);
        helper.state.update(elapsed,{recall:reduced||transition===helper||!transition});helper.updatedAt=now;
        const moving=helper.state.recalling||helper.state.progress>0&&helper.state.progress<1;
        if(transition===helper&&!moving)transition=pendingBirth!==helper&&pendingBirth?.state.present?pendingBirth:null;
        if(!transition&&moving)transition=helper;
        helper.state.ensureContrast(mainColor);
        // A speaking worker eases to a halt where it is, then eases back up to its flying pace.
        // Frame time, not this body's own elapsed time: begin() restarts that mid-frame, which skipped a step.
        const flying=helper!==activeHelper&&helper.state.present,pace=helper.orbitPace,before=pace.value;
        ease(pace,flying?1:0,flying?3.5:9,frameSeconds);
        if(!flying&&pace.value<.002){pace.value=0;pace.speed=0;}
        helper.orbitClock+=travel*(before+pace.value)/2;
        if(!forming&&helper.state.progress>0&&helper.state.progress<1)forming=helper;
        prepareSurface(helper);
        if(helper.dispatch&&!reduced&&orbitMotion) {
          const pulse=Math.max(0,1-(now-helper.dispatch.pulseAt)/700);
          helper.uniforms.uNucleusPulse.value=Math.max(helper.uniforms.uNucleusPulse.value,pulse*.65);
        }
      }
      const division=forming?.state.division;
      const consoleWidth=innerWidth>=980&&['activityPanel','claudeActivityPanel','antigravityActivityPanel','grokActivityPanel'].some(id=>$(id)&&!$(id).hidden)?Math.min(330,Math.max(260,innerWidth*.28))+36:0;
      const halfHeight=Math.tan(THREE.MathUtils.degToRad(16));
      const panelFraction=consoleWidth/innerWidth,viewHalfWidth=halfHeight*camera.aspect;
      const horizontal=viewHalfWidth*(1-panelFraction);
      const centerOffset=z=>panelFraction*z*viewHalfWidth;
      const consoleOffset=centerOffset(camera.position.z);
      root.position.set(consoleOffset,0,0);
      const stretch=division?.stretch*.085-division?.recoil*.04||0;
      root.scale.set(Math.exp(-stretch/2),Math.exp(stretch),Math.exp(-stretch/2));
      for(const helper of helpers) {
        const point=workerOrbitPosition(helper.index,helper.orbitClock,helper.state.progress,mainRadius,true,shellClock);
        helper.root.position.set(root.position.x+point.x,root.position.y+point.y,root.position.z+point.z);
        helper.root.visible=helper.state.progress>0;
        // Grow the visible body independently of the orbit. Increasing the lane radius
        // would make the camera fit zoom the entire change back out.
        helper.scaleTarget=5*workerSize*Math.min(.45,WORKER_ORBIT.helperRadius/envelope)*helper.state.division.growth;
      }
      if(suppressMainSpeech)for(const key of energyKeys)uniforms[key].value=0;
      const speechDistance=camera.position.z,body=WORKER_ORBIT.helperRadius;
      // Camera distance at which a body at this point stays inside the view and clear of the activity column.
      const distanceFor=(x,y,z)=>Math.max(z+(Math.abs(y)+body)/halfHeight,
        (x+body+viewHalfWidth*z)/horizontal,
        (body-x-(2*panelFraction-1)*viewHalfWidth*z)/horizontal,
        z+body+camera.near);
      // Frame whole lanes, not momentary positions: the present-position fit resized and shifted
      // every worker whenever any one of them neared an edge. Present positions remain a floor.
      const view=[mainRadius,viewHalfWidth,panelFraction].join();
      let lanes=0,present=0;
      for(const helper of helpers)if(helper.root.visible) {
        if(helper.view!==view) {
          helper.view=view;helper.reach=0;
          workerOrbitReach(helper.index,mainRadius,(x,y,z)=>{helper.reach=Math.max(helper.reach,distanceFor(x,y,z));});
        }
        lanes=Math.max(lanes,helper.reach);
        const p=helper.root.position;
        present=Math.max(present,distanceFor(p.x-root.position.x,p.y,p.z));
      }
      const visible=lanes>0;
      if(!visible)workerFit=null;
      else if(workerFit===null||reduced)workerFit={value:lanes,speed:0};
      else ease(workerFit,lanes,lanes>workerFit.value?7:3,frameSeconds);
      let fitted=speechDistance;
      if(visible)fitted=Math.max(fitted,workerFit.value,present)*1.04;
      // Contract only the satellites into the current view. Moving them toward
      // the camera by the same ratio preserves their projected orbit and size.
      for(const helper of helpers)if(helper.root.visible) {
        // Start inside the parent. Change depth and radius together to preserve
        // the projected path while the daughter eases into the foreground.
        const pose=helper.state.division;
        const foreground=pose.depth,renderScale=foreground*speechDistance/fitted;
        helper.root.position.x=root.position.x*foreground+(helper.root.position.x-root.position.x)*renderScale;
        helper.root.position.y*=renderScale;
        helper.root.position.z=speechDistance*(1-foreground)+helper.root.position.z*renderScale;
        helper.root.scale.setScalar(helper.scaleTarget*renderScale);
        const pull=(pose.stretch*.19-pose.recoil*.115)*Math.cos(2*Math.atan2(helper.root.position.y,
          helper.root.position.x-root.position.x*foreground));
        helper.root.scale.x*=Math.exp(pull);helper.root.scale.y*=Math.exp(-pull);
        // Model scale already includes the fitted scale. Keep small glyphs legible.
        helper.uniforms.uCameraScale.value=uniforms.uCameraScale.value*Math.pow(renderScale,.2);
      }
      const left=(2*panelFraction-1)*viewHalfWidth;
      stepCellContacts(main,helpers,activeHelper,speechDistance,frameSeconds,orbitMotion,
        {left:left*speechDistance,right:viewHalfWidth*speechDistance,top:halfHeight*speechDistance});
      // Actual world-space clearance to each frustum plane and neighboring cell.
      // Reserve room for the code itself and soften peaks before shrinking a whole body.
      for(const helper of helpers)if(helper.root.visible) {
        const p=helper.root.position,d=speechDistance-p.z;
        let room=Math.min((halfHeight*d-Math.abs(p.y))/Math.hypot(1,halfHeight),
          (viewHalfWidth*d-p.x)/Math.hypot(1,viewHalfWidth),(p.x-left*d)/Math.hypot(1,left),
          d-camera.near);
        for(const other of helpers)if(other!==helper&&other.root.visible)
          room=softLimit(room,.49*p.distanceTo(other.root.position),.04);
        const padding=.12*uniforms.uSize.value;
        const size=helper.root.scale;
        const span=Math.max(size.x,size.y,size.z);
        if(span>0)size.multiplyScalar(softLimit(1,Math.max(0,room)/((1.6+padding)*span),.16));
        const scale=Math.max(size.x,size.y,size.z);
        helper.uniforms.uModelScale.value=scale;
        helper.uniforms.uBodyLimit.value=scale>0?room/scale-padding:0;
      }
      neckRoot.visible=!!division&&division.neck>0;
      if(neckRoot.visible) {
        axis.copy(forming.root.position).sub(root.position);
        const length=axis.length();
        if(length<.0001)axis.set(0,0,1);else axis.normalize();
        const daughterRadius=1.27*forming.root.scale.z;
        // Ease both ends into their surfaces without inverting the neck when close.
        const start=.86*(1+stretch),end=daughterRadius*.55;
        const tuck=Math.pow(1+Math.pow((start+end)/Math.max(.0001,.85*length),4),-.25);
        neckUniforms.uStart.value.copy(root.position).addScaledVector(axis,start*tuck);
        neckUniforms.uEnd.value.copy(forming.root.position).addScaledVector(axis,-end*tuck);
        side.crossVectors(forward,axis);
        if(side.lengthSq()<.0001)side.set(1,0,0);else side.normalize();
        up.crossVectors(axis,side);
        neckUniforms.uSide.value.copy(side);neckUniforms.uUp.value.copy(up);
        neckUniforms.uShoulders.value.set(.72*division.neck,daughterRadius*.85*division.neck);
        neckUniforms.uWaist.value=division.waist;neckUniforms.uOpacity.value=division.neck;
        neckUniforms.uDaughterColor.value.copy(forming.uniforms.uColor.value);
        neckUniforms.uDaughterHighlight.value.copy(forming.uniforms.uHighlight.value);
      }
      if(camera.far!==baseFar){camera.far=baseFar;camera.updateProjectionMatrix();}
      scene.updateMatrixWorld(true);camera.updateMatrixWorld(true);
      streams.update(orbitMotion?communicationLinks(main,helpers,activeHelper):[],now/1000,
        (uniforms.uViewH?.value||700)*(uniforms.uPixelRatio?.value||1),renderer.xr.isPresenting);
    }
    function depthPass(depth) {
      if(streams.layer)streams.layer.visible=!depth&&streams.layer.geometry.drawRange.count>0;
      for(const speaker of [main,...helpers]) {
        speaker.glyphs.visible=speaker.glow.visible=!depth;
        // Quiet workers keep their code bodies, not invisible inner-effect draws.
        speaker.nucleus.visible=speaker.orbits.visible=!depth&&speaker.uniforms.uNucleusPulse.value>.008;
        speaker.skin.visible=!depth;
        speaker.mask.visible=depth;
      }
      neckGlyphs.visible=neckGlow.visible=!depth;neckMask.visible=depth;
    }
    function reset() {
      streams.reset();main.contact=null;
      for(const helper of helpers) {
        helper.state.reset();helper.root.visible=false;
        scene.remove(helper.root);
        // Detach shared attributes before disposal so the renderer retains the main body's buffers.
        for(const key of Object.keys(helper.geometry.attributes))if(key!=='aPluckedAt')helper.geometry.deleteAttribute(key);
        helper.geometry.dispose();
        for(const copy of helper.objectCopies.values())copy.material?.dispose();
      }
      helpers.length=0;workers.clear();activeHelper=null;neckRoot.visible=false;
      camera.far=baseFar;camera.updateProjectionMatrix();
      for(const listener of resetListeners)listener();
    }
    return {main,helpers,streams,neck:{root:neckRoot,uniforms:neckUniforms},begin,end,syncWorkers,update,depthPass,reset,
      createSample,prepareSample,
      onReset(listener){resetListeners.add(listener);return()=>resetListeners.delete(listener);},
      get helper(){return helpers[0]||null;},
      get active(){return activeHelper||main;},
      get suppressMainSpeech(){return suppressMainSpeech;},
    };
  })();
