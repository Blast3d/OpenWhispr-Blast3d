  const spotifyEqualizer=(()=>{
    const main=speakerVisuals.main,control=$('spotify'),styleControl=$('spotifyStyle');
    const targetControl=$('spotifyTarget');
    const surface=$('openwhispr-bridge-manifest')?'vscode':'desktop';
    const originalLabel=canvas.getAttribute('aria-label');
    const panels=document.querySelector('.activity-panels');
    const styles=createSpotifyStyles({THREE,scene,camera,canvas});
    const labels={vesper:'Vesper code',prism:'Prism',orbit:'Orbit',cracktro:'Cracktro'};
    const levels=new Float32Array(32),peaks=new Float32Array(32);
    let lastSequence=-1,received=-Infinity,bands=null,style='vesper',progress=0,speed=0;
    let lastLabel=originalLabel,lastFrame=null;
    function receive(packet) {
      if(!Number.isSafeInteger(packet?.sequence)||packet.sequence<=lastSequence)return;
      const next=packet.bands;
      if(next!==null&&(!Array.isArray(next)||next.length!==32||
          !next.every(n=>Number.isInteger(n)&&n>=0&&n<=255)))return;
      lastSequence=packet.sequence;
      visualizerControls.syncMusic(packet.music);
      bands=next;
      received=performance.now();
    }

    // Keep each character on the original live surface. Assign nearby glyphs to
    // nearby cells once at departure, then hold those addresses through reversals.
    const positions=geometry.attributes.position,count=positions.count;
    const cellsPerBand=Math.floor(count/32);
    const addresses=new THREE.BufferAttribute(new Float32Array(count*2),2);
    geometry.setAttribute('aBandSlot',addresses);
    const order=Uint32Array.from({length:count},(_,i)=>i);
    const xs=new Float32Array(count),ys=new Float32Array(count);
    const point=new THREE.Vector3();
    function mapSurface() {
      const t=uniforms.uTime.value;
      for(let i=0;i<count;i++){
        point.fromBufferAttribute(positions,i);
        // Mirror flowUnit and the actual drag/rotation for the departure ordering.
        const angle=t*.18+.65*Math.sin(point.y*2.4-t*.35);
        const c=Math.cos(angle),s=Math.sin(angle);
        point.set(point.x*c+point.z*s,point.y,point.z*c-point.x*s)
          .applyMatrix4(main.rig.matrixWorld).project(camera);
        xs[i]=point.x;ys[i]=point.y;
      }
      order.sort((a,b)=>xs[a]-xs[b]);
      for(let band=0;band<32;band++){
        const begin=Math.floor(band*count/32),end=Math.floor((band+1)*count/32);
        order.subarray(begin,end).sort((a,b)=>ys[a]-ys[b]);
        for(let i=begin;i<end;i++)addresses.setXY(order[i],band,i-begin);
      }
      addresses.needsUpdate=true;
    }

    const music={
      uMusicColor:{value:new THREE.Color(palettes[0].color)},
      uMusicHighlight:{value:new THREE.Color(palettes[0].highlight)},
      uMusicMix:{value:0},uHandoff:{value:0},uMusicMotion:{value:1},
      uMusicLevel:{value:levels},uMusicPeak:{value:peaks},
      uMusicFrame:{value:new THREE.Vector4()},uMusicDistance:{value:1},
    };
    const barVertex=`
      attribute vec2 aBandSlot;
      uniform float uMusicLevel[32],uMusicPeak[32],uMusicMix,uHandoff,uMusicMotion,uMusicDistance;
      uniform vec4 uMusicFrame;
      void main(){
        if(uMusicMix<=0.){liquidGlyph();return;}
        float col=aBandSlot.x,slot=aBandSlot.y;
        float pitch=uMusicFrame.z,span=uMusicFrame.w;
        float front=2.+step(15.,pitch)+step(23.,pitch),side=1.+step(15.,pitch);
        float lanes=front+side,slots=${cellsPerBand}.;
        float rows=floor((slots-front*front)/lanes)-6.;
        float row=floor(slot/lanes)-5.,lane=mod(slot,lanes);
        float capSlot=slot-(rows+6.)*lanes;
        bool cap=capSlot>=0.,peak=row==rows;
        int band=int(col);
        float size=min(1.34*pitch/front,uViewH*.021)*clamp(uSize,.80,1.12);
        float stride=max(span/(rows-1.),size*.69);
        float h=max(1.3*stride,span*uMusicLevel[band]);
        float y=(row+.5)*stride;
        float shade=1.,width=pitch*.66;
        vec3 local;
        if(cap){
          // The roof is itself a grid of glyphs, seen from slightly above.
          local=vec3((mod(capSlot,front)+.5)/front-.5,0.,(floor(capSlot/front)+.5)/front-.5);
          y=h;shade=step(capSlot,front*front-.5)*(.66+.16*local.z);
        }else{
          if(lane<front){
            local=vec3((lane+.5)/front-.5,0.,.5);
            shade=.84+.20*(1.-lane/front);
          }else{
            local=vec3(.5,0.,.5-(lane-front+.5)/side);
            shade=.40;
          }
          if(peak){
            y=max(h,span*uMusicPeak[band])+stride*1.25;
            shade*=.82*smoothstep(.25,2.,(y-h)/stride-1.25);
          }else if(row<0.){
            shade*=.32*exp(row*.38)*clamp(h/stride+row,0.,1.);
          }else{
            shade*=smoothstep(-.65,.38,(h-y)/stride);
          }
        }
        // A gentle yaw brings the narrow side and top into view. Keep the
        // baseline horizontal while projecting the section through the camera.
        float yaw=.49+.12*sin(uTime*.74)*uMusicMotion;
        local*=width;
        local.xz=rotate(-yaw)*local.xz;
        local.yz=rotate(-.36)*local.yz;
        vec2 xy=uMusicFrame.xy+vec2((col-15.5)*pitch,y)+local.xy;
        float focal=projectionMatrix[1][1]*uViewH*.5;
        float z=focal-local.z;
        vec4 target=projectionMatrix*vec4(vec3(xy,-z)*(uMusicDistance/focal),1.);
        float grain=fract(aSeed*17.81);
        float lead=.095*abs((col-15.5)/15.5)+grain*.055;
        float sweep=smoothstep(lead,.85+lead,uMusicMix);
        float rain=exp(-abs(fract(uTime*.66+col*.391+lane*.23)+y/span-1.)*15.)*uMusicMotion;
        float heat=cap||peak?1.:clamp(.06+rain*.70+.60*smoothstep(h-stride*4.,h,y),0.,1.);
        float alpha=shade*(.79+.29*heat+.34*rain);
        float px=size*uPixelRatio*focal/z;
        #ifdef GLOW
          px*=2.8;
          alpha*=.78;
        #endif
        float code=mod(aChar+floor(uTime*1.35+grain)*uMusicMotion,94.);
        if(sweep<1.){
          liquidGlyph();
          float arc=sweep*(1.-sweep)*4.;
          // Unused rows flow into the column before dissolving. They never
          // shoot above the top, even in narrow portrait windows.
          float excess=peak?0.:max(0.,y-h-stride*2.);
          target.y-=projectionMatrix[1][1]*excess*(.78+.21*grain)*(uMusicDistance/focal);
          gl_Position=mix(gl_Position,target,sweep);
          gl_Position.xy+=gl_Position.w*arc*vec2(.022*sin(col*.5+grain*3.),.058*(grain-.2));
          gl_PointSize=mix(gl_PointSize,px,sweep);
          vHeat=mix(vHeat,heat,sweep)+.16*arc;
          vAlpha=mix(vAlpha,alpha,smoothstep(0.,.92,sweep));
          if(sweep>.5)vChar=code;
        }else{
          gl_Position=target;
          gl_PointSize=px;vAlpha=alpha;vHeat=heat;vChar=code;
        }
        vAlpha*=1.-uHandoff;
        if(vAlpha<=0.)gl_Position=vec4(2.,2.,2.,1.);
      }`;

    // Only the main body's draw calls opt in. Worker clones keep their shared
    // liquid shaders, geometry and private uniforms even if born mid-transition.
    for(const layer of [main.glyphs,main.glow]){
      layer.material.uniforms={...layer.material.uniforms,...music};
      layer.material.onBeforeCompile=shader=>{
        shader.vertexShader='#define MUSIC_GLYPHS\n'+shader.vertexShader+barVertex;
        shader.fragmentShader='#define MUSIC_GLYPHS\n'+shader.fragmentShader;
      };
    }
    main.skin.material.uniforms={...main.skin.material.uniforms,uMusicMix:music.uMusicMix};
    main.skin.material.onBeforeCompile=shader=>{
      shader.fragmentShader=shader.fragmentShader.replace('void main()', 'void liquidSkin()')+`
        uniform float uMusicMix;
        void main(){liquidSkin();gl_FragColor.a*=1.-smoothstep(.0,.44,uMusicMix);}
      `;
    };

    function update(dt) {
      const now=performance.now(),fresh=bands&&now-received<750;
      const target=targetControl.value;
      const blocked=renderer.xr.isPresenting||(target!=='both'&&target!==surface);
      const active=!!(fresh&&control.checked&&!speaking&&!speakerVisuals.neck.root.visible&&!blocked);
      if(!active&&!progress&&lastLabel===originalLabel){lastFrame=null;return;}
      // The liquid simulation caps dt at 50 ms. Give the transition its own
      // elapsed time on slower GPUs, without skipping it after a suspended tab.
      if(lastFrame!==null)dt=Math.min(.14,(now-lastFrame)/1000);
      lastFrame=now;
      const motion=!reduced&&$('motion').checked;
      const requested=Object.hasOwn(labels,styleControl?.value)?styleControl.value:'vesper';
      const label=active?'Spotify · '+labels[requested]+' equalizer':originalLabel;
      if(label!==lastLabel){canvas.setAttribute('aria-label',label);lastLabel=label;}
      if(progress===0||!motion){
        style=requested;
        if(progress===0)mapSurface();
      }
      const entering=active&&style===requested;
      if(blocked||!motion){
        progress=entering?1:0;
      }else{
        const rate=entering?1/.78:speaking||speakerVisuals.neck.root.visible?-1/.43:-1/.64;
        speed+=(rate-speed)*(1-Math.exp(-dt*30));
        progress=clamp(progress+speed*dt,0,1);
      }
      if(progress===0||progress===1)speed=0;
      const width=canvas.clientWidth||1,height=canvas.clientHeight||1;
      const top=innerWidth<980&&panels.querySelector('.activity-panel:not([hidden])')
        ?clamp(panels.getBoundingClientRect().bottom-canvas.getBoundingClientRect().top,0,height*.55):0;
      const center=(1+main.root.position.x*camera.projectionMatrix.elements[0]/camera.position.z)*width*.5;
      const pitch=Math.min(Math.min(center,width-center)*1.70/32,(height-top)*.054);
      const base=top+(height-top)*.725,span=(height-top)*.50;
      for(let i=0;i<32;i++){
        if(fresh)levels[i]+=(bands[i]/255-levels[i])*(1-Math.exp(-dt*(motion?38:8)));
        peaks[i]=motion?Math.max(levels[i],peaks[i]-dt*.52):levels[i];
      }
      const t=style==='vesper'?0:clamp((progress-.53)/.47,0,1);
      const mix=t*t*(3-2*t);
      music.uHandoff.value=mix;
      music.uMusicMix.value=progress;
      music.uMusicMotion.value=motion?1:0;
      music.uMusicDistance.value=camera.position.z;
      music.uMusicFrame.value.set(center-width*.5,height*.5-base,pitch,span);
      main.root.visible=mix<1;
      main.skin.material.visible=progress<.44;
      main.mask.material.visible=progress<1;
      styles.update({style,mix,motion,dt,levels,peaks,width,height,top,center,pitch,base,span,time:uniforms.uTime.value});
      const phase=progress===1?style:progress===0?'blob':'morph';
      if(canvas.dataset.music!==phase)canvas.dataset.music=phase;
      if(!progress&&!active){levels.fill(0);peaks.fill(0);}
    }
    return {receive,update};
  })();
