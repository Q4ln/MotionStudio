import {invoke} from '@tauri-apps/api/core';
import {useState,useCallback,useEffect} from 'react';

export const grants={'device.read':'读取活动手柄信息','motion.read':'读取体感及姿态','input.read':'读取按键、摇杆、扳机与触摸板','storage.local':'保存插件独立数据'};
export type Grant=keyof typeof grants;
export type Manifest={id:string;name:string;author:string;description:string;version:string;permissions:Grant[]};
export type UserItem={manifest:Manifest;digest:string;enabled:boolean;pinned:boolean;directory?:string|null};
export type Project={package:{manifest:Manifest;html:string;css:string;js:string};storage:Record<string,unknown>;digest:string};
export const command=<T=unknown>(action:string,id='',arg?:unknown)=>invoke<T>('user_plugin',{action,id,arg});
export function useUserPlugins(native:boolean){
  const [state,set]=useState<{developer:boolean;items:UserItem[]}>({developer:false,items:[]});
  const [error,fail]=useState('');
  const refresh=useCallback(async()=>{
    if(!native)return;
    try{
      const data=await command<typeof state>('list');
      if(data&&Array.isArray(data.items))set(data);
    }catch(e){fail(String(e))}
  },[native]);
  useEffect(()=>{void refresh()},[refresh]);
  return {...state,refresh,error,fail};
}
export type UserManager=ReturnType<typeof useUserPlugins>;
