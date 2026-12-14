import {useEffect, useId, useRef, useLayoutEffect, type ReactNode, type RefObject} from 'react';
import {ControllerInfo} from './ControllerInfo';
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
  const name = (reconnecting && last.current?.name) || current?.name || t(!ready ? '当前手柄' : devices.length ? '选择手柄' : '检测手柄');
  const percent=live?status?.power?.percent:null;
  const link=live?status?.power?.connection:null;
  const compact=percent!=null?percent+'%':link==='wired'?'USB':link==='bluetooth'?'BT':connected?'✓':'—';
  const info=<span className={styles.info}>
      <span className={styles.status}>
        <StudioIcon name="controllerStatus" size={17}/><span>{t(state)}</span>
        <svg className={styles.chevron} aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
          <path d="m4 2 4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </span>
      <strong translate="no">{name}</strong>
      {live && status && <ControllerInfo status={status}/>}
    </span>;
  return <button ref={card} type="button" className={styles.trigger} aria-label={t('当前手柄')} aria-describedby={infoId}
      aria-haspopup="dialog" aria-expanded={selectedPage} disabled={blocked} data-device-trigger
      onClick={onDevices} data-connected={connected}>
      <span className={styles.mini} aria-hidden="true" data-running={!!live&&status?.emitting} data-low={percent!=null&&percent<=20&&!status?.power?.charging}>
        <StudioIcon name="controllerStatus" size={27}/>
        <small>{compact}</small>
      </span>
      <span id={infoId} className={styles.details}>{info}</span>
      <span className={styles.flyout} aria-hidden="true">{info}</span>
    </button>;
}

// Measure again on dismissal: resizing the window or reconnecting can move the card.
function dockMotion(dialog:HTMLDialogElement, card:HTMLButtonElement|null, closing:boolean) {
  if (!card || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box=card.getBoundingClientRect();
  const {width,height}=dialog.getBoundingClientRect();
  if (!width || !height || !box.width || !box.height) return;

  const x=Math.max(0,box.left), y=Math.max(0,box.top);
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
    frame(1,1,1,0,0),
  ],{
    duration:closing?290:360, direction:closing?'reverse':'normal',
    easing:closing?'cubic-bezier(.42,0,.65,1)':'cubic-bezier(.25,.08,.2,1)',
    fill:closing?'forwards':'none'
  });
}

export function DeviceOverlay({children,card,onClose,center}:{
  children:ReactNode; card:CardRef; onClose:()=>void; center?:()=>void;
}) {
  const ref=useRef<HTMLDialogElement>(null);
  const motion=useRef<Animation | undefined>(undefined);
  const closing=useRef(false);
  const title=useId();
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
  return <dialog ref={ref} className={styles.overlay} aria-labelledby={title}
    onCancel={event=>{event.preventDefault();event.stopPropagation();dismiss();}}>
    <header data-pad-zone="dialog-header">
      <StudioIcon name="controllerStatus" size={22}/>
      <h2 id={title}>设备输入</h2>
      {center&&<button type="button" className="secondary-btn" onClick={center}>DualSense 控制中心</button>}
      <button type="button" className="ghost-btn" data-dialog-close aria-label={t('关闭')} onClick={dismiss}>
        <StudioIcon name="close" size={19}/>
      </button>
    </header>
    <div className={styles.body} data-pad-zone="dialog-body">{children}</div>
    <div data-pad-hints/>
  </dialog>;
}
