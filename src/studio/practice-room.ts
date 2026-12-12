import * as T from 'three';

// Keep the range's angular camera and the world in sync. The renderer owns
// no input state. The overlay draws only the reticle and HUD.
export function room(canvas:HTMLCanvasElement) {
  const context=canvas.getContext('webgl2',{antialias:true,alpha:false});
  if(!context)throw Error('WebGL 2 unavailable');
  const renderer=new T.WebGLRenderer({canvas,context,antialias:true});
  renderer.setPixelRatio(Math.min(1.5,devicePixelRatio));
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(60,1,.05,90);
  const rad=Math.PI/180;
  scene.background=new T.Color(0x102236);
  scene.fog=new T.Fog(0x152c44,9,32);
  scene.add(new T.HemisphereLight(0xd9faff,0x49628a,1.8));
  const key=new T.DirectionalLight(0xffecd8,2.1);
  key.position.set(-6,7,3);scene.add(key);
  const cube=new T.BoxGeometry();
  const paint=(color:number)=>new T.MeshStandardMaterial({color,roughness:.65,metalness:.15});
  const slate=paint(0x234361),panel=paint(0x395574),floor=paint(0x203c55);
  const stripe=new T.MeshBasicMaterial({color:0x6dd7dc});
  const white=new T.MeshBasicMaterial({color:0xd4f5ff});
  function box(parent:T.Object3D,mat:T.Material,x:number,y:number,z:number,w:number,h:number,d:number){
    const mesh=new T.Mesh(cube,mat);
    mesh.scale.set(w,h,d);mesh.position.set(x,y,z);parent.add(mesh);
  }
  box(scene,floor,0,-4.6,0,48,.2,48);
  box(scene,slate,0,8,0,48,.3,48);
  const grid=new T.GridHelper(46,46,0x8fe7ed,0x406889);
  grid.position.y=-4.48;scene.add(grid);
  for(let i=0;i<24;i++){
    const section=new T.Group();
    section.rotation.y=-i*15*rad;scene.add(section);
    box(section,i%2?panel:slate,0,1,-19,5.1,14,.35);
    box(section,slate,2.45,1,-18.5,.25,14,1);
    box(section,stripe,2.45,.6,-17.98,.055,6,.03);
    box(section,stripe,0,-3.9,-18.7,4.6,.12,.1);
    box(section,white,0,5.5,-18.74,3.6,.12,.15);
    box(section,panel,0,7.55,-12,1.4,.48,12);
    box(section,white,0,7.28,-12,.35,.06,11);
    if(i%2===0)box(section,slate,0,-4,-14,3,.96,1.5);
  }
  const target=new T.Mesh(new T.SphereGeometry(1,36,24),
    new T.MeshStandardMaterial({color:0xff742c,emissive:0xff5c13,emissiveIntensity:.47,roughness:.25}));
  scene.add(target);
  const halo=new T.Mesh(new T.RingGeometry(1.13,1.22,56),white);
  target.add(halo);
  let oldWidth=0,oldHeight=0,oldFov=0;
  return {
    render(w:number,h:number,fov:number,yaw:number,pitch:number,goal:number[]|null,inside:boolean){
      if(!w||!h)return;
      if(w!==oldWidth||h!==oldHeight||fov!==oldFov){
        oldWidth=w;oldHeight=h;oldFov=fov;
        renderer.setSize(w,h,false);camera.aspect=w/h;
        camera.fov=2*Math.atan(Math.tan(fov*rad/2)/camera.aspect)/rad;
        camera.updateProjectionMatrix();
      }
      camera.rotation.set(pitch*rad,-yaw*rad,0,'YXZ');
      target.visible=!!goal;
      if(goal){
        const [x,y,size]=goal;
        const d=9+2*Math.sin(x*rad*3);
        target.position.setFromSphericalCoords(d,(90-y)*rad,(180-x)*rad);
        target.scale.setScalar(d*Math.sin(size*rad));
        target.lookAt(camera.position);
        target.material.color.setHex(inside?0x4affbe:0xff742c);
        target.material.emissive.setHex(inside?0x00ca99:0xff5c13);
      }
      renderer.render(scene,camera);
    },
    dispose(){
      const resources=new Set<T.BufferGeometry|T.Material>();
      scene.traverse(obj=>{
        if(obj instanceof T.Mesh||obj instanceof T.LineSegments){
          resources.add(obj.geometry);
          for(const m of [obj.material].flat())resources.add(m);
        }
      });
      resources.forEach(r=>r.dispose());renderer.dispose();
    }
  };
}
