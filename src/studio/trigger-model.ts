import type {AdaptiveTrigger,Profile,TriggerStageMode,TriggerStagesConfig} from '../types';
import {inputConfig,inputDefaults} from '../controller-input';

export type Side='left'|'right';
export const sides:Side[]=['left','right'];
export const stageDefaults:TriggerStagesConfig={left_mode:'no_skip',right_mode:'no_skip',soft_threshold:0.25,skip_delay_ms:150};
export const defaultEffect:AdaptiveTrigger={mode:'game',sync:'manual',start:2,end:6,strength:4,snap:4,frequency:20};
export type Travel={min:number;max:number;digital:boolean;point:number;soft:number;rule:TriggerStageMode;effect:AdaptiveTrigger};
export type Change=(patch:Partial<Travel>)=>void;
export function keys(side:Side){
  const prefix=side==='left'?'ltrig':'rtrig';
  return {min:`${prefix}_min`,max:`${prefix}_max`,digital:`${prefix}_digital`,point:`${prefix}_digital_threshold`,
    soft:`${side}_soft_threshold`,rule:`${side}_mode`,effect:`${side}_trigger`} as const;
}
export function readSide(profile:Profile,side:Side):Travel {
  const k=keys(side),input=inputConfig(profile),stages=profile.trigger_stages??stageDefaults;
  return {min:input[k.min],max:input[k.max],digital:input[k.digital]??input.digital_triggers,point:input[k.point],
    soft:stages[k.soft]??stages.soft_threshold,rule:stages[k.rule],effect:{...defaultEffect,...profile.feedback?.[k.effect]}};
}

export function writeSide(profile:Profile,side:Side,patch:Partial<Travel>){
  const k=keys(side);
  if(patch.min!=null||patch.max!=null||patch.digital!=null||patch.point!=null){
    const input=inputConfig(profile);
    if(patch.min!=null)input[k.min]=patch.min;
    if(patch.max!=null)input[k.max]=patch.max;
    if(patch.digital!=null)input[k.digital]=patch.digital;
    if(patch.point!=null)input[k.point]=patch.point;
    profile.input=input;
  }
  if(patch.soft!=null||patch.rule!=null){
    const stages=profile.trigger_stages??={...stageDefaults};
    if(patch.soft!=null)stages[k.soft]=patch.soft;
    if(patch.rule!=null)stages[k.rule]=patch.rule;
  }
  if(patch.effect){
    profile.feedback??={rumble_enabled:true,rumble_gain:1,lightbar_enabled:true};
    profile.feedback[k.effect]={...patch.effect};
  }
}

export const names={standard:'标准扳机',short:'短行程',digital:'数字扳机',dual:'双阶段',progressive:'渐进阻力',custom:'自定义'};
export type Preset=keyof typeof names;
export function preset(key:Exclude<Preset,'custom'>):Travel {
  const base:Travel={min:0,max:1,digital:false,point:inputDefaults().ltrig_digital_threshold,soft:0.25,rule:'no_skip',effect:{...defaultEffect}};
  switch(key){
    case 'short':return {...base,min:0.02,max:0.1,effect:{...defaultEffect,mode:'resistance',start:1,strength:8,sync:'full'}};
    case 'digital':return {...base,digital:true,point:0.05,effect:{...defaultEffect,mode:'resistance',start:1,strength:8}};
    case 'dual':return {...base,max:0.8,soft:0.375,rule:'no_skip_exclusive',effect:{...defaultEffect,mode:'click',start:3,end:8,sync:'both',strength:5}};
    case 'progressive':return {...base,effect:{...defaultEffect,mode:'progressive',start:1,strength:8}};
    case 'standard':return base;
  }
}
export function infer(v:Travel):Preset {
  if(v.digital)return 'digital';
  if(v.effect.mode==='progressive')return 'progressive';
  if(v.effect.sync==='both'||v.rule==='no_skip_exclusive')return 'dual';
  if(v.max<=0.3)return 'short';
  if(v.min===0&&v.max===1&&v.effect.mode==='game'&&v.rule==='no_skip'&&v.soft===0.25)return 'standard';
  return 'custom';
}
export const softPoint=(v:Travel)=>v.min+(v.max-v.min)*Math.max(0.02,v.soft);
export const pct=(n:number)=>Math.round(n*100);
export function estimate(raw:number,v:Travel){
  const value=Math.max(0,Math.min(1,(raw-v.min)/(v.max-v.min)));
  // Match FlexInput trigger_edges on first pull. Live output also includes hysteresis.
  const press=v.point>=1-1e-6?1:v.point+1e-5;
  return v.digital?Number(value>=press):value;
}

// Match adaptive::Trigger::synced for the draft display, without moving action boundaries.
export function zones(v:Travel){
  const {mode,start,end,sync}=v.effect;
  const span=mode==='bow'||mode==='click',lo=mode==='click'?2:0;
  const soft=(sync==='soft'||sync==='both')&&v.soft>=0;
  const full=(sync==='full'||sync==='both')&&v.rule!=='no_full';
  const zone=(x:number)=>Math.floor(x*10+0.500001);
  const high=span?(sync==='full'&&full?Math.max(lo,Math.min(7,zone(v.max)-1)):7):9;
  const from=Math.max(lo,Math.min(high,soft?zone(softPoint(v)):!span&&full?zone(v.max):start));
  return {span,lo,high,from,to:Math.max(from+1,full?Math.min(8,zone(v.max)):end),
    fixedStart:soft||!span&&full,fixedEnd:span&&full};
}
