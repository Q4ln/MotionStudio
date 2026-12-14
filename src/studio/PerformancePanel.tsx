import {useEffect,useState} from 'react';
import {t} from '../i18n';
import type {Status} from '../types';
import {CopyAI,diagnosis} from './AIHelp';
import {history,sample,concerns,type Point,type Metric} from './performance';
import {powerLabel} from './ControllerInfo';
import css from './PerformancePanel.module.css';

const metrics:[Metric,string,string][]=[
  ['input','输入事件','/s'],['poll','SDL 轮询','Hz'],['output','输出报告','/s'],
  ['processing','处理耗时 P99','μs'],['queue','事件等待 P99','μs'],
  ['gyro','体感事件','Hz'],['interval','体感采样间隔','μs'],['jitter','采样间隔抖动','μs'],
];

export function PerformancePanel({status,logs,settings,policyError}:{status:Status;logs?:string[];settings:()=>void;policyError?:string|null}){
  const [points,setPoints]=useState<Point[]>([]);
  const [selected,select]=useState<Metric>('input');
  const [expanded,expand]=useState(false);
  const latest=sample(status);
  useEffect(()=>{
    if(latest)setPoints(prev=>history(prev,latest));
    else setPoints(prev=>prev.length?[]:prev);
  },[latest?.time]);
  const shown=metrics.filter(([id])=>id==='output'?status.emitting:!['gyro','interval','jitter'].includes(id)||status.device?.gyro);
  const [key,label,unit]=shown.find(([id])=>id===selected)??shown[0];
  const issues=concerns(status);
  const series=points.filter(p=>p[key]!=null);
  const peak=Math.max(0,...series.map(p=>p[key]!));
  const end=points.at(-1)?.time??0;
  const xy=(p:Point)=>[600-600*(end-p.time)/60000,87-80*p[key]!/Math.max(1,peak)];
  const path=series.map((p,i)=>(i&&p.time-series[i-1].time<1800?'L':'M')+xy(p).join(',')).join(' ');
  const issue=policyError||issues.length>0;
  const title=issue?'需要检查':latest?'未发现运行异常':'等待监测';
  const low=powerLabel(status.power);
  return <section className={css.panel}>
    <button type="button" className={css.heading} aria-expanded={expanded} onClick={()=>expand(!expanded)}>
      <strong>实时性能与健康检查</strong>
      {low&&<span>{low}</span>}
      <span data-alert={!!issue}>{t(title)}</span>
      <b aria-hidden="true">{expanded?'−':'+'}</b>
    </button>
    {(expanded||issue)&&<div className={css.body}>
      {issue&&<div className={css.issues}>
        {policyError&&<p>{policyError}</p>}
        {issues.map(msg=><p key={msg}>{t(msg)}</p>)}
        <button type="button" className="secondary-btn" onClick={settings}>组件管理</button>
      </div>}
      {expanded&&<>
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
        {status.device?.gyro&&<p>间隔和抖动使用体感传感器时间戳，分别显示平均值和标准差。</p>}
      </>}
      <div className={css.actions}><CopyAI label="复制 AI 诊断提示词" prompt={()=>diagnosis('Performance',{issues,policyError,device:status.device,power:status.power,state:status.state,stats:status.stats,history:points})} logs={logs?.join('\n')}/></div>
    </div>}
  </section>;
}
