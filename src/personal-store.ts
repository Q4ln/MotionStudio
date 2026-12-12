import {invoke} from '@tauri-apps/api/core';
import {readLibrary,type Library} from './feel';

export type FileState<T>={data:T;revision:string|null;recovered?:boolean};
type Kind='library'|'reports'|'games';
export const readPersonal=<T>(kind:Kind)=>invoke<FileState<T>|null>('personal_read',{kind});
export const savePersonal=<T>(kind:Kind,data:T,expected:string|null)=>
  invoke<string>('personal_write',{kind,data,expected});

let migration:Promise<FileState<Library>>|undefined;
export function openLibrary() {
  return migration??=(async()=>{
    const current=await readPersonal<Library>('library');
    if(current)return current;
    const data=readLibrary();
    if(!data.presets.length)return {data,revision:null};
    const revision=await savePersonal('library',data,null);
    return {data,revision};
  })().finally(()=>{migration=undefined});
}
