  function createSpeakerState(paletteOptions, reducedMotion=false,clock=()=>performance.now()) {
    const duration=1.1,idleDuration=60000;
    let progress=0,present=false,workerId='',initialized=false,lastClock=0;
    let idleUntil=null,recallStartedAt=null,recallProgress=0,recallDeferred=false;
    function now() {const value=clock();if(Number.isFinite(value))lastClock=Math.max(lastClock,value);return lastClock;}
    const smooth=value=>{const t=Math.max(0,Math.min(1,value));return Math.min(1,t*t*t*(10+t*(6*t-15)));};
    const division={growth:0,stretch:0,waist:0,neck:0};
    function pose() {
      state.split=smooth(progress);
      state.progress=progress;
      // Every channel runs off one clock so renewal can reverse a merge in place.
      division.growth=smooth(progress/.76);
      division.depth=1-.5*smooth((progress-.22)/.78);
      division.stretch=smooth(progress/.5)*(1-smooth((progress-.5)/.36));
      division.recoil=smooth((progress-.71)/.14)*(1-smooth((progress-.85)/.15));
      division.waist=smooth(progress/.34)*(1-smooth((progress-.47)/.39));
      division.neck=reducedMotion?0:smooth(progress/.18)*(1-smooth((progress-.74)/.2));
    }
    function choosePalette(mainColor) {
      const choices=paletteOptions.filter(p=>p.color!==mainColor);
      let hash=2166136261;
      for(const char of String(workerId))hash=Math.imul(hash^char.charCodeAt(0),16777619)>>>0;
      state.palette=choices[hash%choices.length]||paletteOptions[0];
    }
    function hide() {
      progress=0;present=false;idleUntil=recallStartedAt=null;recallDeferred=false;state.recalling=false;state.wait=0;
    }
    const state={role:'main',split:0,progress:0,wait:0,palette:paletteOptions[0],division,recalling:false,
      get present(){return present;},get idleUntil(){return idleUntil;},
      begin(role,id,mainColor,offset=0) {
        const active=role==='helper';
        if(active) {
          if(!initialized||workerId!==id) {workerId=id;choosePalette(mainColor);initialized=true;}
          present=true;state.role='helper';idleUntil=recallStartedAt=null;recallDeferred=false;state.recalling=false;
          now();
          progress=Math.max(progress,Math.min(1,(Number.isFinite(offset)?Math.max(0,offset):0)/duration));
        } else state.end();
        if(reducedMotion&&present)progress=1;
        pose();
      },
      ensureContrast(mainColor) {
        if(present&&state.palette.color===mainColor)choosePalette(mainColor);
      },
      end() {
        if(present&&state.role==='helper')idleUntil=now()+idleDuration;
        state.role='main';
      },
      update(dt,{recall=true}={}) {
        const time=now();
        const elapsed=Number.isFinite(dt)?Math.max(0,dt):0;
        const advance=Math.max(0,elapsed-state.wait);
        state.wait=Math.max(0,state.wait-elapsed);
        if(present) {
          if(idleUntil!==null&&time>=idleUntil&&recallStartedAt===null) {
            if(reducedMotion||progress===0)hide();
            else if(!recall)recallDeferred=true;
            else {
              recallStartedAt=recallDeferred?time:idleUntil;recallProgress=progress;state.recalling=true;state.wait=0;
            }
          }
          if(recallStartedAt!==null) {
            progress=Math.max(0,recallProgress-(time-recallStartedAt)/(duration*1000));
            if(progress<1e-9)hide();
          } else if(present)progress=Math.min(1,progress+advance/duration);
        }
        pose();
      },
      reset() {hide();initialized=false;workerId='';state.role='main';state.palette=paletteOptions[0];pose();},
    };
    return state;
  }
