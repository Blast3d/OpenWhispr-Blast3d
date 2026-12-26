  // Integrate the easing rate exactly. Dragging a speed slider must not rescale
  // time already elapsed or change a worker's phase.
  function advanceWorkerClock(state,target,dt) {
    if(dt<=0)return 0;
    const difference=state.rate-target,change=Math.expm1(-16*dt);
    const elapsed=target*dt-difference*change/16;
    state.rate+=difference*change;
    state.time+=elapsed;
    return elapsed;
  }
  // Every worker circles the main body inside its own latitude lane of one tilted shell.
  // Lanes stay apart for any mix of orbit clocks, so a speaking worker can stop while the rest fly on.
  const WORKER_ORBIT={slots:4,helperRadius:.7,gap:.25,radialDrift:.12,latitudeDrift:.05,
    latitudes:[.3,-.3,.92,-.92],entries:[.5,2.7,3.9,5.6],turn:[.51,.43,.62,.52],surge:.24,tilt:.5,roll:0,rock:[.055,.065]};
  function workerSurfaceRadius({morph=1,response=1,spikes=1,size=1,spikeEnergy=1}={}) {
    const surface=(1.06*(1.27+.61*morph*(1+.45*response)+.07*response)+Math.hypot(.12*morph,.08*morph))*(1+.055*response);
    const energy=Math.max(0,Math.min(1,(spikeEnergy-.025)/.875));
    const needle=1.75*(1.1+.65*response)*spikes*Math.min(1,spikes)*energy*energy*(3-2*energy);
    return Math.max(surface+needle,1.6)+.12*size;
  }
  function workerOrbitMetrics(mainRadius=1.7) {
    const {helperRadius,radialDrift,latitudeDrift,gap,latitudes}=WORKER_ORBIT;
    const pair=2*helperRadius+gap;
    // Neighboring lanes clear a body emerging along either one; the highest lane leaves the pole open.
    const spacing=Math.min(latitudes[0]-latitudes[1],latitudes[2]-latitudes[0])-2*latitudeDrift;
    return {
      radius:Math.max(mainRadius+helperRadius+gap,pair/Math.sin(spacing),pair/Math.cos(latitudes[2]+latitudeDrift)),
      band:2*pair+2*radialDrift,
      pair,
    };
  }
  // Shell coordinates: distance from the main body, latitude from the tilted equator, angle around it.
  // The whole shell rocks as one rigid frame (nod, lean), which leaves every spacing unchanged.
  function workerOrbitPoint(radius,latitude,angle,nod=0,lean=0) {
    const tilt=WORKER_ORBIT.tilt+nod,roll=WORKER_ORBIT.roll+lean,flat=radius*Math.cos(latitude),height=radius*Math.sin(latitude);
    const x=flat*Math.cos(angle),depth=flat*Math.sin(angle),y=height*Math.cos(tilt)-depth*Math.sin(tilt);
    return {x:x*Math.cos(roll)-y*Math.sin(roll),y:x*Math.sin(roll)+y*Math.cos(roll),z:height*Math.sin(tilt)+depth*Math.cos(tilt)};
  }
  // `time` is this worker's own orbit clock; `shellTime` is the rocking clock shared by every worker.
  function workerOrbitPosition(index,time,progress=1,mainRadius=1.7,motion=true,shellTime=0) {
    const {slots,radialDrift,latitudeDrift,latitudes,entries,turn,surge,rock}=WORKER_ORBIT;
    const m=workerOrbitMetrics(mainRadius),lane=index%slots,band=Math.floor(index/slots);
    const clock=motion?time:0,shell=motion?shellTime:0;
    const nod=rock[0]*Math.sin(shell*.21),lean=rock[1]*Math.sin(shell*.13);
    const random=salt=>{const value=Math.sin((index+1)*127.1+salt*311.7)*43758.5453;return value-Math.floor(value);};
    const wave=(salt,low,high)=>Math.sin(clock*(low+(high-low)*random(salt))+random(salt+10)*Math.PI*2);
    // Neighboring lanes and shells fly opposite ways, each at its own pace with slow surges.
    const direction=(lane===0||lane===3)===(band%2===0)?1:-1;
    const phase=random(2)*Math.PI*2,surgeRate=.27+.14*random(3);
    const angle=entries[lane]+band*2.399963+direction*(turn[lane]*(.92+.16*random(1))*clock
      +surge*(Math.sin(clock*surgeRate+phase)-Math.sin(phase)));
    const latitude=latitudes[lane]+latitudeDrift*(.6*wave(4,.5,.8)+.4*wave(5,.23,.37));
    const radius=m.radius+band*m.band+radialDrift*(1+.6*wave(6,.4,.7)+.4*wave(7,.17,.29));
    const smooth=value=>{const t=Math.max(0,Math.min(1,value));return t*t*t*(10+t*(6*t-15));};
    const point=(distance,elevation)=>workerOrbitPoint(distance,elevation,angle,nod,lean);
    // The inner shell is born straight out along its own lane, which no other lane crosses.
    if(band===0)return point(radius*smooth(progress/.8),latitude);
    // Outer shells leave through the open pole, then follow the clear gap beneath their shell.
    const pole=Math.sign(latitudes[lane])*Math.PI/2,passage=m.radius+band*m.band-m.pair;
    if(progress<.3)return point(passage*smooth(progress/.3),pole);
    if(progress<.8)return point(passage,pole+(latitude-pole)*smooth((progress-.3)/.5));
    return point(passage+(radius-passage)*smooth((progress-.8)/.2),latitude);
  }
  // Outer boundary of a worker's whole lane across the shell's rocking, so framing need not
  // follow momentary positions.
  function workerOrbitReach(index,mainRadius,visit) {
    const {slots,radialDrift,latitudeDrift,latitudes,rock}=WORKER_ORBIT,m=workerOrbitMetrics(mainRadius);
    const radius=m.radius+Math.floor(index/slots)*m.band+2*radialDrift;
    for(const nod of [-rock[0],0,rock[0]])for(const lean of [-rock[1],0,rock[1]])
      for(const drift of [-latitudeDrift,latitudeDrift])for(let step=0;step<48;step++) {
        const point=workerOrbitPoint(radius,latitudes[index%slots]+drift,step*Math.PI/24,nod,lean);
        visit(point.x,point.y,point.z);
      }
  }
