// eslint-disable-next-line no-unused-vars -- The VR builder injects this factory beside its call.
function createVisualizerPanels({THREE,makeCard,bridge,onStatus,onGlyphs,onClearGlyphs,document:doc=globalThis.document,reduced=false}) {
  const surfaces=[],activities=new Map(),unsubscribers=[];
  let disposed=false;
  const activityRows=32,codeRows=28;
  const reducedMotion=reduced||!!doc?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // Same Clawd silhouette and terracotta color as the desktop activity header.
  const clawdPath=typeof Path2D==='function'?new Path2D("M5.08191 10.0769V0.938461H9.37422V10.0769H5.08191ZM9.23305 10.0769V0.938461H13.5254V10.0769H9.23305ZM13.3842 10.0769V0.938461H17.6765V10.0769H13.3842ZM17.5353 10.0769V0.938461H21.8276V10.0769H17.5353ZM21.6865 10.0769V0.938461H25.9788V10.0769H21.6865ZM25.8376 10.0769V0.938461H30.1299V10.0769H25.8376ZM29.9888 10.0769V0.938461H34.2811V10.0769H29.9888ZM34.1399 10.0769V0.938461H38.4322V10.0769H34.1399ZM38.291 10.0769V0.938461H42.5834V10.0769H38.291ZM0.930769 19.0769V9.93846H5.22308V19.0769H0.930769ZM5.08191 19.0769V9.93846H9.37422V19.0769H5.08191ZM9.23305 19.0769V14.5077H13.5254V19.0769H9.23305ZM13.3842 19.0769V9.93846H17.6765V19.0769H13.3842ZM17.5353 19.0769V9.93846H21.8276V19.0769H17.5353ZM21.6865 19.0769V9.93846H25.9788V19.0769H21.6865ZM25.8376 19.0769V9.93846H30.1299V19.0769H25.8376ZM29.9888 19.0769V9.93846H34.2811V19.0769H29.9888ZM34.1399 19.0769V14.5077H38.4322V19.0769H34.1399ZM38.291 19.0769V9.93846H42.5834V19.0769H38.291ZM42.4422 19.0769V9.93846H46.7345V19.0769H42.4422ZM5.08191 28.0769V18.9385H9.37422V28.0769H5.08191ZM9.23305 28.0769V18.9385H13.5254V28.0769H9.23305ZM13.3842 28.0769V18.9385H17.6765V28.0769H13.3842ZM17.5353 28.0769V18.9385H21.8276V28.0769H17.5353ZM21.6865 28.0769V18.9385H25.9788V28.0769H21.6865ZM25.8376 28.0769V18.9385H30.1299V28.0769H25.8376ZM29.9888 28.0769V18.9385H34.2811V28.0769H29.9888ZM34.1399 28.0769V18.9385H38.4322V28.0769H34.1399ZM38.291 28.0769V18.9385H42.5834V28.0769H38.291ZM5.08191 37.0769V27.9385H9.37422V37.0769H5.08191ZM13.3842 37.0769V27.9385H17.6765V37.0769H13.3842ZM29.9888 37.0769V27.9385H34.2811V37.0769H29.9888ZM38.291 37.0769V27.9385H42.5834V37.0769H38.291Z"):null;
  let clawdClock=0,clawdFrame=0;
  const code={listTicket:0,fileTicket:0,path:'',entries:[],nextCursor:null,cursors:[null],page:0,listOffset:0,
    filePath:null,lines:[],sourceLineCount:0,lineOffset:0,byteLength:0,listNotice:'',fileNotice:'Choose a file to read its source.',dirty:true,hover:''};
  const text=(ctx,value,x,y,size=22,color='#d3e5ee',width=Infinity)=>{
    ctx.font=`500 ${size}px "JetBrains Mono", Consolas, monospace`;ctx.fillStyle=color;
    let label=String(value);
    if(Number.isFinite(width)&&ctx.measureText(label).width>width) {
      let low=0,high=label.length;
      while(low<high){const middle=Math.ceil((low+high)/2);if(ctx.measureText(label.slice(0,middle)+'…').width<=width)low=middle;else high=middle-1;}
      label=label.slice(0,low)+'…';
    }
    ctx.fillText(label,x,y);
  };
  function drawClawd(surface,patch=false) {
    if(!clawdPath)return;
    const ctx=surface.card.context;
    if(patch) {
      ctx.clearRect(18,10,76,68);ctx.fillStyle='#030c10ed';ctx.fillRect(18,10,76,68);
      ctx.fillStyle='#ff6577';ctx.globalAlpha=.12;ctx.fillRect(18,10,76,68);ctx.globalAlpha=1;
    }
    const phase=clawdFrame/20*Math.PI*2;
    ctx.save();ctx.translate(56,44+Math.sin(phase)*1.8);ctx.rotate(Math.sin(phase)*.045);ctx.scale(1.1,1.1);ctx.translate(-23.5,-19);
    ctx.fillStyle='#D97757';ctx.shadowColor='#d9775788';ctx.shadowBlur=7;ctx.fill(clawdPath);ctx.restore();
    if(patch)surface.card.texture.needsUpdate=true;
  }
  function makeSurface(id,width,height,worldWidth,worldHeight,position,yaw,visible) {
    const card=makeCard(width,height,worldWidth,worldHeight),surface={id,card,width,height,regions:[],grabbable:true};
    card.mesh.name='OpenWhisprPanel:'+id;card.mesh.position.set(...position);card.mesh.rotation.y=yaw;card.mesh.visible=visible;
    surfaces.push(surface);return surface;
  }
  function region(surface,id,x,y,w,h,label,action,accent,hover) {
    const ctx=surface.card.context,key=surface.id+':'+id;
    ctx.fillStyle=hover===key?'#24404b':'#10242e';ctx.fillRect(x,y,w,h);
    text(ctx,label,x+12,y+h/2+8,21,accent,w-24);
    surface.regions.push({id:key,x,y,w,h,action:()=>{if(!disposed&&surface.card.mesh.visible)action();}});
  }
  function background(surface,title,accent,hover) {
    const ctx=surface.card.context;surface.regions=[];
    ctx.clearRect(0,0,surface.width,surface.height);ctx.fillStyle='#030c10ed';ctx.fillRect(0,0,surface.width,surface.height);
    ctx.fillStyle=accent;ctx.shadowColor=accent;ctx.shadowBlur=18;
    ctx.fillRect(0,0,surface.width,5);ctx.fillRect(0,0,4,surface.height);ctx.fillRect(surface.width-4,0,4,surface.height);
    ctx.shadowBlur=0;ctx.globalAlpha=.12;ctx.fillRect(4,5,surface.width-8,76);ctx.globalAlpha=1;
    for(let y=86;y<surface.height;y+=8){ctx.fillStyle='#baffd005';ctx.fillRect(5,y,surface.width-10,1);}
    const titleX=surface.id==='claude'?102:28;
    if(surface.id==='claude')drawClawd(surface);
    text(ctx,title,titleX,58,30,accent,surface.width-titleX-107);
    region(surface,'close',surface.width-90,18,64,58,'X',()=>setVisible(surface.id,false),accent,hover);
  }
  function wrapped(value,columns) {
    const output=[];
    for(const line of String(value).replace(/\r/g,'').split('\n')) {
      if(!line){output.push('');continue;}
      const chars=Array.from(line);for(let i=0;i<chars.length;i+=columns)output.push(chars.slice(i,i+columns).join(''));
    }
    return output;
  }
  function activityLines(state) {
    const lines=[];
    for(const entry of state.entries) {
      const kind=entry.toolName||({final:'Reply',tool:'Tool',commentary:state.title}[entry.kind])||state.title;
      lines.push({value:[kind,entry.status].filter(Boolean).join(' · '),meta:true});
      for(const value of wrapped(String(entry.text||'').slice(0,2000),69))lines.push({value,meta:false});
      lines.push({value:'',meta:false});
    }
    return lines.slice(-1600);
  }
  function renderActivity(state) {
    const {surface}=state,ctx=surface.card.context;state.dirty=false;
    background(surface,state.title.toUpperCase()+' / SIGNAL FEED',state.accent,state.hover);
    const selected=state.sessions.find(item=>item.id===state.session);
    text(ctx,state.autoSelect?'Following latest conversation':selected?.label||'Selected conversation',28,108,20,'#91aebe',surface.width-56);
    text(ctx,state.interaction||'GRIP TO MOVE  /  TWO GRIPS TO RESIZE',28,136,16,state.accent,surface.width-56);
    const lines=state.lines,max=Math.max(0,lines.length-activityRows);
    state.offset=state.following?max:Math.max(0,Math.min(max,state.offset));
    if(!lines.length)text(ctx,state.notice||'Waiting for '+state.title+' activity…',28,174,22,'#91aebe',surface.width-56);
    lines.slice(state.offset,state.offset+activityRows).forEach((line,index)=>text(ctx,line.value,28,164+index*26,22,line.meta?state.accent:'#d3e5ee',surface.width-56));
    region(surface,'older',28,1010,200,58,'Older',()=>scrollActivity(state,-activityRows/2),state.accent,state.hover);
    region(surface,'newer',242,1010,200,58,'Newer',()=>scrollActivity(state,activityRows/2),state.accent,state.hover);
    region(surface,'latest',456,1010,235,58,'Latest',()=>{state.following=true;state.dirty=true;},state.accent,state.hover);
    text(ctx,lines.length?`${state.offset+1}–${Math.min(lines.length,state.offset+activityRows)} / ${lines.length}`:'No entries yet',715,1046,19,'#91aebe',surface.width-740);
    surface.card.texture.needsUpdate=true;
  }
  function scrollActivity(state,amount) {
    const max=Math.max(0,state.lines.length-activityRows);
    state.offset=Math.max(0,Math.min(max,(state.following?max:state.offset)+amount));state.following=state.offset===max;state.dirty=true;
  }
  function receiveActivity(state,packet) {
    if(disposed||!packet||!Number.isSafeInteger(packet.sequence)||packet.sequence<0||packet.sequence<=state.sequence)return;
    const continuing=state.sequence>=0&&state.session===packet.selectedSessionId;
    const previous=new Map(state.entries.filter(entry=>typeof entry.id==='string').map(entry=>[entry.id,String(entry.text||'')]));
    if(!continuing){state.following=true;state.offset=0;onClearGlyphs?.(state.id);}
    state.sequence=packet.sequence;state.session=packet.selectedSessionId;state.autoSelect=!!packet.autoSelect;
    state.sessions=Array.isArray(packet.sessions)?packet.sessions.slice(0,100).filter(item=>item&&typeof item.label==='string'):[];
    state.entries=Array.isArray(packet.entries)?packet.entries.slice(-50).filter(item=>item&&typeof item==='object'):[];
    state.lines=activityLines(state);state.notice='';state.dirty=true;
    if(continuing&&state.surface.card.mesh.visible&&typeof onGlyphs==='function') {
      let budget=32;
      for(const entry of state.entries) {
        if(budget<=0||typeof entry.id!=='string')continue;
        const value=String(entry.text||''),before=previous.get(entry.id);
        const delta=before===undefined?value:value.startsWith(before)?value.slice(before.length):'';
        const glyphs=Array.from(delta).filter(char=>!/[\r\n\t]/u.test(char)).slice(0,budget).join('');
        if(!glyphs)continue;budget-=Array.from(glyphs).length;
        onGlyphs({surface:state.surface,text:glyphs,color:state.accent,stream:state.id});
      }
    }
  }
  function loadActivity(state) {
    const ticket=++state.ticket;
    Promise.resolve().then(()=>{
      if(disposed||ticket!==state.ticket)return null;
      if(typeof bridge?.[state.getMethod]!=='function')throw new Error('Unavailable');
      return bridge[state.getMethod]();
    }).then(packet=>{if(!disposed&&ticket===state.ticket)receiveActivity(state,packet);},()=>{
      if(!disposed&&ticket===state.ticket&&state.sequence<0){state.notice=state.title+' activity is unavailable.';state.dirty=true;}
    });
  }
  for(const spec of [
    {id:'codex',title:'Codex',accent:'#72ffb1',getMethod:'getActivity',onMethod:'onActivity',position:[-1.8,.15,-2.8],yaw:.35},
    {id:'claude',title:'Claude Code',accent:'#ff6577',getMethod:'getClaudeActivity',onMethod:'onClaudeActivity',position:[2.65,.15,-3.2],yaw:-.6},
  ]) {
    const surface=makeSurface(spec.id,1024,1100,1.55,1.665,spec.position,spec.yaw,true);
    const state={...spec,surface,sequence:-1,session:null,autoSelect:true,sessions:[],entries:[],lines:[],offset:0,following:true,ticket:0,dirty:true,hover:'',notice:''};
    activities.set(spec.id,state);surface.onScroll=delta=>{if(!disposed&&surface.card.mesh.visible&&Number.isFinite(delta)&&delta)scrollActivity(state,Math.sign(delta)*3);};
    const unsubscribe=bridge?.[spec.onMethod]?.(packet=>receiveActivity(state,packet));if(typeof unsubscribe==='function')unsubscribers.push(unsubscribe);
    loadActivity(state);renderActivity(state);
  }
  const codeSurface=makeSurface('code',1536,1000,2.2,1.432,[-.4,-.9,-3.2],0,false);
  function scrollCode(amount) {code.lineOffset=Math.max(0,Math.min(Math.max(0,code.lines.length-codeRows),code.lineOffset+amount));code.dirty=true;}
  function renderCode() {
    code.dirty=false;background(codeSurface,'Project files · read only','#8effc3',code.hover);
    const ctx=codeSurface.card.context;
    text(ctx,'/'+code.path,28,108,21,'#9bbcae',1470);
    region(codeSurface,'up',28,126,100,52,'Up',()=>{if(code.path)openDirectory(code.path.split('/').slice(0,-1).join('/'));},'#8effc3',code.hover);
    region(codeSurface,'previous-page',144,126,130,52,'Previous',()=>{if(code.page>0){--code.page;loadDirectory(code.cursors[code.page]);}},'#8effc3',code.hover);
    region(codeSurface,'next-page',290,126,130,52,'Next',()=>{if(code.nextCursor!==null){code.cursors=code.cursors.slice(0,code.page+1);code.cursors.push(code.nextCursor);++code.page;loadDirectory(code.nextCursor);}},'#8effc3',code.hover);
    region(codeSurface,'refresh',1308,126,200,52,'Reload',()=>{loadDirectory(code.cursors[code.page]);if(code.filePath)openFile(code.filePath);},'#8effc3',code.hover);
    ctx.fillStyle='#254136';ctx.fillRect(477,190,2,710);
    if(code.listNotice)text(ctx,code.listNotice,28,225,19,'#9bbcae',420);
    code.entries.slice(code.listOffset,code.listOffset+codeRows).forEach((entry,index)=>{
      region(codeSurface,'entry:'+entry.path,28,195+index*25,420,24,(entry.type==='directory'?'/ ':'  ')+entry.name,
        ()=>entry.type==='directory'?openDirectory(entry.path):openFile(entry.path),'#c4e8d5',code.hover);
    });
    text(ctx,code.filePath||'Select a source file',502,171,19,'#8effc3',782);
    if(code.fileNotice)text(ctx,code.fileNotice,502,225,21,'#9bbcae',1000);
    code.lines.slice(code.lineOffset,code.lineOffset+codeRows).forEach((line,index)=>{
      text(ctx,line.continuation?'':String(line.number),493,218+index*25,18,'#729b88',58);
      text(ctx,line.text,562,218+index*25,19,'#d3e5dd',940);
    });
    region(codeSurface,'files-up',28,929,190,48,'Files up',()=>{code.listOffset=Math.max(0,code.listOffset-codeRows/2);code.dirty=true;},'#8effc3',code.hover);
    region(codeSurface,'files-down',234,929,214,48,'Files down',()=>{code.listOffset=Math.min(Math.max(0,code.entries.length-codeRows),code.listOffset+codeRows/2);code.dirty=true;},'#8effc3',code.hover);
    region(codeSurface,'source-up',502,929,190,48,'Source up',()=>scrollCode(-codeRows/2),'#8effc3',code.hover);
    region(codeSurface,'source-down',708,929,220,48,'Source down',()=>scrollCode(codeRows/2),'#8effc3',code.hover);
    text(ctx,code.filePath?`${code.sourceLineCount} lines · ${code.byteLength} bytes`:'Local project source · no editing',952,961,18,'#9bbcae',554);
    codeSurface.card.texture.needsUpdate=true;
  }
  function loadDirectory(cursor=null) {
    const ticket=++code.listTicket,path=code.path;code.entries=[];code.nextCursor=null;code.listOffset=0;code.listNotice='Loading project files…';code.dirty=true;
    Promise.resolve().then(()=>{
      if(disposed||ticket!==code.listTicket||!codeSurface.card.mesh.visible)return null;
      if(typeof bridge?.listWorkspaceFiles!=='function')throw new Error('Unavailable');
      return bridge.listWorkspaceFiles(cursor===null?{path}:{path,cursor});
    }).then(result=>{
      if(disposed||ticket!==code.listTicket||!codeSurface.card.mesh.visible)return;
      if(!result||result.path!==path||!Array.isArray(result.entries))throw new Error('Invalid response');
      const seen=new Set();
      code.entries=result.entries.slice(0,200).filter(entry=>{
        if(!entry||typeof entry.name!=='string'||entry.name.length>256||typeof entry.path!=='string'||entry.path.length>2048||!['directory','file'].includes(entry.type)||seen.has(entry.path))return false;
        seen.add(entry.path);return true;
      });
      code.nextCursor=typeof result.nextCursor==='string'&&result.nextCursor.length<=128?result.nextCursor:null;
      code.listNotice=code.entries.length?'':'This folder has no visible source files.';code.dirty=true;
    }).catch(()=>{
      if(!disposed&&ticket===code.listTicket&&codeSurface.card.mesh.visible){code.listNotice='Project files are unavailable.';code.dirty=true;onStatus?.('Project files could not be loaded.');}
    });
  }
  function openDirectory(path) {
    ++code.fileTicket;code.path=path;code.cursors=[null];code.page=0;code.filePath=null;code.lines=[];code.sourceLineCount=0;code.byteLength=0;code.lineOffset=0;code.fileNotice='Choose a file to read its source.';loadDirectory();
  }
  function openFile(path) {
    const ticket=++code.fileTicket;code.filePath=path;code.lines=[];code.sourceLineCount=0;code.byteLength=0;code.lineOffset=0;code.fileNotice='Loading file…';code.dirty=true;
    Promise.resolve().then(()=>{
      if(disposed||ticket!==code.fileTicket||!codeSurface.card.mesh.visible)return null;
      if(typeof bridge?.readWorkspaceFile!=='function')throw new Error('Unavailable');
      return bridge.readWorkspaceFile({path});
    }).then(result=>{
      if(disposed||ticket!==code.fileTicket||!codeSurface.card.mesh.visible)return;
      if(!result||result.path!==path||typeof result.text!=='string'||result.text.length>262144||!Number.isSafeInteger(result.byteLength)||result.byteLength<0||result.byteLength>262144)throw new Error('Invalid response');
      const sourceLines=result.text.replace(/\r/g,'').split('\n');code.sourceLineCount=sourceLines.length;
      code.lines=sourceLines.flatMap((line,index)=>wrapped(line.replace(/\t/g,'  '),80).map((value,part)=>({number:index+1,continuation:part>0,text:value})));
      code.byteLength=result.byteLength;code.fileNotice='';code.dirty=true;
    }).catch(()=>{
      if(!disposed&&ticket===code.fileTicket&&codeSurface.card.mesh.visible){code.fileNotice='This file could not be opened.';code.dirty=true;onStatus?.('The selected source file could not be opened.');}
    });
  }
  codeSurface.onScroll=delta=>{if(!disposed&&codeSurface.card.mesh.visible&&Number.isFinite(delta)&&delta)scrollCode(Math.sign(delta)*3);};
  renderCode();
  function setVisible(id,visible) {
    const surface=surfaces.find(item=>item.id===id);if(disposed||!surface)return false;
    visible=!!visible;if(surface.card.mesh.visible===visible)return visible;
    surface.card.mesh.visible=visible;
    if(!visible)onClearGlyphs?.(id);
    if(id==='code') {
      ++code.listTicket;++code.fileTicket;code.hover='';code.dirty=true;
      if(visible){loadDirectory(code.cursors[code.page]);if(code.fileNotice==='Loading file…'){code.filePath=null;code.fileNotice='Choose a file to read its source.';}}
    } else {
      const state=activities.get(id);++state.ticket;state.hover='';state.dirty=true;if(visible)loadActivity(state);
    }
    return visible;
  }
  function getVisible(id){return !disposed&&!!surfaces.find(item=>item.id===id)?.card.mesh.visible;}
  function setHover(id,regionId) {
    if(disposed)return;
    const state=id==='code'?code:activities.get(id);if(!state)return;
    if(state.hover!==regionId){state.hover=regionId;state.dirty=true;}
  }
  function update(dt=0,{motion=true}={}) {
    if(disposed)return;
    const claude=activities.get('claude');
    if(clawdPath&&!reducedMotion&&motion&&doc?.getElementById?.('motion')?.checked!==false&&claude.surface.card.mesh.visible&&Number.isFinite(dt)&&dt>0) {
      clawdClock=(clawdClock+Math.min(.1,dt))%2.5;
      const frame=Math.floor(clawdClock*8);
      if(frame!==clawdFrame){clawdFrame=frame;if(!claude.dirty)drawClawd(claude.surface,true);}
    }
    for(const state of activities.values())if(state.dirty&&state.surface.card.mesh.visible)renderActivity(state);
    if(code.dirty&&codeSurface.card.mesh.visible)renderCode();
  }
  function setInteraction(id,value='') {
    const state=activities.get(id);if(!state||state.interaction===value)return;
    state.interaction=value;state.dirty=true;
  }
  function dispose() {
    if(disposed)return;disposed=true;++code.listTicket;++code.fileTicket;
    for(const state of activities.values())++state.ticket;
    for(const unsubscribe of unsubscribers)unsubscribe();
    for(const surface of surfaces){surface.card.mesh.visible=false;surface.regions=[];surface.card.context.clearRect(0,0,surface.width,surface.height);surface.card.texture.needsUpdate=true;}
    code.entries=[];code.lines=[];for(const state of activities.values()){state.entries=[];state.lines=[];}
  }
  return {surfaces,update,setVisible,getVisible,toggle:id=>setVisible(id,!getVisible(id)),setHover,setInteraction,dispose};
}
