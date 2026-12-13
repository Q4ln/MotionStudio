import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import type {Device,Profile,Status} from '../types';
import {t} from '../i18n';
import styles from './MotionControls.module.css';

export type PreviewProps={
  device?:Device|null;status?:Status;onObserve:()=>void;canObserve:boolean;profileId:string;
};

export function TriggerPreview({profile,status,device,onObserve,canObserve}:PreviewProps & {profile:Profile}){
  const [waiting,setWaiting]=useState(false);
  const [session,setSession]=useState(0);
  const [seconds,setSeconds]=useState(30);
  const [error,setError]=useState('');
  const startedRevision=useRef<number|undefined>(undefined);
  const button=useRef<HTMLButtonElement>(null);
  const live=status?.device?.path===device?.path && (status?.state==='running'||status?.state==='observing');
  const ready=live&&!status?.ui_navigation&&!status?.binding_capture&&!status?.haptic_probe?.running&&!status?.active_layers?.length;
  const revision=status?.revision;
  const payload=JSON.stringify({
    left:profile.feedback?.left_trigger??{},right:profile.feedback?.right_trigger??{},
    stages:profile.trigger_stages??{},input:profile.input??{},
  });
  const draft=useRef(payload);
  useEffect(()=>{draft.current=payload;},[payload]);

  function begin(){
    startedRevision.current=revision;
    setSeconds(30);setSession(Date.now());
  }
  function start(){
    setError('');
    if(!live){setWaiting(true);onObserve();return;}
    if(ready)begin();
  }
  useEffect(()=>{
    if(!waiting)return;
    if(ready){setWaiting(false);begin();return;}
    const cancel=()=>setWaiting(false);
    window.addEventListener('blur',cancel);
    const timer=setTimeout(cancel,5000);
    return ()=>{clearTimeout(timer);window.removeEventListener('blur',cancel);};
  },[waiting,ready]);
  useEffect(()=>{
    if(!session)return;
    if(!ready||revision===undefined||revision!==startedRevision.current){setSession(0);return;}
    const id={session,expectedRevision:revision};
    const started=performance.now();
    let closed=false,last='',sent=0,timer=0;
    let pending:Promise<unknown>=Promise.resolve();
    const stop=()=>setSession(current=>current===session?0:current);
    const send=()=>{
      if(closed)return;
      const now=performance.now();
      const left=Math.ceil(30-(now-started)/1000);
      if(left<=0 || document.hidden){stop();return;}
      setSeconds(left);
      if(last!==draft.current || now-sent>=400){
        const begin=!last;
        last=draft.current;sent=now;
        pending=invoke('trigger_preview',{...id,begin,preview:JSON.parse(last)});
        void pending.catch(e=>{if(!closed){setError(String(e));stop();}});
        void pending.then(()=>{if(!closed)timer=window.setTimeout(send,45);},()=>{});
      }else timer=window.setTimeout(send,45);
    };
    send();
    const section=button.current?.closest('[data-trigger-page]')?.querySelector<HTMLDetailsElement>('[data-setting-section="adaptive-triggers"]');
    const collapse=()=>{if(!section?.open)stop();};
    const cancel=()=>{if(document.hidden)stop();};
    section?.addEventListener('toggle',collapse);
    window.addEventListener('blur',stop);
    document.addEventListener('visibilitychange',cancel);
    const timeout=setTimeout(stop,30000);
    return ()=>{
      closed=true;clearTimeout(timer);clearTimeout(timeout);
      section?.removeEventListener('toggle',collapse);
      window.removeEventListener('blur',stop);
      document.removeEventListener('visibilitychange',cancel);
      void pending.catch(()=>{}).then(()=>invoke('trigger_preview',{...id,begin:false,preview:null})).catch(()=>{});
    };
  },[session,ready,revision]);

  return <div className={styles.triggerPreview}>
    <div><button ref={button} type="button" className={session?'primary-btn':'secondary-btn'}
      disabled={!session&&!waiting&&(live?!ready:!canObserve)}
      onClick={session||waiting?()=>{setWaiting(false);setSession(0);}:start}>
      {session?'结束扳机预览':waiting?'取消连接':'试用扳机效果'}
    </button> {session>0&&<span role="status">{t('预览中，剩余 {0} 秒').replace('{0}',String(seconds))}</span>}</div>
    <p className={styles.hint}>{live&&!ready?'请先回到基础层并结束其他测试。':'无需保存。预览期间暂停映射输入，调整参数可立即体验。切换窗口或 30 秒后结束预览。'}</p>
    {error&&<p role="alert">{error}</p>}
  </div>;
}
