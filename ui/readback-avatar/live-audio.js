  const bridge=window.openWhisprVisualizer;
  const vrShortcut=$('openVR'),vrLaunchStatus=$('vrLaunchStatus');
  if(vrShortcut) {
    vrShortcut.hidden=typeof bridge?.openVR!=='function';
    vrShortcut.addEventListener('click',async()=>{
      if(vrShortcut.disabled||typeof bridge?.openVR!=='function')return;
      vrShortcut.disabled=true;vrShortcut.textContent='Opening VR…';
      try {
        const result=await bridge.openVR();
        if(vrLaunchStatus){vrLaunchStatus.hidden=false;vrLaunchStatus.textContent=result?.success?'VR is opening in Microsoft Edge.':'Could not open VR. Check the VR launcher.';}
      } catch {
        if(vrLaunchStatus){vrLaunchStatus.hidden=false;vrLaunchStatus.textContent='Could not open VR. Check the VR launcher.';}
      } finally {vrShortcut.disabled=false;vrShortcut.textContent='Open VR';}
    });
  }
  let liveSequence=-1,liveTicket=0,liveMuted=false;
  let playbackState='waiting';
  window.getOpenWhisprAudioDiagnostics=()=>Object.freeze({
    state:playbackState==='playing'&&!speaking?'idle':playbackState,
    contextState:['running','suspended','closed'].includes(actx?.state)?actx.state:'unavailable',
  });
  async function receiveLivePlayback(packet) {
    if(!packet||!Number.isSafeInteger(packet.sequence)||packet.sequence<=liveSequence)return;
    liveSequence=packet.sequence;
    const ticket=++liveTicket;
    stop();
    if(packet.state!=='playing'){if(playbackState!=='sync-failed')playbackState='idle';return;}
    playbackState='decoding';
    try {
      await audio();
      if(ticket!==liveTicket)return;
      if(!liveMuted) {
        analyser.disconnect();
        const silentOutput=actx.createGain();
        silentOutput.gain.value=0;
        analyser.connect(silentOutput);silentOutput.connect(actx.destination);
        liveMuted=true;
      }
      const data=new Uint8Array(packet.audio);
      const buffer=await actx.decodeAudioData(data.buffer);
      if(ticket!==liveTicket)return;
      const offset=Math.max(0,(Date.now()-packet.startedAt)/1000);
      if(offset>=buffer.duration){playbackState='idle';return;}
      const source=actx.createBufferSource();
      source.buffer=buffer;source.connect(analyser);
      source.onended=()=>{if(current===source)finish();};
      current=source;speaking=true;peakDb=-30;
      playStart=actx.currentTime-offset;playDur=buffer.duration;
      speakerVisuals.begin(packet.speakerRole,packet.id,offset,{id:packet.speakerId,name:packet.speakerName});
      setCaption(packet.text,'OpenWhispr',buffer);
      $('status').dataset.state='speaking';
      $('statusText').textContent='Speaking · OpenWhispr';
      source.start(0,offset);
      playbackState='playing';
      showError('');
    } catch {
      if(ticket===liveTicket){playbackState='sync-failed';showError('The voice visualization could not sync to this readback.');}
    }
  }
  if(bridge) {
    if(typeof bridge.onSpotify==='function') {
      $('spotifyControl').hidden=false;
      const off=bridge.onSpotify(spotifyEqualizer.receive);
      addEventListener('pagehide',()=>off?.(),{once:true});
    }
    const unsubscribe=bridge.onPlayback(packet=>void receiveLivePlayback(packet));
    const loadPlayback=()=>Promise.resolve(bridge.getPlayback()).then(receiveLivePlayback);
    void loadPlayback().catch(()=>{if(liveSequence<0){playbackState='sync-failed';showError('The OpenWhispr connection is unavailable.');}});
    // The VS Code tab refreshes in place when its link returns: reloading the page would also forget
    // the click that unlocked its audio. The app's own window never sends this event.
    addEventListener('openwhispr-visualizer-reconnected',()=>{
      showError('');
      void loadPlayback().catch(()=>{});
      void visualizerControls.reconnect();
      for(const panel of [activityConsole,claudeActivityConsole,antigravityActivityConsole,grokActivityConsole])void panel.refresh();
    });
    $('openDashboard').addEventListener('click',()=>void bridge.openDashboard());
    addEventListener('beforeunload',()=>{++liveTicket;playbackState='idle';unsubscribe();stop(true);void actx?.close();});
  } else {
    $('statusText').textContent='Open from OpenWhispr';
    $('openDashboard').disabled=true;
  }
