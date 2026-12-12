// A tiny low-resolution framebuffer gives the copper gradients, wireframe
  // and type the same pixel grid, independent of the display's pixel ratio.
  function createCracktro({THREE,scene,camera}) {
    const screen=document.createElement('canvas'),w=512,h=320,cx=w/2;
    screen.width=w;screen.height=h;
    const ctx=screen.getContext('2d');
    const map=new THREE.CanvasTexture(screen);
    map.magFilter=map.minFilter=THREE.NearestFilter;
    map.generateMipmaps=false;
    const material=new THREE.MeshBasicMaterial({map,transparent:true,depthTest:false,depthWrite:false});
    const display=new THREE.Mesh(new THREE.PlaneGeometry(1,1),material);
    display.visible=false;display.renderOrder=5;display.frustumCulled=false;
    scene.add(display);

    const stars=Array.from({length:200},(_,i)=>({
      x:Math.cos(i*2.4)*(.3+(i*73%97)/97)*cx,
      y:Math.sin(i*2.4)*(.3+(i*73%97)/97)*h*.49,
      z:i/200,
    }));
    function gradient(y,length,stops) {
      const g=ctx.createLinearGradient(0,y,0,y+length);
      for(const [offset,color] of stops)g.addColorStop(offset,color);
      return g;
    }
    const sky=gradient(0,h,[[0,'#040416'],[.39,'#140c36'],[.58,'#592863'],[.59,'#130934'],[1,'#050317']]);
    const chrome=gradient(14,48,[[0,'#fff'],[.12,'#8dfcff'],[.32,'#3086e9'],[.48,'#452894'],
      [.5,'#fff'],[.54,'#fff6a0'],[.66,'#ff984f'],[.92,'#fd3895'],[1,'#ffdbff']]);
    const copper=['#681c76','#df2473','#ff7d56','#ffcf70','#fffbd5','#ffaf62','#fb587d','#811d79'];
    const title={
      V:[17,17,17,17,17,10,4], E:[31,16,16,30,16,16,31],
      S:[15,16,16,14,1,1,30], P:[30,17,17,30,16,16,16], R:[30,17,17,30,20,18,17],
    };
    const text='   ***   OPENWHISPR   /   VESPER SOUND SYSTEM   ***   32 BANDS   +   ONE LIQUID MIND   ***   GREETINGS TO THE DEMOSCENE   ***   TURN IT UP!   ';
    const strip=document.createElement('canvas');
    strip.width=text.length*12;strip.height=20;
    const pen=strip.getContext('2d');
    pen.font='bold 19px monospace';
    pen.fillStyle='#9a3feb';pen.fillText(text,1,18);
    pen.fillStyle='#fff9ca';pen.fillText(text,0,16);
    const ship=new THREE.IcosahedronGeometry(1,0);
    const vertices=ship.getAttribute('position');
    const points=Array.from({length:vertices.count},(_,i)=>new THREE.Vector3().fromBufferAttribute(vertices,i));
    ship.dispose();
    const spin=new THREE.Euler(),v=new THREE.Vector3();
    let clock=0,travel=0,elapsed=1;
    function raster(y,color,alpha=1) {
      ctx.globalAlpha=alpha;
      ctx.fillStyle=color;ctx.fillRect(0,Math.round(y),w,1);
      ctx.globalAlpha=1;
    }
    function logo(t) {
      for(let i=0;i<6;i++) {
        const glyph=title['VESPER'[i]];
        const bob=Math.round(3*Math.sin(3*t+i*.66));
        for(let d=7;d>=0;d--) {
          ctx.fillStyle=d===0?chrome:d===1?'#fff6ec':d===7?'#e55dee':d>4?'#431680':'#8622ac';
          for(let r=0;r<7;r++)for(let k=0;k<5;k++) {
            if(glyph[r]&(16>>k))ctx.fillRect(83+i*58+k*10-r*2-d,14+bob+r*7+d,10,7);
          }
        }
      }
    }
    function wire(t,bass) {
      spin.set(t*.63,t*.83,t*.29);
      const size=47+bass*16;
      // Project each triangle. A dim backface pass makes the spinning cage
      // readable without making its interior as bright as the front edges.
      for(const front of [false,true]) {
        ctx.strokeStyle=front?'#7ffbff':'#835cd8';
        ctx.lineWidth=front?1.6:.8;
        ctx.beginPath();
        for(let i=0;i<points.length;i+=3) {
          const z=v.copy(points[i]).add(points[i+1]).add(points[i+2]).applyEuler(spin).z;
          if((z>0)!==front)continue;
          for(let j=0;j<3;j++) {
            v.copy(points[i+j]).applyEuler(spin);
            const s=size*4/(4-v.z);
            const x=Math.round(cx+v.x*s),y=Math.round(131+v.y*s);
            if(j===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
          }
          ctx.closePath();
        }
        ctx.stroke();
      }
    }
    function draw(levels,peaks,t,motion) {
      const bass=(levels[0]+levels[1]+levels[2]+levels[3])*.25;
      ctx.fillStyle=sky;ctx.fillRect(0,0,w,h);
      for(const star of stars) {
        const z=1-(star.z+travel)%1,sz=z<.45?2:1;
        ctx.fillStyle=z>.76?'#6457aa':z>.48?'#bea4ff':'#efffff';
        ctx.fillRect(Math.round(cx+star.x/z*.45),Math.round(143+star.y/z*.45),sz,sz);
      }
      for(let j=0;j<4;j++) {
        const y=16+j*12+Math.sin(t*2+j*.6)*6;
        for(let k=0;k<copper.length;k++)raster(y+k,copper[k],.72);
      }
      logo(t);
      ctx.strokeStyle='#643bb2';ctx.lineWidth=1;ctx.beginPath();
      for(let j=-22;j<=22;j++) {
        ctx.moveTo(cx+j*6,187);ctx.lineTo(cx+j*58,h);
      }
      ctx.stroke();
      for(let i=0;i<=17;i++)raster(187+133*Math.pow((i+(travel*10)%1)/18,2),'#a35cec',.7);
      raster(187,'#ffa5c6');
      wire(t,bass);
      for(let i=0;i<32;i++) {
        const x=33+i*14,n=Math.max(1,Math.round(levels[i]*21));
        for(let j=0;j<n;j++) {
          ctx.fillStyle=j<5?'#547aff':j<10?'#26faff':j<14?'#5aff9b':j<18?'#ffe569':'#ff658a';
          ctx.fillRect(x,253-j*5,11,4);
          ctx.fillStyle='#fffb';ctx.fillRect(x,253-j*5,10,1);
        }
        ctx.fillStyle='#fff9db';ctx.fillRect(x,248-Math.round(peaks[i]*21)*5,11,2);
      }
      ctx.fillStyle='#08041f';ctx.fillRect(0,268,w,45);
      for(let i=0;i<6;i++){
        raster(265+i,copper[i]);raster(310+i,copper[5-i]);
      }
      if(motion) {
        const offset=Math.floor(t*76)%strip.width;
        for(let x=0;x<w;x+=2)ctx.drawImage(strip,(offset+x)%strip.width,0,2,20,
          x,280+Math.round(7*Math.sin(x*.036+t*3)),2,20);
      } else {
        ctx.drawImage(strip,120,0,276,20,118,280,276,20);
      }
      for(let y=1;y<h;y+=2)raster(y,'#050617',.17);
    }
    function update({mix,motion,dt,levels,peaks,width,height,center,top}) {
      display.visible=mix>0;
      if(!display.visible){elapsed=1;return;}
      const area=Math.min(center,width-center)*1.87;
      const scale=Math.min(area/w,(height-top)*.84/h);
      const unit=2*camera.position.z/(height*camera.projectionMatrix.elements[5]);
      display.position.set((center-width/2)*unit,-top*.5*unit,0);
      display.scale.set(w*scale*unit,h*scale*unit,1);
      material.opacity=mix;
      if(motion){clock+=dt;travel+=dt*(.15+.25*levels[1]);}
      elapsed+=dt;
      if(elapsed<1/32)return;
      draw(levels,peaks,clock,motion);
      map.needsUpdate=true;elapsed%=1/32;
    }
    return {update};
  }
