// eslint-disable-next-line no-unused-vars -- The VR builder injects this factory beside its call.
function createVisualizerBrowserPanel({THREE:_THREE,makeCard,bridge,document:_doc,onStatus,onChange}) {
  const width=1280,height=1000,accent='#ffb26f',interval=1/8;
  const card=makeCard(width,height,2.1,1.640625);
  const surface={id:'firefox',card,width,height,regions:[],grabbable:true};
  const surfaces=[surface],viewport={x:24,y:172,w:1232,h:726};
  card.mesh.name='OpenWhisprPanel:firefox';card.mesh.position.set(0,.25,-3.4);card.mesh.visible=false;
  let disposed=false,visible=false,docked=false,ready=false,state='closed',notice='Open Firefox to start the live panel.';
  let epoch=0,lifecyclePending=false,lifecycleAgain=false,captureRequested=false;
  let framePending=false,inputPending=false,elapsed=interval,frame=null,imageRect=null;
  function release(image){if(typeof image?.close==='function')image.close();}
  function clearFrame(){release(frame?.image);frame=null;imageRect=null;}
  function changed(){if(!disposed)onChange?.();}
  function label(value,x,y,size=22,color='#d3e5ee') {
    const ctx=card.context;ctx.font=`500 ${size}px "JetBrains Mono", Consolas, monospace`;ctx.fillStyle=color;ctx.fillText(value,x,y);
  }
  function button(id,x,w,title,action,y=82) {
    const ctx=card.context;ctx.fillStyle='#10242e';ctx.fillRect(x,y,w,52);label(title,x+14,y+34,22,accent);
    surface.regions.push({id:'firefox:'+id,x,y,w,h:52,action:hit=>{if(!disposed&&visible)action(hit);}});
  }
  function sendInput(data) {
    if(disposed||!visible||!ready||inputPending||typeof bridge?.sendFirefoxInput!=='function')return false;
    const ticket=epoch;inputPending=true;
    Promise.resolve().then(()=>{
      if(disposed||!visible||ticket!==epoch)return;
      return bridge.sendFirefoxInput(data);
    }).then(result=>{if(result?.ok===false||result?.state==='error')throw new Error('Input unavailable');}).catch(()=>{
      if(!disposed&&visible&&ticket===epoch)fail('Firefox input is unavailable. Select Open to retry.');
    }).finally(()=>{inputPending=false;});
    return true;
  }
  function clickContent(hit) {
    if(!imageRect||!Number.isFinite(hit?.x)||!Number.isFinite(hit?.y))return;
    const {x,y,w,h}=imageRect;
    if(hit.x<x||hit.x>x+w||hit.y<y||hit.y>y+h)return;
    sendInput({type:'click',x:Math.max(0,Math.min(1,(hit.x-x)/w)),y:Math.max(0,Math.min(1,(hit.y-y)/h))});
  }
  function render() {
    if(disposed)return;
    const ctx=card.context;surface.regions=[];
    ctx.clearRect(0,0,width,height);ctx.fillStyle='#030c10ed';ctx.fillRect(0,0,width,height);
    ctx.fillStyle=accent;ctx.shadowColor=accent;ctx.shadowBlur=18;
    ctx.fillRect(0,0,width,5);ctx.fillRect(0,0,4,height);ctx.fillRect(width-4,0,4,height);ctx.shadowBlur=0;
    ctx.globalAlpha=.12;ctx.fillRect(4,5,width-8,66);ctx.globalAlpha=1;
    label('Firefox · LIVE',28,52,30,accent);
    label(state==='open'&&frame?`${frame.width} × ${frame.height} · LIVE`:state==='opening'?'Connecting…':state==='error'?'Connection unavailable':'Waiting for Firefox',650,50,21,'#91aebe');
    button('open',24,132,'Open',open);button('hide',168,132,'Hide',()=>setVisible(false));
    button('dock',312,156,docked?'Undock':'Dock',()=>{docked=!docked;surface.grabbable=!docked;render();changed();});
    label(docked?'DOCKED · POSITION LOCKED':'GRIP TO MOVE · TWO GRIPS TO RESIZE',490,116,19,docked?accent:'#91aebe');
    ctx.fillStyle='#020609';ctx.fillRect(viewport.x,viewport.y,viewport.w,viewport.h);
    if(frame) {
      const scale=Math.min(viewport.w/frame.width,viewport.h/frame.height),w=frame.width*scale,h=frame.height*scale;
      imageRect={x:viewport.x+(viewport.w-w)/2,y:viewport.y+(viewport.h-h)/2,w,h};
      ctx.drawImage(frame.image,imageRect.x,imageRect.y,w,h);
      surface.regions.push({id:'firefox:content',...imageRect,action:hit=>{if(!disposed&&visible)clickContent(hit);}});
    } else {imageRect=null;label(notice,48,viewport.y+viewport.h/2,24,'#91aebe');}
    label(state==='error'?notice:'Click the live window with your controller.',28,155,18,state==='error'?'#ff8190':'#91aebe');
    button('scroll-up',24,180,'Scroll up',()=>sendInput({type:'scroll',delta:-360}),920);
    button('scroll-down',216,190,'Scroll down',()=>sendInput({type:'scroll',delta:360}),920);
    button('backspace',418,210,'Backspace',()=>sendInput({type:'key',key:'Backspace'}),920);
    button('enter',640,140,'Enter',()=>sendInput({type:'key',key:'Enter'}),920);
    button('tab',792,120,'Tab',()=>sendInput({type:'key',key:'Tab'}),920);
    button('escape',924,150,'Escape',()=>sendInput({type:'key',key:'Escape'}),920);
    card.texture.needsUpdate=true;
  }
  function fail(message) {
    ready=false;state='error';notice=message;render();onStatus?.(message);changed();
  }
  // Coalesce visibility changes while a native open/close is outstanding.
  function reconcile() {
    if(lifecyclePending){lifecycleAgain=true;return;}
    const opening=visible&&!disposed,ticket=epoch;
    if(!opening&&!captureRequested)return;
    lifecyclePending=true;lifecycleAgain=false;
    Promise.resolve().then(async()=>{
      if(opening) {
        if(disposed||!visible||ticket!==epoch)return;
        if(typeof bridge?.openFirefox!=='function')throw new Error('Unavailable');
        captureRequested=true;
        let status=await bridge.openFirefox();
        if(disposed||!visible||ticket!==epoch)return;
        if(typeof bridge?.getFirefoxStatus==='function')status=await bridge.getFirefoxStatus();
        if(disposed||!visible||ticket!==epoch)return;
        if(status?.state!=='open')throw new Error('Not open');
        ready=true;state='open';notice='Waiting for a live Firefox frame.';elapsed=interval;render();changed();
      } else {
        try {await bridge?.closeFirefox?.();}finally{captureRequested=false;}
      }
    }).catch(()=>{
      if(!disposed&&visible&&ticket===epoch)fail('Firefox could not be opened. Select Open to retry.');
    }).finally(()=>{
      lifecyclePending=false;
      if(lifecycleAgain||ticket!==epoch)reconcile();
    });
  }
  function open() {
    if(disposed)return false;
    if(!visible)return setVisible(true);
    ++epoch;ready=false;state='opening';notice='Opening the Firefox live panel…';clearFrame();render();changed();reconcile();return true;
  }
  function setVisible(value) {
    if(disposed)return false;
    value=!!value;if(value===visible)return visible;
    visible=value;card.mesh.visible=value;++epoch;ready=false;elapsed=interval;clearFrame();
    state=value?'opening':'closed';notice=value?'Opening the Firefox live panel…':'Open Firefox to start the live panel.';
    render();changed();reconcile();return visible;
  }
  function requestFrame() {
    const ticket=epoch;framePending=true;elapsed=0;
    Promise.resolve().then(()=>{
      if(disposed||!visible||!ready||ticket!==epoch)return null;
      if(typeof bridge?.getFirefoxFrame!=='function')throw new Error('Unavailable');
      return bridge.getFirefoxFrame();
    }).then(packet=>{
      if(!packet)return;
      if(disposed||!visible||ticket!==epoch){release(packet.image);return;}
      const imageWidth=packet.image?.naturalWidth||packet.image?.width,imageHeight=packet.image?.naturalHeight||packet.image?.height;
      if(!packet.image||!Number.isSafeInteger(packet.width)||packet.width<1||packet.width>1280||
        !Number.isSafeInteger(packet.height)||packet.height<1||packet.height>4096||packet.width*packet.height>4194304||
        !Number.isSafeInteger(packet.sequence)||packet.sequence<0||imageWidth!==packet.width||imageHeight!==packet.height) {
        release(packet.image);throw new Error('Invalid frame');
      }
      if(frame&&packet.sequence<=frame.sequence){if(packet.image!==frame.image)release(packet.image);return;}
      const previous=frame;frame=packet;
      try {render();}catch(error){frame=previous;release(packet.image);throw error;}
      if(previous?.image!==packet.image)release(previous?.image);
    }).catch(()=>{
      if(!disposed&&visible&&ticket===epoch)fail('The Firefox frame is unavailable. Select Open to retry.');
    }).finally(()=>{framePending=false;});
  }
  function update(dt=0) {
    if(disposed||!visible||!ready)return;
    if(Number.isFinite(dt)&&dt>0)elapsed=Math.min(interval,elapsed+Math.min(dt,.25));
    if(!framePending&&elapsed>=interval)requestFrame();
  }
  surface.onScroll=delta=>{if(Number.isFinite(delta)&&delta)sendInput({type:'scroll',delta:Math.sign(delta)*360});};
  function dispose() {
    if(disposed)return;disposed=true;visible=false;ready=false;++epoch;card.mesh.visible=false;surface.regions=[];clearFrame();
    card.context.clearRect(0,0,width,height);card.texture.needsUpdate=true;reconcile();
  }
  render();
  return {surfaces,setVisible,toggle:()=>setVisible(!visible),get visible(){return !disposed&&visible;},update,dispose};
}
