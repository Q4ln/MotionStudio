import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import type {Device,Profile,Status} from '../types';
import {t} from '../i18n';
import {Toggle} from './Controls';
import styles from './DualSenseCenter.module.css';

export type PreviewProps={
  device?:Device|null;status?:Status;onObserve:()=>void;canObserve:boolean;profileId:string;
};

export function TriggerPreview({profile,status,device,onObserve,canObserve}:PreviewProps & {profile:Profile}){
  const [waiting,setWaiting]=useState(false);
  const [session,setSession]=useState(0);
  const [error,setError]=useState('');
  const startedRevision=useRef<number|undefined>(undefined);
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
    setSession(Date.now());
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
    let closed=false,last='',sent=0,timer=0;
    let pending:Promise<unknown>=Promise.resolve();
    const stop=()=>setSession(current=>current===session?0:current);
    const send=()=>{
      if(closed)return;
      const now=performance.now();
      if(document.hidden){stop();return;}
      if(last!==draft.current || now-sent>=400){
        const begin=!last;
        last=draft.current;sent=now;
        pending=invoke('trigger_preview',{...id,begin,preview:JSON.parse(last)});
        void pending.catch(e=>{if(!closed){setError(String(e));stop();}});
        void pending.then(()=>{if(!closed)timer=window.setTimeout(send,45);},()=>{});
      }else timer=window.setTimeout(send,45);
    };
    send();
    const cancel=()=>{if(document.hidden)stop();};
    window.addEventListener('blur',stop);
    document.addEventListener('visibilitychange',cancel);
    return ()=>{
      closed=true;clearTimeout(timer);
      window.removeEventListener('blur',stop);
      document.removeEventListener('visibilitychange',cancel);
      void pending.catch(()=>{}).then(()=>invoke('trigger_preview',{...id,begin:false,preview:null})).catch(()=>{});
    };
  },[session,ready,revision]);

  return <>
    <Toggle label="实时预览" value={!!session||waiting} disabled={!session&&!waiting&&(live?!ready:!canObserve)}
      onChange={on=>{if(on)start();else {setWaiting(false);setSession(0);}}}/>
    {(error||waiting||session>0||(live&&!ready))&&<p className={styles.previewState} role={error?'alert':'status'}>
      {error || (waiting?t('正在连接手柄'):session?t('实时预览中 · 已暂停映射输入，离开页面或切换窗口后自动结束。'):t('请先回到基础层并结束其他测试。'))}
    </p>}
  </>;
}
