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
    function surface(q) {
      const t=uniforms.uTime.value,pulse=uniforms.uPulse.value,morph=uniforms.uMorph.value,open=uniforms.uFlow.value;
      const wave=.26*Math.sin(q.y*3.2+t*.48)*Math.cos(q.x*2.7-t*.23)+.22*Math.sin(q.z*3.3-t*.36)*Math.cos(q.y*2.6+t*.31)+.13*Math.cos(q.x*4.1+t*.27)*Math.sin(q.z*2.7+t*.19);
      const ripple=.045*pulse*Math.sin(q.y*10+q.x*5-t*7)+.025*uniforms.uSpark.value*Math.cos(q.z*18+t*9);
      const r=1.27+wave*morph*(1+.45*open)+ripple-smooth(.08,1.1,pulse)*uniforms.uSpikes.value*.055;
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
      return surface(q).lerp(spike,smooth(.025,.9,uniforms.uSpikeEnergy.value)*Math.min(1,uniforms.uSpikes.value));
    };
  }
