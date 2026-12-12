import type {Entry, Profile} from './types';

export const groups = {
  aim: '灵敏度与反转',
  space: '坐标空间与握持角度',
  speed: '体感加速曲线',
  steady: '平滑、防抖与刹车',
  left: '左摇杆个人曲线',
  right: '右摇杆个人曲线',
} as const;
export type Group = keyof typeof groups;
export const allGroups = Object.keys(groups) as Group[];

// Keep the allowlist here for both read and write. Never copy activation,
// game calibration, input hardware settings, scripts, or action bindings.
const fields = {
  aim: ['sensitivity','vertical_ratio','invert_y','motion.invert_x'],
  space: ['motion.space','motion.hold_angles','motion.roll_contribution','jsm_response.mouse_x_axes','jsm_response.mouse_y_axes'],
  speed: ['acceleration'],
  steady: ['smoothing_ms','noise_threshold',
    ...['smooth_axis','euro_axis','idle_axis','snap_axis','brake_axis','smoothing','decay_threshold',
      'one_euro_cutoff','one_euro_beta','angle_snap','angle_snap_ease','brake_strength','brake_threshold',
      'cutoff_dps','recovery_ms','noise_gate'].map(k=>'motion.'+k),
    ...['smoothing_enabled','smooth_time_ms','smooth_threshold_dps','decay_smoothing','one_euro','cutoff_recovery_dps'].map(k=>'jsm_response.'+k)],
  left: ['left'], right: ['right'],
};
type Values = Record<string,unknown>;
export type Feel = Record<Group,Values>;
export type Preset = {id:string; name:string; feel:Feel};
export type Link = {preset:string; parts:Group[]; baseline:Partial<Feel>};
export type Library = {presets:Preset[]; links:Record<string,Link>};
const key = 'motion-studio.feel.v1';

export function readLibrary():Library {
  const raw = localStorage.getItem(key);
  if (!raw) return {presets:[],links:{}};
  const data = JSON.parse(raw) as Library;
  if (!Array.isArray(data.presets) || !data.links ||
      data.presets.some(p=>!p.name || !p.id || !allGroups.every(g=>p.feel?.[g])) ||
      Object.values(data.links).some(l=>!l.baseline || !Array.isArray(l.parts) || !l.parts.every(g=>allGroups.includes(g))))
    throw Error('Invalid personal presets');
  return data;
}
// Shares contain only the six allowlisted groups, never a full profile.
export function unpackPreset(content:string,target:Profile):Preset {
  const item=JSON.parse(content);
  if(item?.version!==1 || typeof item.name!=='string' || !item.name.trim() || item.name.length>48 ||
    !allGroups.every(g=>item.feel?.[g] && typeof item.feel[g]==='object' &&
      Object.keys(item.feel[g]).every(k=>fields[g].includes(k)))) throw Error('Invalid MSF1 preset');
  const normalized=extract(applyFeel(target,item.feel,allGroups));
  if(!same(normalized,item.feel))throw Error('Incomplete MSF1 preset');
  return {id:crypto.randomUUID(),name:item.name.trim(),feel:normalized};
}

function location(p:Profile, group:Group, field:string, create=false):[Values|undefined,string] {
  if(group==='left'||group==='right') return [create ? p.stick_curves??={} : p.stick_curves, field];
  const [name,sub] = field.split('.');
  if(!sub) return [p.gyro, name];
  if(name==='motion') return [p.gyro.motion,sub];
  return [create ? p.gyro.jsm_response??={} : p.gyro.jsm_response,sub];
}

export function extract(p:Profile):Feel {
  const result = {} as Feel;
  for(const group of allGroups) {
    const values:Values = {};
    for(const field of fields[group]) {
      const [obj,k] = location(p,group,field);
      let v = obj?.[k];
      if(field==='jsm_response.cutoff_recovery_dps') v ??= 0;
      if(v!==undefined && v!==null) values[field]=structuredClone(v);
    }
    result[group]=values;
  }
  return result;
}

export function applyFeel(p:Profile,feel:Feel,parts:Group[]):Profile {
  const next = structuredClone(p);
  for(const group of parts) for(const field of fields[group]) {
    const value = feel[group][field];
    const [obj,k] = location(next,group,field,value!==undefined);
    if(obj && value===undefined) delete obj[k];
    else if(obj) obj[k]=structuredClone(value);
  }
  return next;
}

function same(a:unknown,b:unknown):boolean {
  if(a===b) return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object') return false;
  return Object.keys(a).length===Object.keys(b).length &&
    Object.entries(a).every(([k,v])=>same(v,(b as Values)[k]));
}
export function planSync(entry:Entry,link:Link,preset:Preset) {
  const now = extract(entry.profile);
  const local = link.parts.filter(g=>!same(now[g],link.baseline[g])&&!same(now[g],preset.feel[g]));
  const changes = link.parts.filter(g=>!local.includes(g)&&!same(now[g],preset.feel[g]));
  return {entry,local,changes};
}
export function linkTo(preset:Preset,parts:Group[],saved:Profile,previous?:Link,local:Group[]=[]) {
  const baseline:Partial<Feel> = {};
  const now = extract(saved);
  for(const g of parts) baseline[g] = local.includes(g) ? previous?.baseline[g] : now[g];
  return {preset:preset.id,parts,baseline};
}

export function aimSummary(feel:Feel) {
  return Number(feel.aim.sensitivity).toFixed(2)+'×  /  '+Number(feel.aim.vertical_ratio).toFixed(2)+'×';
}
