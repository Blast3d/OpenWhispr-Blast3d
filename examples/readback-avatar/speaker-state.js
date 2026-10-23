  function createSpeakerState(paletteOptions, reducedMotion=false) {
    const duration=1.1;
    let progress=0,active=false,clipId='';
    const smooth=value=>{const t=Math.max(0,Math.min(1,value));return t*t*(3-2*t);};
    const division={growth:0,stretch:0,waist:0,neck:0};
    function pose() {
      state.split=smooth(progress);
      division.growth=smooth(progress/.68);
      division.stretch=Math.sin(Math.PI*state.split);
      division.waist=.28*smooth(progress/.32)*(1-smooth((progress-.43)/.48));
      division.neck=reducedMotion?0:smooth(progress/.12)*(1-smooth((progress-.88)/.08));
    }
    function choosePalette(mainColor) {
      const choices=paletteOptions.filter(p=>p.color!==mainColor);
      let hash=2166136261;
      for(const char of String(clipId))hash=Math.imul(hash^char.charCodeAt(0),16777619)>>>0;
      state.palette=choices[hash%choices.length]||paletteOptions[0];
    }
    const state={role:'main',split:0,palette:paletteOptions[0],division,
      begin(role,id,mainColor,offset=0) {
        active=role==='helper';state.role=active?'helper':'main';
        if(active) {
          clipId=id;choosePalette(mainColor);
          progress=Math.max(progress,Math.min(1,Math.max(0,offset)/duration));
        }
        if(reducedMotion)progress=active?1:0;
        pose();
      },
      ensureContrast(mainColor) {
        if(active&&state.palette.color===mainColor)choosePalette(mainColor);
      },
      end() {
        active=false;state.role='main';
        if(reducedMotion){progress=0;pose();}
      },
      update(dt) {
        progress=Math.max(0,Math.min(1,progress+(active?1:-1)*Math.max(0,dt)/duration));
        pose();
      },
    };
    return state;
  }
