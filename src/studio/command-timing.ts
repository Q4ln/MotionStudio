import {MAX_DELAY_MS} from '../mapping-triggers';
import type {TriggerSettings} from '../types';

export type Edge = 'start'|'end'|'move';
export type TimingPatch = Pick<TriggerSettings,'start_delay_ms'|'end_delay_ms'|'trigger_ms'|'trigger'>;

// One recognized gesture per row. Arbitration and the real clocks stay in FlexInput.
export function previewWindow(v:TriggerSettings, hold:number) {
  const mode=v.trigger??'down', ms=v.trigger_ms??250;
  const from=mode==='long'?ms:mode==='on_release'||mode==='short'?hold:0;
  const skipped=mode==='long'&&hold<ms || mode==='short'&&hold>ms;
  const start=from+(v.start_delay_ms??0);
  const duration=mode==='on_press'||mode==='on_release'?ms:mode==='short'?hold:
    mode==='long'&&v.sustain===false?10:0;
  // FlexInput emits a 10 ms pulse if the release edge itself reaches the long threshold.
  const release=mode==='long'&&hold===ms?hold+10:hold;
  const endBase=duration?start+duration:start>=release?start+Math.max(1,release-from):release;
  return {start,end:endBase+(v.end_delay_ms??0),skipped,open:!!v.toggle};
}

type Press = {start:number;end:number};

// Project the nominal edges of PressGate::sample_at / apply_turbo, after OutputDelay.
// The envelope stays editable even when its last half-cycle is released.
export function previewPresses(v:TriggerSettings,hold:number,span:number):Press[] {
  const w=previewWindow(v,hold);
  const until=w.open?span:Math.min(w.end,span);
  if(w.skipped || w.start>=until)return [];
  if(v.turbo_ms==null)return [{start:w.start,end:until}];
  const period=Math.max(20,v.turbo_ms);
  const presses:Press[]=[];
  for(let start=w.start;start<until;start+=period){
    presses.push({start,end:Math.min(start+period/2,until)});
  }
  return presses;
}

export function pressedIndex(presses:Press[],cursor:number) {
  return presses.findIndex(p=>p.start<=cursor && cursor<p.end);
}

export function dragTiming(v:TriggerSettings, hold:number, edge:Edge, delta:number, snap:number[], tolerance:number):TimingPatch {
  const w=previewWindow(v,hold);
  const origin=edge==='end'?w.end:w.start;
  const nearest=snap.reduce((best,t)=>Math.abs(t-origin-delta)<Math.abs(best-origin-delta)?t:best,Infinity);
  const move=Math.abs(nearest-origin-delta)<=tolerance?nearest-origin:Math.round(delta);
  const a=v.start_delay_ms??0, b=v.end_delay_ms??0;
  const clamp=(x:number)=>Math.max(0,Math.min(MAX_DELAY_MS,x));
  if(edge==='end')return {end_delay_ms:clamp(b+move)};
  if(edge==='start'||w.open)return {start_delay_ms:clamp(a+move)};
  // The end of a fixed pulse already follows its start.
  const start_delay_ms=clamp(a+move);
  const next=previewWindow({...v,start_delay_ms},hold);
  return {start_delay_ms,end_delay_ms:clamp(b+w.end+start_delay_ms-a-next.end)};
}
