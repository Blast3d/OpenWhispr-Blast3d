// Integrate contacts on the camera-facing plane through the lead. The foreground
// helpers are rendered at different depths, so use their projected silhouettes.
function stepCellContacts(main,helpers,speaker,distance,dt,moving,view) {
  const bodies=[];
  for(const cell of [main,...helpers]) {
    const anchor=cell===main;
    if(!moving||(!anchor&&!cell.root.visible)) {
      cell.contact=null;
      continue;
    }
    const p=cell.root.position,zoom=distance/(distance-p.z);
    const s=cell.contact??={x:0,y:0,vx:0,vy:0,jiggle:0,rate:0};
    s.baseX=p.x*zoom;s.baseY=p.y*zoom;s.zoom=zoom;
    s.radius=anchor?1.27:1.27*cell.root.scale.x*zoom;
    s.cell=cell;s.fixed=anchor||cell===speaker;
    s.transit=!anchor&&cell.state.progress<1;
    bodies.push(s);
  }
  if(!bodies.length)return;
  // Cap catch-up after a hidden tab, then use short semi-implicit spring steps.
  const elapsed=Math.min(.08,dt),steps=Math.max(1,Math.ceil(elapsed*120)),h=elapsed/steps;
  for(let step=0;step<steps;step++) {
    for(const a of bodies){a.fx=0;a.fy=0;a.squeeze=0;}
    for(let i=1;i<bodies.length;i++)for(let j=0;j<i;j++) {
      const a=bodies[i],b=bodies[j];
      if(a.transit||b.transit)continue;
      const dx=a.baseX+a.x-b.baseX-b.x,dy=a.baseY+a.y-b.baseY-b.y;
      const radii=a.radius+b.radius,sq=dx*dx+dy*dy;
      if(sq>=radii*radii)continue;
      // Taper the normal near a projected crossing. A unit normal would flip
      // the whole restoring force within a frame as one center passes the other.
      const d=Math.sqrt(sq),small=Math.max(.01,Math.min(a.radius,b.radius));
      const normal=Math.sqrt(sq+(.36*small)**2),nx=dx/normal,ny=dy/normal;
      const speed=(a.vx-b.vx)*nx+(a.vy-b.vy)*ny;
      const pressure=Math.tanh((radii-d)/small);
      const force=pressure*Math.max(0,Math.min(18,14-3*speed));
      a.fx+=nx*force;a.fy+=ny*force;
      b.fx-=nx*force;b.fy-=ny*force;
      // Signed compression squashes along the stronger axis and bulges across it.
      const stress=pressure*(nx*nx-ny*ny);
      a.squeeze+=stress;b.squeeze+=stress;
    }
    for(const a of bodies) {
      if(!a.fixed) {
        a.vx+=(a.fx-34*a.x-7*a.vx)*h;a.x+=a.vx*h;
        a.vy+=(a.fy-34*a.y-7*a.vy)*h;a.y+=a.vy*h;
      } else {a.vx=0;a.vy=0;}
      const target=(a.cell===main ? .035 : .15)*Math.tanh(a.squeeze);
      a.rate+=(132*(target-a.jiggle)-9*a.rate)*h;
      a.jiggle+=a.rate*h;
    }
  }
  // Leave space for the worker at the edge of the window or activity panel.
  const soften=(x,room)=>room>0?room*Math.tanh(x/room):0;
  for(const a of bodies) {
    const {position,scale}=a.cell.root;
    const margin=a.radius*.65;
    const t=a.transit?Math.max(0,(a.cell.state.progress-.65)/.35):1;
    const fade=t*t*(3-2*t);
    a.shiftX=fade*(view?soften(a.x,(a.x>0?view.right-a.baseX:a.baseX-view.left)-margin):a.x);
    a.shiftY=fade*(view?soften(a.y,view.top-Math.sign(a.y)*a.baseY-margin):a.y);
    position.x+=a.shiftX/a.zoom;position.y+=a.shiftY/a.zoom;
    const stretch=Math.exp(a.jiggle*fade);
    scale.x/=stretch;scale.y*=stretch;
  }
}
