import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import type {Gyro} from '../types';
import s from './Lab.module.css';

type Path={path:number[][];integrated:number;sensitivity:number};
type Replay={samples:number;paths:[Path,Path];error?:string};
export function PracticeReplay({token,reference,active,onActive}:{
  token:number;reference:Gyro;active:boolean;onActive:(state:boolean)=>void;
}){
  const [result,setResult]=useState<Replay>();
  const [error,fail]=useState('');
  const [cursor,seek]=useState(100);
  const current=useRef(token);
  useEffect(()=>{current.current=token;return ()=>{current.current=0}},[token]);
  async function record(){
    fail('');setResult(undefined);onActive(true);
    try {
      await invoke('record_practice',{token,gyro:reference});
      for(let i=0;i<45;i++){
        await new Promise(resolve=>setTimeout(resolve,200));
        if(token!==current.current)throw Error('Recording interrupted');
        const data=await invoke<Replay|null>('practice_result',{token});
        if(!data)continue;
        if(data.error)throw Error(data.error);
        seek(100);setResult(data);return;
      }
      throw Error('Practice recording timed out');
    }catch(e){fail(String(e))}
    finally{onActive(false)}
  }
  const paths=result?.paths??[];
  const bound=Math.max(0.1,...paths.flatMap(p=>p.path.flatMap(([,x,y])=>[Math.abs(x),Math.abs(y)])));
  return <section className={s.panel}>
    <div className={s.row}>
      <h3>体感录制回放</h3>
      <button className="secondary-btn" disabled={active||!token} onClick={()=>void record()}>
        {active?'正在录制，请转动手柄…':'录制 4 秒并对比'}</button>
    </div>
    <p>选择「仅体感」输入、「鼠标」输出和 B 草稿，用同一段输入重放 A 和 B。仅在内存中处理，原始样本不会保存到磁盘。</p>
    {error&&<p role="alert">{error}</p>}
    {result&&<div className={s.trace}>
      <strong>原始体感样本　{result.samples}</strong>
      <svg viewBox="0 0 360 180" role="img" aria-label="体感轨迹对比">
        <path stroke="#456077" d="M0 90H360 M180 0V180"/>
        {result.paths.map(({path},i)=>{
          const points=path.slice(0,1+Math.floor(cursor*(path.length-1)/100)).map(([,x,y])=>[180+x*84/bound,90+y*84/bound]);
          const last=points[points.length-1];
          const color=i?'#58ead5':'#ff9b5a';
          return <g key={i}><polyline fill="none" stroke={color} strokeWidth="1.6" points={points.join(' ')}/>
            <circle cx={last[0]} cy={last[1]} r="2.8" fill={color}/></g>;
        })}
      </svg>
      <input type="range" min={0} max={100} value={cursor} aria-label="回放进度" onChange={e=>seek(+e.target.value)}/>
      {result.paths.map(({path,integrated,sensitivity},i)=>{
        const [time,x,y]=path[Math.floor(cursor*(path.length-1)/100)];
        return <span key={i}>{i?'B · 青色':'A · 橙色'}　{sensitivity.toFixed(2)}×　{integrated}　{Math.round(time)} ms　({x.toFixed(2)}°, {y.toFixed(2)}°)</span>;
      })}
    </div>}
  </section>;
}
