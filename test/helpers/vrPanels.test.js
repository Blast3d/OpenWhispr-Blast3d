const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const THREE=require('../../src/public/readback-visualizer/three.min.js');
const source=fs.readFileSync(require.resolve('../../examples/readback-avatar/vr-panels.js'),'utf8');
const flush=()=>new Promise(setImmediate);
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
function fixture(options={}) {
  const callbacks={},unsubscribed=[],cards=[],listRequests=[],fileRequests=[],statuses=[];
  const motion={checked:true};let resourceDisposals=0,pathConstructions=0;
  class Path2D {constructor(value){this.value=value;pathConstructions++;}}
  const initial={sequence:0,selectedSessionId:'initial',autoSelect:true,sessions:[],entries:[]};
  const bridge={
    getActivity:()=>options.codexInitial?.promise||Promise.resolve(initial),
    getClaudeActivity:()=>options.claudeInitial?.promise||Promise.resolve(initial),
    onActivity(callback){callbacks.codex=callback;return()=>unsubscribed.push('codex');},
    onClaudeActivity(callback){callbacks.claude=callback;return()=>unsubscribed.push('claude');},
    listWorkspaceFiles(args){const pending=deferred();listRequests.push({args,...pending});return pending.promise;},
    readWorkspaceFile(args){const pending=deferred();fileRequests.push({args,...pending});return pending.promise;},
  };
  function makeCard(width,height,worldWidth,worldHeight) {
    const context={texts:[],draws:0,paths:[],partialClears:0,transforms:[],
      clearRect(x,y,w,h){if(x===0&&y===0&&w===width&&h===height){this.texts=[];this.draws++;}else this.partialClears++;},fillRect(){},
      save(){this.transforms=[];},restore(){},translate(x,y){this.transforms.push(['translate',x,y]);},rotate(angle){this.transforms.push(['rotate',angle]);},scale(x,y){this.transforms.push(['scale',x,y]);},
      fill(value){this.paths.push({value:value.value,color:this.fillStyle,transforms:this.transforms.map(item=>[...item])});},
      measureText:value=>({width:Array.from(value).length*11}),fillText(value,x,y){this.texts.push({value,x,y});}};
    const canvas={width,height},texture=new THREE.CanvasTexture(canvas);
    const mesh=new THREE.Mesh(new THREE.PlaneGeometry(worldWidth,worldHeight),new THREE.MeshBasicMaterial({map:texture}));
    for(const resource of [texture,mesh.geometry,mesh.material])resource.addEventListener('dispose',()=>resourceDisposals++);
    const card={canvas,context,texture,mesh};cards.push(card);return card;
  }
  const create=vm.runInNewContext(source+'\ncreateVisualizerPanels;',{THREE,Path2D});
  const panels=create({THREE,makeCard,bridge,document:{getElementById:()=>motion},reduced:!!options.reduced,onStatus:message=>statuses.push(message)});
  const surface=id=>panels.surfaces.find(item=>item.id===id);
  function click(id){const region=panels.surfaces.flatMap(item=>item.regions).find(item=>item.id===id);assert.ok(region,'region '+id);region.action();panels.update(.01);}
  const texts=id=>surface(id).card.context.texts.map(item=>item.value);
  async function finish(){await flush();panels.update(.01);}
  return {panels,callbacks,unsubscribed,cards,listRequests,fileRequests,statuses,surface,click,texts,finish,motion,get resourceDisposals(){return resourceDisposals;},get pathConstructions(){return pathConstructions;}};
}
const packet=(sequence,text,session='session')=>({sequence,selectedSessionId:session,autoSelect:false,
  sessions:[{id:session,label:'Synthetic conversation'}],entries:[{id:'entry-'+sequence,kind:'commentary',timestamp:0,text}]});
const entry=(path,type='file')=>({name:path.split('/').at(-1),path,type});
async function showFiles(h,entries=[entry('a.js'),entry('b.js')],nextCursor=null) {
  h.panels.setVisible('code',true);await flush();
  h.listRequests.at(-1).resolve({path:'',entries,nextCursor});await h.finish();
}

test('Codex and Claude use independent canonical packets, sequences and close states',async()=>{
  const h=fixture();await h.finish();
  assert.equal(h.panels.getVisible('codex'),true);assert.equal(h.panels.getVisible('claude'),true);assert.equal(h.panels.getVisible('code'),false);
  h.callbacks.codex(packet(100,'Codex current'));h.callbacks.claude(packet(1,'Claude current'));h.panels.update(.01);
  assert.ok(h.texts('codex').includes('Codex current'));assert.ok(!h.texts('codex').includes('Claude current'));
  assert.ok(h.texts('claude').includes('Claude current'));
  h.callbacks.codex(packet(99,'Stale codex'));h.callbacks.claude(packet(1,'Duplicate claude'));h.panels.update(.01);
  assert.ok(!h.texts('codex').includes('Stale codex'));assert.ok(!h.texts('claude').includes('Duplicate claude'));
  h.click('codex:close');assert.equal(h.panels.getVisible('codex'),false);assert.equal(h.panels.getVisible('claude'),true);
  h.callbacks.codex(packet(101,'While hidden'));h.panels.update(.01);assert.ok(!h.texts('codex').includes('While hidden'));
  h.panels.setVisible('codex',true);await h.finish();assert.ok(h.texts('codex').includes('While hidden'));
  const ids=h.panels.surfaces.flatMap(item=>item.regions.map(region=>region.id));assert.equal(new Set(ids).size,ids.length);
  h.panels.dispose();
});

test('an initial activity response or failure cannot replace a newer subscription snapshot',async()=>{
  const codexInitial=deferred(),claudeInitial=deferred(),h=fixture({codexInitial,claudeInitial});await flush();
  h.callbacks.codex(packet(7,'New codex'));h.callbacks.claude(packet(3,'New claude'));h.panels.update(.01);
  codexInitial.resolve(packet(1,'Old initial'));claudeInitial.reject(new Error('private-provider-detail'));await h.finish();
  assert.ok(h.texts('codex').includes('New codex'));assert.ok(!h.texts('codex').includes('Old initial'));
  assert.ok(h.texts('claude').includes('New claude'));assert.ok(h.texts('claude').every(value=>!value.includes('private')));
  h.panels.dispose();
});

test('activity text is bounded canvas text with independent history and latest scrolling',async()=>{
  const h=fixture();await h.finish();
  const entries=Array.from({length:80},(_,index)=>({id:String(index),kind:'commentary',text:'Entry '+index+'\n<script>literal text</script>\nextra line'}));
  h.callbacks.codex({sequence:1,selectedSessionId:'one',entries});h.callbacks.claude(packet(1,'Claude steady'));h.panels.update(.01);
  assert.ok(h.texts('codex').includes('Entry 79'));assert.ok(h.texts('codex').includes('<script>literal text</script>'));
  const claudeDraws=h.surface('claude').card.context.draws,before=h.texts('codex').join('|');
  h.surface('codex').onScroll(-1);h.panels.update(.01);assert.notEqual(h.texts('codex').join('|'),before);
  assert.equal(h.surface('claude').card.context.draws,claudeDraws);
  h.click('codex:latest');assert.ok(h.texts('codex').includes('Entry 79'));
  h.panels.setHover('codex','codex:older');h.panels.update(.01);assert.ok(h.surface('codex').card.context.draws>1);
  h.panels.dispose();
});

test('explorer opens folders, follows opaque pagination and goes up without editing source',async()=>{
  const h=fixture();assert.equal(h.listRequests.length,0);await showFiles(h,[entry('src','directory'),entry('a.js')],'opaque-next');
  assert.equal(h.listRequests[0].args.path,'');assert.equal(Object.hasOwn(h.listRequests[0].args,'cursor'),false);
  h.click('code:next-page');await flush();assert.equal(h.listRequests.at(-1).args.cursor,'opaque-next');
  h.listRequests.at(-1).resolve({path:'',entries:[entry('other.js')],nextCursor:null});await h.finish();
  h.click('code:previous-page');await flush();assert.equal(Object.hasOwn(h.listRequests.at(-1).args,'cursor'),false);
  h.listRequests.at(-1).resolve({path:'',entries:[entry('src','directory')],nextCursor:null});await h.finish();
  h.click('code:entry:src');await flush();assert.equal(h.listRequests.at(-1).args.path,'src');
  h.listRequests.at(-1).resolve({path:'src',entries:[entry('src/main.js')],nextCursor:null});await h.finish();
  h.click('code:up');await flush();assert.equal(h.listRequests.at(-1).args.path,'');assert.equal(h.fileRequests.length,0);
  h.panels.dispose();
});

test('a stale source response cannot replace a newer file selection',async()=>{
  const h=fixture();await showFiles(h);
  h.click('code:entry:a.js');await flush();const first=h.fileRequests.at(-1);
  h.click('code:entry:b.js');await flush();const second=h.fileRequests.at(-1);
  second.resolve({path:'b.js',text:'const selected = true;\n<script>literal</script>',byteLength:51,language:'js'});await h.finish();
  assert.ok(h.texts('code').includes('const selected = true;'));assert.ok(h.texts('code').includes('<script>literal</script>'));
  first.resolve({path:'a.js',text:'STALE SOURCE',byteLength:12});await h.finish();
  assert.ok(!h.texts('code').includes('STALE SOURCE'));assert.ok(h.texts('code').includes('const selected = true;'));
  assert.ok(h.surface('code').card.context.texts.some(item=>item.value==='1'&&item.x===493));h.panels.dispose();
});

test('code close and disposal invalidate in-flight lists and source reads',async()=>{
  const h=fixture();await showFiles(h);h.click('code:entry:a.js');await flush();const first=h.fileRequests.at(-1);
  h.click('code:close');first.resolve({path:'a.js',text:'CLOSED SOURCE',byteLength:13});await h.finish();
  assert.equal(h.panels.getVisible('code'),false);assert.ok(!h.texts('code').includes('CLOSED SOURCE'));
  h.panels.setVisible('code',true);await flush();const list=h.listRequests.at(-1);h.panels.dispose();
  list.resolve({path:'',entries:[entry('after-dispose.js')],nextCursor:null});await h.finish();
  assert.equal(h.panels.setVisible('code',true),false);assert.ok(h.panels.surfaces.every(surface=>!surface.card.mesh.visible&&surface.regions.length===0));
  assert.ok(h.panels.surfaces.every(surface=>surface.card.context.texts.length===0));
  assert.deepEqual(h.unsubscribed.sort(),['claude','codex']);assert.equal(h.resourceDisposals,0,'makeCard owner disposes shared GPU resources');
});

test('closing before a queued request prevents the request and late folder responses are ignored',async()=>{
  const h=fixture();h.panels.setVisible('code',true);h.panels.setVisible('code',false);await h.finish();assert.equal(h.listRequests.length,0);
  await showFiles(h,[entry('first','directory'),entry('second','directory')]);
  h.click('code:entry:first');await flush();const stale=h.listRequests.at(-1);
  h.click('code:up');await flush();const current=h.listRequests.at(-1);
  current.resolve({path:'',entries:[entry('current.js')],nextCursor:null});await h.finish();
  stale.resolve({path:'first',entries:[entry('first/stale.js')],nextCursor:null});await h.finish();
  assert.ok(h.surface('code').regions.some(region=>region.id==='code:entry:current.js'));
  assert.ok(!h.surface('code').regions.some(region=>region.id==='code:entry:first/stale.js'));h.panels.dispose();
});

test('numbered source wraps long lines and scrolls without another file request',async()=>{
  const h=fixture();await showFiles(h);h.click('code:entry:a.js');await flush();
  const sourceText=Array.from({length:70},(_,index)=>'line '+index).join('\n')+'\n'+'z'.repeat(180);
  h.fileRequests.at(-1).resolve({path:'a.js',text:sourceText,byteLength:sourceText.length});await h.finish();
  assert.ok(h.texts('code').includes('line 0'));h.surface('code').onScroll(1);h.panels.update(.01);
  assert.ok(!h.texts('code').includes('line 0'));assert.equal(h.fileRequests.length,1);
  for(let i=0;i<30;i++)h.surface('code').onScroll(1);h.panels.update(.01);
  assert.ok(h.texts('code').includes('z'.repeat(80)));assert.ok(h.texts('code').includes('z'.repeat(20)));
  assert.ok(h.texts('code').some(value=>value.includes('71 lines')));h.panels.dispose();
});

test('fixed errors reveal no backend details and a new request recovers',async()=>{
  const h=fixture();h.panels.setVisible('code',true);await flush();
  h.listRequests.at(-1).reject(new Error('private-filesystem-detail'));await h.finish();assert.ok(h.texts('code').includes('Project files are unavailable.'));
  assert.ok(h.texts('code').every(value=>!value.includes('private')));h.click('code:refresh');await flush();
  h.listRequests.at(-1).resolve({path:'',entries:[entry('a.js')],nextCursor:null});await h.finish();
  h.click('code:entry:a.js');await flush();h.fileRequests.at(-1).reject(new Error('private-source-detail'));await h.finish();
  assert.ok(h.texts('code').includes('This file could not be opened.'));assert.ok(h.statuses.every(value=>!value.includes('private')));
  h.panels.dispose();
});

test('Claude header reuses the desktop Clawd silhouette and color without moving its controls',async()=>{
  const h=fixture();await h.finish();
  const canonical=fs.readFileSync(require.resolve('../../examples/readback-avatar/clawd.svg'),'utf8').match(/<path d="([^"]+)"/)[1];
  const claude=h.surface('claude'),codex=h.surface('codex'),drawing=claude.card.context.paths.at(-1);
  assert.equal(drawing.value,canonical);assert.equal(drawing.color,'#D97757');assert.equal(h.pathConstructions,1);
  assert.equal(codex.card.context.paths.length,0);
  assert.equal(claude.card.context.texts.find(item=>item.value==='CLAUDE CODE / SIGNAL FEED').x,102);
  assert.equal(claude.regions.find(item=>item.id==='claude:close').x,claude.width-90);
  h.click('claude:close');assert.equal(h.panels.getVisible('claude'),false);h.panels.dispose();
});

test('Claude mascot animates in a bounded header patch without new resources or full activity redraws',async()=>{
  const h=fixture();await h.finish();const claude=h.surface('claude').card,context=claude.context;
  const fullDraws=context.draws,initialPaths=context.paths.length,initialPose=context.paths.at(-1).transforms;
  for(let i=0;i<90;i++)h.panels.update(1/90);
  const added=context.paths.length-initialPaths;
  assert.ok(added>=7&&added<=9);assert.equal(context.partialClears,added);assert.equal(context.draws,fullDraws);
  assert.notDeepEqual(context.paths.at(-1).transforms,initialPose);assert.equal(h.cards.length,3);assert.equal(h.pathConstructions,1);
  assert.ok(h.texts('claude').includes('GRIP TO MOVE  /  TWO GRIPS TO RESIZE'));
  h.panels.dispose();
});

test('Claude mascot stays still for reduced motion, idle-motion pause, hidden panels and disposal',async()=>{
  const h=fixture();await h.finish();const context=h.surface('claude').card.context;
  const tick=()=>{for(let i=0;i<30;i++)h.panels.update(.05);};
  h.motion.checked=false;let count=context.paths.length;tick();assert.equal(context.paths.length,count);
  h.motion.checked=true;h.panels.update(.1,{motion:false});assert.equal(context.paths.length,count);
  h.panels.setVisible('claude',false);tick();assert.equal(context.paths.length,count);
  h.panels.setVisible('claude',true);await h.finish();count=context.paths.length;tick();assert.ok(context.paths.length>count);
  h.panels.dispose();count=context.paths.length;tick();assert.equal(context.paths.length,count);
  const reduced=fixture({reduced:true});await reduced.finish();const reducedContext=reduced.surface('claude').card.context;
  count=reducedContext.paths.length;for(let i=0;i<30;i++)reduced.panels.update(.05);assert.equal(reducedContext.paths.length,count);
  assert.ok(count>0,'reduced motion retains a static recognizable mascot');reduced.panels.dispose();
});
