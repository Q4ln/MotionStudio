import {useNavigationMotion} from './useStudioMotion';
import {useEffect,useState,type ReactNode} from 'react';
import {invoke} from '@tauri-apps/api/core';
import type {ControllerLights,Status} from '../types';
import {t} from '../i18n';
import {CenterTriggers,type TriggerEditor} from './CenterTriggers';
import s from './DualSenseCenter.module.css';

const defaults:ControllerLights={mode:'game',color:[45,137,255],brightness:60,period_secs:4,player_battery:false,player:null,mic_led:null};
const modes = [['game','跟随游戏'],['solid','常亮'],['breathe','呼吸'],['rainbow','彩虹循环'],['pressure','扳机深度联动'],['layer','映射层联动'],['battery','电量联动']] as const;
const hex=(rgb:number[])=>'#'+rgb.map(v=>v.toString(16).padStart(2,'0')).join('');

function AudioEndpoint({deviceId,mic}:{deviceId:number;mic:boolean}) {
  const [audio,set]=useState<[boolean,number]|null>();
  const [busy,lock]=useState(false),[error,fail]=useState('');
  const request=(mute?:boolean,volume?:number)=>invoke<[boolean,number]|null>('dualsense_audio',{deviceId,mic,mute,volume});
  useEffect(()=>{
    let disposed=false;
    void request().then(value=>{if(!disposed)set(value);},e=>{if(!disposed)fail(String(e));});
    return ()=>{disposed=true;};
  },[deviceId,mic]);
  async function change(mute?:boolean,volume?:number){
    lock(true);fail('');
    try{set(await request(mute,volume));}catch(e){fail(String(e));}finally{lock(false);}
  }
  const label=mic?'手柄麦克风':'手柄扬声器';
  return <div className={s.endpoint}>
    <strong>{t(label)}</strong>
    {audio?<div className={s.line}>
      <input type="range" aria-label={t(label)} min={0} max={100} disabled={busy} value={audio[1]}
        onChange={e=>set([audio[0],Number(e.target.value)])}/>
      <span>{audio[1]}%</span>
      <button type="button" className="secondary-btn" disabled={busy} onClick={()=>void change(undefined,audio[1])}>应用音量</button>
      <button type="button" className="secondary-btn" disabled={busy} onClick={()=>void change(!audio[0])}>{audio[0]?'取消静音':'静音'}</button>
    </div>:<span>{audio===null?'未发现匹配的音频端点':error?'读取失败':'正在读取…'}</span>}
    <button type="button" className="secondary-btn" disabled={busy||(!error&&audio===undefined)} onClick={()=>void change()}>刷新</button>
    {error&&<p role="alert">{error}</p>}
  </div>;
}

const panels=[['lights','灯光与指示灯'],['triggers','自适应扳机'],['feedback','游戏反馈'],['touch','触控设置'],['audio','手柄音频']] as const;
export type CenterPanel=typeof panels[number][0];
type Props={initial?:CenterPanel;editor?:TriggerEditor;touch?:ReactNode;status?:Status;value?:ControllerLights;busy:boolean;save:(lights:ControllerLights)=>void;
  devices:()=>void;triggers:()=>void;children?:ReactNode;profile?:string};
export function DualSenseCenter({status,value,busy,save,devices,triggers,children,profile,initial,editor,touch}:Props) {
  const [panel,show]=useState<CenterPanel>(initial??'lights');
  const motion=useNavigationMotion<HTMLDivElement>(panel,true);
  const [lights,edit]=useState(value??defaults);
  const saved=JSON.stringify(value??defaults);
  useEffect(()=>{edit(value??defaults)},[saved]);
  const device=status?.device;
  const supported=device?.origin==='physical'&&device.vendor===0x054c&&[0x0ce6,0x0df2].includes(device.product)&&device.gamepad
    &&status?.state!=='waiting'&&status?.state!=='faulted';
  const custom=lights.mode!=='game';
  const patch=(next:Partial<ControllerLights>)=>edit({...lights,...next});
  const dirty=JSON.stringify(lights)!==saved;
  return <div className={s.center}>
    <section>
      <div className={s.heading}>
        <div><h2 translate="no">{supported?device.name:'DualSense / DualSense Edge'}</h2>
          {(!supported||panel==='lights')&&<p>{supported?(status?.emitting?'映射运行中，保存灯光后生效。':'启动映射后应用灯光。'):'请在设备输入中选择实体 DualSense 或 Edge 并开始观察。'}</p>}</div>
        <button type="button" className="secondary-btn" onClick={devices}>设备输入</button>
      </div>
    </section>
    <div ref={motion.nav} className={s.tabs} role="group" aria-label="DualSense 控制中心">
      {panels.map(([id,label])=><button key={id} type="button" aria-pressed={panel===id}
        onClick={()=>show(id)}>{t(label)}{id==='lights'&&dirty?' •':''}</button>)}
    </div>
    {panel==='lights'&&<section className="app-card">
      <div className={s.heading}><h2>灯光与指示灯</h2>
        <div className={s.line}>
          <button type="button" className="secondary-btn" disabled={busy} onClick={()=>edit(defaults)}>恢复默认</button>
          <button type="button" className="primary-btn" disabled={busy||!dirty} onClick={()=>save(lights)}>保存灯光</button>
        </div>
      </div>
      {status?.light_error&&<p role="alert">手柄灯光写入失败，请检查连接或恢复默认灯光。</p>}
      <p>灯光设置适用于所有配置中的实体 DualSense。停止映射或禁用插件后释放控制。</p>
      <fieldset disabled={busy} className={s.fields}>
        <label>灯条模式<select value={lights.mode} onChange={e=>patch({mode:e.target.value as ControllerLights['mode']})}>
          {modes.map(([key,name])=><option key={key} value={key}>{t(name)}</option>)}
        </select></label>
        {custom&&<>
          {lights.mode!=='rainbow'&&<label>灯条颜色<input type="color" value={hex(lights.color)} onChange={e=>patch({color:e.target.value.slice(1).match(/../g)!.map(v=>parseInt(v,16))})}/></label>}
          {['rainbow','breathe'].includes(lights.mode)&&<label>循环周期<div className={s.line}>
            <input type="range" min="1" max="20" value={lights.period_secs} onChange={e=>patch({period_secs:Number(e.target.value)})}/>{lights.period_secs} s
          </div></label>}
          <label>灯条亮度<div className={s.line}><input type="range" min="0" max="100" value={lights.brightness} onChange={e=>patch({brightness:Number(e.target.value)})}/>{lights.brightness}%</div></label>
        </>}
        <label>玩家指示灯<select value={lights.player_battery?'battery':lights.player??''}
          onChange={e=>patch({player_battery:e.target.value==='battery',player:!e.target.value||e.target.value==='battery'?null:Number(e.target.value)})}>
          <option value="battery">电量联动</option>
          <option value="">不接管</option><option value="0">关闭</option>{[1,2,3,4].map(n=><option key={n} value={n}>P{n}</option>)}
        </select></label>
        <label>麦克风指示灯<select value={lights.mic_led??''} onChange={e=>patch({mic_led:e.target.value===''?null:Number(e.target.value)})}>
          <option value="">不接管</option><option value="0">关闭</option><option value="1">常亮</option><option value="2">呼吸</option>
        </select></label>
      </fieldset>
      {lights.mode==='pressure'&&<p>取左右扳机中较深的行程，从所选颜色逐渐过渡到红色。</p>}
      {lights.player_battery&&<p>每格代表 25% 电量。无法读取电量时不接管玩家灯。</p>}
      {lights.mode==='layer'&&<p>启用映射层时显示紫色，回到基础层时恢复所选颜色。</p>}
      {lights.mode==='battery'&&<p>电量超过 50% 显示绿色，21–50% 显示橙色，20% 及以下显示红色。无法读取电量时使用所选颜色。</p>}
      <p>麦克风指示灯仅控制灯光，不改变录音状态。</p>
    </section>}
    {panel==='audio'&&!supported&&<section className="app-card">请在设备输入中选择实体 DualSense 或 Edge 并开始观察。</section>}
    {panel==='audio'&&supported&&<section className="app-card">
      <h2>手柄音频</h2><p>只调整 Windows 中匹配该手柄的音频设备。更改会保留，部分连接方式不提供音频。</p>
      <AudioEndpoint key={device.id+'mic'} deviceId={device.id} mic/>
      <AudioEndpoint key={device.id+'speaker'} deviceId={device.id} mic={false}/>
    </section>}
    {panel!=='lights'&&panel!=='audio'&&!editor&&<section className="app-card">请先选择配置</section>}
    {panel==='triggers'&&editor&&<section className="app-card">
      <h2>{t('自适应扳机')} · <span translate="no">{profile}</span></h2>
      <p>以下选项与当前游戏配置共用，修改后请保存或应用配置。</p>
      <CenterTriggers key={editor.profileId} editor={{...editor,device:supported?device:undefined}} travel={triggers}/>
    </section>}
    {panel==='touch'&&touch&&<section className="app-card">
      <h2>{t('触控设置')} · <span translate="no">{profile}</span></h2>
      <p>以下选项与当前游戏配置共用，修改后请保存或应用配置。</p>
      {touch}
    </section>}
    {panel==='feedback'&&children&&<section className="app-card">
      <div className={s.heading}><h2>{t('游戏反馈')} · <span translate="no">{profile}</span></h2>
        <button type="button" className="secondary-btn" onClick={()=>show('triggers')}>调整自适应扳机</button>
      </div>
      <p>以下选项与当前游戏配置共用，修改后请保存或应用配置。</p>
      {children}
    </section>}
  </div>;
}
