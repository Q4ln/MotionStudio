// World-space angular targets. The camera consumes already integrated degrees.
// The canvas never interprets raw sensor values or synthesizes desktop input.
export const modes = {static:'静态定位',track:'移动跟踪',micro:'精细微调',circle:'圆形跟踪',turn:'转向练习',steady:'静止测试',free:'自由视角'};
export type Mode = keyof typeof modes;
export type Score = {hits:number;attempts:number;time:number;tracking:number;meanMs:number;error:number;peak:number;trace:number[][];finished:boolean};
export function emptyScore():Score{return {hits:0,attempts:0,time:0,tracking:0,meanMs:0,error:0,peak:0,trace:[],finished:false}}
type Room=ReturnType<typeof import('./practice-room').room>;
export function trackingMode(mode:Mode){return mode==='track'||mode==='circle'||mode==='steady'}
export type View = {token:number;degrees:number[];presses:number;confirmations:number[][];layers?:string[];error?:string};
const rad = Math.PI/180;
const positions = [[0,0],[-16,6],[12,-8],[21,5],[-10,-10],[4,8],[-21,-3],[14,3]];

export function createRange(canvas:HTMLCanvasElement,report:(score:Score)=>void,room:Room) {
  const ctx=canvas.getContext('2d')!;
  let yaw=0,pitch=0,mode:Mode='static',fov=90,zoom=1;
  let last:View|undefined, frame=0, stamp=0, lastReport=0;
  let elapsed=0,attempts=0,hits=0,tracked=0, flash=0,success=false;
  let reticle=1, limit=0,finished=false;
  let totalError=0,peak=0,hitTime=0,previousHit=0;
  let trace:number[][]=[];
  function score():Score {
    return {hits,attempts,time:elapsed,tracking:elapsed?tracked/elapsed:0,
      meanMs:hits?1000*hitTime/hits:0,error:elapsed?totalError/elapsed:0,peak,trace:trace.slice(),finished};
  }
  function reset(next:Mode,duration=0) {
    limit=duration;finished=false;totalError=peak=hitTime=previousHit=0;trace=[];
    mode=next;
    yaw=pitch=elapsed=attempts=hits=tracked=flash=stamp=0;
    report(score());
  }
  function turn(x:number,y:number) {
    if(finished)return;
    yaw=(yaw+x)%360;
    pitch=Math.max(-80,Math.min(80,pitch-y));
  }
  function target() {
    if(mode==='circle')return [10*Math.cos(elapsed*1.5),10*Math.sin(elapsed*1.5),2];
    if(mode==='steady')return [0,0,.6];
    if(mode==='turn')return [[90,-90,0,180,90,0,-90,180][hits%8],0,5];
    if(mode==='track') return [18*Math.sin(elapsed*1.25),7*Math.sin(elapsed*2.1),2.6];
    const [x,y]=positions[(hits+(limit?1:0))%positions.length];
    return mode==='micro'?[x*.23,y*.23,.8]:[x,y,2.2];
  }
  function within() {
    const [x,y,r]=target();
    return Math.sin(pitch*rad)*Math.sin(y*rad)+Math.cos(pitch*rad)*Math.cos(y*rad)*Math.cos((x-yaw)*rad)>=Math.cos(r*rad);
  }
  function press() {
    if(finished||mode==='steady'||mode==='free'||document.hidden) return;
    attempts++;
    success=within();
    if(success){hits++;hitTime+=elapsed-previousHit;previousHit=elapsed}
    flash=.17;
  }
  function input(view?:View) {
    if(!view) {last=undefined;return}
    const previous=last?.token===view.token?last:undefined;
    let from=previous?.degrees??[0,0];
    const count=view.presses-(previous?.presses??0);
    if(count>0) for(const angle of view.confirmations.slice(-count)){
      turn(angle[0]-from[0],angle[1]-from[1]);
      press();
      from=angle;
    }
    turn(view.degrees[0]-from[0],view.degrees[1]-from[1]);
    last=view;
  }
  function draw(now:number) {
    const gap=stamp&&!document.hidden?Math.min(.25,(now-stamp)/1000):0;
    stamp=now;
    const dt=limit?Math.min(gap,Math.max(0,limit-elapsed)):gap;
    elapsed+=dt;
    if(within())tracked+=dt;
    if(!finished){
      const [tx,ty]=target();
      const dx=Math.atan2(Math.sin((yaw-tx)*rad),Math.cos((yaw-tx)*rad))/rad;
      const err=Math.hypot(dx,pitch-ty);
      totalError+=err*dt;peak=Math.max(peak,err);
      if(elapsed>=trace.length*.1 && trace.length<600)trace.push([elapsed,yaw,pitch,tx,ty].map(n=>+n.toFixed(2)));
      if(limit&&elapsed>=limit)finished=true;
    }
    flash=Math.max(0,flash-dt);
    if(now-lastReport>100) {
      report(score());
      lastReport=now;
    }
    const w=canvas.clientWidth,h=canvas.clientHeight,scale=Math.min(devicePixelRatio,2);
    if(canvas.width!==Math.round(w*scale)||canvas.height!==Math.round(h*scale)){
      canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
    }
    ctx.setTransform(scale,0,0,scale,0,0);
    zoom=w/2/Math.tan(fov*rad/2);
    const cp=Math.cos(pitch*rad),sp=Math.sin(pitch*rad);
    // Locate off-screen targets for the HUD.
    function project(az:number,height:number) {
      const a=(az-yaw)*rad, forward=Math.cos(a);
      const z=forward*cp+height*sp;
      if(z<.1) return;
      return [w/2+zoom*Math.sin(a)/z,h/2-zoom*(height*cp-forward*sp)/z,z];
    }
    ctx.lineWidth=1;
    ctx.textAlign='center';ctx.font='bold 12px monospace';
    room.render(w,h,fov,yaw,pitch,mode==='free'?null:target(),within());
    ctx.clearRect(0,0,w,h);
    function dot(x:number,y:number,r:number,c:string) {
      ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=c;ctx.fill();
    }
    if(mode!=='free'){
      const [x,y]=target();
      const p=project(x,Math.tan(y*rad));
      if(!p||p[0]<=0||p[0]>=w||p[1]<=0||p[1]>=h){
        const dx=Math.atan2(Math.sin((x-yaw)*rad),Math.cos((x-yaw)*rad))/rad;
        ctx.save();ctx.translate(w/2,h/2);ctx.rotate(Math.atan2(pitch-y,dx));
        ctx.fillStyle='#ff975c';ctx.fillText('▶',48,4);ctx.restore();
      }
    }
    ctx.save();ctx.translate(w/2,h/2);ctx.scale(reticle,reticle);ctx.translate(-w/2,-h/2);
    ctx.fillStyle=flash?(success?'#52f5c9':'#ff7469'):'#fff';
    for(const d of [-12,5]){ctx.fillRect(w/2+d,h/2-1,7,2);ctx.fillRect(w/2-1,h/2+d,2,7)}
    dot(w/2,h/2,1.5,'white');
    ctx.restore();
    ctx.fillStyle='#b6d4e5';ctx.fillText(yaw.toFixed(1)+'°   /   '+pitch.toFixed(1)+'°',w/2,h-17);
    frame=requestAnimationFrame(draw);
  }
  frame=requestAnimationFrame(draw);
  return {reset,input,press,score,setReticle(v:number){reticle=v},center(){yaw=pitch=0},setFov(v:number){fov=v},
    drag(x:number,y:number){turn(Math.atan(x/zoom)/rad,Math.atan(y/zoom)/rad)},
    dispose(){cancelAnimationFrame(frame);room.dispose()}};
}
