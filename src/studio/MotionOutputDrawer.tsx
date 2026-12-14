import {createContext,useContext,useEffect,useState} from 'react';
import type {Status} from '../types';
import {mouseTrajectory,signedCount} from '../mouse-trajectory';
import {useOutputWatch} from './OutputMonitor';
import {reduceMotion} from './useStudioMotion';
import s from './MotionOutputDrawer.module.css';

// Keep live snapshots out of the memoized settings editor.
export const MotionOutputContext=createContext<Status|null|undefined>(undefined);

function Axis({label,value,scale,unit}:{label:string;value:number|null;scale:number;unit:string}){
  const fraction=(value??0)*50/scale;
  return <div className={s.axis}>
    <span>{label}</span>
    <span className={s.track}><i style={{left:50+Math.min(fraction,0)+'%',width:Math.abs(fraction)+'%'}}/></span>
    <strong>{value==null?'—':signedCount(Math.round(value))+unit}</strong>
  </div>;
}

function Readout({enabled,stick,onDetails}:{enabled:boolean;stick:boolean;onDetails:()=>void}){
  const status=useContext(MotionOutputContext);
  useOutputWatch(enabled,status?.revision);
  const preview=enabled&&!status?.binding_capture&&!status?.ui_navigation?status?.output_preview:null;
  const pad=preview?.pad;
  const points=preview?.mouse??[];
  const mouse=mouseTrajectory(points,200,120,10);
  const valid=stick?!!pad:points.length>1;
  const percent=(n:number)=>100*n/(n<0?32768:32767);
  const x=stick?percent(pad?.right_x??0):mouse.delta[0];
  const y=stick?percent(pad?.right_y??0):mouse.delta[1];
  const scale=stick?100:Math.max(100,Math.abs(x),Math.abs(y));
  const [cx,cy]=stick?[100+x*.9,60-y*.5]:mouse.end;
  const unit=stick?'%':'';
  return <div className={s.content}>
    <svg className={s.plot} viewBox="0 0 200 120" aria-hidden="true">
      <path d="M100 0v120M0 60h200" stroke="var(--border-1)"/>
      {!stick&&valid&&<polyline points={mouse.path} fill="none" stroke="currentColor" strokeWidth="1.5"/>}
      {valid&&<circle cx={cx} cy={cy} r="6" fill="currentColor" stroke="var(--bg-2)" strokeWidth="2"/>}
    </svg>
    <div className={s.metrics}>
      <div className={s.heading}>
        <strong>{stick?'虚拟手柄右摇杆':'相对位移（计数）'}</strong>
        <span data-live={!!preview}>{!enabled?'体感已关闭':!preview?'输出已暂停':status?.emitting?'实际输出':'模拟输出'}</span>
        <button type="button" className="ghost-btn" onClick={onDetails}>查看设备输入</button>
      </div>
      <Axis label="X · 水平" value={valid?x:null} scale={scale} unit={unit}/>
      <Axis label="Y · 垂直" value={valid?y:null} scale={scale} unit={unit}/>
      <small>显示处理后送出的信号，不代表游戏实际视角。观察模式只模拟输出；新参数需应用后才会影响这里。</small>
    </div>
  </div>;
}

export function MotionOutputDrawer({id,open,...props}:{
  id:string;open:boolean;enabled:boolean;stick:boolean;onDetails:()=>void
}){
  const [retained,retain]=useState(open);
  useEffect(()=>{
    if(open||reduceMotion()){retain(open);return;}
    const timer=setTimeout(()=>retain(false),280);
    return ()=>clearTimeout(timer);
  },[open]);
  return <div id={id} className={s.drawer} aria-hidden={!open}>
    <div ref={el=>{if(el)el.inert=!open;}}>{(retained||open)&&<Readout {...props}/>}</div>
  </div>;
}
