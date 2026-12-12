import {isPlugin} from './plugin-manager';
import type {ReactNode} from 'react';
import {StudioIcon} from './StudioIcon';
import s from './SystemTabs.module.css';

export const systemSections = {
  components: {label:'组件管理',description:'驱动安装、卸载与手柄隐藏',icon:'settings'},
  integration: {label:'系统集成',description:'快捷方式、开机启动和数据备份',icon:'folder'},
  plugins: {label:'插件',description:'安装、打开或卸载可选插件',icon:'overview'},
  settings: {label:'更新诊断',description:'软件更新、诊断日志与恢复',icon:'refresh'},
} as const;
export type SystemTab = keyof typeof systemSections;
const tabs = Object.keys(systemSections) as SystemTab[];

export function systemTabFor(page:string):SystemTab | undefined {
  return isPlugin(page) ? 'plugins' : tabs.find(tab=>tab===page);
}

export function SystemTabs({active,inPlugin,navigate,children}:{
  active:SystemTab;inPlugin:boolean;navigate:(page:SystemTab)=>void;children:ReactNode
}){
  return <>
    <div className={s.tabs} role="tablist" aria-label="系统设置" data-pad-zone="game-tabs"
      onKeyDown={event=>{
        const index=tabs.indexOf(active);
        const next=event.key==='ArrowRight' ? (index+1)%tabs.length
          : event.key==='ArrowLeft' ? (index+tabs.length-1)%tabs.length
          : event.key==='Home'?0:event.key==='End'?tabs.length-1:-1;
        if(next<0)return;
        event.preventDefault();
        event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next].focus();
        navigate(tabs[next]);
      }}>
      {tabs.map(tab=><button key={tab} type="button" role="tab" id={'system-tab-'+tab}
        aria-selected={active===tab} aria-current={active===tab?'page':undefined}
        aria-controls="system-panel" tabIndex={active===tab?0:-1} onClick={()=>navigate(tab)}>
        <StudioIcon name={systemSections[tab].icon} size={17}/>{systemSections[tab].label}
      </button>)}
    </div>
    <div role="tabpanel" id="system-panel" aria-labelledby={'system-tab-'+active} data-pad-zone="game-panel">
      {inPlugin&&<button className={'ghost-btn '+s.back} type="button" onClick={()=>navigate('plugins')}>
        <StudioIcon name="arrow" size={15}/>返回插件列表
      </button>}
      {children}
    </div>
  </>;
}
