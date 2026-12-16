import {useEffect, useId, useRef, useLayoutEffect, type ReactNode, type RefObject} from 'react';
import {ControllerInfo, powerLabel} from './ControllerInfo';
import {t} from '../i18n';
import {hasPhysicalRawInput, isInputDevice} from '../controller-discovery';
import type {Snapshot} from '../types';
import {StudioIcon} from './StudioIcon';
import styles from './CurrentController.module.css';

type CardRef = RefObject<HTMLButtonElement>;

type Props = {
  card: CardRef;
  snapshot: Snapshot | null;
  devicePath: string;
  blocked: boolean;
  onDevices: () => void;
  selectedPage?:boolean;
};

export function CurrentController({card,snapshot,devicePath,blocked,onDevices,selectedPage}: Props) {
  const infoId = useId();
  const status = snapshot?.status;
  const ready = !!snapshot?.engine_ready;
  const waiting = ready && status?.state === 'waiting';
  const devices = (snapshot?.devices ?? []).filter(d => d.gamepad && d.path && isInputDevice(d));
  // The open interface can remain usable while the enumerated list is being refreshed.
  const live = ready && !waiting && status?.state !== 'faulted' && status?.device?.gamepad && isInputDevice(status.device)
    ? status?.device : null;
  const last = useRef<{path:string;name:string} | null>(null);
  const livePath = live?.path, liveName = live?.name;
  useEffect(() => {
    if (livePath && liveName) last.current = {path:livePath,name:liveName};
  }, [livePath,liveName]);
  const reconnecting = waiting && last.current?.path === devicePath;
  const current = live ?? devices.find(d => d.path === devicePath);
  const connected = ready && !waiting && !!current && !current.open_error;
  const state = !ready ? '引擎未就绪' : reconnecting ? '等待重连' : waiting ? '等待连接' : current?.open_error ? '无法读取'
    : connected ? '已连接' : devices.length ? '未选择手柄' : hasPhysicalRawInput(snapshot?.devices) ? '未识别手柄' : '未连接';
  const name = (reconnecting && last.current?.name) || current?.name || t(!ready ? '当前手柄' : devices.length ? '选择手柄' : '连接手柄');
  const percent=live?status?.power?.percent:null;
  const link=live?status?.power?.connection:null;
  const power=live?status?.power:null;
  const charging=power?.charging;
  const battery=power && (percent!=null || charging || power.charged) && <span className={styles.battery}
      data-low={percent!=null&&percent<=20&&!charging} data-charging={charging}
      title={powerLabel(power)} aria-label={powerLabel(power)} role="img">
    <svg aria-hidden="true" width="21" height="12" viewBox="0 0 21 12" fill="currentColor">
      <rect x=".75" y=".75" width="17" height="10.5" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.5"/>
      <rect x="19" y="4" width="2" height="4" rx="1"/>
      {charging?<path d="M10.6 1.4 5.9 6.7H9l-1.1 4 5-5.8H9.7Z"/>:
        <rect x="2.5" y="2.5" width={13.5*Math.min(100,Math.max(0,percent??100))/100} height="7" rx="1"/>}
    </svg>
    {percent!=null && percent+'%'}
  </span>;
  const compact=link==='wired'?'USB':link==='bluetooth'?'BT':connected?'✓':'—';
  const info=<span className={styles.info}>
      <span className={styles.status}>
        <span>{t(state)}</span>{battery}
      </span>
      <strong translate="no">{name}</strong>
      {ready&&!connected&&!devices.length&&!waiting&&<small>USB · 蓝牙 · 无线接收器</small>}
      {live && status && <ControllerInfo status={status}/>}
      <span className={styles.action}>
        <StudioIcon name="controllerStatus" size={18}/>{t(connected?'查看输入':devices.length||waiting?'连接助手':'查看连接方法')}
        <svg className={styles.chevron} aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
          <path d="M2 8h11m-5-5 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </span>
    </span>;
  return <button ref={card} type="button" className={styles.trigger} aria-label={t('当前手柄')} aria-describedby={infoId}
      aria-haspopup="dialog" aria-expanded={selectedPage} disabled={blocked} data-device-trigger
      onClick={onDevices} data-connected={connected}>
      <span className={styles.mini} aria-hidden="true" data-running={!!live&&status?.emitting}>
        <StudioIcon name="controllerStatus" size={27}/>
        <small>{battery||compact}</small>
      </span>
      <span id={infoId} className={styles.details}>{info}</span>
      <span className={styles.flyout} aria-hidden="true">{info}</span>
    </button>;
}

// Measure again on dismissal: resizing the window or reconnecting can move the card.
function dockMotion(dialog:HTMLDialogElement, card:HTMLButtonElement|null, closing:boolean) {
  if (!card || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box=card.getBoundingClientRect();
  const {width,height,left,top}=dialog.getBoundingClientRect();
  if (!width || !height || !box.width || !box.height) return;

  const x=box.left-left, y=box.top-top;
  const sx=box.width/width, sy=box.height/height;
  // Expand along the horizontal axis first. The far edge unfolds toward the
  // viewer while the near edge stays attached to the controller card.
  const frame=(offset:number,wide:number,tall:number,tilt:number,radius:number,opacity=1)=>({
    offset, opacity, borderRadius:radius+'px',
    transform:'translate('+x*(1-wide)+'px,'+y*(1-tall)+'px) '+
      'scale('+(sx+(1-sx)*wide)+','+(sy+(1-sy)*tall)+') '+
      'perspective('+width*2.5+'px) rotateY('+tilt+'deg)'
  });
  return dialog.animate([
    frame(0,0,0,0,48,.12),
    frame(.28,.34,.18,-26,34,.96),
    frame(.65,.79,.71,-12,16),
    frame(1,1,1,0,18),
  ],{
    duration:closing?290:360, direction:closing?'reverse':'normal',
    easing:closing?'cubic-bezier(.42,0,.65,1)':'cubic-bezier(.25,.08,.2,1)',
    fill:closing?'forwards':'none'
  });
}

export function DeviceOverlay({children,card,onClose}:{
  children:(close:ReactNode)=>ReactNode; card:CardRef; onClose:()=>void;
}) {
  const ref=useRef<HTMLDialogElement>(null);
  const motion=useRef<Animation | undefined>(undefined);
  const closing=useRef(false);
  const backdropPress=useRef(false);
  useLayoutEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    motion.current=dockMotion(dialog,card.current,false);
    if(document.documentElement.dataset.gamepad==='on'){
      dialog.querySelector<HTMLElement>('[data-pad-zone="dialog-body"] select:enabled, [data-pad-zone="dialog-body"] button:enabled')?.focus();
    }
    return ()=>{
      motion.current?.cancel();
      dialog.close();
    };
  },[card]);

  function dismiss(){
    const dialog=ref.current;
    if(!dialog || closing.current) return;
    closing.current=true;
    const opening=motion.current;
    if(opening?.playState==='running' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches){
      // Reverse from the current frame when Escape interrupts the opening.
      opening.reverse();
      opening.effect?.updateTiming({fill:'both'});
    } else {
      motion.current=dockMotion(dialog,card.current,true);
    }
    const animation=motion.current;
    if(!animation){onClose();return;}
    dialog.inert=true;
    animation.onfinish=()=>{
      onClose();
      card.current?.animate([{transform:'scale(.97)'},{transform:'scale(1.015)'},{transform:'none'}],
        {duration:180,easing:'ease-out'});
    };
  }
  return <dialog ref={ref} className={styles.overlay} aria-label={t('设备输入')}
    onCancel={event=>{event.preventDefault();event.stopPropagation();dismiss();}}
    onPointerDown={event=>{backdropPress.current=event.target===event.currentTarget;}}
    onClick={event=>{if(backdropPress.current && event.target===event.currentTarget)dismiss();}}>
    <div className={styles.body} data-pad-zone="dialog-body">
      {children(<button type="button" className={styles.close} data-dialog-close aria-label={t('关闭')} onClick={dismiss}>
        <StudioIcon name="close" size={19}/>
      </button>)}
    </div>
    <div data-pad-hints/>
  </dialog>;
}
