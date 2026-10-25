const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
function fixture(bridge) {
  const button={hidden:true,disabled:false,addEventListener(_name,callback){this.click=callback;}},status={hidden:true,textContent:''};
  const source=fs.readFileSync(require.resolve('../../examples/readback-avatar/live-audio.js'),'utf8').split('  let liveSequence')[0];
  vm.runInNewContext(source,{window:{openWhisprVisualizer:bridge},$:id=>id==='openVR'?button:id==='vrLaunchStatus'?status:null});
  return {button,status};
}
test('the desktop VR shortcut is hidden for bridges that cannot open VR and never auto launches',async()=>{
  const absent=fixture({});assert.equal(absent.button.hidden,true);await absent.button.click();assert.equal(absent.status.hidden,true);
  let calls=0;const h=fixture({openVR:async()=>{calls++;return {success:true,state:'launch-requested'};}});
  assert.equal(h.button.hidden,false);assert.equal(calls,0);await h.button.click();
  assert.equal(calls,1);assert.match(h.status.textContent,/opening in Microsoft Edge/);assert.equal(h.button.disabled,false);
});
test('the desktop VR shortcut coalesces clicks and hides private launcher errors',async()=>{
  let reject,calls=0;const pending=new Promise((_resolve,no)=>{reject=no;});
  const h=fixture({openVR:()=>{calls++;return pending;}});
  const first=h.button.click();await h.button.click();assert.equal(calls,1);assert.equal(h.button.disabled,true);
  reject(Error('secret launch URL and private path'));await first;
  assert.equal(h.button.disabled,false);assert.doesNotMatch(h.status.textContent,/secret|private path/);assert.match(h.status.textContent,/Could not open VR/);
});
