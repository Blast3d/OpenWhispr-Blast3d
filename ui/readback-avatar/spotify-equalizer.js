  const spotifyEqualizer=(()=>{
    const levels=new Float32Array(32),peaks=new Float32Array(32);
    const main=speakerVisuals.main.root,control=$('spotify');
    const originalLabel=canvas.getAttribute('aria-label');
    const panels=document.querySelector('.activity-panels');
    let lastSequence=-1,received=-Infinity,bands=null,visible=false,started=0;
    function receive(packet) {
      if(!Number.isSafeInteger(packet?.sequence)||packet.sequence<=lastSequence)return;
      const next=packet.bands;
      if(next!==null&&(!Array.isArray(next)||next.length!==32||
          !next.every(n=>Number.isInteger(n)&&n>=0&&n<=255)))return;
      lastSequence=packet.sequence;
      bands=next;
      received=performance.now();
    }

    // Use the liquid surface's real code, atlas, highlights and additive glow.
    // A column has two streams on a wide display and one in a narrow tab.
    const positions=[],letters=[];
    const code=geometry.attributes.aChar.array;
    for(let column=0;column<32;column++)for(let row=-6;row<=32;row++)for(let lane=0;lane<2;lane++) {
      positions.push(column,row,lane);
      letters.push(code[(letters.length*37)%code.length]);
    }
    const grid=new THREE.BufferGeometry();
    grid.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    grid.setAttribute('aChar',new THREE.Float32BufferAttribute(letters,1));
    const music={
      uAtlas:uniforms.uAtlas,uTime:uniforms.uTime,uPixelRatio:uniforms.uPixelRatio,uSize:uniforms.uSize,
      uColor:{value:new THREE.Color(palettes[0].color)},uHighlight:{value:new THREE.Color(palettes[0].highlight)},
      uLevels:{value:levels},uPeaks:{value:peaks},uViewport:{value:new THREE.Vector2()},
      uCenter:{value:0},uTop:{value:0},uMix:{value:0},uMotion:{value:1},
    };
    const vertexShader=`
      attribute float aChar;
      uniform float uLevels[32],uPeaks[32],uCenter,uTop,uPixelRatio,uMix,uTime,uMotion,uSize;
      uniform vec2 uViewport;
      varying float vChar,vAlpha,vHeat;
      void main(){
        float col=position.x,row=position.y,lane=position.z;
        float pitch=min(uViewport.x*(1.-abs(uCenter))*.84/32.,uViewport.y*.047);
        float two=step(21.,pitch);
        float size=min(pitch*mix(1.03,.61,two),uViewport.y*.033)*clamp(uSize,.78,1.16);
        float stride=size*.73;
        float rows=min(31.,floor((uViewport.y-uTop)*.57/stride));
        int band=int(col);
        float height=1.+uLevels[band]*(rows-1.);
        float peak=1.+uPeaks[band]*(rows-1.);
        bool cap=row==32.;
        float y=cap?peak+.55:row;
        float x=(col-15.5)*pitch+(lane-.5)*two*size*.51;
        vec2 target=vec2(x,y*stride-rows*stride*.38);
        float t=col*1.173+row*.63+lane*3.14;
        vec2 start=vec2(sin(t),cos(t))*stride*rows*.35;
        vec2 point=mix(start,target,uMix);
        gl_Position=vec4(vec2(uCenter,-uTop/uViewport.y)+2.*point/uViewport,0.,1.);
        float head=fract(uTime*.41+col*.391+lane*.21);
        float rain=exp(-abs(row/rows+head-1.)*12.)*uMotion;
        float tick=floor(uTime*1.45+fract(col*.39+row*.23+lane*.65));
        vChar=mod(aChar+tick*uMotion,94.);
        vHeat=cap?1.:clamp(.13+.4*rain+.55*pow(max(0.,1.-abs(height-row)*.22),2.),0.,1.);
        float light=cap?1.:clamp(height-row,0.,1.)*(.65+rain*.48+vHeat*.42);
        if(row<0.)light=clamp(height+row,0.,1.)*.38*exp(row*.38);
        vAlpha=light*step(lane,two)*uMix;
        gl_PointSize=size*uPixelRatio;
        #ifdef GLOW
          gl_PointSize*=3.6;
          vAlpha*=.78;
        #endif
      }`;
    const group=new THREE.Group();
    group.visible=false;
    for(const glowPass of [true,false]) {
      const points=new THREE.Points(grid,new THREE.ShaderMaterial({
        uniforms:music,vertexShader,fragmentShader:FRAG,defines:glowPass?{GLOW:1}:{},
        transparent:true,depthTest:false,depthWrite:false,blending:THREE.AdditiveBlending,
      }));
      points.frustumCulled=false;points.renderOrder=glowPass?1:2;group.add(points);
    }
    scene.add(group);
    function update(dt) {
      const fresh=bands&&performance.now()-received<750;
      // Readback, worker division and dashboard shortcuts need the real surface.
      const active=!!(fresh&&control.checked&&!speaking&&!speakerVisuals.neck.root.visible&&
        $('dashboardsWorkspace').hidden&&!renderer.xr.isPresenting);
      if(!active&&!visible)return;
      if(active!==visible) {
        visible=active;
        main.visible=!active;
        group.visible=active;
        canvas.setAttribute('aria-label',active?'Spotify · Vesper code equalizer':originalLabel);
        started=performance.now();
        levels.fill(0);peaks.fill(0);
      }
      if(!active)return;
      const motion=!reduced&&$('motion').checked;
      const transition=motion?Math.min(1,(performance.now()-started)/280):1;
      music.uMix.value=1-Math.pow(1-transition,3);
      music.uMotion.value=motion?1:0;
      music.uViewport.value.set(canvas.clientWidth||1,canvas.clientHeight||1);
      music.uTop.value=innerWidth<980&&panels.querySelector('.activity-panel:not([hidden])')
        ?Math.min(innerHeight*.55,panels.getBoundingClientRect().bottom-36):0;
      music.uCenter.value=main.position.x*camera.projectionMatrix.elements[0]/camera.position.z;
      for(let i=0;i<32;i++) {
        const target=bands[i]/255;
        levels[i]+=(target-levels[i])*(1-Math.exp(-dt*(motion?38:8)));
        peaks[i]=motion?Math.max(levels[i],peaks[i]-dt*.52):levels[i];
      }
    }
    return {receive,update};
  })();
