  function createSpotifyStyles(context) {
    const {THREE,scene,camera}=context;
    let prism,orbit,cracktro;
    const uniforms={
      uLevels:{value:null},uPeaks:{value:null},uSpan:{value:1},uPitch:{value:1},
      uMix:{value:0},uClock:{value:0},uBass:{value:0},uAir:{value:0},
    };
    const common=`
      uniform float uMix,uClock,uPitch,uSpan,uBass,uAir;
      varying vec2 vUv;
      varying vec3 vPoint;
      varying vec4 vBand;
    `;
    // One instance per frequency, with a second bank for peak holds and,
    // on the crystal stage, a third bank for the short floor reflection.
    function instances(source,count) {
      const geometry=new THREE.InstancedBufferGeometry().copy(source);
      geometry.instanceCount=count;
      geometry.setAttribute('aIndex',new THREE.InstancedBufferAttribute(
        Float32Array.from({length:count},(_,i)=>i),1));
      return geometry;
    }
    function mesh(parent,geometry,vertex,fragment,glow=false) {
      const shader=new THREE.ShaderMaterial({
        uniforms,transparent:true,depthWrite:!glow,side:THREE.DoubleSide,
        blending:glow?THREE.AdditiveBlending:THREE.NormalBlending,
        extensions:{derivatives:true},
        vertexShader:common+`
          uniform float uLevels[32],uPeaks[32];
          attribute float aIndex;
          void main(){
            vec3 p=position;
            vUv=uv;
            vBand=vec4(0.);
            ${vertex}
            vPoint=(modelViewMatrix*vec4(p,1.)).xyz;
            gl_Position=projectionMatrix*vec4(vPoint,1.);
          }
        `,
        fragmentShader:common+`
          vec3 face(){return normalize(cross(dFdx(vPoint),dFdy(vPoint)));}
          float glowLine(float d,float width){return exp(-abs(d)/width);}
          void main(){
            ${fragment}
            gl_FragColor=vec4(rgb,alpha*uMix);
          }
        `,
      });
      const object=new THREE.Mesh(geometry,shader);
      object.frustumCulled=false;
      object.renderOrder=glow?5:4;
      parent.add(object);
      return object;
    }
    const band=`
      float i=mod(aIndex,32.),level=uLevels[int(i)],peak=uPeaks[int(i)];
      float cap=step(32.,aIndex)*(1.-step(64.,aIndex));
      vBand=vec4(i/31.,level,cap,step(64.,aIndex));
    `;
    function makePrism() {
      const root=new THREE.Group();
      scene.add(root);
      const crystal=new THREE.LatheGeometry(
        [[0,0],[.74,0],[1,.035],[1,.90],[.56,.98],[0,1]].map(p=>new THREE.Vector2(...p)),6,.23);
      const tint=`
        vec3 tint=mix(vec3(.04,.94,1.),vec3(.24,.22,1.),smoothstep(.01,.48,vBand.x));
        tint=mix(tint,vec3(1.,.075,.53),smoothstep(.36,.84,vBand.x));
        tint=mix(tint,vec3(1.,.48,.13),smoothstep(.81,1.,vBand.x));
      `;
      const layout=band+`
        float x=(i-15.5)*uPitch;
        float z=-.013*x*x/uPitch;
        float h=.43*uPitch+level*(uSpan-.43*uPitch);
        float hold=.66*uPitch+peak*(uSpan-.43*uPitch);
      `;
      mesh(root,instances(crystal,96),layout+`
        float y=mix(position.y*h,hold+position.y*.14*uPitch,cap);
        vUv=vec2(uv.x*6.,position.y);
        p=vec3(x+position.x*.46*uPitch,y*mix(1.,-.32,vBand.w),z+position.z*.60*uPitch);
      `,tint+`
        vec3 n=face();
        float edge=glowLine(min(fract(vUv.x),1.-fract(vUv.x)),.047);
        float cut=smoothstep(.897,.91,vUv.y);
        float vein=glowLine(vUv.y-.58-.26*sin(vBand.x*5.+uClock*.48)-.19*n.x,.026);
        float shine=pow(max(0.,dot(n,normalize(vec3(-.6,.15,.75)))),12.);
        vec3 glass=tint*(.19+.34*vUv.y+.26*n.x+.22*vBand.y+.42*vein);
        glass+=mix(tint,vec3(1.),.47)*(.76*edge+.46*shine+.56*cut+.68*vBand.z);
        glass+=tint*(.64*glowLine(vUv.y,.047)+.8*glowLine(vUv.y-.9,.016));
        float reflection=.43*exp(-vUv.y*3.6);
        vec3 rgb=glass;
        float alpha=mix(.96,reflection,vBand.w);
      `);
      mesh(root,instances(new THREE.PlaneGeometry(1,1),32),layout+`
        p=vec3(x+position.x*4.*uPitch,h*.5+position.y*(h+5.*uPitch),z+.7*uPitch);
        vUv=vec2(position.x*4.,p.y/uPitch);
        vBand.z=h/uPitch;
      `,tint+`
        float dx=vUv.x,dy=vUv.y;
        float head=length(vec2(dx,dy-vBand.z));
        float tip=glowLine(head,.64)*(.45+vBand.y*.56);
        float seam=glowLine(dy,.044)+.34*glowLine(dy,.55);
        float aura=.18*glowLine(dx,.72)*smoothstep(-2.,0.,dy)*(1.-smoothstep(vBand.z,vBand.z+1.,dy));
        vec3 rgb=tint+vec3(.16)*tip;
        float alpha=(seam+tip+aura)*(1.-smoothstep(.1,2.,abs(dx)));
      `,true);
      return root;
    }
    function makeOrbit() {
      const root=new THREE.Group(),wheel=new THREE.Group();
      root.add(wheel);scene.add(root);
      // A swept, tilted turbine. Each blade occupies its own annular sector.
      mesh(wheel,instances(new THREE.BoxGeometry(1,1,1,1,4,1),64),band+`
        float y=position.y+.5;
        float r=mix(.414+y*(.099+.394*level),.534+.394*peak+.016*y,cap);
        float a=(i+.82*position.x)*.19634954+.32*r+uClock*.071;
        p=vec3(r*cos(a),r*sin(a),position.z*mix(.108,.055,cap));
        vUv=position.xy+vec2(.5);
      `,`
        vec3 n=face();
        float edge=glowLine(abs(vUv.x-.5)-.5,.043);
        float rim=glowLine(vUv.y-1.,.06)+.6*glowLine(vUv.y,.06);
        float inset=smoothstep(.12,.16,vUv.x)*(1.-smoothstep(.84,.88,vUv.x));
        vec3 tint=mix(vec3(.04,.89,1.),vec3(.11,.29,1.),.5-.5*cos(6.283*vBand.x));
        tint=mix(tint,vec3(1.,.52,.13),1.-smoothstep(.09,.23,vBand.x));
        float shine=.55*pow(max(0.,dot(n,normalize(vec3(-.16,.77,.65)))),9.);
        vec3 rgb=tint*(.21+.27*vBand.y+.26*vUv.y+.4*edge+.56*rim+.67*vBand.z);
        rgb+=vec3(.19,.37,.45)*shine+.34*tint*inset*glowLine(vUv.y-.8,.029);
        rgb*=.45+.60*abs(n.z);
        float alpha=.99;
      `);
      // Thin tracks stay behind the blades. The highlights travel in opposite directions.
      const track=mesh(wheel,new THREE.PlaneGeometry(2.15,2.15),'',`
        vec2 q=(vUv-.5)*2.15;
        float r=length(q),a=atan(q.y,q.x);
        float outer=pow(.5+.5*cos(3.*a-uClock*.73),10.);
        float inner=pow(.5+.5*cos(2.*a+uClock*1.25),6.);
        float ticks=step(.84,cos(128.*a))*smoothstep(.939,.947,r)*(1.-smoothstep(.963,.968,r));
        float cyan=glowLine(r-.976,.003)*(.3+outer)+.26*ticks+glowLine(r-.389,.005);
        cyan+=.33*glowLine(r-.425,.12)+outer*glowLine(r-.976,.024);
        float amber=glowLine(r-.349,.005)*(.42+inner)+inner*glowLine(r-.349,.068);
        // A transparent canvas must keep the space between the tracks clear.
        float light=max(cyan,amber);
        vec3 rgb=(vec3(.09,.72,1.)*cyan+vec3(1.,.46,.15)*amber)/max(.001,light);
        float alpha=(.84+.3*uAir)*light;
      `,true);
      track.position.z=-.057;
      const core=mesh(root,new THREE.SphereGeometry(1,48,32),`
        vBand.xyz=normalMatrix*normal;
      `,`
        vec3 n=normalize(vBand.xyz);
        float rim=max(0.,1.-abs(dot(normalize(-vPoint),n)));
        float arc=.5+.5*sin(n.x*4.+n.y*2.+uClock*.68);
        vec3 corona=mix(vec3(.024,.55,1.),vec3(.18,1.,.81),arc);
        float swirl=sin(11.*n.y+3.*sin(4.*n.x+uClock*.4)+uClock*.85);
        vec3 rgb=vec3(.005,.033,.088)+corona*(.16+.08*swirl)*pow(rim,.65);
        rgb+=corona*(1.4+uBass)*pow(rim,3.)+vec3(.79,.93,1.)*pow(rim,11.);
        float alpha=1.;
      `);
      const halo=mesh(root,new THREE.PlaneGeometry(2,2),'',`
        float r=length((vUv-.5)*2.);
        vec3 rgb=vec3(.07,.71,1.);
        float alpha=glowLine(r-.22-uBass*.056,.095)*(.37+.55*uBass);
      `,true);
      halo.position.z=-.04;
      const arc=mesh(root,new THREE.PlaneGeometry(1,1),'',`
        vec2 q=vUv-.5;
        float r=length(q),a=atan(q.y,q.x);
        float spark=pow(.5+.5*cos(a+uClock*1.46),44.);
        vec3 rgb=mix(vec3(.12,.84,1.),vec3(1.,.95,.71),spark);
        float alpha=glowLine(r-.32,.004)*(.9+spark)+spark*glowLine(r-.32,.038);
      `,true);
      return {root,wheel,core,arc};
    }
    function update(frame) {
      const {style,mix,motion,levels,peaks,width,height,top,center,pitch,base,span,time}=frame;
      if(style==='cracktro'&&mix>0&&!cracktro)cracktro=createCracktro(context);
      if(cracktro)cracktro.update(style==='cracktro'?frame:{...frame,mix:0});
      const showPrism=style==='prism'&&mix>0,showOrbit=style==='orbit'&&mix>0;
      if(prism)prism.visible=showPrism;
      if(orbit)orbit.root.visible=showOrbit;
      if(!showPrism&&!showOrbit)return;
      uniforms.uLevels.value=levels;uniforms.uPeaks.value=peaks;
      uniforms.uPitch.value=pitch;uniforms.uSpan.value=span;
      uniforms.uMix.value=mix;
      const clock=uniforms.uClock.value=motion?time:0;
      let bass=0,air=0;
      for(let i=0;i<6;i++){bass+=levels[i]/6;air+=levels[31-i]/6;}
      uniforms.uBass.value=bass;uniforms.uAir.value=air;
      // Convert CSS pixels at the focus plane without changing the shared camera.
      const unit=2*camera.position.z/(height*camera.projectionMatrix.elements[5]);
      const x=(center-width*.5)*unit;
      if(showPrism) {
        if(!prism)prism=makePrism();
        prism.position.set(x,(height*.5-base)*unit,0);
        prism.scale.setScalar(unit);
        prism.rotation.x=.18+.036*Math.sin(clock*.42);
      } else {
        if(!orbit)orbit=makeOrbit();
        const available=height-top,radius=Math.min(pitch*15.3,available*.467);
        const tilt=Math.min(1,radius/available*2.1);
        orbit.root.position.set(x,(height*.5-top-available*.466)*unit,0);
        orbit.root.scale.setScalar(unit*radius);
        orbit.wheel.rotation.set(-.44-.45*tilt+.047*Math.sin(clock*.43),.11*Math.sin(clock*.32),0);
        orbit.core.scale.setScalar(.22+.056*bass);
        orbit.arc.rotation.set(1.02,.37,clock*.35);
      }
    }
    return {update};
  }
