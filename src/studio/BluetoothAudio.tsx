import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import type {Status} from '../types';
import {t} from '../i18n';
import {Range} from './Controls';
import s from './DualSenseCenter.module.css';

type Output='speaker'|'headphones';
type Action={kind:'monitor'|'record'|'gain';gain:number}|{kind:'mute';muted:boolean}
  |{kind:'play';volume:number;output:Output;clip:boolean}|{kind:'stop'|'clear'|'ping'|'end'};

const audioErrors:Record<string,string>={
  "Bluetooth audio write failed": "手柄音频报文写入失败",
  "Cannot open Bluetooth audio": "无法打开手柄蓝牙音频接口，请关闭可能独占手柄的其他程序。",
  "Bluetooth audio disconnected": "蓝牙音频读取失败，请重新连接手柄。",
  "No microphone audio": "两秒内未收到可解码的麦克风音频。",
  "Stop other controller feedback before testing audio": "控制器正在执行其他任务，请先停止映射、震动或扳机预览。",
  "Observe without mapping before microphone capture": "请先停止映射，再开启观察以测试麦克风。",
  "Controller changed": "当前手柄已切换，请重新开始测试。",
  "Controller disconnected": "手柄已断开，请重新连接。",
  "Select a Bluetooth DualSense": "请选择通过蓝牙连接的实体 DualSense 手柄。",
  "Audio session expired": "音频测试会话已过期，请重新开始。",
  "Audio test unavailable": "音频测试线程不可用，请重新开始。",
  "Plugin disabled": "请先启用 DualSense 控制中心。",
  "No recording": "当前没有可回放的录音。"
};
function audioError(reason:string){
  const key=Object.keys(audioErrors).find(k=>reason===k||reason.startsWith(k+' ('));
  return key?t(audioErrors[key])+reason.slice(key.length):reason;
}

export function useAudioTest(deviceId:number,status?:Status){
  const [session,setSession]=useState(0);
  const active=useRef(0);
  const [failed,fail]=useState('');
  const meter=session&&status?.bt_audio?.session===session?status.bt_audio:undefined;
  const request=(id:number,action:Action)=>invoke('dualsense_bt_audio',{deviceId,session:id,action});
  function end(){
    const id=active.current;
    if(!id)return;
    active.current=0;
    setSession(0);
    void request(id,{kind:'end'}).catch(()=>{});
  }
  function send(action:Action){
    if(!status||document.hidden)return;
    const id=active.current||crypto.getRandomValues(new Uint32Array(1))[0]||1;
    active.current=id;
    setSession(id);
    if(action.kind!=='ping')fail('');
    void request(id,action).catch(error=>{
      if(active.current===id){fail(String(error));end();}
    });
  }
  useEffect(()=>{
    const hide=()=>{if(document.hidden)end();};
    window.addEventListener('blur',end);
    document.addEventListener('visibilitychange',hide);
    return ()=>{
      window.removeEventListener('blur',end);
      document.removeEventListener('visibilitychange',hide);
      end();
    };
  },[deviceId,status?.state]);
  useEffect(()=>{
    if(!session||meter?.error)return;
    const timer=setInterval(()=>{
      if(active.current===session)send({kind:'ping'});
    },500);
    return ()=>clearInterval(timer);
  },[session,meter?.error]);
  return {meter,send,failed:meter?.error||failed,busy:!!(meter?.listening||meter?.playing)};
}
type Test=ReturnType<typeof useAudioTest>;

export function TestButtons({test,output,volume}:{test:Test;output:Output;volume:number}){
  const {meter,send,busy}=test;
  const play=(clip:boolean)=>send({kind:'play',output,volume,clip});
  if(meter?.playing===output)return <button type="button" className="secondary-btn" onClick={()=>send({kind:'stop'})}>停止播放</button>;
  return <>
    <button type="button" className="secondary-btn" disabled={busy||!volume} onClick={()=>play(false)}>
      {output==='speaker'?'测试扬声器':'测试左右声道'}
    </button>
    {!!meter?.clip_ms&&<button type="button" className="ghost-btn" disabled={busy||!volume} onClick={()=>play(true)}>回放录音</button>}
  </>;
}

export function BluetoothMic({test,observe}:{test:Test;observe:boolean}){
  const {meter:m,send,busy,failed}=test;
  const [gain,setGain]=useState(100);
  const level=m?.level??0;
  return <div className={s.audioBlock}>
    <div className={s.heading}>
      <h3>蓝牙麦克风</h3>
      <span className={s.profile}>{m?.listening?t(m.headset?'耳麦输入':'手柄内置麦克风'):t('未采集')}</span>
    </div>
    {failed&&<p role="alert">{audioError(failed)}</p>}
    {!observe?<p>请先停止映射，再开启观察以测试麦克风。</p>:<>
      <div className={s.channels}>
        <div>
          <div className={s.meterLabel}><strong>{t(m?.muted?'已静音':m?.recording?'正在录音':'输入电平')}</strong>
            <span>{level}% · {t('峰值')} {m?.peak??0}%</span></div>
          <div className={s.meter} role="meter" aria-label={t('输入电平')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={level}>
            <div style={{width:level+'%'}}/>
          </div>
        </div>
        <div><Range label="测试增益" value={gain} min={0} max={200} step={1} unit="%"
          onChange={v=>{const gain=Math.round(v);setGain(gain);if(m?.listening)send({kind:'gain',gain});}}/></div>
      </div>
      <div className={s.line}>
        {m?.listening?<>
          <button type="button" className="primary-btn" onClick={()=>send({kind:'stop'})}>{m.recording?'结束录音':'停止采集'}</button>
          <button type="button" className="secondary-btn" onClick={()=>send({kind:'mute',muted:!m.muted})}>{m.muted?'取消静音':'静音'}</button>
        </>:<button type="button" className="primary-btn" disabled={busy} onClick={()=>send({kind:'monitor',gain})}>开始测音</button>}
        {!m?.recording&&<button type="button" className="secondary-btn" disabled={!!m?.playing||!!m?.muted&&!!m?.listening}
          onClick={()=>send({kind:'record',gain})}>{m?.clip_ms?'重新录音':'开始录音'}</button>}
        {!!m?.clip_ms&&<span className={s.profile}>{(m.clip_ms/1000).toFixed(1)} / 10 s</span>}
        {!!m?.clip_ms&&!busy&&<button type="button" className="ghost-btn" onClick={()=>send({kind:'clear'})}>删除录音</button>}
      </div>
      <p>测音时暂停手柄输入，可按手柄静音键。录音最长 10 秒，停止采集后可在上方选择回放设备。离开页面或切换窗口即清除录音。</p>
    </>}
  </div>;
}
