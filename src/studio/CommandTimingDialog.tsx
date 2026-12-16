import {memo,useEffect,useMemo,useRef,useState,type PointerEvent} from 'react';
import {createPortal} from 'react-dom';
import {t} from '../i18n';
import {triggerDefaults} from '../mapping-triggers';
import type {TriggerSettings} from '../types';
import {DelayFields,triggerNames} from './BindingFields';
import {Dialog,Range} from './Controls';
import {settingStyles} from './SettingLayout';
import {StudioIcon} from './StudioIcon';
import {SegmentedControl} from './SegmentedControl';
import {dragTiming,pressedIndex,previewPresses,previewWindow,type Edge,type TimingPatch} from './command-timing';
import styles from './CommandTimingDialog.module.css';

export type TimingRow={id:string;label:string;input:string;value:TriggerSettings;holdLayer:boolean};
type Props={
  input:string;rows:TimingRow[];locked:boolean;canAdd:boolean;
  onClose:()=>void;onApply:(changes:Record<string,TimingPatch>,add:boolean)=>void;
};
type Drag={id:string;edge:Edge;x:number;width:number;scale:number;value:TriggerSettings;anchors:number[]};

// Keep long, dense tracks static between output edges, even while the playhead moves.
const Presses=memo(function Presses({presses,active,start,end}:{
  presses:ReturnType<typeof previewPresses>;active:number;start:number;end:number;
}) {
  const width=end-start;
  if(width<=0)return null;
  return <>{presses.map((p,index)=><span key={p.start} className={styles.press} data-active={index===active}
    title={p.start+' → '+p.end+' ms'}
    style={{left:100*(p.start-start)/width+'%',width:100*(p.end-p.start)/width+'%'}}/>)}</>;
});

export function CommandTimingDialog({input,rows,locked,canAdd,onClose,onApply}:Props) {
  const [changes,setChanges]=useState<Record<string,TimingPatch>>({});
  const [hold,setHold]=useState(200);
  const [selected,select]=useState(rows[0]?.id);
  const [playing,play]=useState(false);
  const [cursor,seek]=useState(0);
  const [speed,setSpeed]=useState(1);
  const playbackRate=useRef(1);
  const drag=useRef<Drag|null>(null);
  const windows=useMemo(()=>rows.map(row=>{
    const value={...row.value,...changes[row.id]};
    return {...row,value,...previewWindow(value,hold)};
  }),[rows,changes,hold]);
  const turbo=windows.some(item=>item.value.turbo_ms!=null);
  const last=Math.max(hold,...windows.map(i=>i.skipped?0:i.open?i.start+Math.max(200,2*(i.value.turbo_ms??0)):i.end));
  const span=drag.current?.scale??Math.max(500,Math.ceil((last+60)/250)*250);
  const tracks=useMemo(()=>windows.map(item=>({...item,presses:previewPresses(item.value,hold,span)})),[windows,hold,span]);
  const items=tracks.map(item=>({...item,active:playing?pressedIndex(item.presses,cursor):-1}));
  const pct=(ms:number)=>100*ms/span+'%';
  useEffect(()=>{
    if(!playing)return;
    let previous=performance.now(),time=0,frame=0;
    function tick(now:number){
      time+=Math.max(0,now-previous)*playbackRate.current;
      previous=Math.max(previous,now);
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
    // A pulse can disappear while dragging the envelope. Keep capture on the bar.
    (edge?e.target as HTMLElement:e.currentTarget).setPointerCapture(e.pointerId);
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
        <strong className={styles.heading}>时间轴</strong>
        {playing&&<span className={styles.time} translate="no">{Math.floor(cursor)} ms</span>}
        {turbo&&<SegmentedControl compact value={speed} aria-label={t('预览速度')}>
          {[0.25,1].map(rate=><button key={rate} type="button" aria-pressed={rate===speed}
            onClick={()=>{playbackRate.current=rate;setSpeed(rate);}}>{rate}×</button>)}
        </SegmentedControl>}
        <button type="button" className="secondary-btn" onClick={()=>{stop();if(!playing)play(true);}}>
          <StudioIcon name={playing?'stop':'play'} size={14}/>{playing?'停止预览':'模拟播放'}
        </button>
      </div>
      <div className={styles.chart}>
        <div className={styles.axis}>
          <span>按下</span><span style={{left:pct(hold)}}>松开</span>
          {[0,1,2,3,4,5].map(n=><small key={n} style={{left:n*20+'%'}}>{n*span/5}{n===5?' ms':''}</small>)}
        </div>
        {items.map(item=><div key={item.id} className={styles.track} data-selected={selected===item.id} data-playing={item.active>=0}>
          <button type="button" title={item.label} onClick={()=>select(item.id)}>
            <span translate="no">{item.label}</span>
            {!item.skipped&&(playing||item.value.turbo_ms!=null)&&<small>
              {playing?(item.active>=0?t('按下'):t('松开')):t('连发')+' · '+item.value.turbo_ms+' ms'}
            </small>}
          </button>
          <div className={styles.lane} onPointerMove={move} onLostPointerCapture={finish}>
            {item.skipped?<small>{item.value.trigger==='long'?'未达到长按时间':'超过短按上限'}</small>:
              <div className={styles.bar} data-open={item.open} data-turbo={item.value.turbo_ms!=null}
                title={item.start+' ms → '+(item.open?t('持续生效'):item.end+' ms')}
                style={{left:pct(item.start),width:item.open?pct(span-item.start):pct(item.end-item.start)}}
                onPointerDown={e=>begin(e,item)}>
                {item.value.turbo_ms!=null&&<Presses presses={item.presses} active={item.active}
                  start={item.start} end={item.open?span:item.end}/>}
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
      <p>各指令独立预览，双击从第二次按下算起。预览不发送按键。
        {turbo&&<>{' '}<span>连发色块表示按下，空隙表示松开。悬停可查看每次按下的起止时间。</span></>}
      </p>
      <div className={styles.toolbar}>
        <strong>指令</strong>
        {canAdd&&<button type="button" className="ghost-btn" disabled={locked} onClick={()=>onApply(changes,true)}>完成并添加额外指令</button>}
      </div>
      {items.map(item=><div key={item.id} className={styles.row} data-selected={selected===item.id} data-playing={item.active>=0}
        onFocus={()=>select(item.id)} onClick={()=>select(item.id)}>
        <div className={styles.name}>
          <strong>{item.label}</strong>
          <small>{item.input} · {item.skipped?t('未触发'):item.start+' → '+(item.open?t('持续生效'):item.end+' ms')}</small>
          {!item.skipped&&item.value.turbo_ms!=null&&<small>{t('预览内按下 {0} 次').replace('{0}',String(item.presses.length))}</small>}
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
