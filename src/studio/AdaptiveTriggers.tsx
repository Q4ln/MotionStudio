import {TriggerTravel} from './LiveInputPreview';
import {TriggerPreview,type PreviewProps} from './TriggerPreview';
import {inputConfig} from '../controller-input';
import type {AdaptiveTrigger,Profile} from '../types';
import {t} from '../i18n';
import type {MotionUpdate} from './AdvancedMotion';
import {Range} from './Controls';
import {SettingField,SettingLabel,SettingSection} from './SettingLayout';
import styles from './MotionControls.module.css';

const defaults:AdaptiveTrigger={mode:'game',sync:'manual',start:2,end:6,strength:4,snap:4,frequency:20};
const modes:Record<AdaptiveTrigger['mode'],string>={
  progressive:'渐进阻力',game:'跟随游戏',off:'关闭效果',resistance:'持续阻力',click:'段落感',bow:'拉弓',vibration:'扳机振动',
};
const presets:Record<string,AdaptiveTrigger>={
  '原生自由行程':{...defaults,mode:'off'},
  '轻阻力':{...defaults,mode:'resistance',strength:2},
  '重阻力':{...defaults,mode:'resistance',strength:7},
  '短行程段落':{...defaults,mode:'click',end:3,strength:5},
  '双阶段扳机':{...defaults,mode:'click',sync:'both',end:8,strength:5},
  '渐进式刹车':{...defaults,mode:'progressive',start:1,strength:8},
  '脉冲振动':{...defaults,mode:'vibration',start:3,frequency:12,strength:3},
};
const syncModes={manual:'手动位置',soft:'同步轻拉',full:'同步全拉',both:'同步轻拉和全拉'};
const sides=['left_trigger','right_trigger'] as const;

export function AdaptiveTriggers({profile,update,...preview}:PreviewProps & {
  profile:Profile;update:MotionUpdate;
}){
  const {device}=preview;
  const input=inputConfig(profile);
  const stages=profile.trigger_stages;
  const supported=device?.gamepad && device.origin!=='virtual' && device.vendor===0x054c
    && (device.product===0x0ce6 || device.product===0x0df2);
  const custom=sides.some(side=>(profile.feedback?.[side]?.mode??'game')!=='game');
  return <SettingSection id="adaptive-triggers" title="DualSense 自适应扳机"
    summary="L2 / R2" defaultOpen={!!supported||custom}>
    <p className={styles.hint}>{supported?'应用配置并启动映射后生效。停止映射会解除自定义效果。':'可以提前配置，连接 DualSense 或 DualSense Edge 后生效。'}</p>
    <p className={styles.hint}>跟随游戏时由游戏控制该侧扳机。自定义效果也适用于键鼠映射，不会改变轻拉和全拉阈值。</p>
    {supported&&<TriggerPreview profile={profile} {...preview}/>}
    <div className={styles.triggerSides}>
      {sides.map(side=>{
        const config={...defaults,...profile.feedback?.[side]};
        const {mode,start,end}=config;
        const span=mode==='click'||mode==='bow';
        const left=side==='left_trigger';
        const min=left?input.ltrig_min:input.rtrig_min;
        const max=left?input.ltrig_max:input.rtrig_max;
        const threshold=stages?.soft_threshold??0.25;
        const soft=min+(max-min)*Math.max(0.02,threshold);
        const full=(left?stages?.left_mode:stages?.right_mode)!=='no_full';
        const sync=config.sync??'manual';
        const syncSoft=sync==='soft'||sync==='both';
        const syncFull=sync==='full'||sync==='both';
        const fixedStart=syncSoft&&threshold>=0||!span&&syncFull&&full;
        const fixedEnd=span&&syncFull&&full;
        const lo=mode==='click'?2:0;
        const zone=(v:number)=>Math.floor(v*10+0.500001);
        const rawStart=syncSoft&&threshold>=0?zone(soft):!span&&sync==='full'&&full?zone(max):start;
        const bound=fixedEnd&&sync==='full'?Math.min(7,zone(max)-1):span?7:9;
        const actualStart=Math.max(lo,Math.min(rawStart,bound));
        const actualEnd=Math.max(actualStart+1,fixedEnd?Math.min(8,zone(max)):end);
        const preset=Object.keys(presets).find(name=>Object.entries(presets[name]).every(([k,v])=>config[k as keyof AdaptiveTrigger]===v));
        const path='feedback.'+side;
        const label=side==='left_trigger'?'L2 左扳机效果':'R2 右扳机效果';
        const set=(patch:Partial<AdaptiveTrigger>)=>update(draft=>{
          const next={...config,...patch};
          if(patch.end!==undefined&&sync==='soft'&&threshold>=0)next.start=Math.min(next.start,patch.end-1);
          if(next.sync==='both'&&next.mode!=='click'&&next.mode!=='bow')next.sync='soft';
          if(next.mode==='click'||next.mode==='bow'){
            next.start=Math.min(7,Math.max(next.mode==='click'?2:0,next.start));
            next.end=Math.max(next.start+1,next.end);
          }
          draft.feedback??={rumble_enabled:true,rumble_gain:1,lightbar_enabled:true};
          draft.feedback[side]=next;
        });
        return <div key={side} className={styles.group}>
          <TriggerTravel device={device} status={preview.status} left={left}
            start={mode==='game'||mode==='off'?undefined:actualStart} end={span?actualEnd:undefined}/>
          <label className="studio-field">{left?'L2 手感预设':'R2 手感预设'}
            <select value={preset??''} onChange={e=>set(presets[e.currentTarget.value])}>
              <option value="" disabled>自定义手感</option>
              {Object.keys(presets).map(name=><option key={name} value={name}>{t(name)}</option>)}
            </select>
          </label>
          <SettingField label={label} path={path}><div className="studio-field">
            <SettingLabel label={label}/>
            <select aria-label={label} value={mode} onChange={e=>set({mode:e.currentTarget.value as AdaptiveTrigger['mode']})}>
              {Object.entries(modes).map(([key,name])=><option key={key} value={key}>{t(name)}</option>)}
            </select>
          </div></SettingField>
          {mode!=='game'&&mode!=='off'&&<>
            <SettingField label="位置同步" path={path+'.sync'}><label className="studio-field">位置同步
              <select value={sync} onChange={e=>set({sync:e.currentTarget.value as AdaptiveTrigger['sync']})}>
                {Object.entries(syncModes).filter(([key])=>span||key!=='both').map(([key,name])=><option key={key} value={key}>{t(name)}</option>)}
              </select>
            </label></SettingField>
            {sync!=='manual'&&<div className={styles.hint}>
              {syncSoft&&<div>{threshold<0?'动态轻拉没有固定位置，使用手动起点。':t('轻拉位置 {0}%').replace('{0}',String(Math.round(soft*100)))}</div>}
              {syncFull&&<div>{!full?'仅轻拉模式没有全拉点，使用手动位置。':t('全拉位置 {0}%').replace('{0}',String(Math.round(max*100)))}</div>}
              <div>{t('实际反馈起点 {0}%').replace('{0}',String(actualStart*10))}
                {span&&t('，释放位置 {0}%').replace('{0}',String(actualEnd*10))}</div>
              <div>反馈位置受硬件档位限制，不改变动作触发位置。</div>
            </div>}
            {!fixedStart&&<Range label="阻力起点" settingPath={path+'.start'} value={actualStart*10} min={mode==='click'?20:0} max={Math.max(lo,bound)*10} step={10} unit="%" onChange={v=>set({start:Math.round(v/10)})}/>}
            {span&&!fixedEnd&&<Range label="释放位置" settingPath={path+'.end'} value={actualEnd*10} min={(actualStart+1)*10} max={80} step={10} unit="%" onChange={v=>set({end:Math.round(v/10)})}/>}
            {mode==='progressive'&&<p className={styles.hint}>阻力从最轻一档逐渐增加到设定强度。</p>}
            <Range label={mode==='vibration'?'扳机振幅':'扳机阻力'} settingPath={path+'.strength'} value={config.strength} min={1} max={8} step={1} onChange={strength=>set({strength:Math.round(strength)})}/>
            {mode==='bow'&&<Range label="回弹力度" settingPath={path+'.snap'} value={config.snap} min={1} max={8} step={1} onChange={snap=>set({snap:Math.round(snap)})}/>}
            {mode==='vibration'&&<Range label="扳机振动频率" settingPath={path+'.frequency'} value={config.frequency} min={1} max={255} step={1} unit=" Hz" onChange={frequency=>set({frequency:Math.round(frequency)})}/>}
          </>}
        </div>;
      })}
    </div>
  </SettingSection>;
}
