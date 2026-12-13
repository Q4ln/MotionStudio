import {invoke} from '@tauri-apps/api/core';
import {parseFilter,type FilterPackage} from './studio/filter-package';
import {t} from './i18n';

export type ShareRecord={code:string;expires:number;kind:'profile'|'game'|'filter';title:string;days:number};
export const cloud=<T>(action:string,args:Record<string,unknown>={})=>invoke<T>('cloud_share',{action,...args});
export const shareLink=(code:string)=>'https://ms-share-xxnaqnbp.sealosbja.site/s/'+code;
export const kinds={profile:'单份配置',game:'整组配置',filter:'滤波器'};
export function shareText(item:ShareRecord){
  return ['Motion Studio · '+t(kinds[item.kind]),item.title,item.code,t('有效期至')+' '+new Date(item.expires).toLocaleDateString(),t('打开 Motion Studio → 导入配置 → 粘贴并预览')].join('\n');
}
export function extractCode(input:string){
  const value=input.trim();
  if(value.startsWith('MS1.')||value.startsWith('MSG1.'))return value;
  const codes=new Set(value.toUpperCase().match(/(?<![A-Z0-9])MS-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}(?![A-Z0-9])/g));
  if(codes.size>1)throw Error(t('检测到多个分享码，请只保留一个。'));
  return [...codes][0]??value;
}
export const isCloudCode=(s:string)=>/^MS-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/.test(s);
export async function readFilters(){
  const raw=await invoke<string|null>('filter_library',{action:'list'});
  return (JSON.parse(raw??'[]') as unknown[]).map(parseFilter);
}
export async function addSharedFilter(filter:FilterPackage){
  const old=await readFilters();
  const next=[filter,...old.filter(f=>JSON.stringify(filter)!==JSON.stringify(f))];
  await invoke('filter_library',{action:'save',content:JSON.stringify(next)});
}
