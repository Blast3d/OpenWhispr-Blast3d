// A working or speaking helper exchanges synthetic glyphs with the lead. Only
// completed inputs to a verified synthesis get a directional peer handoff.
function communicationLinks(main,helpers,speaker) {
  const links=[];
  const ready=helper=>helper.root.visible&&helper.state.progress===1;
  for(const target of helpers) {
    const job=target.dispatch;
    if(!ready(target)||(!job?.active&&target!==speaker))continue;
    if(main.root.visible)links.push({from:main,to:target,seed:target.index+1,
      color:target.uniforms.uHighlight.value,oneWay:false});
    if(!job?.active||job.teamRole!=='synthesis'||!job.teamId||job.restored)continue;
    for(const source of helpers) {
      const child=source.dispatch;
      if(!ready(source)||source.id===target.id||child?.teamId!==job.teamId||
        child.teamRole!=='child'||child.status!=='finished'||child.restored||
        !(Date.parse(child.startedAt)<=Date.parse(job.startedAt)))continue;
      links.push({from:source,to:target,seed:100+source.index,
        color:source.uniforms.uHighlight.value,oneWay:true});
    }
  }
  return links;
}

// Desktop shares the subtitle overlay. Allocate the spatial point buffer only in a headset.
function createCodeStreams(THREE, scene, camera, atlas) {
  const symbols='01<>{}[]=+*/#;:~|$%';
  const tracks=new Map();
  let spatial,now=0;
  function reset() {
    tracks.clear();
    spatial?.reset();
  }
  function update(links,time,height,immersive) {
    if(!links.length){reset();return;}
    if(immersive) {
      tracks.clear();
      spatial??=createSpatialCodeStreams(THREE,scene,camera,atlas);
      spatial.update(links,time,height);
      return;
    }
    spatial?.reset();
    now=time;
    const live=new Set();
    for(const link of links.slice(0,48)) {
      const key=(link.from.id||'lead')+':'+link.to.id;
      live.add(key);
      if(!tracks.has(key))tracks.set(key,{link,next:now+(link.seed*.137)%.55,count:0,reverse:false,flights:[]});
    }
    // End a transfer immediately when its job stops or its peer is no longer eligible.
    for(const key of tracks.keys())if(!live.has(key))tracks.delete(key);
  }
  function draw(context,subtitles,size) {
    let painted=false;
    for(const track of tracks.values()) {
      const {link,reverse,flights}=track;
      const from=reverse?link.to:link.from,to=reverse?link.from:link.to;
      if(now>=track.next) {
        const char=symbols[Math.floor(Math.random()*symbols.length)];
        const anchor=subtitles.destination(char,to);
        const letter=anchor&&subtitles.makeFlight(char,anchor,now,now+subtitles.duration,from,true);
        if(letter)flights.push({letter,to,accent:'#'+from.uniforms.uColor.value.getHexString()});
        track.next=now+.08;
        if(++track.count===5) {
          track.count=0;
          if(!link.oneWay)track.reverse=!reverse;
          track.next=now+.8;
        }
      }
      for(let i=flights.length-1;i>=0;i--) {
        const {letter,to:target,accent}=flights[i];
        // Show the actual landing frame, but never replay expired letters on resume.
        if(now<=letter.end+.05) {
          subtitles.follow(letter,target);
          subtitles.drawFlight(context,letter,now,size,accent);
          painted=true;
        }
        if(now>=letter.end)flights.splice(i,1);
      }
    }
    return painted;
  }
  return {update,reset,draw,get layer(){return spatial?.layer;},get pending(){return tracks.size>0;}};
}

function createSpatialCodeStreams(THREE, scene, camera, atlas) {
  const MAX = 48, DIRS = 2, G = 6, N = MAX * DIRS * G;
  const SYMS = '01<>{}[]=+*/#;:~|$%';
  const TRAVEL = 1.1, PAUSE = 1.55, S0 = 0.08, S1 = 0.92;
  const geo = new THREE.BufferGeometry();
  const attr = (name, n) => {
    const a = new THREE.BufferAttribute(new Float32Array(N * n), n);
    a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, a);
    return a;
  };
  const aPos = attr('position', 3), aCol = attr('aColor', 3);
  const aChr = attr('aChar', 1), aAlp = attr('aAlpha', 1), aLead = attr('aLead', 1);
  const all = [aPos, aCol, aChr, aAlp, aLead];
  geo.setDrawRange(0, 0);
  const uniforms = { uAtlas: atlas, uPx: { value: 14 } };
  const mat = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthTest: false, depthWrite: false,
    vertexShader: `
      attribute vec3 aColor; attribute float aChar; attribute float aAlpha; attribute float aLead;
      uniform float uPx;
      varying vec3 vColor; varying float vChar; varying float vAlpha; varying float vLead;
      void main() {
        vColor = aColor; vChar = aChar; vAlpha = aAlpha; vLead = aLead;
        gl_PointSize = uPx * (1.0 + 0.3 * aLead);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D uAtlas;
      varying vec3 vColor; varying float vChar; varying float vAlpha; varying float vLead;
      void main() {
        vec2 pc = gl_PointCoord;
        vec2 uv = (vec2(mod(vChar, 16.0), floor(vChar / 16.0)) + pc) / vec2(16.0, 8.0);
        uv.y = 1.0 - uv.y;
        float g = texture2D(uAtlas, uv).a;
        float d = length(gl_PointCoord - 0.5);
        float glow = exp(-d * d * 14.0) * (0.10 + 0.22 * vLead);
        vec3 ink = mix(vColor, vec3(1.0), 0.6 * vLead) * g * (0.8 + 0.7 * vLead);
        float halo = .62 * exp(-d * d * 11.0);
        gl_FragColor = vec4(ink + vColor * glow, vAlpha * min(1., halo + g * 2.));
      }`
  });
  const layer = new THREE.Points(geo, mat);
  layer.frustumCulled = false;
  layer.visible = false;
  layer.renderOrder = 10;
  scene.add(layer); // added once at creation; afterwards only buffer contents and visibility change

  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), P = new THREE.Vector3();
  const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const bez = (s) => {
    const u = 1 - s;
    return P.set(0, 0, 0).addScaledVector(A, u * u).addScaledVector(C, 2 * u * s).addScaledVector(B, s * s);
  };

  function update(links, t, viewHeightPx) {
    const n = links ? Math.min(links.length, MAX) : 0;
    if (!n) { reset(); return; }
    const px = Math.min(38, Math.max(24, viewHeightPx / 29));
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5);
    uniforms.uPx.value = px;
    let k = 0;
    for (let i = 0; i < n; i++) {
      const L = links[i], seed = L.seed || 0;
      const cycle = TRAVEL + PAUSE + hash(seed) * 0.5;
      for (let d = 0; d < (L.oneWay ? 1 : DIRS); d++) {
        const tt = t + hash(seed + 7) * cycle + d * cycle * 0.5;
        const ci = Math.floor(tt / cycle), u = (tt - ci * cycle) / TRAVEL;
        if (u >= 1) continue; // pause between pulses
        A.copy((d?L.to:L.from).root.position); B.copy((d?L.from:L.to).root.position);

        const plane = camera.position.z * .5;
        // Project both endpoints onto a shared drawing plane. Avoid a burst of
        // nearly coincident letters when the worker is above the lead in depth.
        for (const p of [A, B]) {
          p.multiplyScalar(plane / (camera.position.z - p.z));
          p.z = plane;
        }
        const len = A.distanceTo(B);
        if (len < 0.035) continue;
        const dx = B.x - A.x, dy = B.y - A.y;
        const bend = .14 + .08 * hash(seed + 3);
        // Reversed endpoints flip the perpendicular, so return pulses arc on the other side.
        C.addVectors(A, B).multiplyScalar(0.5);
        C.x -= dy * bend; C.y += dx * bend; C.z += len * 0.04;
        const wpp = 2 * C.distanceTo(camera.position) * tanHalf / Math.max(viewHeightPx, 1);
        const gap = px * 0.63 * wpp / len;
        const env = Math.min(1, u * 6) * Math.min(1, (1 - u) * 5);
        const lead = S0 + (S1 - S0) * (u + .24 * u * (1 - u));
        for (let g = 0; g < G; g++) {
          const s = lead - g * gap;
          if (s < S0) break;
          bez(s);
          aPos.setXYZ(k, P.x, P.y, P.z);
          aCol.setXYZ(k, L.color.r, L.color.g, L.color.b);
          const j = Math.floor(hash(seed * 13.1 + ci * 7.3 + g * 1.7 + d * 31) * SYMS.length);
          aChr.array[k] = SYMS.charCodeAt(j) - 33;
          aAlp.array[k] = env * (1 - 0.105 * g);
          aLead.array[k] = g === 0 ? 1 : 0;
          k++;
        }
      }
    }
    geo.setDrawRange(0, k);
    if (k) for (const a of all) { a.updateRange.offset = 0; a.updateRange.count = k * a.itemSize; a.needsUpdate = true; }
    layer.visible = k > 0;
  }

  function reset() {
    geo.setDrawRange(0, 0);
    layer.visible = false;
  }

  return { layer, update, reset };
}
