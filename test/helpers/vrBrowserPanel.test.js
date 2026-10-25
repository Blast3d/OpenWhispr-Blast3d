const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const THREE=require('../../src/public/readback-visualizer/three.min.js');
const source=fs.readFileSync(require.resolve('../../examples/readback-avatar/vr-browser-panel.js'),'utf8');
const flush=()=>new Promise(setImmediate);
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
function bitmap(width=1280,height=720){return {width,height,closed:0,close(){this.closed++;}};}
const frame=(sequence=0,image=bitmap())=>({image,width:image.width,height:image.height,sequence});
function fixture(options={}) {
  const cards=[],requests=[],inputs=[],statuses=[],calls={open:0,close:0,status:0,change:0};let disposals=0;
  const bridge={
    openFirefox(){calls.open++;return options.open?.promise||Promise.resolve({state:'open'});},
    getFirefoxStatus(){calls.status++;return options.status?.promise||Promise.resolve({state:'open'});},
    getFirefoxFrame(){const pending=deferred();requests.push(pending);return pending.promise;},
    sendFirefoxInput(data){inputs.push(JSON.parse(JSON.stringify(data)));return options.input?.promise||Promise.resolve({ok:true});},
    closeFirefox(){calls.close++;return options.close?.promise||Promise.resolve({state:'closed'});},
  };
  function makeCard(width,height,worldWidth,worldHeight) {
    const context={texts:[],images:[],draws:0,clearRect(){this.texts=[];this.draws++;},fillRect(){},fillText(value,x,y){this.texts.push({value,x,y});},
      drawImage(image,...rect){if(image.closed)throw new Error('Closed bitmap');this.images.push({image,rect});}};
    const canvas={width,height},texture=new THREE.CanvasTexture(canvas),mesh=new THREE.Mesh(new THREE.PlaneGeometry(worldWidth,worldHeight),new THREE.MeshBasicMaterial({map:texture}));
    for(const resource of [texture,mesh.geometry,mesh.material])resource.addEventListener('dispose',()=>disposals++);
    const card={canvas,context,texture,mesh};cards.push(card);return card;
  }
  const create=vm.runInNewContext(source+'\ncreateVisualizerBrowserPanel;',{THREE});
  const panel=create({THREE,makeCard,bridge,document:{},onStatus:message=>statuses.push(message),onChange:()=>calls.change++});
  const surface=panel.surfaces[0],texts=()=>cards[0].context.texts.map(item=>item.value);
  function click(id,hit){const region=surface.regions.find(item=>item.id==='firefox:'+id);assert.ok(region,'region '+id);region.action(hit);}
  async function show(){panel.setVisible(true);await flush();panel.update(0);await flush();}
  async function receive(packet){requests.at(-1).resolve(packet);await flush();}
  return {panel,surface,cards,requests,inputs,statuses,calls,texts,click,show,receive,get disposals(){return disposals;}};
}

test('Firefox panel starts inert and hidden, with a single reusable card and explicit open',async()=>{
  const h=fixture();await flush();
  assert.equal(h.panel.visible,false);assert.equal(h.surface.card.mesh.visible,false);assert.equal(h.surface.card.mesh.name,'OpenWhisprPanel:firefox');
  assert.equal(h.surface.grabbable,true);assert.equal(h.calls.open,0);assert.equal(h.calls.status,0);assert.equal(h.requests.length,0);
  assert.equal(h.surface.width,1280);assert.equal(h.cards.length,1);assert.ok(h.texts().includes('Firefox · LIVE'));
  await h.show();assert.equal(h.panel.visible,true);assert.equal(h.calls.open,1);assert.equal(h.calls.status,1);assert.equal(h.requests.length,1);
  h.panel.dispose();await flush();assert.equal(h.calls.close,1);assert.equal(h.disposals,0,'makeCard owner releases GPU resources');
});

test('polling caps at eight requests per second without catch-up or overlapping frame requests',async()=>{
  const h=fixture();await h.show();
  for(let i=0;i<100;i++)h.panel.update(1);await flush();assert.equal(h.requests.length,1);
  await h.receive(frame());h.panel.update(0);await flush();assert.equal(h.requests.length,2,'only one accumulated poll after a slow response');
  await h.receive(frame(1));
  let sequence=2;
  for(let i=0;i<80;i++){h.panel.update(1/80);await flush();if(h.requests.length>sequence-0){await h.receive(frame(sequence++));}}
  assert.ok(h.requests.length>=9&&h.requests.length<=10,'initial two requests plus seven or eight in the following second');
  const count=h.requests.length;h.panel.update(NaN);h.panel.update(-100);await flush();assert.equal(h.requests.length,count);
  h.panel.dispose();await flush();
});

test('frames are aspect fitted and ray clicks map to normalized browser client coordinates',async()=>{
  const h=fixture();await h.show();await h.receive(frame(0,bitmap(800,600)));
  const region=h.surface.regions.find(item=>item.id==='firefox:content');
  assert.equal(region.w,968);assert.equal(region.h,726);assert.equal(region.x,156);assert.equal(region.y,172);
  h.click('content',{x:region.x+region.w/4,y:region.y+region.h*3/4});await flush();
  assert.deepEqual(h.inputs,[{type:'click',x:.25,y:.75}]);
  h.click('content',{x:24,y:200});h.click('content',{x:NaN,y:0});await flush();assert.equal(h.inputs.length,1,'letterbox and nonfinite clicks do nothing');
  h.click('content',{x:region.x+region.w,y:region.y+region.h});await flush();assert.deepEqual(h.inputs.at(-1),{type:'click',x:1,y:1});
  h.panel.dispose();await flush();
});

test('scroll and key controls send only bounded input and permit no input queue',async()=>{
  const input=deferred(),h=fixture({input});await h.show();await h.receive(frame());
  h.click('scroll-up');h.click('scroll-down');h.click('enter');await flush();assert.deepEqual(h.inputs,[{type:'scroll',delta:-360}]);
  input.resolve({ok:true});await flush();
  for(const id of ['scroll-down','backspace','enter','tab','escape']){h.click(id);await flush();}
  assert.deepEqual(h.inputs.slice(1),[{type:'scroll',delta:360},{type:'key',key:'Backspace'},{type:'key',key:'Enter'},{type:'key',key:'Tab'},{type:'key',key:'Escape'}]);
  h.surface.onScroll(-Infinity);h.surface.onScroll(0);h.surface.onScroll(99);await flush();assert.deepEqual(h.inputs.at(-1),{type:'scroll',delta:360});
  h.panel.setVisible(false);h.surface.onScroll(1);await flush();assert.equal(h.inputs.length,7);h.panel.dispose();await flush();
});

test('docking locks only grip movement and survives hiding and reopening',async()=>{
  const h=fixture();await h.show();await h.receive(frame());
  const card=h.surface.card,position=card.mesh.position.clone(),scale=card.mesh.scale.clone();
  h.click('dock');assert.equal(h.surface.grabbable,false);assert.ok(h.texts().includes('Undock'));assert.ok(h.texts().includes('DOCKED · POSITION LOCKED'));
  h.click('content',{x:640,y:500});await flush();assert.equal(h.inputs.length,1,'docked panels stay interactive');
  h.click('hide');await flush();assert.equal(h.panel.visible,false);assert.equal(h.calls.close,1);
  await h.show();await h.receive(frame());assert.equal(h.surface.grabbable,false);assert.ok(card.mesh.position.equals(position));assert.ok(card.mesh.scale.equals(scale));
  h.click('dock');assert.equal(h.surface.grabbable,true);assert.equal(h.cards.length,1);h.panel.dispose();await flush();
});

test('replaced and duplicate bitmaps close without allocating GPU resources or changing the card',async()=>{
  const h=fixture();await h.show();const card=h.surface.card,first=frame(4);
  await h.receive(first);assert.equal(first.image.closed,0);
  h.panel.update(.125);await flush();const next=frame(5);await h.receive(next);assert.equal(first.image.closed,1);assert.equal(next.image.closed,0);
  h.panel.update(.125);await flush();const duplicate=frame(5);await h.receive(duplicate);assert.equal(duplicate.image.closed,1);
  const draws=card.context.draws;
  for(let i=0;i<100;i++)h.panel.update(0);
  assert.equal(card.context.draws,draws,'no extra animation or idle redraw');assert.equal(h.surface.card,card);assert.equal(h.cards.length,1);assert.equal(h.disposals,0);
  h.panel.dispose();await flush();assert.equal(next.image.closed,1);assert.equal(h.disposals,0);
});

test('hiding and disposal ignore late frames, release images and stop polling and callbacks',async()=>{
  const h=fixture();await h.show();const late=frame();h.panel.setVisible(false);await flush();
  const callbacks=h.calls.change;await h.receive(late);assert.equal(late.image.closed,1);assert.equal(h.calls.change,callbacks);assert.ok(!h.surface.regions.some(item=>item.id==='firefox:content'));
  for(let i=0;i<50;i++)h.panel.update(1);await flush();assert.equal(h.requests.length,1);
  await h.show();const after=frame(1);h.panel.dispose();await flush();const changes=h.calls.change,statuses=h.statuses.length;
  await h.receive(after);assert.equal(after.image.closed,1);assert.equal(h.calls.change,changes);assert.equal(h.statuses.length,statuses);
  assert.equal(h.surface.regions.length,0);assert.equal(h.panel.visible,false);assert.equal(h.panel.setVisible(true),false);assert.equal(h.surface.card.mesh.visible,false);
});

test('rapid visibility changes coalesce lifecycle work and close a late opener before settling hidden',async()=>{
  const pending=deferred(),h=fixture({open:pending});h.panel.setVisible(true);await flush();assert.equal(h.calls.open,1);
  for(let i=0;i<50;i++){h.panel.setVisible(false);h.panel.setVisible(true);}h.panel.setVisible(false);await flush();
  assert.equal(h.calls.open,1);assert.equal(h.calls.close,0);pending.resolve({state:'open'});await flush();await flush();
  assert.equal(h.calls.close,1);assert.equal(h.calls.status,0);assert.equal(h.requests.length,0);assert.equal(h.panel.visible,false);h.panel.dispose();await flush();assert.equal(h.calls.close,1);
});

test('disposing during native open invalidates late callbacks and releases capture once it opens',async()=>{
  const pending=deferred(),h=fixture({open:pending});h.panel.setVisible(true);await flush();h.panel.dispose();
  const changes=h.calls.change;pending.resolve({state:'open'});await flush();await flush();
  assert.equal(h.calls.close,1);assert.equal(h.calls.status,0);assert.equal(h.calls.change,changes);assert.equal(h.requests.length,0);
});

test('hiding before queued open or frame work avoids the bridge call entirely',async()=>{
  const h=fixture();h.panel.setVisible(true);h.panel.setVisible(false);await flush();await flush();
  assert.equal(h.calls.open,0);assert.equal(h.calls.close,0);
  await h.show();await h.receive(frame());const count=h.requests.length;
  h.panel.update(.125);h.panel.setVisible(false);await flush();assert.equal(h.requests.length,count);
  h.panel.dispose();await flush();
});

test('HTML images use intrinsic dimensions and need no bitmap close method',async()=>{
  const h=fixture();await h.show();
  const image={width:400,height:300,naturalWidth:800,naturalHeight:600};
  await h.receive({image,width:800,height:600,sequence:0});
  assert.equal(h.surface.regions.find(item=>item.id==='firefox:content').w,968);
  h.click('dock');assert.equal(h.cards[0].context.images.at(-1).image,image);h.panel.dispose();await flush();
});

test('fixed errors hide backend details and invalid or oversized frames are released',async()=>{
  const opening=deferred(),h=fixture({open:opening});h.panel.setVisible(true);await flush();opening.reject(new Error('private-window-title'));
  await flush();assert.ok(h.texts().includes('Firefox could not be opened. Select Open to retry.'));assert.ok(h.statuses.every(value=>!value.includes('private')));
  h.panel.dispose();await flush();
  for(const invalid of [frame(0,bitmap(1281,720)),frame(0,bitmap(1280,4097)),{...frame(),sequence:-1},{...frame(),width:0}]) {
    const panel=fixture();await panel.show();await panel.receive(invalid);assert.equal(invalid.image.closed,1);
    assert.ok(panel.texts().includes('The Firefox frame is unavailable. Select Open to retry.'));
    const count=panel.requests.length;panel.panel.update(1);await flush();assert.equal(panel.requests.length,count);panel.panel.dispose();await flush();
  }
});

test('a rejected frame or input shows a fixed retry notice and Open recovers',async()=>{
  const h=fixture();await h.show();h.requests[0].reject(new Error('private-capture-detail'));await flush();
  assert.ok(h.texts().includes('The Firefox frame is unavailable. Select Open to retry.'));assert.ok(h.statuses.every(value=>!value.includes('private')));
  h.click('open');await flush();h.panel.update(0);await flush();await h.receive(frame());assert.ok(h.surface.regions.some(item=>item.id==='firefox:content'));
  h.panel.dispose();await flush();
  const pending=deferred(),input=fixture({input:pending});await input.show();await input.receive(frame());input.click('enter');await flush();pending.reject(new Error('private-native-error'));await flush();
  assert.ok(input.texts().includes('Firefox input is unavailable. Select Open to retry.'));assert.ok(input.statuses.every(value=>!value.includes('private')));input.panel.dispose();await flush();
});
