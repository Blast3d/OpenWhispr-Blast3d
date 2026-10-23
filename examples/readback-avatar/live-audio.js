  const bridge=window.openWhisprVisualizer;
  let liveSequence=-1,liveTicket=0,liveMuted=false;
  async function receiveLivePlayback(packet) {
    if(!packet||!Number.isSafeInteger(packet.sequence)||packet.sequence<=liveSequence)return;
    liveSequence=packet.sequence;
    const ticket=++liveTicket;
    stop();
    if(packet.state!=='playing')return;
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
      if(offset>=buffer.duration)return;
      const source=actx.createBufferSource();
      source.buffer=buffer;source.connect(analyser);
      source.onended=()=>{if(current===source)finish();};
      current=source;speaking=true;peakDb=-30;
      playStart=actx.currentTime-offset;playDur=buffer.duration;
      speakerVisuals.begin(packet.speakerRole,packet.id,offset);
      setCaption(packet.text,'OpenWhispr',buffer);
      $('status').dataset.state='speaking';
      $('statusText').textContent='Speaking · OpenWhispr';
      source.start(0,offset);
      showError('');
    } catch(error) {
      if(ticket===liveTicket)showError('The voice visualization could not sync to this readback.');
    }
  }
  if(bridge) {
    const unsubscribe=bridge.onPlayback(packet=>void receiveLivePlayback(packet));
    const loadPlayback=()=>Promise.resolve(bridge.getPlayback()).then(receiveLivePlayback);
    void loadPlayback().catch(()=>{if(liveSequence<0)showError('The OpenWhispr connection is unavailable.');});
    // The VS Code tab refreshes in place when its link returns: reloading the page would also forget
    // the click that unlocked its audio. The app's own window never sends this event.
    addEventListener('openwhispr-visualizer-reconnected',()=>{
      showError('');
      void loadPlayback().catch(()=>{});
      void visualizerControls.reconnect();
      for(const panel of [activityConsole,claudeActivityConsole])void panel.refresh();
    });
    $('openDashboard').addEventListener('click',()=>void bridge.openDashboard());
    addEventListener('beforeunload',()=>{++liveTicket;unsubscribe();stop(true);void actx?.close();});
  } else {
    $('statusText').textContent='Open from OpenWhispr';
    $('openDashboard').disabled=true;
  }
