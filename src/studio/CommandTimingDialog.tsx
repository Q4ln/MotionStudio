import {useEffect,useRef,useState,type PointerEvent} from 'react';
import {createPortal} from 'react-dom';
import {t} from '../i18n';
import {triggerDefaults} from '../mapping-triggers';
import type {TriggerSettings} from '../types';
import {DelayFields,triggerNames} from './BindingFields';
import {Dialog,Range} from './Controls';
import {settingStyles} from './SettingLayout';
import {StudioIcon} from './StudioIcon';
import {dragTiming,previewWindow,type Edge,type TimingPatch} from './command-timing';
import styles from './CommandTimingDialog.module.css';

export type TimingRow={id:string;label:string;input:string;value:TriggerSettings;holdLayer:boolean};
type Props={
  input:string;rows:TimingRow[];locked:boolean;canAdd:boolean;
  onClose:()=>void;onApply:(changes:Record<string,TimingPatch>,add:boolean)=>void;
};
type Drag={id:string;edge:Edge;x:number;width:number;scale:number;value:TriggerSettings;anchors:number[]};

export function CommandTimingDialog({input,rows,locked,canAdd,onClose,onApply}:Props) {
  const [changes,setChanges]=useState<Record<string,TimingPatch>>({});
  const [hold,setHold]=useState(200);
  const [selected,select]=useState(rows[0]?.id);
  const [playing,play]=useState(false);
  const [cursor,seek]=useState(0);
  const drag=useRef<Drag|null>(null);
  const items=rows.map(row=>{
    const value={...row.value,...changes[row.id]};
    return {...row,value,...previewWindow(value,hold)};
  });
  const last=Math.max(hold,...items.map(i=>i.open?i.start+200:i.end));
  const span=drag.current?.scale??Math.max(500,Math.ceil((last+60)/250)*250);
  const pct=(ms:number)=>100*ms/span+'%';
  useEffect(()=>{
    if(!playing)return;
    const start=performance.now();
    let frame=0;
    function tick(now:number){
      const time=now-start;
      seek(Math.min(time,span));
      if(time<span)frame=requestAnimationFrame(tick);
      else play(false);
    }
    frame=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(frame);
  },[playing,span]);

  function stop(){play(false);seek(0);}
  function change(id:string,patch:TimingPatch){
    stop();
    select(id);
    setChanges(old=>({...old,[id]:{...old[id],...patch}}));
  }
  function begin(e:PointerEvent<HTMLDivElement>,item:typeof items[number]){
    if(e.button!==0||!e.isPrimary)return;
    const edge=(e.target as HTMLElement).dataset.edge as Edge|undefined;
    const lane=e.currentTarget.parentElement!;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    stop();
    select(item.id);
    const anchors=[0,hold,...items.filter(i=>i.id!==item.id&&!i.skipped).flatMap(i=>i.open?[i.start]:[i.start,i.end])];
    drag.current={id:item.id,edge:edge??'move',x:e.clientX,width:lane.clientWidth,scale:span,value:item.value,anchors};
  }
  function move(e:PointerEvent<HTMLDivElement>){
    const d=drag.current;
    if(!d||!(e.target as HTMLElement).hasPointerCapture(e.pointerId))return;
    const step=e.shiftKey?1:10;
    const delta=Math.round((e.clientX-d.x)*d.scale/d.width/step)*step;
    change(d.id,dragTiming(d.value,hold,d.edge,delta,e.shiftKey?[]:d.anchors,5*d.scale/d.width));
  }
  function finish(){
    drag.current=null;
    setChanges(old=>({...old}));
  }
  const active=(i:typeof items[number])=>playing&&!i.skipped&&cursor>=i.start&&(i.open||cursor<i.end);
  return createPortal(<Dialog className={styles.dialog} title={t('指令编排')+' · '+input} onClose={onClose}
    onSubmit={()=>{if(!locked)onApply(changes,false);}}
    actions={<>
      <button type="button" className={'ghost-btn '+styles.reset} onClick={()=>{
        stop(); setChanges(old=>Object.fromEntries(rows.map(r=>[r.id,{...old[r.id],start_delay_ms:0,end_delay_ms:0}])));
      }}>重置延迟</button>
      <button type="button" className="secondary-btn" onClick={onClose}>取消</button>
      <button type="submit" className="primary-btn" disabled={locked}>完成</button>
    </>}>
    <div className={styles.content+' '+settingStyles.editorGrid}>
      <div className={styles.toolbar}>
        <strong>时间轴</strong>
        <button type="button" className="secondary-btn" onClick={()=>{stop();if(!playing)play(true);}}>
          <StudioIcon name={playing?'stop':'play'} size={14}/>{playing?'停止预览':'模拟播放'}
        </button>
      </div>
      <div className={styles.chart}>
        <div className={styles.axis}>
          <span>按下</span><span style={{left:pct(hold)}}>松开</span>
          {[0,1,2,3,4,5].map(n=><small key={n} style={{left:n*20+'%'}}>{n*span/5}{n===5?' ms':''}</small>)}
        </div>
        {items.map(item=><div key={item.id} className={styles.track} data-selected={selected===item.id} data-playing={active(item)}>
          <button type="button" title={item.label} onClick={()=>select(item.id)}>{item.label}</button>
          <div className={styles.lane} onPointerMove={move} onLostPointerCapture={finish}>
            {item.skipped?<small>{item.value.trigger==='long'?'未达到长按时间':'超过短按上限'}</small>:
              <div className={styles.bar} data-open={item.open} title={item.start+' ms → '+(item.open?t('保持按下'):item.end+' ms')}
                style={{left:pct(item.start),width:item.open?pct(span-item.start):pct(item.end-item.start)}}
                onPointerDown={e=>begin(e,item)}>
                <i data-edge="start" onDoubleClick={()=>change(item.id,{start_delay_ms:0})}/>
                {!item.open&&<i data-edge="end" onDoubleClick={()=>change(item.id,{end_delay_ms:0})}/>}
              </div>}
          </div>
        </div>)}
        <div className={styles.markers}>
          <i style={{left:pct(hold)}}/>{playing&&<b style={{left:pct(cursor)}}/>}
        </div>
      </div>
      <p>拖动两端调整延迟，拖动中间整体移动。按住 Shift 精调，双击端点归零。</p>
      <div className={styles.hold}><Range label="模拟按压时长" min={10} max={5000} step={10} value={hold} unit=" ms" onChange={ms=>{stop();setHold(Math.round(ms));}}/></div>
      <p>仅预览各指令单独触发后的时机，不发送按键。双击从第二次按下算起，连发显示整个生效区间。</p>
      <div className={styles.toolbar}>
        <strong>指令</strong>
        {canAdd&&<button type="button" className="ghost-btn" disabled={locked} onClick={()=>onApply(changes,true)}>完成并添加额外指令</button>}
      </div>
      {items.map(item=><div key={item.id} className={styles.row} data-selected={selected===item.id} data-playing={active(item)}
        onFocus={()=>select(item.id)} onClick={()=>select(item.id)}>
        <div className={styles.name}>
          <strong>{item.label}</strong>
          <small>{item.input} · {item.skipped?t('未触发'):item.start+' → '+(item.open?t('保持按下'):item.end+' ms')}</small>
        </div>
        <select aria-label={t('触发方式')+' '+item.label} disabled={item.holdLayer} value={item.value.trigger??'down'}
          onChange={e=>change(item.id,triggerDefaults(e.target.value as NonNullable<TriggerSettings['trigger']>))}>
          {Object.entries(triggerNames).map(([k,name])=><option key={k} value={k}>{t(name)}</option>)}
        </select>
        <DelayFields action={item.value} onChange={patch=>change(item.id,patch)}/>
      </div>)}
    </div>
  </Dialog>,document.body);
}
