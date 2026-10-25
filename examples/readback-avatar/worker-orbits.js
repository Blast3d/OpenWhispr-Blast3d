  // Four slots per radial band leave a clear passage around every settled body.
  // All slots share one phase, so independently seeded drift cannot overtake a neighbor.
  const WORKER_ORBIT={slots:4,helperRadius:.7,radialDrift:.08,depthDrift:.16,gap:.25};
  function workerSurfaceRadius({morph=1,response=1,spikes=1,size=1,spikeEnergy=1}={}) {
    const surface=(1.06*(1.27+.61*morph*(1+.45*response)+.07*response)+Math.hypot(.12*morph,.08*morph))*(1+.055*response);
    const energy=Math.max(0,Math.min(1,(spikeEnergy-.025)/.875));
    const needle=1.75*(1.1+.65*response)*spikes*Math.min(1,spikes)*energy*energy*(3-2*energy);
    return Math.max(surface+needle,1.6)+.12*size;
  }
  function workerOrbitMetrics(mainRadius=1.7) {
    const {helperRadius,radialDrift,gap,slots}=WORKER_ORBIT;
    const pair=2*helperRadius+gap;
    return {
      radius:Math.max(mainRadius+helperRadius+gap+radialDrift,(pair+2*radialDrift)/(2*Math.sin(Math.PI/slots))),
      band:pair+2*radialDrift,
      corridor:Math.max(mainRadius+helperRadius+gap,2*helperRadius+gap+WORKER_ORBIT.depthDrift),
    };
  }
  function workerOrbitPosition(index,time,progress=1,mainRadius=1.7,motion=true,birthRadius=mainRadius) {
    const m=workerOrbitMetrics(mainRadius),slot=index%WORKER_ORBIT.slots,band=Math.floor(index/WORKER_ORBIT.slots);
    const seed=index*2.399963,clock=motion?time:0;
    const angle=slot*Math.PI*2/WORKER_ORBIT.slots+clock*.075;
    const radius=m.radius+band*m.band+WORKER_ORBIT.radialDrift*Math.sin(clock*.11+seed);
    const depth=WORKER_ORBIT.depthDrift*Math.sin(clock*.09+seed);
    const smooth=value=>{const t=Math.max(0,Math.min(1,value));return t*t*(3-2*t);};
    const corridor=workerOrbitMetrics(birthRadius).corridor;
    let radial=0,height=corridor*smooth(progress/.3);
    if(progress>=.3) {radial=radius*smooth((progress-.3)/.5);height=corridor;}
    if(progress>=.8) {radial=radius;height=corridor+(depth-corridor)*smooth((progress-.8)/.2);}
    return {x:Math.cos(angle)*radial,y:height,z:Math.sin(angle)*radial};
  }
