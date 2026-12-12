import {useEffect,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {Dialog} from './Controls';
import s from './SettingsPage.module.css';
import type {StudioUpdate} from './software-update';

const labels={desktop:'桌面快捷方式',menu:'开始菜单快捷方式',startup:'登录 Windows 时启动'};
const names={portable:'独立便携版',installed:'安装版',development:'开发版'};
const actions={restore:'恢复备份并重启',import:'导入安装版配置并重启',rollback:'回退版本并重启'};
type Action=keyof typeof actions;
type Info={mode:keyof typeof names;entry:string;data:string;version:string;managed:boolean;custom:boolean;canImport:boolean;
  previous?:string;tray:boolean;links:Record<keyof typeof labels,'on'|'off'|'moved'|'conflict'|'unavailable'>;backups:{id:string;time:number}[]};

export function SystemIntegration({blocked,update}:{
  blocked:string|null;update:StudioUpdate
}){
  const [info,set]=useState<Info>();
  const [busy,working]=useState(false);
  const [error,fail]=useState('');
  const [confirm,ask]=useState<Action>();
  const [selected,select]=useState('');
  async function run(action:string,kind=''){
    working(true);fail('');
    try{
      const next=await invoke<Info>('system_integration',{action,kind});
      if(next)set(next);
      if(action==='backup')select('');
    }catch(e){fail(String(e))}
    finally{working(false)}
  }
  useEffect(()=>{void run('status')},[]);
  const backup=info?.backups.find(b=>b.id===selected)??info?.backups[0];
  return <div className={s.page}>
    {error&&<div className={s.error} role="alert">{error}</div>}
    {info&&<section className={s.section}>
      <div className={s.heading}><h2>{names[info.mode]} · v{info.version}</h2>
        <button className="secondary-btn" disabled={busy} onClick={()=>void run('status')}>刷新状态</button></div>
      {info.managed&&<p>配置与插件保存在 Data 目录。移动时请先退出程序，整体移动文件夹，再修复快捷方式。</p>}
      {(['entry','data'] as const).map(key=><div className={s.settingRow} key={key}>
        <div className={s.driverInfo}><strong>{key==='entry'?'启动程序':'配置目录'}</strong>
          <p translate="no" style={{overflowWrap:'anywhere'}}>{info[key]}</p></div>
        <button className="secondary-btn" disabled={busy} onClick={()=>void run(key==='entry'?'folder':'data')}>{key==='entry'?'打开程序目录':'打开配置目录'}</button>
      </div>)}
    </section>}
    {info&&<>
      <section className={s.section}>
        <div className={s.heading}><h2>Windows 快捷方式与启动</h2></div>
        {info.custom?<p>开发版或自定义数据目录下不创建系统快捷方式。</p>:<>
          <p>只管理当前用户为此副本创建的快捷方式。切换版本前请先从托盘退出。</p>
          {(Object.keys(labels) as (keyof typeof labels)[]).map(kind=>{
            const value=info.links[kind],on=value==='on',startup=kind==='startup';
            return <div key={kind} className={s.settingRow}>
              <div className={s.driverInfo}><strong>{labels[kind]}</strong>
                {value==='conflict'&&<p>同名快捷方式已存在，未更改。</p>}
                {value==='unavailable'&&<p>系统目录不可用</p>}
                {value==='moved'&&<p>程序目录已更改</p>}
              </div>
              {startup&&on&&<label className={s.check}><input type="checkbox" checked={info.tray} disabled={busy}
                onChange={()=>void run(info.tray?'enable':'tray',kind)}/>启动后最小化到托盘</label>}
              {value==='moved'&&<button disabled={busy} className="secondary-btn" onClick={()=>void run(startup&&info.tray?'tray':'enable',kind)}>修复</button>}
              {value!=='unavailable'&&value!=='conflict'&&<button className="secondary-btn" disabled={busy}
                onClick={()=>void run(value==='off'?'enable':'disable',kind)}>{startup?(value==='off'?'开启':'关闭'):(value==='off'?'创建':'移除')}</button>}
            </div>
          })}
        </>}
      </section>
      <section className={s.section}>
        <div className={s.heading}><h2>版本与数据</h2></div>
        {info.mode!=='development'&&<label className={s.check}><input type="checkbox" checked={update.auto} onChange={e=>update.setAuto(e.target.checked)}/>启动时自动检查更新</label>}
        {info.managed&&<>
          <p>备份包含已保存的配置、个人手感、训练记录和设置。恢复或导入前会保留当前数据，驱动和快捷方式不变。</p>
          <div className={s.settingRow}>
            <button className="secondary-btn" disabled={busy||!!blocked} onClick={()=>void run('backup')}>创建备份</button>
            {info.canImport&&<button className="secondary-btn" disabled={busy||!!blocked} onClick={()=>ask('import')}>{actions.import}</button>}
            {info.previous&&<button className="secondary-btn" disabled={busy||!!blocked} onClick={()=>ask('rollback')}>{actions.rollback} · v{info.previous}</button>}
          </div>
          {backup&&<div className={s.settingRow}><label className={s.field}>选择备份<select value={backup.id} onChange={e=>select(e.target.value)}>
            {info.backups.map(b=><option key={b.id} value={b.id}>{new Date(b.time).toLocaleString()} · {b.id.slice(0,6)}</option>)}</select></label>
            <button className="secondary-btn" disabled={busy||!!blocked} onClick={()=>ask('restore')}>{actions.restore}</button></div>}
          {blocked&&<p>{blocked}</p>}
        </>}
      </section>
    </>}
    {confirm&&<Dialog title={actions[confirm]} onClose={()=>ask(undefined)} description={confirm==='rollback'?'映射将停止。切换程序版本不会恢复旧配置。':'映射将停止，当前配置会被备份并替换。安装版数据不会被修改。'}
      onSubmit={()=>{if(!blocked){void run(confirm,backup?.id);ask(undefined)}}}
      actions={<><button type="button" className="secondary-btn" onClick={()=>ask(undefined)}>取消</button>
        <button type="submit" className="primary-btn" disabled={!!blocked||busy}>{actions[confirm]}</button></>}>
      <p>{confirm==='restore'&&backup?new Date(backup.time).toLocaleString():confirm==='rollback'?'v'+info?.previous:info?.data}</p>
    </Dialog>}
  </div>
}
