import {useEffect,useState} from 'react';
import {t} from '../i18n';
import type {Status} from '../types';
import {history,sample,concerns,type Point,type Metric} from './performance';
import css from './PerformancePanel.module.css';

const metrics:[Metric,string,string][]=[
  ['input','输入事件','/s'],['poll','SDL 轮询','Hz'],
  ['processing','处理耗时 P99','μs'],['queue','事件等待 P99','μs'],
  ['gyro','体感事件','Hz'],['interval','体感采样间隔','μs'],['jitter','采样间隔抖动','μs'],['output','输出报告','/s'],
];


export function usePerformance(status:Status|undefined, restart:number|undefined, policyError?:string|null){
  const latest=status?.device ? sample(status) : null;
  const session=JSON.stringify([restart,status?.device?.path,status?.revision,status?.reconnects]);
  const [record,setRecord]=useState<{session:string;points:Point[]}>({session,points:[]});
  useEffect(()=>{
    setRecord(prev=>{
      const old=prev.session===session?prev.points:[];
      const points=latest?history(old,latest):[];
      return prev.session===session && (points===old || (!old.length&&!points.length))?prev:{session,points};
    });
  },[session,latest?.time]);
  const issues=status?concerns(status):[];
  if(policyError)issues.unshift(policyError);
  return {latest,points:latest&&record.session===session?record.points:[],issues,
    gyro:!!status?.device?.gyro,output:!!status?.emitting};
}

type Data=ReturnType<typeof usePerformance>;
function Health({data,brief=false}:{data:Data;brief?:boolean}){
  const alert=data.issues.length>0;
  return <span className={css.health} data-state={alert?'alert':data.latest?'ok':'waiting'}>
    {alert?'需要检查':!data.latest?'等待监测':brief?'未见异常':'未发现运行异常'}
  </span>;
}

export function PerformanceSummary({data,inspect}:{data:Data;inspect:(key?:Metric)=>void}){
  const {latest,gyro}=data;
  const time=(value?:number)=>value==null?'—':Number((value/1000).toFixed(3))+' ms';
  return <div className={css.summary}>
    {gyro?<><button type="button" onClick={()=>inspect('gyro')}>体感采样<strong>{latest?.gyro==null?'—':Math.round(latest.gyro)+' Hz'}</strong></button>
      <button type="button" onClick={()=>inspect('jitter')}>采样抖动<strong>{time(latest?.jitter)}</strong></button></>
      :<button type="button" onClick={()=>inspect('input')}>输入事件<strong>{latest?.input==null?'—':Math.round(latest.input)+' /s'}</strong></button>}
    <button type="button" onClick={()=>inspect('processing')}>处理耗时 P99<strong>{time(latest?.processing)}</strong></button>
    <button type="button" onClick={()=>inspect()}>运行状态<Health data={data} brief/></button>
  </div>;
}

export function PerformancePanel({data,selected,select}:{data:Data;selected:Metric;select:(id:Metric)=>void}){
  const {latest,points,gyro,output}=data;
  const shown=metrics.filter(([id])=>id==='output'?output:!['gyro','interval','jitter'].includes(id)||gyro);
  const [key,label,unit]=shown.find(([id])=>id===selected)??shown[0];
  const series=points.filter(p=>p[key]!=null);
  const peak=Math.max(0,...series.map(p=>p[key]!));
  const end=points.at(-1)?.time??0;
  const xy=(p:Point)=>[600-600*(end-p.time)/60000,87-80*p[key]!/Math.max(1,peak)];
  const path=series.map((p,i)=>(i&&p.time-series[i-1].time<1800?'L':'M')+xy(p).join(',')).join(' ');
  return <section className={css.body}>
    <div className={css.heading}><strong>实时性能</strong><Health data={data}/></div>
    <div className={css.tiles}>
      {shown.map(([id,name,suffix])=><button type="button" key={id} aria-pressed={key===id} onClick={()=>select(id)}>
        <span>{t(name)}</span>
        <strong>{latest?.[id]!=null?Math.round(latest[id]!):'—'} <small>{suffix}</small></strong>
      </button>)}
    </div>
    {series.length?<div className={css.chart}>
      <div>{t(label)} · {t('最近 60 秒')} <span>{t('峰值')} {Math.round(peak)} {unit}</span></div>
      <svg viewBox="0 0 600 92" preserveAspectRatio="none" aria-hidden="true">
        {[7,47,87].map(y=><line key={y} x1="0" y1={y} x2="600" y2={y} stroke="var(--border-1)"/>)}
        <path fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" d={path}/>
        {series.map(p=><circle key={p.time} cx={xy(p)[0]} cy={xy(p)[1]} r="2" fill="currentColor"><title>{Math.round(p[key]!)} {unit}</title></circle>)}
      </svg>
    </div>:<p>{latest?'当前指标暂无数据':'开始观察或映射后，每秒更新一次。'}</p>}
    <p>输入事件只统计按键、轴和触摸变化。轮询频率不代表硬件回报率。处理和等待时间不含游戏与显示延迟。</p>
    {gyro&&<p>间隔和抖动使用体感传感器时间戳，分别显示平均值和标准差。</p>}
  </section>;
}
