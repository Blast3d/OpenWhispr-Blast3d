  const dashboardOrbit=(()=>{
    const menu=window.visualizerDashboardMenu;
    if(!menu)return {update(){}};
    const panel=$('dashboardsWorkspace'),grid=panel.querySelector('.dashboard-grid');
    const speaker=speakerVisuals.main;
    const sample=createSurfaceSampler(speaker.geometry,speaker.uniforms);
    const cards=Array.from(panel.querySelectorAll('[data-workspace-dashboard]'),button=>({button,index:0,pose:null,from:null,target:null}));
    let phase='closed',startedAt=0,layoutDirty=true,anchorsDirty=true,fallback=false;
    let center={x:0,y:0},radius=160,viewport;
    const ease=value=>1-Math.pow(1-clamp(value,0,1),3);
    const mix=(a,b,t)=>a+(b-a)*t;
    const project=point=>{
      const screen=point.project(camera);
      return {x:(screen.x*.5+.5)*innerWidth-viewport.left,y:(.5-screen.y*.5)*innerHeight-viewport.top};
    };
    function layout() {
      viewport=panel.getBoundingClientRect();
      const {width,height}=viewport;
      const cardWidth=width<600?2*Math.floor(clamp((width-60)/4,63,78)):192;
      panel.style.setProperty('--dashboard-width',cardWidth+'px');
      const rows=Math.ceil(cards.length/2);
      const rowGaps=Math.max(1,rows-1);
      const top=172,bottom=height-206;
      // Reserve the subtitle area and enough space for two visible lines plus
      // a focus ring, even with an active transcript beside the gallery.
      fallback=width<310||height<600||bottom-top-16<rowGaps*76;
      panel.classList.toggle('dashboard-orbit',!fallback);
      layoutDirty=false;
      if(fallback)return;
      const world=new THREE.Vector3().applyMatrix4(speaker.rig.matrixWorld);
      center=project(world.clone());
      const edge=project(world.clone().add(new THREE.Vector3(1.35*speaker.root.scale.x,0,0)));
      radius=Math.max(70,Math.abs(edge.x-center.x));
      const compact=width<950||height<700;
      const angleStep=2*Math.PI/cards.length;
      const margin=width<600?14:20;
      const rx=Math.min(width/2-cardWidth/2-margin,Math.max((cardWidth+16)/Math.sin(angleStep),radius*1.18+42));
      const ry=Math.min((bottom-top)/2-8,compact?230:Math.max(rowGaps*38,radius*1.05+28));
      const cx=clamp(center.x,rx+cardWidth/2+margin,width-rx-cardWidth/2-margin);
      const cy=clamp(center.y,top+ry,bottom-ry);
      cards.forEach((card,i)=>{
        let x,y;
        if(compact) {
          const row=Math.floor(i/2),side=i%2===0?-1:1;
          x=side*(row===0||row===rows-1?Math.max(rx*.78,(cardWidth+12)/2):rx);
          y=(row/rowGaps*2-1)*ry;
        } else {
          const angle=-Math.PI/2+i*Math.PI*2/cards.length;
          x=Math.cos(angle)*rx;y=Math.sin(angle)*ry;
        }
        card.target={x:Math.round(cx+x),y:Math.round(cy+y),scale:1,tiltX:0,tiltY:0,opacity:1};
      });
    }
    function findAnchors() {
      const origin=new THREE.Vector3().applyMatrix4(speaker.rig.matrixWorld);
      const directions=cards.map(card=>new THREE.Vector3(
        (card.target.x-center.x)/radius,-(card.target.y-center.y)/radius,1.15
      ).normalize());
      const best=cards.map(()=>-Infinity);
      const geometry=speaker.geometry,step=Math.max(1,Math.floor(geometry.attributes.position.count/500));
      for(let index=0;index<geometry.attributes.position.count;index+=step) {
        if(geometry.attributes.aTip.getX(index))continue;
        const direction=sample(index).applyMatrix4(speaker.rig.matrixWorld).sub(origin).normalize();
        directions.forEach((wanted,i)=>{
          const score=direction.dot(wanted);
          if(score>best[i]){best[i]=score;cards[i].index=index;}
        });
      }
      anchorsDirty=false;
    }
    function source(card) {
      const point=project(sample(card.index).applyMatrix4(speaker.rig.matrixWorld));
      return {...point,scale:.48,tiltX:clamp((center.y-point.y)/radius*26,-30,30),
        tiltY:clamp((point.x-center.x)/radius*30,-34,34),opacity:0};
    }
    function paint(card,pose) {
      card.pose=pose;
      card.button.style.transform=`translate3d(${pose.x.toFixed(2)}px,${pose.y.toFixed(2)}px,0) translate(-50%,-50%) rotateX(${pose.tiltX.toFixed(2)}deg) rotateY(${pose.tiltY.toFixed(2)}deg) scale(${pose.scale.toFixed(4)})`;
      card.button.style.opacity=pose.opacity.toFixed(3);
    }
    function interpolate(from,to,t) {
      return Object.fromEntries(Object.keys(to).map(key=>[key,mix(from[key],to[key],t)]));
    }
    function setPhase(value) {phase=value;panel.dataset.phase=value;}
    function close() {
      setPhase('closed');panel.hidden=true;grid.inert=true;
      cards.forEach(card=>{card.pose=null;card.from=null;});
    }
    function setOpen(open) {
      if(open&&(phase==='open'||phase==='opening'))return;
      if(!open&&phase==='closed')return;
      cards.forEach(card=>{card.from=card.pose?{...card.pose}:null;});
      setPhase(open?'opening':'closing');
      startedAt=performance.now();layoutDirty=true;anchorsDirty=true;
      panel.hidden=false;grid.inert=true;
      if(reduced)settle();
    }
    function settle() {
      if(phase==='closed')return;
      startedAt=performance.now()-2000;
      update(performance.now());
    }
    function update(now) {
      if(phase==='closed')return;
      const changed=layoutDirty;
      if(layoutDirty)layout();
      if(fallback) {
        if(phase==='closing'){close();return;}
        cards.forEach(card=>{card.button.style.transform='';card.button.style.opacity='';});
        setPhase('open');grid.inert=false;return;
      }
      if(phase==='open') {
        if(changed)cards.forEach(card=>paint(card,card.target));
        return;
      }
      if(anchorsDirty)findAnchors();
      const elapsed=(now-startedAt)/1000;
      let finished=true;
      cards.forEach((card,i)=>{
        const attached=source(card);
        if(phase==='opening') {
          const time=elapsed-i*.025;
          const progress=clamp((time-.14)/.62,0,1);
          const from=card.from||{...attached,opacity:clamp(time/.14,0,.55)};
          paint(card,interpolate(from,card.target,ease(progress)));
          if(progress<1)finished=false;
        } else {
          const progress=clamp((elapsed-i*.01)/.32,0,1);
          paint(card,interpolate(card.from||card.target,attached,ease(progress)));
          if(progress<1)finished=false;
        }
      });
      if(finished) {
        if(phase==='closing')close();
        else {setPhase('open');grid.inert=false;}
      }
    }
    window.addEventListener('resize',()=>{layoutDirty=true;});
    // Activity can gain or lose its reading area while the menu is already open.
    new ResizeObserver(()=>{layoutDirty=true;}).observe(panel);
    menu.attach({setOpen,settle});
    return {update};
  })();
