  // Match the liquid shader on the CPU for subtitles and dashboard anchors.
  function createSurfaceSampler(geometry, uniforms) {
    const vector=(name,index)=>new THREE.Vector3().fromBufferAttribute(geometry.attributes[name],index);
    const smooth=(a,b,v)=>{const n=clamp((v-a)/(b-a),0,1);return n*n*(3-2*n);};
    const fract=value=>value-Math.floor(value);
    const needleRandom=i=>fract(Math.sin(i*127.1+37.7)*43758.5453);
    function flow(q) {
      const angle=uniforms.uTime.value*.18+.65*Math.sin(q.y*2.4-uniforms.uTime.value*.35),x=q.x,z=q.z;
      q.x=Math.cos(angle)*x+Math.sin(angle)*z;q.z=-Math.sin(angle)*x+Math.cos(angle)*z;return q;
    }
    function liquidRadius(q, t, morph, level, vowel, air) {
      const a=0.32*t;
      const c=Math.cos(a), s=Math.sin(a);
      const u=q.x*c-q.z*s, v=q.x*s+q.z*c;
      const l1=Math.sin(2.4*u+2.0*q.y-0.55*t), l2=Math.cos(2.3*v-2.1*q.y+0.43*t);
      const p=0.48*u+0.80*q.y+0.36*v, p2=-0.80*u+0.36*q.y+0.48*v;
      const lobe=(1.0-morph)*(0.55*l1+0.45*l2)+morph*(0.5*l1*l2+2.0*u*q.y*v+0.4*(u*u-v*v));
      return 1.27+0.06*level+(0.13+0.08*level)*lobe
        +0.11*level*Math.sin((4.2+2.2*vowel)*p-3.6*t)*(1.0-0.35*p*p)
        +0.04*air*(0.25+0.75*level)*Math.cos(7.5*p2-5.2*t)
        +(0.04+0.08*level)*(0.5-vowel)*(1.5*q.y*q.y-0.5);
    }
    function surface(q) {
      const t=uniforms.uTime.value,pulse=uniforms.uPulse.value,morph=uniforms.uMorph.value,open=uniforms.uFlow.value;
      const wave=.26*Math.sin(q.y*3.2+t*.48)*Math.cos(q.x*2.7-t*.23)+.22*Math.sin(q.z*3.3-t*.36)*Math.cos(q.y*2.6+t*.31)+.13*Math.cos(q.x*4.1+t*.27)*Math.sin(q.z*2.7+t*.19);
      const ripple=.045*pulse*Math.sin(q.y*10+q.x*5-t*7)+.025*uniforms.uSpark.value*Math.cos(q.z*18+t*9);
      let r=1.27+wave*morph*(1+.45*open)+ripple;
      const strength=smooth(.04,.85,pulse);
      if(strength>0) {
        const voiced=liquidRadius(q,t,Math.min(.6*morph,1),pulse,Math.min(1,open),Math.min(1,uniforms.uSpark.value));
        r+=(voiced-r)*.46*strength;
      }
      r-=smooth(.08,1.1,pulse)*uniforms.uSpikes.value*.055;
      return new THREE.Vector3(q.x*r*1.06+.12*morph*Math.sin(q.y*2.7+t*.37),q.y*r+.08*morph*Math.sin(q.z*3.1-t*.26),q.z*r*.98).multiplyScalar(1+pulse*.055);
    }
    return function point(index,weights=vector('aWeights',index)) {
      const axis=vector('aAxis',index),a=vector('aEdgeA',index),b=vector('aEdgeB',index),cell=geometry.attributes.aCell.getX(index);
      const q=flow(axis.clone().multiplyScalar(weights.x).addScaledVector(a,weights.y).addScaledVector(b,weights.z).normalize());
      flow(axis);flow(a);flow(b);
      const size=.30+1.45*Math.pow(needleRandom(cell+7),1.7);
      const movement=.72+.28*(.5+.5*Math.sin(uniforms.uTime.value*(.65+needleRandom(cell)*.55)+cell*2.17));
      const length=size*movement*(1.1+.45*uniforms.uFlow.value+.20*uniforms.uSpark.value)*uniforms.uSpikes.value;
      const tip=surface(axis).addScaledVector(axis.clone().multiply(new THREE.Vector3(1.06,1,.98)).normalize(),length);
      const spike=tip.multiplyScalar(weights.x).addScaledVector(surface(a),weights.y).addScaledVector(surface(b),weights.z);
      const p=surface(q).lerp(spike,smooth(.04,.88,uniforms.uSpikeEnergy.value)*Math.min(1,uniforms.uSpikes.value)*(.30+.45*Math.max(0,uniforms.uSpikes.value-1))*smooth(0,.88,weights.x));
      const limit=uniforms.uBodyLimit?.value;
      if(limit>0) {
        const bend=uniforms.uBend.value;
        const inv=1/Math.max(1,p.lengthSq()),x=p.x*p.x,y=p.y*p.y,z=p.z*p.z;
        p.x+=bend.x*(y-z)*inv;p.y+=bend.y*(z-x)*inv;p.z+=bend.z*(x-y)*inv;
        const r=p.length(),start=.8*limit,tail=limit-start;
        if(r>start)p.multiplyScalar((start+tail*(1-Math.exp((start-r)/tail)))/r);
      }
      return p;
    };
  }
