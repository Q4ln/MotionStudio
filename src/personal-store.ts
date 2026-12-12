import {invoke} from '@tauri-apps/api/core';

export type FileState<T>={data:T;revision:string|null;recovered?:boolean};
export const readPersonal=<T>(kind:'reports')=>invoke<FileState<T>|null>('personal_read',{kind});
export const savePersonal=<T>(kind:'reports',data:T,expected:string|null)=>
  invoke<string>('personal_write',{kind,data,expected});
