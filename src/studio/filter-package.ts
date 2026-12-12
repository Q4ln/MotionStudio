import type {CustomFilter} from '../types';

export type Ranges=Record<string,{min:number;max:number;step:number}>;
export type FilterPackage=Omit<CustomFilter,'id'|'enabled'> & {format:'msfilter-v1';version:string;ranges:Ranges};
const valid=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=1e6;
const record=(value:unknown)=>value!==null&&typeof value==='object'&&!Array.isArray(value);
export function parseFilter(value:unknown):FilterPackage{
  const f=value as FilterPackage;
  const fail=()=>{throw Error('无效的 .msfilter 文件或不支持的版本。')};
  if(!record(f)||f.format!=='msfilter-v1'||f.api_version!==1||typeof f.version!=='string'||!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(f.version)
    ||typeof f.name!=='string'||!f.name.trim()||f.name.length>100||typeof f.source!=='string'||!f.source.trim()
    ||new TextEncoder().encode(f.source).length>32768||!['raw_gyro','before_builtin','after_builtin'].includes(f.stage)
    ||f.requires_accel!==undefined&&typeof f.requires_accel!=='boolean'||!record(f.params)||Object.keys(f.params).length>32
    ||f.ranges!==undefined&&!record(f.ranges))fail();
  for(const [key,n] of Object.entries(f.params))if(!/^[A-Za-z0-9_]{1,48}$/.test(key)||key==='__proto__'||!valid(n))fail();
  const ranges:Ranges={};
  for(const [key,r] of Object.entries(f.ranges??{})){
    if(!Object.hasOwn(f.params,key)||!record(r)||![r.min,r.max,r.step].every(valid)||r.step<=0||r.min>=r.max||f.params[key]<r.min||f.params[key]>r.max)fail();
    ranges[key]={min:r.min,max:r.max,step:r.step};
  }
  return {format:'msfilter-v1',api_version:1,name:f.name,version:f.version,stage:f.stage,source:f.source,params:f.params,requires_accel:!!f.requires_accel,ranges};
}

export function instantiate({name,stage,source,params,requires_accel}:FilterPackage):CustomFilter{
  return {id:crypto.randomUUID(),api_version:1,enabled:false,name,stage,source,params:{...params},requires_accel};
}

export function exportFilter(f:CustomFilter,library:FilterPackage[]){
  const prev=library.find(p=>p.source===f.source&&p.name===f.name&&p.stage===f.stage);
  const ranges=Object.fromEntries(Object.entries(prev?.ranges??{}).filter(([key,r])=>f.params[key]>=r.min&&f.params[key]<=r.max));
  return parseFilter({...f,format:'msfilter-v1',version:prev?.version??'1.0.0',ranges});
}
