import {useEffect,useState} from 'react';
import {t} from '../i18n';
import {readPersonal,savePersonal} from '../personal-store';
import {modes,trackingMode,type Score,type Mode} from './range';
import s from './Lab.module.css';

export type Result=Score&{stickSpeed?:number;stickDps?:number;thumbOnly?:boolean;date:number;mode:Mode;variant:string;profile:string;source:string;fov:number;sensitivity:number;ratio:number;input:string};
export function accuracy(r:Score){return r.attempts?r.hits/r.attempts:0}
export function rankTrials(results:Result[]){
  // Only compare identical, fixed-duration static sequences. Penalize misses
  // and ignore rounds with too little evidence to make a recommendation.
  return results.filter(r=>r.attempts>=4&&r.hits>0)
    .sort((a,b)=>b.hits*accuracy(b)-a.hits*accuracy(a)||a.meanMs-b.meanMs);
}
export async function saveResult(result:Result){
  const file=await readPersonal<Result[]>('reports');
  await savePersonal('reports',[result,...file?.data??[]].slice(0,60),file?.revision??null);
}

function Trace({result:r}:{result:Result}){
  const max=Math.max(1,...r.trace.flatMap(p=>p.slice(1).map(Math.abs)));
  function path(i:number){return r.trace.map(p=>[180+p[i]*86/max,90-p[i+1]*86/max].join(',')).join(' ')}
  return <div className={s.trace}>
    <svg viewBox="0 0 360 180" role="img" aria-label={t('视角轨迹')}>
      <path stroke="#456077" d="M0 90H360 M180 0V180"/>
      <polyline fill="none" stroke="#ff9b5a" strokeWidth="1.4" points={path(3)}/>
      <polyline fill="none" stroke="#57e2c6" strokeWidth="1.4" points={path(1)}/>
    </svg>
    <small>青色为视角，橙色为目标。纵轴范围 ±{max.toFixed(1)}°</small>
  </div>
}

export function PracticeReport({recent,profile}:{recent:Result[];profile:string}){
  const [past,setPast]=useState<Result[]>([]);
  const [history,setHistory]=useState(false);
  const [selected,select]=useState<number>();
  const [error,fail]=useState('');
  useEffect(()=>{
    if(!history)return;
    let active=true;
    void readPersonal<Result[]>('reports').then(f=>{if(active)setPast(f?.data??[])}).catch(e=>fail(String(e)));
    return ()=>{active=false};
  },[history,recent]);
  const list=history?past.filter(p=>p.profile===profile):recent;
  const result=list.find(r=>r.date===selected)??list[0];
  return <section className={s.panel}>
    <div className={s.row}><h3>训练报告</h3>
      <button className="secondary-btn" aria-pressed={!history} onClick={()=>setHistory(false)}>本次对比</button>
      <button className="secondary-btn" aria-pressed={history} onClick={()=>setHistory(true)}>历史记录</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {!list.length?<p>完成定时训练后可对比表现。历史记录保留最近 60 轮。</p>:<>
      <div className={s.table}><table><thead><tr>
        <th>训练轮次</th><th>模式</th><th>输入 → 输出</th><th>摇杆速度</th><th>体感灵敏度</th><th>纵向比例</th><th>命中</th><th>命中率</th>
        <th>平均定位</th><th>跟踪占比</th><th>平均偏差</th><th>最大偏差</th>
      </tr></thead><tbody>
        {list.map(r=><tr key={r.date}>
          <td><button className="secondary-btn" aria-pressed={r===result} onClick={()=>select(r.date)}>
            {r.variant} · {new Date(r.date).toLocaleString()}</button></td>
          <td>{t(modes[r.mode])} · {r.fov}° · {Math.round(r.time)} s</td>
          <td>{t(r.input)} → {t(r.source)}</td>
          <td>{r.stickSpeed!==undefined?<>{r.stickSpeed} 点/秒</>:r.stickDps!==undefined?r.stickDps+' °/s':'—'}</td>
          <td>{r.thumbOnly?'—':r.sensitivity.toFixed(2)+'×'}</td><td>{r.thumbOnly?'—':r.ratio.toFixed(2)+'×'}</td>
          <td>{r.hits}/{r.attempts}</td><td>{r.attempts?Math.round(accuracy(r)*100)+'%':'—'}</td>
          <td>{!trackingMode(r.mode)&&r.hits?Math.round(r.meanMs)+' ms':'—'}</td>
          <td>{Math.round(r.tracking*100)}%</td><td>{r.error.toFixed(2)}°</td><td>{r.peak.toFixed(2)}°</td>
        </tr>)}
      </tbody></table></div>
      {result&&<Trace result={result}/>}
    </>}
  </section>
}
