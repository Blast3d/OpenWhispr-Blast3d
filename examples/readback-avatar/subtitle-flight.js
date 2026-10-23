  const subtitleFlight=(()=>{
    const overlay=$('subtitleFlights'),context=overlay.getContext('2d');
    const plucks=new Map();
    for(const speaker of [speakerVisuals.main,speakerVisuals.helper]) {
      const attribute=new THREE.BufferAttribute(new Float32Array(speaker.geometry.attributes.position.count).fill(-100),1);
      attribute.setUsage(THREE.DynamicDrawUsage);speaker.geometry.setAttribute('aPluckedAt',attribute);plucks.set(speaker,attribute);
    }
    let {geometry,uniforms,rig}=speakerVisuals.main,taken=plucks.get(speakerVisuals.main);
    const buckets=new Map();
    for(let i=0;i<geometry.attributes.aChar.count;i++) {
      if(geometry.attributes.aTip.getX(i))continue;
      const ch=charset[geometry.attributes.aChar.getX(i)];
      if(!buckets.has(ch))buckets.set(ch,[]);buckets.get(ch).push(i);
    }
    const vector=(name,index)=>new THREE.Vector3().fromBufferAttribute(geometry.attributes[name],index);
    const smooth=(a,b,v)=>{const n=clamp((v-a)/(b-a),0,1);return n*n*(3-2*n);};
    const fract=value=>value-Math.floor(value);
    const needleRandom=i=>fract(Math.sin(i*127.1+37.7)*43758.5453);
    function flow(q) {
      const angle=uniforms.uTime.value*.18+.65*Math.sin(q.y*2.4-uniforms.uTime.value*.35),x=q.x,z=q.z;
      q.x=Math.cos(angle)*x+Math.sin(angle)*z;q.z=-Math.sin(angle)*x+Math.cos(angle)*z;return q;
    }
    function surface(q) {
      const t=uniforms.uTime.value,pulse=uniforms.uPulse.value,morph=uniforms.uMorph.value,open=uniforms.uFlow.value;
      const wave=.26*Math.sin(q.y*3.2+t*.48)*Math.cos(q.x*2.7-t*.23)+.22*Math.sin(q.z*3.3-t*.36)*Math.cos(q.y*2.6+t*.31)+.13*Math.cos(q.x*4.1+t*.27)*Math.sin(q.z*2.7+t*.19);
      const ripple=.045*pulse*Math.sin(q.y*10+q.x*5-t*7)+.025*uniforms.uSpark.value*Math.cos(q.z*18+t*9);
      const r=1.27+wave*morph*(1+.45*open)+ripple-smooth(.08,1.1,pulse)*uniforms.uSpikes.value*.055;
      return new THREE.Vector3(q.x*r*1.06+.12*morph*Math.sin(q.y*2.7+t*.37),q.y*r+.08*morph*Math.sin(q.z*3.1-t*.26),q.z*r*.98).multiplyScalar(1+pulse*.055);
    }
    function point(index,weights) {
      const axis=vector('aAxis',index),a=vector('aEdgeA',index),b=vector('aEdgeB',index),cell=geometry.attributes.aCell.getX(index);
      const q=flow(axis.clone().multiplyScalar(weights.x).addScaledVector(a,weights.y).addScaledVector(b,weights.z).normalize());
      flow(axis);flow(a);flow(b);
      const size=.30+1.45*Math.pow(needleRandom(cell+7),1.7);
      const movement=.72+.28*(.5+.5*Math.sin(uniforms.uTime.value*(.65+needleRandom(cell)*.55)+cell*2.17));
      const length=size*movement*(1.1+.45*uniforms.uFlow.value+.20*uniforms.uSpark.value)*uniforms.uSpikes.value;
      const tip=surface(axis).addScaledVector(axis.clone().multiply(new THREE.Vector3(1.06,1,.98)).normalize(),length);
      const spike=tip.multiplyScalar(weights.x).addScaledVector(surface(a),weights.y).addScaledVector(surface(b),weights.z);
      return surface(q).lerp(spike,smooth(.025,.9,uniforms.uSpikeEnergy.value)*Math.min(1,uniforms.uSpikes.value));
    }
    let previousOrigin=null;
    function origin(char,speaker=speakerVisuals.active) {
      ({geometry,uniforms,rig}=speaker);taken=plucks.get(speaker);
      const candidates=buckets.get(char)||buckets.get(char.toLowerCase())||buckets.get('e');
      speaker.root.updateMatrixWorld(true);camera.updateMatrixWorld(true);
      let found=null;
      for(let attempt=0;attempt<72;attempt++) {
        const index=candidates[Math.floor(Math.random()*candidates.length)];
        if(uniforms.uCaptionClock.value-taken.getX(index)<.8)continue;
        const weights=vector('aWeights',index),p=point(index,weights);
        const dp=point(index,weights.clone().add(new THREE.Vector3(-.001,.001,0))).sub(p);
        const dq=point(index,weights.clone().add(new THREE.Vector3(-.001,0,.001))).sub(p);
        const normal=dp.cross(dq).normalize().transformDirection(rig.matrixWorld);
        const world=p.clone().applyMatrix4(rig.matrixWorld);
        if(normal.dot(camera.position.clone().sub(world).normalize())<.25)continue;
        const screen=world.clone().project(camera),x=(screen.x*.5+.5)*innerWidth,y=(.5-screen.y*.5)*innerHeight;
        if(x<12||x>innerWidth-12||y<12||y>innerHeight-115)continue;
        const depth=-world.clone().applyMatrix4(camera.matrixWorldInverse).z;
        found={x,y,size:clamp(.054*uniforms.uSize.value*camera.projectionMatrix.elements[5]*innerHeight*.5/depth*uniforms.uCameraScale.value*.7,7,20)*uniforms.uModelScale.value,index};
        if(!previousOrigin||Math.hypot(x-previousOrigin.x,y-previousOrigin.y)>innerWidth*.12*uniforms.uModelScale.value)break;
      }
      if(!found)return null;
      previousOrigin=found;taken.setX(found.index,uniforms.uCaptionClock.value);taken.needsUpdate=true;
      return found;
    }
    let letters=[],pages=[],pageIndex=-1,nodes=new Map(),flights=new Map(),startTime=0,layoutDirty=false,font='',targetSize=32;
    function clear() {
      letters=[];pages=[];pageIndex=-1;nodes.clear();flights.clear();captionEl.replaceChildren();captionEl.style.opacity='0';
      previousOrigin=null;
      for(const attribute of plucks.values()){attribute.array.fill(-100);attribute.needsUpdate=true;}
      context.clearRect(0,0,innerWidth,innerHeight);
    }
    function layout() {
      const style=getComputedStyle(captionEl);font=`${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      targetSize=parseFloat(style.fontSize);
      context.font=font;
      const limit=Math.min(1080,innerWidth-44)-28,lines=[];
      let line=[],width=0;
      const addLine=()=>{if(line.length){lines.push(line);line=[];width=0;}};
      for(let i=0;i<letters.length;) {
        let end=i+1;while(end<letters.length&&!/\s/u.test(letters[end].char))end++;
        const word=letters.slice(i,end),wordWidth=word.reduce((sum,l)=>sum+context.measureText(l.char).width,0);
        if(width&&width+wordWidth>limit)addLine();
        for(const letter of word) {
          letter.width=context.measureText(letter.char).width;
          if(width+letter.width>limit)addLine();
          line.push(letter);width+=letter.width;
        }
        i=end;
      }
      addLine();pages=[];
      for(let i=0;i<lines.length;i+=2) {
        const linesInPage=lines.slice(i,i+2),items=linesInPage.flat();
        pages.push({lines:linesInPage,items,switchAt:Math.max(0,items[0].arrival-.12)});
      }
      pageIndex=-1;flights.clear();layoutDirty=false;
    }
    function showPage(index,time) {
      pageIndex=index;nodes.clear();flights.clear();captionEl.replaceChildren();
      for(const line of pages[index].lines) {
        const row=document.createElement('span');row.className='subtitle-line';
        for(const letter of line) {
          const span=document.createElement('span');span.className='subtitle-letter';span.style.width=letter.width+'px';
          if(time>=letter.arrival||/\s/u.test(letter.char))span.textContent=letter.char;
          row.append(span);nodes.set(letter.index,span);
        }
        captionEl.append(row);
      }
    }
    function start(text,buffer,clockStart) {
      clear();letters=planSubtitle(text,buffer);startTime=clockStart;
      if(letters.length)layout();
    }
    function resizeOverlay() {
      const ratio=Math.min(devicePixelRatio||1,2);
      overlay.width=Math.round(innerWidth*ratio);overlay.height=Math.round(innerHeight*ratio);
      context.setTransform(ratio,0,0,ratio,0,0);layoutDirty=true;
    }
    addEventListener('resize',resizeOverlay);resizeOverlay();
    function curve(f,t) {
      const n=1-t;
      return {x:n*n*n*f.from.x+3*n*n*t*f.c1.x+3*n*t*t*f.c2.x+t*t*t*f.to.x,y:n*n*n*f.from.y+3*n*n*t*f.c1.y+3*n*t*t*f.c2.y+t*t*t*f.to.y};
    }
    function makeFlight(char,to,start,end,speaker=speakerVisuals.active) {
      const from=origin(char,speaker);if(!from)return null;
      const bend=(Math.random()<.5?-1:1)*(45+Math.random()*Math.min(150,innerWidth*.18));
      return {letter:{char},from,to,start,end,c1:{x:from.x+bend,y:from.y-30-Math.random()*110},c2:{x:to.x-bend*.55,y:to.y-50-Math.random()*100},turn:(Math.random()-.5)*1.1};
    }
    function drawFlight(ctx,flight,time,sizeAtArrival,accent) {
      const t=clamp((time-flight.start)/(flight.end-flight.start),0,1),p=curve(flight,t),size=flight.from.size+(sizeAtArrival-flight.from.size)*t;
      ctx.save();ctx.translate(p.x,p.y);ctx.rotate(flight.turn*Math.sin(t*Math.PI));
      ctx.font=`500 ${size}px "JetBrains Mono", Consolas, monospace`;ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.globalAlpha=Math.min(1,t*9+.35);ctx.fillStyle=t<.8?accent:'#dce9e5';ctx.shadowColor=accent;ctx.shadowBlur=7*(1-t)+2;
      ctx.fillText(flight.letter.char,0,0);ctx.restore();
    }
    function update(clockTime) {
      context.clearRect(0,0,innerWidth,innerHeight);
      if(!letters.length)return;
      if(layoutDirty)layout();
      const time=clockTime-startTime;
      let page=0;while(page<pages.length-1&&time>=pages[page+1].switchAt)page++;
      if(page!==pageIndex)showPage(page,time);
      const currentPage=pages[page],fade=1-clamp((time-currentPage.items.at(-1).arrival-.9)/.3,0,1);
      captionEl.style.opacity=String(fade);
      for(const letter of currentPage.items) {
        const node=nodes.get(letter.index);
        if(/\s/u.test(letter.char))continue;
        if(time>=letter.arrival) {if(!node.textContent)node.textContent=letter.char;flights.delete(letter.index);continue;}
        if(reduced||time<letter.arrival-.48||flights.has(letter.index))continue;
        const rect=node.getBoundingClientRect(),to={x:rect.x+rect.width/2,y:rect.y+rect.height/2};
        const flight=makeFlight(letter.char,to,time,letter.arrival);if(flight)flights.set(letter.index,flight);
      }
      const accent='#'+speakerVisuals.active.uniforms.uColor.value.getHexString();
      for(const flight of flights.values()) {
        drawFlight(context,flight,time,targetSize,accent);
      }
    }
    return {start,clear,update,makeFlight,drawFlight};
  })();
