  const visualizerControls=(()=>{
    const workerDefaults={workerSize:100,workerSpeed:100,workerLiquid:100,workerFlow:100};
    const defaults={palette:'vesper',flow:80,morph:100,response:100,spikes:100,size:100,...workerDefaults,motion:null,spotify:true,spotifyStyle:'vesper',spotifyTarget:'both',controlsOpen:false,activityOpen:true,claudeActivityOpen:true,antigravityActivityOpen:true,grokActivityOpen:true};
    const ranges={flow:[20,180],morph:[30,140],response:[0,180],spikes:[0,160],size:[65,150],
      workerSize:[50,150],workerSpeed:[15,180],workerLiquid:[20,160],workerFlow:[20,180]};
    const settingsBridge=window.openWhisprVisualizer;
    const storageKey='openwhispr.visualizer.controls.v1';
    const dirty=new Set(),unsaved=new Set(),latestRequest=new Map();
    let state={...defaults},pending=Promise.resolve(),requestSequence=0,loadFailed=false;
    function validPatch(value) {
      const patch={};
      if(!value||typeof value!=='object'||Array.isArray(value))return patch;
      for(const key of Object.keys(defaults)) {
        if(!Object.hasOwn(value,key))continue;
        const item=value[key],range=ranges[key];
        const valid=range?typeof item==='number'&&Number.isFinite(item)&&item>=range[0]&&item<=range[1]
          :key==='palette'?palettes.some(p=>p.id===item)
          :key==='spotifyStyle'?['vesper','prism','orbit','cracktro'].includes(item)
          :key==='spotifyTarget'?['both','desktop','vscode'].includes(item)
          :typeof item==='boolean'||(key==='motion'&&item===null);
        if(valid)patch[key]=item;
      }
      return patch;
    }
    function status(message) {
      const element=$('settingsStatus');
      if(element){element.textContent=message;element.hidden=!message;}
    }
    function apply(key,value) {
      if(Object.hasOwn(ranges,key)) {
        $(key).value=String(value);$(key+'Out').textContent=(value/100).toFixed(2)+'×';
      } else if(key==='palette')selectPalette(palettes.find(p=>p.id===value));
      else if(key==='motion')$('motion').checked=value===null?!reduced:value;
      else if(key==='spotify')$('spotify').checked=value;
      else if(key==='spotifyStyle')$('spotifyStyle').value=value;
      else if(key==='spotifyTarget')$('spotifyTarget').value=value;
      else if(key==='controlsOpen')showControls(value);
      else if(key==='activityOpen'&&typeof showActivity==='function')showActivity(value);
      else if(key==='claudeActivityOpen'&&typeof showClaudeActivity==='function')showClaudeActivity(value);
      else if(key==='antigravityActivityOpen'&&typeof showAntigravityActivity==='function')showAntigravityActivity(value);
      else if(key==='grokActivityOpen'&&typeof showGrokActivity==='function')showGrokActivity(value);
    }
    // Only music settings travel with the spectrum. A delayed boot read may
    // not roll them back, but a previously saved local edit can be superseded.
    const musicKeys=['spotify','spotifyStyle','spotifyTarget'];
    function syncMusic(music) {
      if(!music)return;
      for(const key of musicKeys) {
        if(latestRequest.has(key)||unsaved.has(key)||!Object.hasOwn(music,key))continue;
        const item=music[key];
        if(state[key]!==item) {
          if(!Object.hasOwn(validPatch({[key]:item}),key))continue;
          state[key]=item;
          apply(key,item);
        }
        dirty.add(key);
      }
    }
    function hydrate(saved) {
      const loaded={...defaults,...validPatch(saved)};
      for(const [key,value] of Object.entries(loaded))if(!dirty.has(key)){state[key]=value;apply(key,value);}
      return {...state};
    }
    const ready=(async()=>{
      if(settingsBridge)return settingsBridge.getSettings();
      const raw=localStorage.getItem(storageKey);
      if(!raw||raw.length>16384)return {};
      try{return JSON.parse(raw);}catch{return {};}
    })().then(hydrate,()=>{loadFailed=true;if(!requestSequence)status('Could not load saved visualizer controls.');return {...state};});
    function save(value) {
      const patch=validPatch(value);
      for(const [key,item] of Object.entries(patch)) {
        dirty.add(key);
        state[key]=item;
        if(Object.hasOwn(workerDefaults,key))apply(key,item);
      }
      if(!Object.keys(patch).length)return pending;
      const request=++requestSequence;
      for(const key of Object.keys(patch))latestRequest.set(key,request);
      // Only a key's newest request decides whether it still needs saving after a reconnect.
      const record=saved=>{
        for(const key of Object.keys(patch))if(latestRequest.get(key)===request){
          latestRequest.delete(key);
          saved?unsaved.delete(key):unsaved.add(key);
        }
      };
      let operation;
      try {
        if(settingsBridge) {
          // Dispatch each partial patch now; the main process commits them synchronously.
          operation=Promise.resolve(settingsBridge.saveSettings(patch)).then(result=>{
            if(!result||result.success===false)throw new Error('Settings save failed');
          });
        } else operation=pending.then(()=>ready).then(()=>localStorage.setItem(storageKey,JSON.stringify(state)));
      } catch(error) {operation=Promise.reject(error);}
      const outcome=operation.then(()=>{
        record(true);
        if(request===requestSequence)status('');
        return {success:true};
      },()=>{
        record(false);
        if(request===requestSequence)status('Could not save visualizer controls.');
        return {success:false,error:'Could not save visualizer controls.'};
      });
      pending=Promise.all([pending,outcome]).then(([,result])=>result);
      return outcome;
    }
    // When the link returns (the VS Code tab refreshes in place), load the saved controls if the first
    // load failed, keeping anything changed meanwhile, then resend the changes that could not be saved.
    function reconnect() {
      if(!settingsBridge)return pending;
      // Let the boot load and every save sent so far settle first, so their outcomes count.
      return Promise.all([ready,pending]).then(()=>{
        if(!loadFailed)return;
        return Promise.resolve().then(()=>settingsBridge.getSettings()).then(saved=>{
          loadFailed=false;hydrate(saved);if(!unsaved.size)status('');
        },()=>{});
      }).then(()=>{
        const retry={};
        for(const key of unsaved)retry[key]=state[key];
        return Object.keys(retry).length?save(retry):pending;
      });
    }
    function saveControl(event) {
      const id=event.target?.id;
      if(Object.hasOwn(ranges,id))void save({[id]:Number($(id).value)});
      else if(id==='motion')void save({motion:$('motion').checked});
      else if(id==='spotify')void save({spotify:$('spotify').checked});
      else if((id==='spotifyStyle'||id==='spotifyTarget')&&event.type==='change')void save({[id]:$(id).value});
    }
    document.addEventListener('input',saveControl);
    document.addEventListener('change',saveControl);
    document.addEventListener('click',event=>{
      const id=event.target?.closest?.('button')?.id;
      if(palettes.some(p=>p.id===id))void save({palette:id});
      else if(id==='workerReset')void save(workerDefaults);
      else if(id==='toggleControls')void save({controlsOpen:!$('controlsPanel').hidden});
      else if(id==='toggleActivity')void save({activityOpen:!$('activityPanel').hidden});
      else if(id==='claudeToggleActivity')void save({claudeActivityOpen:!$('claudeActivityPanel').hidden});
      else if(id==='antigravityToggleActivity')void save({antigravityActivityOpen:!$('antigravityActivityPanel').hidden});
      else if(id==='grokToggleActivity')void save({grokActivityOpen:!$('grokActivityPanel').hidden});
    });
    document.addEventListener('keydown',event=>{
      if(event.key==='Escape')queueMicrotask(()=>void save({controlsOpen:!$('controlsPanel').hidden}));
    });
    return {ready,save,reconnect,syncMusic,flush:()=>pending,snapshot:()=>({...state})};
  })();
