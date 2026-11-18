// eslint-disable-next-line no-unused-vars -- Injected by the VR builder.
function createVisualizerRecordingControls({document:doc,entry,bridge,onChange=()=>{},now=Date.now}) {
  const button=doc.createElement('button'),label=doc.createElement('span');
  button.id='recordVR';button.type='button';label.id='vrRecordingStatus';label.setAttribute('role','status');
  entry.appendChild(button);entry.appendChild(label);
  const states=new Set(['idle','starting','recording','stopping','saved','error']);
  const errors={dependency_missing:'Recorder tools are missing. Run the recorder build.',system_audio_unavailable:'Playback audio could not start.',
    microphone_unavailable:'The microphone could not start.',headset_capture_unavailable:'Headset video could not start.',
    recording_audio_missing:'Recording failed: an audio source is missing.',recording_stop_failed:'Recording could not finish.',
    recording_mux_failed:'Video and audio could not be saved together.',recording_output_unavailable:'The recording could not be saved.',
    disposed:'The recorder has closed.',unavailable:'The recorder is unavailable. Check the VR launcher.'};
  let state={state:'idle',startedAt:null,elapsedMs:0,filename:null,error:null},presenting=false,disposed=false;
  let pending=null,reading=false,version=0,lastPoll=-Infinity,stopWhenReady=false,lastLabel='';
  const available=()=>typeof bridge?.startRecording==='function'&&typeof bridge?.stopRecording==='function'&&typeof bridge?.getRecordingStatus==='function';
  function snapshot() {
    const start=Date.parse(state.startedAt);
    return {...state,elapsedMs:state.state==='recording'&&Number.isFinite(start)?Math.max(0,now()-start):state.elapsedMs};
  }
  function apply(value) {
    if(!value||!states.has(value.state))throw Error('Invalid recorder response');
    state={state:value.state,startedAt:typeof value.startedAt==='string'&&Number.isFinite(Date.parse(value.startedAt))?value.startedAt:null,
      elapsedMs:Number.isFinite(value.elapsedMs)?Math.max(0,value.elapsedMs):0,
      filename:typeof value.filename==='string'&&/^headset-[A-Za-z0-9._-]+\.mp4$/u.test(value.filename)?value.filename:null,
      error:Object.hasOwn(errors,value.error)?value.error:null};
  }
  function render() {
    if(disposed)return;
    const seconds=Math.floor(snapshot().elapsedMs/1000),timer=`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
    button.textContent=state.state==='recording'?'Stop recording':state.state==='starting'?'Starting recording…':state.state==='stopping'?'Saving recording…':'Record VR';
    button.disabled=!available()||!!pending||['starting','stopping'].includes(state.state)||(!presenting&&state.state!=='recording');
    button.setAttribute('aria-pressed',String(state.state==='recording'));
    const message=state.state==='recording'?`● REC ${timer} · Playback + microphone`:
      state.state==='starting'?'Starting video, playback audio and microphone…':state.state==='stopping'?'Saving video with all audio…':
      state.state==='saved'?`Saved: ${state.filename||'recording'} · OpenWhispr recordings`:
      state.state==='error'?(errors[state.error]||errors.unavailable):'Records headset video, playback audio + microphone';
    label.textContent=message;
    if(lastLabel!==message){lastLabel=message;onChange();}
  }
  function operate(stop=false) {
    if(pending)return pending;
    if((disposed&&!stop)||(!stop&&!presenting)||!available())return Promise.resolve(snapshot());
    ++version;state={...state,state:stop?'stopping':'starting',error:null};
    let result;
    try{result=stop?bridge.stopRecording():bridge.startRecording();}catch(error){result=Promise.reject(error);}
    pending=Promise.resolve(result).then(value=>{apply(value);},()=>{state={...state,state:'error',error:'unavailable'};}).finally(()=>{
      const shouldStop=stopWhenReady&&state.state==='recording';stopWhenReady=false;
      pending=null;render();
      if(shouldStop)return operate(true);
    });
    render();return pending;
  }
  const toggle=()=>operate(state.state==='recording');
  button.addEventListener('click',toggle);
  function update({presenting:active=false}={}) {
    if(disposed)return;
    const ended=presenting&&!active;presenting=!!active;
    if(ended){
      if(state.state==='starting')stopWhenReady=true;
      else if(state.state==='recording')void operate(true);
    }
    render();
    if(!available()||pending||reading||now()-lastPoll<1000)return;
    lastPoll=now();reading=true;const ticket=version;
    Promise.resolve().then(()=>bridge.getRecordingStatus()).then(value=>{
      if(!disposed&&ticket===version&&!pending){apply(value);render();}
    }).catch(()=>{
      if(!disposed&&ticket===version&&!pending){state={...state,state:'error',error:'unavailable'};render();}
    }).finally(()=>{reading=false;});
  }
  function dispose() {
    if(disposed)return;
    if(state.state==='starting')stopWhenReady=true;
    else if(state.state==='recording')void operate(true);
    disposed=true;++version;button.disabled=true;button.removeEventListener('click',toggle);
  }
  render();return {button,label,snapshot,update,toggle,dispose};
}
