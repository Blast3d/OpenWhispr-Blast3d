  function setActivityOpen(prefix,open) {
    const id=name=>prefix?prefix+name[0].toUpperCase()+name.slice(1):name;
    $(id('activityPanel')).hidden=!open;
    $(id('toggleActivity')).setAttribute('aria-expanded',String(open));
  }
  function showActivity(open) {setActivityOpen('',open);}
  function showClaudeActivity(open) {setActivityOpen('claude',open);}
  function showAntigravityActivity(open) {setActivityOpen('antigravity',open);}
  function showGrokActivity(open) {setActivityOpen('grok',open);}
  function createActivityConsole({prefix='',provider=prefix||'codex',name='Codex',color=null,api}) {
    const get=id=>$(prefix?prefix+id[0].toUpperCase()+id.slice(1):id);
    const panel=get('activityPanel'),log=get('activityLog'),menu=get('activitySession'),followButton=get('followActivity');
    const overlay=get('activityFlights'),ctx=overlay.getContext('2d');
    let sequence=-1,session=null,following=true,rows=new Map(),arrivals=[],lastSnapshot=null,unavailable=false;
    let observedAt=Infinity;
    function settle() {
      for(const item of arrivals)item.node.style.visibility='visible';
      arrivals=[];ctx.clearRect(0,0,innerWidth,innerHeight);
    }
    function bottom() {log.scrollTop=log.scrollHeight;}
    function clearView() {settle();rows.clear();log.replaceChildren();}
    function resize() {
      settle();const ratio=Math.min(devicePixelRatio||1,2);
      overlay.width=Math.round(innerWidth*ratio);overlay.height=Math.round(innerHeight*ratio);
      ctx.setTransform(ratio,0,0,ratio,0,0);
    }
    addEventListener('resize',resize);resize();
    log.addEventListener('scroll',()=>{
      following=log.scrollHeight-log.scrollTop-log.clientHeight<35;
      followButton.hidden=following;
      if(!following)settle();
    });
    followButton.addEventListener('click',()=>{following=true;followButton.hidden=true;bottom();});
    get('toggleActivity').addEventListener('click',()=>{setActivityOpen(prefix,panel.hidden);settle();});
    function append(entry,animate) {
      const row=document.createElement('div');row.className='activity-entry';row.dataset.id=entry.id;
      const meta=document.createElement('span');meta.className='activity-meta';
      const date=new Date(entry.timestamp),time=Number.isFinite(date.getTime())?date.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'}):'';
      meta.textContent=[time,entry.toolName||({commentary:name,final:'Reply',tool:'Tool'}[entry.kind]||name),entry.status].filter(Boolean).join(' · ');
      const body=document.createElement('span');body.className='activity-text';
      const text=String(entry.text||'').slice(0,12000);body.setAttribute('aria-label',text);
      row.dataset.text=text;row.dataset.status=entry.status||'';
      row.append(meta,body);log.append(row);rows.set(entry.id,row);
      if(!animate||reduced||panel.hidden||!following||arrivals.length>96)body.textContent=text;
      else {
        const chars=Array.from(text),now=performance.now()/1000;
        // Only the opening letters fly in (under half a second); the rest is readable at once.
        for(let i=0;i<Math.min(chars.length,24);i++) {
          const node=document.createElement('span');node.textContent=chars[i];node.setAttribute('aria-hidden','true');body.append(node);
          if(!/\s/u.test(chars[i])) {
            node.className='activity-char';arrivals.push({node,char:chars[i],start:now+i*.006,end:now+i*.006+.3,flight:null});
          }
        }
        if(chars.length>24) {
          const tail=document.createElement('span');tail.textContent=chars.slice(24).join('');tail.setAttribute('aria-hidden','true');body.append(tail);
        }
      }
      while(rows.size>80){const [id,old]=rows.entries().next().value;old.remove();rows.delete(id);}
    }
    function receive(packet,initial=false) {
      if(!packet||!Number.isSafeInteger(packet.sequence)||packet.sequence<=sequence)return;
      sequence=packet.sequence;lastSnapshot=packet;
      if(Array.isArray(packet.sessions))speakerVisuals.syncWorkers(provider,name,packet.sessions,initial?Infinity:observedAt);
      observedAt=Date.now();
      // A panel that booted while OpenWhispr was unreachable drops its notice on the first real snapshot.
      if(unavailable){unavailable=false;clearView();}
      const changed=session!==packet.selectedSessionId;
      if(changed){clearView();session=packet.selectedSessionId;following=true;followButton.hidden=true;}
      const choice=packet.autoSelect?'':packet.selectedSessionId;
      const options=[{id:'',label:'Follow latest conversation'},...(packet.sessions||[])];
      menu.replaceChildren(...options.map(item=>{const option=document.createElement('option');option.value=item.id;option.textContent=item.label;return option;}));
      menu.value=choice||'';
      const entries=(packet.entries||[]).slice(-80),ids=new Set(entries.map(entry=>entry.id));
      for(const [id,row] of rows)if(!ids.has(id)){row.remove();rows.delete(id);}
      if(entries.length)log.querySelector('.activity-empty')?.remove();
      const scrollBefore=log.scrollTop,heightBefore=log.scrollHeight;
      for(const entry of entries) {
        const row=rows.get(entry.id),text=String(entry.text||'').slice(0,12000);
        if(!row)append(entry,!initial);
        else if(row.dataset.text!==text||row.dataset.status!==(entry.status||'')) {
          settle();
          const body=row.querySelector('.activity-text');
          body.textContent=text;body.setAttribute('aria-label',text);
          const meta=row.querySelector('.activity-meta');
          const date=new Date(entry.timestamp),time=Number.isFinite(date.getTime())?date.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'}):'';
          meta.textContent=[time,entry.toolName||name,entry.status].filter(Boolean).join(' · ');
          row.dataset.text=text;row.dataset.status=entry.status||'';
        }
      }
      if(!entries.length&&!log.querySelector('.activity-empty')){
        const empty=document.createElement('p');empty.className='activity-empty';empty.textContent=`Waiting for new ${name} activity…`;log.append(empty);
      }
      if(following)bottom();else {
        // Eviction may shorten history; keep the user's visible text in place where possible.
        log.scrollTop=Math.max(0,scrollBefore-Math.max(0,heightBefore-log.scrollHeight));followButton.hidden=false;
      }
    }
    function update(time) {
      ctx.clearRect(0,0,innerWidth,innerHeight);
      if(panel.hidden||!following||reduced){settle();return;}
      const area=log.getBoundingClientRect(),accent=color||'#'+speakerVisuals.main.uniforms.uColor.value.getHexString();
      const size=parseFloat(getComputedStyle(log).fontSize);
      arrivals=arrivals.filter(item=>{
        if(!item.node.isConnected)return false;
        if(time>=item.end){item.node.style.visibility='visible';return false;}
        if(time<item.start)return true;
        const rect=item.node.getBoundingClientRect();
        if(rect.top<area.top||rect.bottom>area.bottom){item.node.style.visibility='visible';return false;}
        if(!item.flight)item.flight=subtitleFlight.makeFlight(item.char,{x:rect.x+rect.width/2,y:rect.y+rect.height/2},time,item.end,speakerVisuals.main);
        if(item.flight)subtitleFlight.drawFlight(ctx,item.flight,time,size,accent);
        return true;
      });
    }
    menu.addEventListener('change',()=>{
      settle();void api?.selectActivitySession?.(menu.value||null).then(packet=>receive(packet,true)).catch(()=>{});
    });
    get('clearActivity').addEventListener('click',()=>{
      settle();void api?.clearActivity?.().then(packet=>receive(packet,true)).catch(()=>{});
    });
    const unsubscribe=api?.onActivity?.(packet=>receive(packet));
    const load=()=>Promise.resolve(api?.getActivity?.()).then(packet=>receive(packet,true));
    void load().catch(()=>{
      // A snapshot that already arrived through the subscription is newer than this failure.
      if(sequence>=0)return;
      unavailable=true;
      log.textContent=`${name} activity is unavailable while OpenWhispr is not connected.`;
    });
    addEventListener('beforeunload',()=>{unsubscribe?.();settle();});
    return {update,receive,settle,refresh:()=>load().catch(()=>{}),get snapshot(){return lastSnapshot;},get pending(){return arrivals.length;}};
  }
  const activityConsole=createActivityConsole({api:window.openWhisprVisualizer});
  const activityBridge=window.openWhisprVisualizer;
  const claudeActivityConsole=createActivityConsole({prefix:'claude',name:'Claude Code',color:'#d97757',api:activityBridge&&{
    getActivity:activityBridge.getClaudeActivity,
    onActivity:activityBridge.onClaudeActivity,
    selectActivitySession:activityBridge.selectClaudeActivitySession,
    clearActivity:activityBridge.clearClaudeActivity,
  }});
  const antigravityActivityConsole=createActivityConsole({prefix:'antigravity',provider:'gemini',name:'Antigravity',color:'#a78bfa',api:activityBridge&&{
    getActivity:activityBridge.getAntigravityActivity,
    onActivity:activityBridge.onAntigravityActivity,
    selectActivitySession:activityBridge.selectAntigravityActivitySession,
    clearActivity:activityBridge.clearAntigravityActivity,
  }});
  const grokActivityConsole=createActivityConsole({prefix:'grok',name:'Grok',color:'#d7e1eb',api:activityBridge&&{
    getActivity:activityBridge.getGrokActivity,
    onActivity:activityBridge.onGrokActivity,
    selectActivitySession:activityBridge.selectGrokActivitySession,
    clearActivity:activityBridge.clearGrokActivity,
  }});
