  const cells=JSON.parse($('spike-cell-data').textContent);
  const source=($('liquid-src').textContent).replace(/\s+/g,' ');
  const charset=Array.from({length:94},(_,i)=>String.fromCharCode(i+33));
  const vectorNames=['position','aAxis','aEdgeA','aEdgeB','aWeights'];
  const makeValues=()=>Object.fromEntries([...vectorNames,'aCell','aChar','aSeed','aColumn','aTip'].map(name=>[name,[]]));
  const depthValues=makeValues(),glyphValues=makeValues(),indices=[],sectors=[];
  const axes=cells.axes.map(p=>new THREE.Vector3(...p));
  let seed=41,cursor=0,vertexCount=0;
  const random=()=>{seed=(seed*16807)%2147483647;return(seed-1)/2147483646;};
  function addPoint(values,sector,weights,q,ch,column,tip=0) {
    values.position.push(...q.toArray());values.aAxis.push(...sector.axis.toArray());
    values.aEdgeA.push(...sector.a.toArray());values.aEdgeB.push(...sector.b.toArray());
    values.aWeights.push(...weights.toArray());values.aCell.push(sector.cell);
    values.aChar.push(Math.max(0,charset.indexOf(ch)));values.aSeed.push(random());
    values.aColumn.push(column);values.aTip.push(tip);
  }
  const steps=7;
  cells.regions.forEach((region,cell)=>{
    const axis=axes[cell],cellSectors=[];
    for(let edge=0;edge<region.length;edge++) {
      let a=new THREE.Vector3(...cells.vertices[region[edge]]);
      let b=new THREE.Vector3(...cells.vertices[region[(edge+1)%region.length]]);
      if(a.clone().sub(axis).cross(b.clone().sub(axis)).dot(axis)<0)[a,b]=[b,a];
      const inverse=new THREE.Matrix3().set(axis.x,a.x,b.x,axis.y,a.y,b.y,axis.z,a.z,b.z).invert();
      const sector={axis,a,b,cell,inverse};cellSectors.push(sector);
      const grid=new Map();
      for(let i=0;i<=steps;i++)for(let j=0;j<=steps-i;j++) {
        const weights=new THREE.Vector3(1-(i+j)/steps,i/steps,j/steps);
        const q=axis.clone().multiplyScalar(weights.x).addScaledVector(a,weights.y).addScaledVector(b,weights.z).normalize();
        addPoint(depthValues,sector,weights,q,'.',0);
        grid.set(i+','+j,vertexCount++);
      }
      for(let i=0;i<steps;i++)for(let j=0;j<steps-i;j++) {
        indices.push(grid.get(i+','+j),grid.get((i+1)+','+j),grid.get(i+','+(j+1)));
        if(i+j<steps-1)indices.push(grid.get((i+1)+','+j),grid.get((i+1)+','+(j+1)),grid.get(i+','+(j+1)));
      }
    }
    sectors.push(cellSectors);
  });
  // Preserve the original code rows, mapping them to the continuous surface.
  seed=41;
  const weights=new THREE.Vector3();
  for(let row=1;row<134;row++) {
    const latitude=Math.PI*row/134;
    const count=Math.max(8,Math.round(245*Math.sin(latitude)));
    for(let column=0;column<count;column++) {
      const longitude=2*Math.PI*(column+(row%2)*.5)/count;
      const ch=source[cursor++%source.length];
      if(ch===' ')continue;
      const q=new THREE.Vector3(Math.sin(latitude)*Math.cos(longitude),Math.cos(latitude),Math.sin(latitude)*Math.sin(longitude));
      let cell=0,best=-Infinity;
      for(let i=0;i<axes.length;i++) {
        const dot=q.dot(axes[i]);
        if(dot>best){best=dot;cell=i;}
      }
      const sector=sectors[cell].find(s=>{
        weights.copy(q).applyMatrix3(s.inverse);
        return Math.min(weights.x,weights.y,weights.z)>=-1e-6;
      });
      if(!sector)throw new Error('Code character could not be mapped to the liquid surface');
      weights.divideScalar(weights.x+weights.y+weights.z);
      addPoint(glyphValues,sector,weights,q,ch,Math.abs(Math.sin(column*12.9898)*43758.5453)%1);
    }
  }
  sectors.forEach(([sector])=>addPoint(glyphValues,sector,new THREE.Vector3(1,0,0),sector.axis,'.',random(),1));
  function makeGeometry(values) {
    const result=new THREE.BufferGeometry();
    for(const [name,data] of Object.entries(values))result.setAttribute(name,new THREE.Float32BufferAttribute(data,vectorNames.includes(name)?3:1));
    return result;
  }
  const geometry=makeGeometry(glyphValues),depthGeometry=makeGeometry(depthValues);
  depthGeometry.setIndex(indices);
  const mask=new THREE.Mesh(depthGeometry,new THREE.ShaderMaterial({
    uniforms,vertexShader:SHAPE+`void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(morphPoint(aWeights)*.975,1.);}`,
    fragmentShader:'void main(){gl_FragColor=vec4(0.);}',colorWrite:false,depthWrite:true,side:THREE.DoubleSide,
  }));
  mask.renderOrder=-1;mask.frustumCulled=false;rig.add(mask);
  const opts={uniforms,vertexShader:VERT,fragmentShader:FRAG,transparent:true,depthWrite:false,depthTest:false,blending:THREE.AdditiveBlending};
  const glyphs=new THREE.Points(geometry,new THREE.ShaderMaterial(opts));
  const glow=new THREE.Points(geometry,new THREE.ShaderMaterial({...opts,defines:{GLOW:1}}));
  glyphs.renderOrder=2;glow.renderOrder=1;
  glyphs.frustumCulled=glow.frustumCulled=false;rig.add(glow,glyphs);
