  const subtitleFlight=(()=>{
    const overlay=$('subtitleFlights'),context=overlay.getContext('2d');
    const plucks=new Map(),samplers=new Map(),duration=.48;
    function attach(speaker) {
      if(plucks.has(speaker))return;
      let attribute=speaker.geometry.attributes.aPluckedAt;
      if(!attribute) {
        attribute=new THREE.BufferAttribute(new Float32Array(speaker.geometry.attributes.position.count).fill(-100),1);
        attribute.setUsage(THREE.DynamicDrawUsage);speaker.geometry.setAttribute('aPluckedAt',attribute);
      }
      plucks.set(speaker,attribute);samplers.set(speaker,createSurfaceSampler(speaker.geometry,speaker.uniforms));
    }
    attach(speakerVisuals.main);
    let {geometry,uniforms,rig}=speakerVisuals.main,taken=plucks.get(speakerVisuals.main);
    const buckets=new Map();
    for(let i=0;i<geometry.attributes.aChar.count;i++) {
      if(geometry.attributes.aTip.getX(i))continue;
      const ch=charset[geometry.attributes.aChar.getX(i)];
      if(!buckets.has(ch))buckets.set(ch,[]);buckets.get(ch).push(i);
    }
    const vector=(name,index)=>new THREE.Vector3().fromBufferAttribute(geometry.attributes[name],index);
    let previousOrigin=null;
    function origin(char,speaker=speakerVisuals.active,mode='subtitle') {
      attach(speaker);
      ({geometry,uniforms,rig}=speaker);taken=plucks.get(speaker);
      const point=samplers.get(speaker);
      const candidates=buckets.get(char)||buckets.get(char.toLowerCase())||buckets.get('e');
      // The worker update has already refreshed both matrices for code transfers.
      const code=mode!=='subtitle';
      if(!code){speaker.root.updateMatrixWorld(true);camera.updateMatrixWorld(true);}
      let found=null;
      for(let attempt=0;attempt<(code?16:72);attempt++) {
        const index=candidates[Math.floor(Math.random()*candidates.length)];
        if(uniforms.uCaptionClock.value-taken.getX(index)<.8)continue;
        const weights=vector('aWeights',index),p=point(index,weights);
        const dp=point(index,weights.clone().add(new THREE.Vector3(-.001,.001,0))).sub(p);
        const dq=point(index,weights.clone().add(new THREE.Vector3(-.001,0,.001))).sub(p);
        const normal=dp.cross(dq).normalize().transformDirection(rig.matrixWorld);
        const world=p.clone().applyMatrix4(rig.matrixWorld);
        if(normal.dot(camera.position.clone().sub(world).normalize())<(mode==='target'?.5:.25))continue;
        const screen=world.clone().project(camera),x=(screen.x*.5+.5)*innerWidth,y=(.5-screen.y*.5)*innerHeight;
        if(x<12||x>innerWidth-12||y<12||y>innerHeight-(code?12:115))continue;
        if(mode==='target')return {x,y,index};
        const depth=-world.clone().applyMatrix4(camera.matrixWorldInverse).z;
        found={x,y,size:clamp(.054*uniforms.uSize.value*camera.projectionMatrix.elements[5]*innerHeight*.5/depth*uniforms.uCameraScale.value*.7,7,20)*uniforms.uModelScale.value,index};
        if(code||!previousOrigin||Math.hypot(x-previousOrigin.x,y-previousOrigin.y)>innerWidth*.12*uniforms.uModelScale.value)break;
      }
      if(!found)return null;
      if(!code)previousOrigin=found;
      taken.setX(found.index,uniforms.uCaptionClock.value);taken.needsUpdate=true;
      return found;
    }
    function destination(char,speaker) {return origin(char,speaker,'target');}
    function follow(flight,speaker) {
      // Keep the landing tangent attached to the same glyph as the body moves and bends.
      const {to,c2}=flight;
      const p=samplers.get(speaker)(to.index).applyMatrix4(speaker.rig.matrixWorld).project(camera);
      const x=(p.x*.5+.5)*innerWidth,y=(.5-p.y*.5)*innerHeight;
      c2.x+=x-to.x;c2.y+=y-to.y;
      to.x=x;to.y=y;
    }
    let codeVisible=false;
    let letters=[],pages=[],pageIndex=-1,nodes=new Map(),flights=new Map(),startTime=0,layoutDirty=false,font='',targetSize=32;
    function clear() {
      letters=[];pages=[];pageIndex=-1;nodes.clear();flights.clear();captionEl.replaceChildren();captionEl.style.opacity='0';
      previousOrigin=null;
      const retained=new Set([speakerVisuals.main,...speakerVisuals.helpers]);
      for(const [speaker,attribute] of plucks) {
        if(!retained.has(speaker)){plucks.delete(speaker);samplers.delete(speaker);continue;}
        attribute.array.fill(-100);attribute.needsUpdate=true;
      }
      context.clearRect(0,0,innerWidth,innerHeight);codeVisible=false;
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
      // A dispatch can start before the first spoken caption ever lays out.
      targetSize=parseFloat(getComputedStyle(captionEl).fontSize);
      overlay.width=Math.round(innerWidth*ratio);overlay.height=Math.round(innerHeight*ratio);
      context.setTransform(ratio,0,0,ratio,0,0);layoutDirty=true;
    }
    addEventListener('resize',resizeOverlay);resizeOverlay();
    function curve(f,t) {
      const n=1-t;
      return {x:n*n*n*f.from.x+3*n*n*t*f.c1.x+3*n*t*t*f.c2.x+t*t*t*f.to.x,y:n*n*n*f.from.y+3*n*n*t*f.c1.y+3*n*t*t*f.c2.y+t*t*t*f.to.y};
    }
    function makeFlight(char,to,start,end,speaker=speakerVisuals.active,code=false) {
      const from=origin(char,speaker,code?'source':'subtitle');if(!from)return null;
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
      if(codeVisible||letters.length)context.clearRect(0,0,innerWidth,innerHeight);
      if(letters.length&&layoutDirty)layout();
      const streams=speakerVisuals.streams;
      codeVisible=streams.pending&&streams.draw(context,subtitleFlight,targetSize);
      if(!letters.length||clockTime===null)return;
      const time=clockTime-startTime;
      let page=0;while(page<pages.length-1&&time>=pages[page+1].switchAt)page++;
      if(page!==pageIndex)showPage(page,time);
      const currentPage=pages[page],fade=1-clamp((time-currentPage.items.at(-1).arrival-.9)/.3,0,1);
      captionEl.style.opacity=String(fade);
      for(const letter of currentPage.items) {
        const node=nodes.get(letter.index);
        if(/\s/u.test(letter.char))continue;
        if(time>=letter.arrival) {if(!node.textContent)node.textContent=letter.char;flights.delete(letter.index);continue;}
        if(reduced||time<letter.arrival-duration||flights.has(letter.index))continue;
        const rect=node.getBoundingClientRect(),to={x:rect.x+rect.width/2,y:rect.y+rect.height/2};
        const flight=makeFlight(letter.char,to,time,letter.arrival);if(flight)flights.set(letter.index,flight);
      }
      const accent='#'+speakerVisuals.active.uniforms.uColor.value.getHexString();
      for(const flight of flights.values()) {
        drawFlight(context,flight,time,targetSize,accent);
      }
    }
    speakerVisuals.onReset(clear);
    return {start,clear,update,makeFlight,drawFlight,destination,follow,duration};
  })();
