// eslint-disable-next-line no-unused-vars -- The VR builder injects the factory beside its call.
function createVisualizerVR({THREE,renderer,scene,camera,speakerVisuals,uniforms,FRAG,depthTarget,unlockAudio,createCodeRain,createPanels,createPanelGrab,createGlyphFlights,createSampler,createRecordingControls,createBrowserPanel,createInvaders}) {
  const doc=document,win=window,scale=.45;
  const browser=/Edg\//u.test(navigator.userAgent||'')?'Edge':/Firefox\//u.test(navigator.userAgent||'')?'Firefox':/Chrome\//u.test(navigator.userAgent||'')?'Chrome':'Browser';
  const $=id=>doc.getElementById(id);
  const entry=$('vrEntryControls')||doc.body.appendChild(doc.createElement('div'));entry.id='vrEntryControls';
  const button=$('enterVR')||doc.createElement('button'),recenterButton=$('recenterVR')||doc.createElement('button'),menuButton=$('toggleVRMenu')||doc.createElement('button');
  entry.appendChild(button);entry.appendChild(recenterButton);entry.appendChild(menuButton);
  const status=$('vrStatus')||doc.body.appendChild(doc.createElement('p'));
  button.id='enterVR';button.type='button';button.textContent='Checking VR';button.disabled=true;
  recenterButton.id='recenterVR';recenterButton.type='button';recenterButton.textContent='Recenter';recenterButton.disabled=true;
  menuButton.id='toggleVRMenu';menuButton.type='button';menuButton.textContent='Hide menu';menuButton.disabled=true;
  menuButton.setAttribute('aria-expanded','true');
  status.id='vrStatus';status.setAttribute('role','status');
  let supported=false,disposed=false,entering=false,ownedSession=null,generation=0,reference='local-floor';
  let stage='capability-check',lastError=null;
  const stageLabels={'capability-check':'VR support check','request-session':'VR session request','floor-reference':'floor reference space',
    'local-reference':'seated reference space','renderer-setup':'VR renderer setup'};
  const errorNames=new Set(['Error','TypeError','RangeError','SecurityError','NotAllowedError','NotSupportedError','InvalidStateError',
    'AbortError','NotReadableError','OperationError','UnknownError','NotFoundError','NetworkError','TimeoutError']);
  const failureStatus=failure=>`${browser}: ${stageLabels[failure.stage]||'VR startup'} failed (${failure.name}).`;
  const failureRecord=error=>({stage,name:errorNames.has(error?.name)?error.name:'Error'});
  let desktopCamera=null,desktopXREnabled=renderer.xr.enabled,page=0,hover='',navigationCooldown=0,menuStamp='',captionStamp='';
  let headPose=null,initialAlignment=false,recenterCount=0,menuOpen=true;
  let lastClientState='',lastClientReport=0,clientReportPending=false;
  const originals=new Map(),helperRoots=new Set(),targets=[],drags=new Map(),controllers=[];
  const anchor=new THREE.Group(),core=new THREE.Group(),room=new THREE.Group();
  anchor.name='OpenWhisprVRAnchor';core.name='OpenWhisprSharedCore';room.name='OpenWhisprVRWorld';
  core.visible=room.visible=false;anchor.add(core,room);scene.add(anchor);
  const floor=new THREE.GridHelper(20,40,0x174331,0x091e18);room.add(floor);
  const resources=[floor.geometry,floor.material];
  const raycaster=new THREE.Raycaster(),rotation=new THREE.Matrix4(),origin=new THREE.Vector3(),direction=new THREE.Vector3();
  const ranges=[['flow','Flow',20,180],['morph','Deformation',30,140],['response','Voice response',0,180],['spikes','Speech protrusions',0,160],['size','Character size',65,150]];
  const paletteIds=['vesper','halcyon','nyx','aurelia'];
  const dashboardIds=['brain','orchestrator','usage','tasks','contributions','experiments','system-map','openwhispr','boise-drone-map'];
  const transportLabels={waiting:'waiting',fetching:'fetching waveform','audio-ready':'wave ready','audio-failed':'wave failed',idle:'idle'};
  const playbackLabels={waiting:'waiting',decoding:'decoding',playing:'playing',idle:'idle','sync-failed':'sync failed'};
  const contextStates=new Set(['running','suspended','closed','unavailable']);
  function readbackSnapshot() {
    let transport,audio;
    try{transport=win.openWhisprVisualizer?.readbackDiagnostics;audio=win.getOpenWhisprAudioDiagnostics?.();}catch{}
    return {connected:typeof transport?.connected==='boolean'?transport.connected:null,
      transportState:Object.hasOwn(transportLabels,transport?.state)?transport.state:'waiting',
      playbackState:Object.hasOwn(playbackLabels,audio?.state)?audio.state:'waiting',
      contextState:contextStates.has(audio?.contextState)?audio.contextState:'unavailable'};
  }
  const makeCard=(width,height,w,h)=>{
    const canvas=doc.createElement('canvas');canvas.width=width;canvas.height=height;
    const context=canvas.getContext('2d'),texture=new THREE.CanvasTexture(canvas);
    texture.minFilter=THREE.LinearFilter;texture.magFilter=THREE.LinearFilter;
    const material=new THREE.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,side:THREE.DoubleSide});
    const mesh=new THREE.Mesh(new THREE.PlaneGeometry(w,h),material);mesh.renderOrder=20;room.add(mesh);
    resources.push(texture,material,mesh.geometry);
    return {canvas,context,texture,mesh};
  };
  const menu=makeCard(1024,1024,1.25,1.25),caption=makeCard(1536,320,2.3,.48),menuHandle=makeCard(512,128,.55,.14);
  menu.mesh.position.set(1.25,1.5,-2.3);menu.mesh.rotation.y=-.32;
  caption.mesh.position.set(0,.85,-2.6);
  menuHandle.mesh.name='OpenWhisprMenuHandle';menuHandle.mesh.position.set(1.25,.8,-2.3);menuHandle.mesh.rotation.y=-.32;menuHandle.mesh.visible=false;
  let regions=[];
  const text=(ctx,value,x,y,size=31,color='#dce9e5')=>{
    ctx.font=`500 ${size}px "JetBrains Mono", Consolas, monospace`;ctx.fillStyle=color;ctx.fillText(value,x,y);
  };
  function setStatus(message){status.textContent=message;}
  function reportClientState() {
    const bridge=win.openWhisprVisualizer;if(typeof bridge?.reportVisualizerState!=='function'||clientReportPending)return;
    const readback=readbackSnapshot(),active=speakerVisuals.active?.uniforms||uniforms;
    const state={transport:readback.transportState,playback:readback.playbackState,context:readback.contextState,
      caption:!!$('caption')?.textContent,energy:['uPulse','uFlow','uSpark'].some(key=>Number(active[key]?.value)>.01)};
    const key=JSON.stringify(state),now=Date.now();if(key===lastClientState||now-lastClientReport<500)return;
    lastClientReport=now;clientReportPending=true;
    try{void Promise.resolve(bridge.reportVisualizerState(state)).then(()=>{if(!disposed)lastClientState=key;}).catch(()=>{}).finally(()=>{clientReportPending=false;});}catch{clientReportPending=false;}
  }
  const reduced=!!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const panelGrab=createPanelGrab?.({THREE}),gripPoses=new Map(),samplers=new Map();
  const glyphFlights=createGlyphFlights?.({THREE,uniforms,reduced});
  let emittedSubtitleNodes=new WeakSet();
  if(glyphFlights)room.add(glyphFlights.root);
  const flightClock=()=>Number.isFinite(uniforms.uCaptionClock?.value)?uniforms.uCaptionClock.value:0;
  const canInteract=()=>!disposed&&!!ownedSession&&renderer.xr.isPresenting&&!!headPose&&(!ownedSession.visibilityState||ownedSession.visibilityState==='visible');
  const canFly=()=>canInteract()&&$('motion')?.checked!==false;
  function glyphSource(speaker,surfaceIndex) {
    const weights=new THREE.Vector3();
    return (index,char,_count,out)=>{
      if(!speaker?.root||!room.visible)return null;
      const geometry=speaker.geometry,rig=speaker.rig||speaker.root;
      if(geometry?.attributes.aWeights&&typeof createSampler==='function') {
        if(!samplers.has(speaker))samplers.set(speaker,createSampler(geometry,speaker.uniforms));
        const count=geometry.attributes.aWeights.count;
        const vertex=Number.isInteger(surfaceIndex)?surfaceIndex:((char.codePointAt(0)*7919+index*1237)%count);
        if(vertex<0||vertex>=count)return null;
        weights.fromBufferAttribute(geometry.attributes.aWeights,vertex);
        out.copy(samplers.get(speaker)(vertex,weights));rig.updateWorldMatrix(true,false);out.applyMatrix4(rig.matrixWorld);
      } else {
        out.set(Math.cos(index*2.4)*.3,Math.sin(index*2.4)*.3,.35);speaker.root.localToWorld(out);
      }
      return out;
    };
  }
  function panelGlyphs({surface,text:content,color,stream}) {
    if(!canFly()||!surface.card.mesh.visible)return;
    glyphFlights?.emit({text:content,color,stream,at:flightClock(),from:glyphSource(speakerVisuals.main),
      to:(index,_char,count,out)=>{
        if(!surface.card.mesh.visible)return null;
        const mesh=surface.card.mesh,w=mesh.geometry.parameters.width,h=mesh.geometry.parameters.height;
        out.set((index/Math.max(1,count-1)-.5)*w*.75,h*.31,.008);return mesh.localToWorld(out);
      }});
  }
  const worldPanels=createPanels?.({THREE,makeCard,bridge:win.openWhisprVisualizer,document:doc,onStatus:setStatus,onGlyphs:panelGlyphs,onClearGlyphs:stream=>glyphFlights?.clear(stream)});
  const recordingControls=createRecordingControls?.({document:doc,entry,bridge:win.openWhisprVisualizer,onChange:()=>{menuStamp='';}});
  const browserPanel=createBrowserPanel?.({THREE,makeCard,bridge:win.openWhisprVisualizer,document:doc,onStatus:setStatus,onChange:()=>{menuStamp='';}});
  const invaders=createInvaders?.({THREE,room,onChange:()=>{menuStamp='';},reduced});
  const gameFiring=new Set(),gameHandPosition=new THREE.Vector3(),gamePlayerPosition=new THREE.Vector3();
  let lastGameController=null;
  const menuPages=['Visualizer controls','Dashboards','World and panels','Play and browser'];
  function stopGame(){invaders?.stop();gameFiring.clear();lastGameController=null;core.scale.setScalar(scale);centerCore();menuStamp='';}
  function startGame(){cancelAll();invaders?.start();gameFiring.clear();lastGameController=null;setMenuOpen(false);menuStamp='';}
  const codeRain=createCodeRain?.({THREE,uniforms,FRAG,speakerVisuals,reduced:!!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches});
  if(codeRain)room.add(codeRain.root);
  const menuSurface={id:'menu',card:menu,width:1024,height:1024,get regions(){return regions;}};
  const handleSurface={id:'menu-handle',card:menuHandle,width:512,height:128,regions:[{id:'menu:open',x:0,y:0,w:512,h:128,action:()=>setMenuOpen(true)}]};
  menuHandle.context.fillStyle='#071b12';menuHandle.context.fillRect(0,0,512,128);text(menuHandle.context,'Menu',186,82,48,'#c6ffe0');menuHandle.texture.needsUpdate=true;
  function surfaces(){return [menuSurface,handleSurface,...(worldPanels?.surfaces||[]),...(browserPanel?.surfaces||[])];}
  function setMenuOpen(open) {
    if(disposed)return false;
    cancelAll();menuOpen=!!open;menu.mesh.visible=menuOpen;menuHandle.mesh.visible=!menuOpen;
    menuButton.textContent=menuOpen?'Hide menu':'Show menu';menuButton.setAttribute('aria-expanded',String(menuOpen));
    refreshMenu(true);return true;
  }
  function currentHelpers(){return Array.isArray(speakerVisuals.helpers)?speakerVisuals.helpers:[];}
  function syncCore() {
    const current=new Set(currentHelpers().map(helper=>helper.root));
    for(const root of helperRoots)if(!current.has(root)){core.remove(root);originals.delete(root);helperRoots.delete(root);}
    for(const child of [...scene.children]) {
      if(child===anchor||child===camera||controllers.some(item=>item.controller===child||item.grip===child))continue;
      originals.set(child,scene);if(current.has(child))helperRoots.add(child);core.add(child);
    }
    core.updateMatrixWorld(true);
  }
  function restoreCore() {
    const current=new Set(currentHelpers().map(helper=>helper.root));
    for(const [child,parent] of originals) {
      core.remove(child);
      if(!helperRoots.has(child)||current.has(child))parent.add(child);
    }
    originals.clear();helperRoots.clear();core.visible=room.visible=false;anchor.position.set(0,0,0);anchor.rotation.set(0,0,0);
  }
  function refreshMenu(force=false) {
    const readback=readbackSnapshot();
    const recording=recordingControls?.snapshot();
    const game=invaders?.snapshot;
    const stamp=[page,hover,menuOpen,codeRain?.enabled,codeRain?.density,recording?.state,Math.floor((recording?.elapsedMs||0)/1000),recording?.filename,browserPanel?.visible,game?.state,game?.score,game?.lives,...['codex','claude','code'].map(id=>worldPanels?.getVisible(id)),...ranges.map(([id])=>$(id)?.value),$('motion')?.checked,$('settingsStatus')?.textContent,...Object.values(readback)].join('|');
    if(!force&&stamp===menuStamp)return;
    menuStamp=stamp;regions=[];
    const ctx=menu.context;ctx.clearRect(0,0,1024,1024);ctx.fillStyle='rgba(3,13,11,.96)';ctx.fillRect(0,0,1024,1024);
    text(ctx,'OPENWHISPR',40,58,35,'#8effc3');
    text(ctx,menuPages[page],40,105,27);
    const region=(id,x,y,w,h,label,action,extra={})=>{
      ctx.fillStyle=extra.recording?'#651f30':hover===id?'#164b37':'#0c2c22';ctx.fillRect(x,y,w,h);
      text(ctx,label,x+14,y+Math.min(h-10,38),extra.font||26);
      regions.push({id,x,y,w,h,action,...extra});
    };
    region('previous',675,25,80,70,'<',()=>{cancelAll();page=(page+menuPages.length-1)%menuPages.length;refreshMenu(true);});
    region('next',765,25,80,70,'>',()=>{cancelAll();page=(page+1)%menuPages.length;refreshMenu(true);});
    region('recenter',395,25,265,70,'Recenter',()=>recenter(),{font:25});
    region('closeMenu',860,25,120,70,'Close',()=>setMenuOpen(false),{font:22});
    if(page===0) {
      paletteIds.forEach((id,index)=>region(id,40+index*242,135,228,68,id,()=>$(id)?.click(),{font:23}));
      ranges.forEach(([id,label,min,max],index)=>{
        const y=230+index*116,value=Number($(id)?.value||100);
        text(ctx,`${label}  ${Math.round(value)}%`,42,y,27);
        const x=45,w=930;ctx.fillStyle='#18392c';ctx.fillRect(x,y+22,w,29);
        ctx.fillStyle='#66eaa8';ctx.fillRect(x,y+22,w*Math.max(0,Math.min(1,(value-min)/(max-min))),29);
        regions.push({id,x,y:y+8,w,h:65,kind:'slider',min,max});
      });
      region('motion',40,835,465,70,$('motion')?.checked?'Idle motion: on':'Idle motion: off',()=>{
        const input=$('motion');if(input){input.checked=!input.checked;input.dispatchEvent(new Event('input',{bubbles:true}));}
      });
      region('resetWorkers',520,835,460,70,'Reset workers',()=>speakerVisuals.reset?.());
    } else if(page===1) {
      dashboardIds.forEach((id,index)=>region('dashboard:'+id,40+(index%2)*480,145+Math.floor(index/2)*170,460,130,
        id.replace(/-/g,' '),()=>{
          const request=id==='openwhispr'?win.openWhisprVisualizer?.openDashboard?.():win.openWhisprVisualizer?.openWorkspaceDashboard?.(id);
          Promise.resolve(request).then(result=>{if(!request||result?.success===false)setStatus('The dashboard could not open.');},()=>setStatus('The dashboard could not open.'));
        },{font:25}));
    } else if(page===2) {
      region('rainToggle',40,145,940,85,codeRain?.enabled?'Code rain: on':'Code rain: off',()=>{codeRain?.setEnabled(!codeRain.enabled);refreshMenu(true);});
      text(ctx,`Rain density: ${Math.round((codeRain?.density||0)*100)}%`,42,286,29);
      region('rainLess',40,310,460,75,'Less rain',()=>{codeRain?.setDensity(codeRain.density-.1);refreshMenu(true);});
      region('rainMore',520,310,460,75,'More rain',()=>{codeRain?.setDensity(codeRain.density+.1);refreshMenu(true);});
      ['codex','claude','code'].forEach((id,index)=>{
        const label={codex:'Codex activity',claude:'Claude activity',code:'Project explorer'}[id];
        region('panel:'+id,40,425+index*110,940,90,`${label}: ${worldPanels?.getVisible(id)?'shown':'hidden'}`,()=>{cancelAll();worldPanels?.toggle(id);refreshMenu(true);});
      });
      region('hideAllPanels',40,790,940,90,'Hide all panels',()=>{for(const id of ['codex','claude','code'])worldPanels?.setVisible(id,false);browserPanel?.setVisible(false);setMenuOpen(false);});
    } else {
      region('firefox',40,155,940,100,browserPanel?.visible?'Hide Firefox panel':'Open Firefox in VR',()=>{cancelAll();browserPanel?.toggle();refreshMenu(true);});
      text(ctx,'Grip to move. Two grips resize. Dock locks placement.',42,295,23);
      region('spaceInvaders',40,365,940,100,invaders?.active?'Return to visualizer':'Space Invaders mode',()=>{if(invaders?.active)stopGame();else startGame();refreshMenu(true);});
      region('restartInvaders',40,495,940,85,'Restart Space Invaders',()=>{invaders?.restart();gameFiring.clear();setMenuOpen(false);});
      if(game)text(ctx,`Score ${game.score||0}   Lives ${game.lives||0}   ${game.state||'idle'}`,42,635,25,'#8effc3');
      text(ctx,'Move your right controller: X/Y only.',42,710,25);
      text(ctx,'Trigger shoots upward. Aim at the menu to pause.',42,755,23);
      text(ctx,'Use the Menu handle to return or restart.',42,800,23);
    }
    const saved=$('settingsStatus')?.textContent||'';
    if(recordingControls) {
      region('recordVR',40,912,450,50,recordingControls.button.textContent,()=>recordingControls.toggle(),{font:23,recording:recording?.state==='recording'});
      text(ctx,recordingControls.label.textContent.slice(0,38),510,943,15,recording?.state==='recording'?'#ff8193':'#c4e8d5');
    } else text(ctx,saved.slice(0,61),40,934,19,saved?'#ffc98a':'#8effc3');
    const connection=readback.connected===null?'unknown':readback.connected?'connected':'disconnected';
    const failed=readback.transportState==='audio-failed'||readback.playbackState==='sync-failed';
    text(ctx,`Readback: ${connection} / ${transportLabels[readback.transportState]}`,40,recordingControls?985:958,19,failed?'#ffc98a':'#9bbcae');
    if(!recordingControls)text(ctx,`Voice: ${playbackLabels[readback.playbackState]} / ${readback.contextState}`,40,981,19,failed?'#ffc98a':'#9bbcae');
    text(ctx,'Select: buttons. Grip: move panel. Two grips: resize.',40,1008,17,'#9bbcae');
    menu.texture.needsUpdate=true;
  }
  function refreshCaption() {
    const element=$('caption'),value=element?.textContent||'',opacity=Number(element?.style?.opacity??1);
    caption.mesh.visible=!!value&&opacity>0;
    caption.mesh.material.opacity=Number.isFinite(opacity)?opacity:1;
    const rows=Array.from(element?.children||[]);
    const stamp=value+'|'+rows.map(row=>Array.from(row.children||[]).map(node=>node.style.width||'').join(',')).join('/');
    if(stamp===captionStamp)return;captionStamp=stamp;
    const ctx=caption.context;ctx.clearRect(0,0,1536,320);
    ctx.font='500 48px "JetBrains Mono", Consolas, monospace';
    if(rows.length&&rows.every(row=>row.children?.length)) {
      rows.slice(0,3).forEach((row,line)=>{
        const nodes=Array.from(row.children),width=nodes.reduce((sum,node)=>sum+(parseFloat(node.style.width)||0),0)*1.5;
        let x=(1536-width)/2;
        for(const node of nodes){text(ctx,node.textContent||'',x,75+line*73,48);x+=(parseFloat(node.style.width)||0)*1.5;}
      });
      caption.texture.needsUpdate=true;return;
    }
    const words=value.split(/\s+/u),lines=[];let line='';
    for(const word of words){const next=line?line+' '+word:word;if(ctx.measureText(next).width>1450&&line){lines.push(line);line=word;}else line=next;}
    if(line)lines.push(line);
    ctx.textAlign='center';lines.slice(0,3).forEach((item,index)=>text(ctx,item,768,75+index*73,48));ctx.textAlign='left';
    caption.texture.needsUpdate=true;
  }
  function clearSubtitleGlyphs(){
    glyphFlights?.clear('subtitle');emittedSubtitleNodes=new WeakSet();
    const retained=new Set([speakerVisuals.main,...currentHelpers()]);
    for(const speaker of samplers.keys())if(!retained.has(speaker))samplers.delete(speaker);
  }
  function emitSubtitleGlyph({char,node,remaining,surfaceIndex}={}) {
    if(!canFly()||typeof char!=='string'||!Number.isFinite(remaining)||remaining<.12||!node?.parentElement||emittedSubtitleNodes.has(node))return 0;
    const element=$('caption'),row=node.parentElement,speaker=speakerVisuals.active||speakerVisuals.main;
    if(!Array.from(element?.children||[]).includes(row))return 0;
    const to=(_index,_char,_count,out)=>{
      const rows=Array.from(element.children||[]),line=rows.indexOf(row),nodes=Array.from(row.children||[]),column=nodes.indexOf(node);
      if(line<0||column<0)return null;
      let width=0,before=0;
      nodes.forEach((item,index)=>{const size=parseFloat(item.style.width)||0;width+=size;if(index<column)before+=size;});
      const x=(before+(parseFloat(node.style.width)||0)/2-width/2)*1.5;
      out.set(x/1536*2.3,(.5-(75+line*73-17)/320)*.48,.009);return caption.mesh.localToWorld(out);
    };
    const accepted=glyphFlights?.emit({text:char,stream:'subtitle',from:glyphSource(speaker,surfaceIndex),to,at:flightClock(),duration:remaining,stagger:0,
      color:speaker.uniforms?.uColor?.value,size:.05})||0;
    if(accepted)emittedSubtitleNodes.add(node);return accepted;
  }
  function hit(controller) {
    if(!headPose||!controller.visible||!room.visible||!ownedSession||(ownedSession.visibilityState&&ownedSession.visibilityState!=='visible'))return null;
    scene.updateMatrixWorld(true);rotation.extractRotation(controller.matrixWorld);
    origin.setFromMatrixPosition(controller.matrixWorld);direction.set(0,0,-1).applyMatrix4(rotation).normalize();
    raycaster.set(origin,direction);
    const available=surfaces().filter(surface=>surface.card.mesh.visible);
    const intersection=raycaster.intersectObjects(available.map(surface=>surface.card.mesh),false)[0];
    if(!intersection?.uv)return null;
    const surface=available.find(item=>item.card.mesh===intersection.object);
    const x=intersection.uv.x*surface.width,y=(1-intersection.uv.y)*surface.height;
    const region=surface.regions.find(item=>x>=item.x&&x<=item.x+item.w&&y>=item.y&&y<=item.y+item.h);
    return {surface,region,x,y,distance:intersection.distance};
  }
  function preview(drag,x) {
    const input=$(drag.region.id);if(!input)return;
    const value=Math.round(drag.region.min+(drag.region.max-drag.region.min)*Math.max(0,Math.min(1,(x-drag.region.x)/drag.region.w)));
    input.value=String(value);drag.preview=input.value;
  }
  function cancel(controller) {
    gameFiring.delete(controller);
    const drag=drags.get(controller);drags.delete(controller);
    const input=drag?.region.kind==='slider'?$(drag.region.id):null;
    if(input&&input.value===drag.preview)input.value=drag.before;
  }
  function cancelAll(){gameFiring.clear();lastGameController=null;invaders?.update(0,{paused:true,controllerPosition:null});panelGrab?.cancelAll();gripPoses.clear();for(const controller of [...drags.keys()])cancel(controller);hover='';for(const surface of worldPanels?.surfaces||[])worldPanels.setHover(surface.id,'');}
  function selected(item,pressed) {
    const controller=item.controller;
    if(!pressed)gameFiring.delete(controller);
    if(panelGrab?.isActive())return;
    if(!headPose||!ownedSession||(ownedSession.visibilityState&&ownedSession.visibilityState!=='visible')||!controller.visible){cancel(controller);return;}
    const point=hit(controller);
    if(invaders?.active&&pressed&&!point?.region){gameFiring.add(controller);return;}
    if(pressed) {
      cancel(controller);
      if(!point?.region)return;
      if(point.region.kind==='slider'&&[...drags.values()].some(drag=>drag.region.kind==='slider'))return;
      const drag={surface:point.surface.id,region:point.region,before:$(point.region.id)?.value,preview:null};drags.set(controller,drag);
      if(drag.region.kind==='slider')preview(drag,point.x);
    } else {
      const drag=drags.get(controller);if(!drag)return;
      if(drag.region.kind==='slider'&&point?.surface.id!==drag.surface)cancel(controller);
      else {
        drags.delete(controller);
        if(drag.region.kind==='slider')$(drag.region.id)?.dispatchEvent(new Event('input',{bubbles:true}));
        else if(point?.surface.id===drag.surface&&point?.region?.id===drag.region.id)drag.region.action?.(point);
      }
    }
    refreshMenu(true);
  }
  function sampleGrips() {
    gripPoses.clear();
    for(const item of controllers) {
      const group=item.grip||item.controller;
      if(!item.controller.visible||!group.visible||!item.source)continue;
      group.updateWorldMatrix(true,false);group.matrixWorld.decompose(item.pose.position,item.pose.quaternion,item.pose.scale);
      gripPoses.set(item.controller,item.pose);
    }
    panelGrab?.update(gripPoses);
  }
  function squeezed(item,pressed) {
    if(!panelGrab)return;
    sampleGrips();
    if(!pressed){panelGrab.end(item.controller);return;}
    if(!canInteract()||!item.controller.visible)return;
    const point=hit(item.controller),pose=gripPoses.get(item.controller);
    if(!point?.surface.grabbable||!pose)return;
    for(const controller of [...drags.keys()])cancel(controller);
    panelGrab.begin(item.controller,point.surface,pose);
  }
  for(let index=0;index<2;index++) {
    const controller=renderer.xr.getController(index),grip=renderer.xr.getControllerGrip?.(index)||null;
    const item={controller,grip,source:null,pose:{position:new THREE.Vector3(),quaternion:new THREE.Quaternion(),scale:new THREE.Vector3()}};
    controller.visible=false;controllers.push(item);scene.add(controller);if(grip){grip.visible=false;scene.add(grip);}
    const geometry=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(),new THREE.Vector3(0,0,-1)]);
    const material=new THREE.LineBasicMaterial({color:0x86ffc5,transparent:true,depthTest:false,depthWrite:false});
    const line=new THREE.Line(geometry,material);line.scale.z=3;line.renderOrder=30;controller.add(line);item.line=line;resources.push(geometry,material);
    const dotGeometry=new THREE.SphereGeometry(.007,8,6),dotMaterial=new THREE.MeshBasicMaterial({color:0xc6ffe0,transparent:true,depthTest:false,depthWrite:false});
    const dot=new THREE.Mesh(dotGeometry,dotMaterial);dot.name='OpenWhisprAimDot';dot.renderOrder=31;dot.visible=false;controller.add(dot);item.dot=dot;resources.push(dotGeometry,dotMaterial);
    item.start=()=>selected(item,true);item.end=()=>selected(item,false);
    item.squeezeStart=()=>squeezed(item,true);item.squeezeEnd=()=>squeezed(item,false);
    item.connected=event=>{if(item.source!==event.data)cancelAll();item.source=event.data;};item.disconnected=()=>{cancelAll();item.source=null;item.line.visible=item.dot.visible=false;};
    controller.addEventListener('selectstart',item.start);controller.addEventListener('selectend',item.end);
    controller.addEventListener('squeezestart',item.squeezeStart);controller.addEventListener('squeezeend',item.squeezeEnd);
    controller.addEventListener('connected',item.connected);controller.addEventListener('disconnected',item.disconnected);
  }
  function visibilityChanged() {
    cancelAll();glyphFlights?.clear();headPose=null;recenterButton.disabled=true;
    for(const item of controllers)item.line.visible=item.dot.visible=false;
  }
  function updateHeadPose(frame) {
    headPose=null;
    try {
      const space=renderer.xr.getReferenceSpace?.(),pose=frame&&space?frame.getViewerPose(space):null;
      const p=pose?.transform?.position,q=pose?.transform?.orientation;
      if(p&&q&&[p.x,p.y,p.z,q.x,q.y,q.z,q.w].every(Number.isFinite)) {
        const quaternion=new THREE.Quaternion(q.x,q.y,q.z,q.w);
        if(quaternion.lengthSq()>.0001) {
          quaternion.normalize();
          const forward=new THREE.Vector3(0,0,-1).applyQuaternion(quaternion);forward.y=0;
          const right=new THREE.Vector3(1,0,0).applyQuaternion(quaternion);
          const yaw=forward.lengthSq()>.0001?Math.atan2(-forward.x,-forward.z):Math.atan2(-right.z,right.x);
          headPose={position:new THREE.Vector3(p.x,p.y,p.z),yaw};
        }
      }
    } catch{}
    recenterButton.disabled=!headPose;
  }
  function centerCore(height=0) {
    const center=speakerVisuals.main.root.position;
    core.position.set(-center.x*scale,height-center.y*scale,-4-center.z*scale);
  }
  function recenter() {
    if(disposed||entering||!ownedSession||!renderer.xr.isPresenting||!headPose||(ownedSession.visibilityState&&ownedSession.visibilityState!=='visible'))return false;
    invaders?.update(0,{paused:true,controllerPosition:null});
    cancelAll();glyphFlights?.clear();anchor.position.copy(headPose.position);anchor.rotation.set(0,headPose.yaw,0);
    centerCore();menu.mesh.position.set(1.25,-.1,-2.3);caption.mesh.position.set(0,-.65,-2.6);menuHandle.mesh.position.set(1.25,-.8,-2.3);
    floor.position.y=reference==='local-floor'?-headPose.position.y:-1.6;
    anchor.updateMatrixWorld(true);++recenterCount;refreshMenu(true);setStatus('VR view recentered.');return true;
  }
  function saveCamera() {
    return {position:camera.position.clone(),quaternion:camera.quaternion.clone(),scale:camera.scale.clone(),near:camera.near,far:camera.far,
      aspect:camera.aspect,fov:camera.fov,projection:camera.projectionMatrix.clone(),inverse:camera.projectionMatrixInverse.clone()};
  }
  function restoreCamera() {
    if(!desktopCamera)return;
    camera.position.copy(desktopCamera.position);camera.quaternion.copy(desktopCamera.quaternion);camera.scale.copy(desktopCamera.scale);
    camera.near=desktopCamera.near;camera.far=desktopCamera.far;camera.aspect=desktopCamera.aspect;camera.fov=desktopCamera.fov;
    camera.projectionMatrix.copy(desktopCamera.projection);camera.projectionMatrixInverse.copy(desktopCamera.inverse);camera.updateMatrixWorld(true);desktopCamera=null;
  }
  function ended() {
    ownedSession?.removeEventListener('visibilitychange',visibilityChanged);ownedSession?.removeEventListener('end',ended);
    ++generation;cancelAll();glyphFlights?.clear();captionStamp='';ownedSession=null;entering=false;restoreCore();restoreCamera();
    headPose=null;initialAlignment=false;recenterButton.disabled=true;menuButton.disabled=true;
    renderer.xr.enabled=desktopXREnabled;for(const item of controllers){item.source=null;item.controller.visible=false;item.line.visible=item.dot.visible=false;}
    stage=lastError?'failed':'desktop';button.disabled=disposed||!supported;button.textContent='Enter VR';
    setStatus(lastError?failureStatus(lastError):'Desktop view ready.');
  }
  async function enter() {
    if(disposed||entering||ownedSession||!supported)return false;
    const ticket=++generation;entering=true;lastError=null;stage='request-session';button.disabled=true;setStatus(`${browser}: requesting immersive VR...`);let candidate,failure;
    try {
      try{void Promise.resolve(unlockAudio?.()).catch(()=>{});}catch{}
      candidate=await navigator.xr.requestSession('immersive-vr',{optionalFeatures:['local-floor','hand-tracking']});
      if(disposed||ticket!==generation){await candidate.end();return false;}
      reference='local-floor';
      stage='floor-reference';
      try{await candidate.requestReferenceSpace(reference);}catch{reference='local';stage='local-reference';await candidate.requestReferenceSpace(reference);}
      if(disposed||ticket!==generation){await candidate.end();return false;}
      desktopCamera=saveCamera();desktopXREnabled=renderer.xr.enabled;ownedSession=candidate;
      candidate.addEventListener('end',ended,{once:true});
      candidate.addEventListener('visibilitychange',visibilityChanged);
      renderer.xr.setReferenceSpaceType(reference);renderer.xr.enabled=true;
      stage='renderer-setup';setStatus(`${browser}: starting VR renderer...`);
      await renderer.xr.setSession(candidate);
      if(disposed||ticket!==generation||ownedSession!==candidate){await candidate.end().catch(()=>{});return false;}
      const height=reference==='local-floor'?1.6:0;
      centerCore(height);core.scale.setScalar(scale);core.visible=room.visible=true;
      floor.position.y=reference==='local-floor'?0:-1.6;
      menu.mesh.position.y=height-.1;caption.mesh.position.y=height-.65;menuHandle.mesh.position.y=height-.8;menuButton.disabled=false;
      headPose=null;initialAlignment=true;syncCore();refreshMenu(true);refreshCaption();
      stage='active';button.disabled=false;button.textContent='Exit VR';setStatus(reference==='local-floor'?'VR active.':'VR active: seated view.');return true;
    } catch(error) {
      const wasCurrent=ticket===generation||ownedSession===candidate;
      if(!disposed&&wasCurrent){failure=failureRecord(error);lastError=failure;}
      if(candidate)await candidate.end().catch(()=>{});
      if(!disposed&&failure&&lastError===failure&&(!ownedSession||ownedSession===candidate)){
        if(ticket===generation||ownedSession===candidate)ended();
        stage='failed';setStatus(failureStatus(failure));
      }
      return false;
    } finally {if(ticket===generation||(failure&&lastError===failure)){entering=false;if(!disposed)button.disabled=!supported;}}
  }
  async function exit(){const session=ownedSession;if(session)await session.end().catch(()=>ended());}
  const click=()=>{if(ownedSession)void exit();else void enter();};button.addEventListener('click',click);
  const recenterClick=()=>{recenter();};recenterButton.addEventListener('click',recenterClick);
  const menuClick=()=>{if(ownedSession)setMenuOpen(!menuOpen);};menuButton.addEventListener('click',menuClick);
  const ready=(async()=>{
    if(win.isSecureContext===false){stage='insecure-context';setStatus(`${browser}: VR requires a secure page context.`);button.textContent='VR unavailable';return false;}
    if(!navigator.xr){stage='missing-xr';setStatus(`${browser}: WebXR API is unavailable. Open this page in Edge or Chrome.`);button.textContent='VR unavailable';return false;}
    try{supported=await navigator.xr.isSessionSupported('immersive-vr');}catch(error){supported=false;if(!disposed)lastError=failureRecord(error);}
    if(!disposed){stage=lastError?'failed':supported?'ready':'unsupported';button.disabled=!supported;button.textContent=supported?'Enter VR':'VR unavailable';
      setStatus(lastError?failureStatus(lastError):supported?`${browser}: ready for VR.`:`${browser}: immersive VR is not available to this browser.`);}
    return supported;
  })();
  function update(dt=0,frame) {
    if(disposed)return;
    recordingControls?.update({presenting:!!ownedSession&&renderer.xr.isPresenting});
    reportClientState();
    if(!ownedSession||!renderer.xr.isPresenting){if(invaders?.active)stopGame();glyphFlights?.update(flightClock(),{active:false});return;}
    syncCore();refreshCaption();worldPanels?.update(dt);browserPanel?.update(dt);codeRain?.update(dt,{motion:$('motion')?.checked!==false});navigationCooldown=Math.max(0,navigationCooldown-Math.max(0,dt));
    if(ownedSession.visibilityState&&ownedSession.visibilityState!=='visible'){invaders?.update(0,{paused:true,controllerPosition:null});gameFiring.clear();visibilityChanged();refreshMenu();return;}
    updateHeadPose(frame);if(initialAlignment&&headPose&&recenter())initialAlignment=false;
    if(!headPose){invaders?.update(0,{paused:true,controllerPosition:null});gameFiring.clear();cancelAll();glyphFlights?.clear();for(const item of controllers)item.line.visible=item.dot.visible=false;refreshMenu();return;}
    if(!initialAlignment)centerCore();
    sampleGrips();
    if(invaders?.active) {
      const tracked=controllers.filter(item=>item.source&&item.controller.visible&&(item.grip||item.controller).visible);
      const hand=tracked.find(item=>item.source.handedness==='right')||tracked[0];
      const target=hand?hit(hand.controller):null,paused=!hand||!!target?.region||!!panelGrab?.isActive();
      if(hand!==lastGameController){invaders.update(0,{paused:true,controllerPosition:null});lastGameController=hand||null;}
      if(hand){(hand.grip||hand.controller).getWorldPosition(gameHandPosition);room.worldToLocal(gameHandPosition);}
      invaders.update(dt,{controllerPosition:hand?gameHandPosition:null,trigger:!!hand&&gameFiring.has(hand.controller)&&!paused,paused});
      invaders.getPlayerPosition(gamePlayerPosition);const center=speakerVisuals.main.root.position,gameScale=.10;
      core.scale.setScalar(gameScale);core.position.set(gamePlayerPosition.x-center.x*gameScale,gamePlayerPosition.y-center.y*gameScale,gamePlayerPosition.z-center.z*gameScale);
    }
    for(const surface of worldPanels?.surfaces||[])worldPanels.setInteraction?.(surface.id,panelGrab?.activePanel===surface?(panelGrab.count===2?'RESIZING / RELEASE A GRIP TO MOVE':'MOVING / GRIP WITH BOTH TO RESIZE'):'');
    glyphFlights?.update(flightClock(),{active:true,motion:$('motion')?.checked!==false});
    hover='';const panelHover=new Map();
    controllers.forEach((item,index)=>{
      const source=item.source||ownedSession.inputSources?.[index];
      if(!item.controller.visible||!source){cancel(item.controller);item.line.visible=item.dot.visible=false;return;}
      item.line.visible=true;
      const point=hit(item.controller);item.dot.visible=!!point;
      if(point){if(point.surface.id==='menu'&&point.region)hover=point.region.id;else panelHover.set(point.surface.id,point.region?.id||'');item.line.scale.z=Math.max(0,point.distance-.004);item.dot.position.set(0,0,-item.line.scale.z);}else item.line.scale.z=3;
      if(panelGrab?.isActive())return;
      const drag=drags.get(item.controller);if(drag?.region.kind==='slider'&&point?.surface.id===drag.surface)preview(drag,point.x);
      const axes=source.gamepad?.axes,side=axes?.length>=4?axes[2]:axes?.[0];
      if(Number.isFinite(side)&&Math.abs(side)>.65&&navigationCooldown===0&&point?.surface.id==='menu'){cancelAll();page=(page+(side>0?1:menuPages.length-1))%menuPages.length;navigationCooldown=.35;}
      const vertical=axes?.length>=4?axes[3]:axes?.[1];
      if(Number.isFinite(vertical)&&Math.abs(vertical)>.65&&navigationCooldown===0&&point?.surface.onScroll){cancelAll();point.surface.onScroll(Math.sign(vertical));navigationCooldown=.18;}
    });
    for(const surface of worldPanels?.surfaces||[])worldPanels.setHover(surface.id,panelHover.get(surface.id)||'');
    refreshMenu();
  }
  function renderFrame() {
    if(!ownedSession||!renderer.xr.isPresenting)return false;
    const stereo=renderer.xr.getCamera(camera),eyes=stereo?.cameras||[];
    if(!eyes.length)return true;
    const saved={enabled:renderer.xr.enabled,target:renderer.getRenderTarget(),viewport:renderer.getViewport(new THREE.Vector4()),
      scissor:renderer.getScissor(new THREE.Vector4()),scissorTest:renderer.getScissorTest(),autoClear:renderer.autoClear};
    const savedUniforms=new Map(),savedFields=[];
    const bind=(record,value)=>{if(!record)return;if(!savedUniforms.has(record))savedUniforms.set(record,record.value);record.value=value;};
    const allUniforms=new Set([uniforms]);
    core.traverse(object=>{for(const material of Array.isArray(object.material)?object.material:[object.material])if(material?.uniforms)allUniforms.add(material.uniforms);});
    codeRain?.root.traverse(object=>{for(const material of Array.isArray(object.material)?object.material:[object.material])if(material?.uniforms)allUniforms.add(material.uniforms);});
    glyphFlights?.root.traverse(object=>{for(const material of Array.isArray(object.material)?object.material:[object.material])if(material?.uniforms)allUniforms.add(material.uniforms);});
    const neck=speakerVisuals.neck?.uniforms;
    const coreScale=core.scale.x;
    try {
      renderer.xr.enabled=false;renderer.autoClear=false;
      for(const values of allUniforms) {
        bind(values.uPixelRatio,1);bind(values.uCameraScale,1);
        if(values.uModelScale)bind(values.uModelScale,savedUniforms.has(values.uModelScale)?savedUniforms.get(values.uModelScale)*coreScale:values.uModelScale.value*coreScale);
      }
      if(neck?.uCameraScale){savedFields.push([neck,'uCameraScale',neck.uCameraScale]);neck.uCameraScale={value:coreScale};}
      const pixelRatio=renderer.getPixelRatio();
      eyes.forEach((eye,index)=>{
        const viewport=eye.viewport,w=Math.max(1,Math.round(viewport.z)),h=Math.max(1,Math.round(viewport.w));
        let target=targets[index];
        if(!target){target=new THREE.WebGLRenderTarget(w,h,{minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter});target.depthTexture=new THREE.DepthTexture(w,h);targets[index]=target;}
        if(target.width!==w||target.height!==h)target.setSize(w,h);
        for(const values of allUniforms){bind(values.uViewH,h);bind(values.uDepth,target.depthTexture);}
        const auto=eye.matrixAutoUpdate;eye.matrixAutoUpdate=false;
        try {
          speakerVisuals.depthPass(true);renderer.setRenderTarget(target);renderer.setScissorTest(false);renderer.clear(true,true,true);renderer.render(scene,eye);
          speakerVisuals.depthPass(false);renderer.setRenderTarget(null);
          // r128 redirects a null target to its active XR framebuffer. Public viewport APIs use CSS pixels.
          renderer.setViewport(viewport.x/pixelRatio,viewport.y/pixelRatio,w/pixelRatio,h/pixelRatio);
          renderer.setScissor(viewport.x/pixelRatio,viewport.y/pixelRatio,w/pixelRatio,h/pixelRatio);
          renderer.setScissorTest(true);renderer.clear(true,true,true);renderer.render(scene,eye);
        } finally {eye.matrixAutoUpdate=auto;}
      });
    } finally {
      for(const [record,value] of savedUniforms)record.value=value;
      for(const [object,key,record] of savedFields)object[key]=record;
      speakerVisuals.depthPass(false);renderer.xr.enabled=saved.enabled;renderer.autoClear=saved.autoClear;
      renderer.setRenderTarget(saved.target);renderer.setViewport(saved.viewport);renderer.setScissor(saved.scissor);renderer.setScissorTest(saved.scissorTest);
    }
    return true;
  }
  function dispose() {
    if(disposed)return;disposed=true;++generation;entering=false;stage='disposed';cancelAll();
    const session=ownedSession;ownedSession=null;
    if(session){session.removeEventListener('end',ended);session.removeEventListener('visibilitychange',visibilityChanged);void session.end().catch(()=>{});}
    renderer.xr.enabled=desktopXREnabled;
    headPose=null;recenterButton.disabled=true;recenterButton.removeEventListener('click',recenterClick);menuButton.disabled=true;menuButton.removeEventListener('click',menuClick);
    stopGame();invaders?.dispose();browserPanel?.dispose();recordingControls?.dispose();worldPanels?.dispose();codeRain?.dispose();glyphFlights?.dispose();samplers.clear();
    if(win.openWhisprSpatialSubtitle?.dispose===dispose)delete win.openWhisprSpatialSubtitle;
    restoreCore();restoreCamera();button.removeEventListener('click',click);button.disabled=true;button.textContent='VR preview closed';
    setStatus('VR preview closed. Refresh this page to enable VR.');win.removeEventListener?.('beforeunload',dispose);
    for(const item of controllers){item.controller.removeEventListener('selectstart',item.start);item.controller.removeEventListener('selectend',item.end);
      item.controller.removeEventListener('squeezestart',item.squeezeStart);item.controller.removeEventListener('squeezeend',item.squeezeEnd);
      item.controller.removeEventListener('connected',item.connected);item.controller.removeEventListener('disconnected',item.disconnected);
      item.line.visible=item.dot.visible=false;item.controller.remove(item.line,item.dot);scene.remove(item.controller);if(item.grip)scene.remove(item.grip);}
    scene.remove(anchor);for(const target of targets)target.dispose();for(const resource of resources)resource.dispose?.();
  }
  win.addEventListener('beforeunload',dispose,{once:true});
  return {ready,enter,exit,recenter,setMenuOpen,update,renderFrame,dispose,emitSubtitleGlyph,clearSubtitleGlyphs,
    get presenting(){return !!ownedSession&&renderer.xr.isPresenting;},
    diagnostics(){return {browser,secureContext:win.isSecureContext!==false,hasXR:!!navigator.xr,stage,lastError:lastError?{...lastError}:null,readback:readbackSnapshot(),
      supported,entering,presenting:!!ownedSession&&renderer.xr.isPresenting,tracking:!!headPose,recenterCount,referenceSpace:reference,eyes:targets.length,
      handSources:Array.from(ownedSession?.inputSources||[]).filter(source=>source.hand).length,sharedObjects:originals.size,menuPage:page,menuOpen,rainEnabled:!!codeRain?.enabled,grips:panelGrab?.count||0,flyingGlyphs:glyphFlights?.activeCount||0,firefoxVisible:!!browserPanel?.visible,game:invaders?.snapshot||null,panels:Object.fromEntries(['codex','claude','code'].map(id=>[id,!!worldPanels?.getVisible(id)])),sharedDepthTarget:!!depthTarget};},
  };
}
