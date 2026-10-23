  const speakerVisuals=(()=>{
    const state=createSpeakerState(palettes,reduced);
    const root=new THREE.Group();scene.add(root);root.add(rig,nucleus);
    const helperGeometry=new THREE.BufferGeometry();
    for(const [name,attribute] of Object.entries(geometry.attributes)) {
      if(name!=='aPluckedAt')helperGeometry.setAttribute(name,attribute);
    }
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
        // Keep the depth target and atlas textures shared; only mutable values are separate.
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
    const helperRoot=copyObject(root);scene.add(helperRoot);helperRoot.visible=false;
    const helperUniforms=Object.fromEntries(Object.entries(uniforms).map(([key,value])=>[key,copyUniform(value)]));
    const main={root,rig,geometry,uniforms,glyphs,glow,mask,nucleus,orbits};
    const helper={root:helperRoot,rig:objectCopies.get(rig),geometry:helperGeometry,uniforms:helperUniforms,
      glyphs:objectCopies.get(glyphs),glow:objectCopies.get(glow),mask:objectCopies.get(mask),
      nucleus:objectCopies.get(nucleus),orbits:objectCopies.get(orbits)};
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
        float waist=pow(sin(t*3.14159265),2.);
        float radius=mix(mix(uShoulders.x,uShoulders.y,t),uWaist,waist);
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
    let suppressMainSpeech=false;
    function begin(role,id,offset=0) {
      suppressMainSpeech=role==='helper';
      state.begin(role,id,'#'+uniforms.uColor.value.getHexString(),offset);
    }
    let lastUpdate=performance.now();
    function update() {
      const now=performance.now();
      state.update((now-lastUpdate)/1000);lastUpdate=now;
      state.ensureContrast('#'+uniforms.uColor.value.getHexString());
      for(const [original,copy] of uniformCopies) {
        if(original.value?.isColor)copy.value.copy(original.value);else copy.value=original.value;
      }
      helperUniforms.uColor.value.set(state.palette.color);
      helperUniforms.uHighlight.value.set(state.palette.highlight);
      for(const [original,copy] of objectCopies)copy.quaternion.copy(original.quaternion);
      const split=state.split,portrait=camera.aspect<1,division=state.division;
      const consoleOffset=innerWidth>=980&&(!$('activityPanel').hidden||!$('claudeActivityPanel').hidden)?.85:0;
      root.position.set(consoleOffset+(portrait?-.18*split:-.72*split),portrait?.68*split:0,0);
      const stretch=.10*division.stretch;
      root.scale.set(portrait?1-stretch*.45:1+stretch,portrait?1+stretch:1-stretch*.45,1-stretch*.25);
      axis.set(portrait?.9:2.77,portrait?-2.23:.26,.15);
      const distance=axis.length();axis.normalize();
      helperRoot.position.copy(root.position).addScaledVector(axis,1.18+(distance-1.18)*split);
      const helperScale=.04+.41*division.growth;
      helperRoot.scale.setScalar(helperScale);
      helperRoot.visible=split>0;
      helperUniforms.uModelScale.value=helperRoot.scale.x;
      const daughterRadius=1.27*helperScale;
      neckRoot.visible=division.neck>0&&split>0;
      neckUniforms.uStart.value.copy(root.position).addScaledVector(axis,.96*(1+stretch));
      neckUniforms.uEnd.value.copy(helperRoot.position).addScaledVector(axis,-daughterRadius*.55);
      side.crossVectors(forward,axis).normalize();up.crossVectors(axis,side);
      neckUniforms.uSide.value.copy(side);neckUniforms.uUp.value.copy(up);
      neckUniforms.uShoulders.value.set(.46,daughterRadius*.64);
      neckUniforms.uWaist.value=division.waist;
      neckUniforms.uOpacity.value=division.neck;
      neckUniforms.uDaughterColor.value.copy(helperUniforms.uColor.value);
      neckUniforms.uDaughterHighlight.value.copy(helperUniforms.uHighlight.value);
      if(suppressMainSpeech)for(const key of energyKeys)uniforms[key].value=0;
      if(state.role!=='helper')for(const key of energyKeys)helperUniforms[key].value=0;
      // Frame the two bodies above the enlarged caption band, including speech spikes.
      if(split>0) {
        const halfHeight=Math.tan(THREE.MathUtils.degToRad(16));
        // Reserve extra reach from control limits, never the current syllable's energy.
        const response=$('response').value/100;
        const extraSpike=.45*1.75*Math.max(0,uniforms.uSpikes.value*(1.1+.65*response)-1.75);
        const extraSurface=.45*.7*Math.max(0,uniforms.uMorph.value*(1+.45*response)-1.45);
        const extraReach=extraSpike+extraSurface;
        const fitted=portrait?Math.max(10.8, (2.45+extraReach)/(halfHeight*camera.aspect)):
          (3.85+consoleOffset+extraReach)/(halfHeight*camera.aspect);
        camera.position.z=Math.max(camera.position.z,restingCameraDistance+(fitted-restingCameraDistance)*split);
        helperUniforms.uCameraScale.value=uniforms.uCameraScale.value=camera.position.z/restingCameraDistance;
      }
      scene.updateMatrixWorld(true);camera.updateMatrixWorld(true);
    }
    function depthPass(depth) {
      for(const speaker of [main,helper]) {
        speaker.glyphs.visible=speaker.glow.visible=speaker.nucleus.visible=speaker.orbits.visible=!depth;
        speaker.mask.visible=depth;
      }
      neckGlyphs.visible=neckGlow.visible=!depth;neckMask.visible=depth;
    }
    return {main,helper,begin,end:()=>state.end(),update,depthPass,
      get active(){return state.role==='helper'?helper:main;},
      get suppressMainSpeech(){return suppressMainSpeech;},
    };
  })();
