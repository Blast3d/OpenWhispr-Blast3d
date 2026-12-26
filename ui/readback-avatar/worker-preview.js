// Keep the sample out of the activity list and the main camera's fit calculation.
function createWorkerPreview(THREE,canvas,createBody,prepare) {
  const halfFov=Math.tan(16*Math.PI/180);
  let view,body,scene,camera,depth,frame,observer,intersection;
  let width=0,height=0,onScreen=true,dirty=true,disabled=false;
  function initialize() {
    view=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true});
    if(!view.capabilities.isWebGL2&&!view.getContext().getExtension('WEBGL_depth_texture'))
      throw new Error('Depth textures unavailable');
    view.setClearColor(0,0);
    scene=new THREE.Scene();
    scene.autoUpdate=false;
    camera=new THREE.PerspectiveCamera(32,1,1,20);
    camera.position.z=9;
    body=createBody();
    frame=new THREE.Group().add(body.root);
    scene.add(frame);
    // The live body can have either pass active when it's cloned. Set both
    // layers explicitly so the sample never inherits a hidden depth mask.
    body.root.traverse(node=>node.layers.set(0));
    for(const part of [body.glyphs,body.glow,body.skin,body.mask]) {
      part.visible=true;
      part.layers.set(part===body.mask?1:2);
    }
    depth=new THREE.WebGLRenderTarget(1,1);
    depth.depthTexture=new THREE.DepthTexture(1,1);
    observer=new ResizeObserver(()=>{dirty=true;});
    observer.observe(canvas);
    intersection=new IntersectionObserver(([entry])=>{onScreen=entry.isIntersecting;});
    intersection.observe(canvas);
  }
  function draw(dt) {
    const ratio=Math.min(2,window.devicePixelRatio||1);
    if(dirty||ratio!==view.getPixelRatio()) {
      width=canvas.clientWidth;height=canvas.clientHeight;
      if(!width||!height)return;
      dirty=false;
      view.setPixelRatio(ratio);
      view.setSize(width,height,false);
      const buffer=view.getDrawingBufferSize(new THREE.Vector2());
      depth.setSize(buffer.x,buffer.y);
      camera.aspect=width/height;camera.updateProjectionMatrix();
      // Fit the largest allowed body and its lateral drift on narrow rails.
      const tan=halfFov*camera.aspect;
      frame.scale.setScalar(Math.min(1,camera.position.z*tan/Math.hypot(1,tan)/3.2));
    }
    prepare(body,dt);
    scene.updateMatrixWorld();
    const u=body.uniforms;
    u.uViewH.value=height;u.uPixelRatio.value=ratio;
    u.uCameraScale.value=1;u.uModelScale.value=body.root.matrixWorld.getMaxScaleOnAxis();
    u.uBodyLimit.value=Math.min(2.3,2.1/body.root.scale.x);
    u.uDepth.value=null;
    camera.layers.set(1);view.setRenderTarget(depth);view.render(scene,camera);
    u.uDepth.value=depth.depthTexture;
    camera.layers.set(2);view.setRenderTarget(null);view.render(scene,camera);
  }
  function update(visible,dt) {
    if(!visible||disabled||!onScreen)return;
    try {
      if(!view)initialize();
      draw(dt);
    } catch(error) {
      // A preview failure must leave the live scene and its shared assets intact.
      disabled=true;
      observer?.disconnect();intersection?.disconnect();
      depth?.dispose();view?.dispose();
      canvas.parentElement.textContent='Worker preview unavailable';
      console.warn('Worker preview disabled',error);
    }
  }
  return {update};
}
