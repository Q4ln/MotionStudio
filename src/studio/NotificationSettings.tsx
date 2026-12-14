import {useEffect,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import type {Notifications,Settings} from '../types';
import {t} from '../i18n';
import {PreferenceGroup} from './PreferenceGroup';
import styles from './PreferenceGroup.module.css';

export function NotificationSettings({settings,busy,onChange}:{settings:Settings;busy:boolean;onChange:(patch:Partial<Settings>)=>void}){
  const [overlayError,setOverlayError]=useState<string|null>(null);
  const [displays,setDisplays]=useState<{name:string;width:number;height:number}[]>([]);
  useEffect(()=>{
    if(!('__TAURI_INTERNALS__' in window))return;
    void invoke<typeof displays>('notification_displays').then(list=>setDisplays(list??[])).catch(()=>{});
  },[]);
  const defaults:Notifications={mapping:true,profile:true,fault:true,battery:true,connection:false,saved:false,software:false,plugins:false,monitor:null};
  const prefs={...defaults,...settings.notifications};
  const disabled=busy||settings.overlay_enabled===false;
  const categories=[
    ['mapping','映射开启与关闭'],['profile','切换配置'],['fault','映射异常'],['battery','低电量提醒'],
    ['connection','手柄连接与断开'],['saved','配置保存成功'],['software','软件有新版本'],['plugins','插件有可用更新']
  ] as const;
  return <PreferenceGroup id="system-notifications" title="软件通知" icon="bell">
      <label className={styles.toggle}><input type="checkbox" aria-label="启用软件通知"
          checked={settings.overlay_enabled!==false} disabled={busy} onChange={event=>onChange({overlay_enabled:event.target.checked})}/>启用软件通知</label>
      <p>选择需要在桌面显示的通知。更新提醒在检查发现新版本后显示。</p>
      <div className={styles.categories}>
        {categories.map(([key,label])=><label key={key}>
          <input type="checkbox" checked={prefs[key]&&(key!=='battery'||settings.battery_threshold!==0)} disabled={disabled}
            onChange={event=>onChange({notifications:{...prefs,[key]:event.target.checked},
              ...(key==='battery'&&settings.battery_threshold===0?{battery_threshold:20}:{})})}/>{t(label)}
        </label>)}
      </div>
      <label className={styles.field}>显示位置<select value={settings.overlay_position??'bottom_right'} disabled={disabled}
          onChange={event=>onChange({overlay_position:event.target.value as Settings['overlay_position']})}>
          <option value="top_left">左上角</option><option value="top_right">右上角</option>
          <option value="bottom_left">左下角</option><option value="bottom_right">右下角</option>
        </select></label>
      <label className={styles.field}>显示器<select disabled={disabled} value={prefs.monitor??''} onChange={event=>onChange({notifications:{...prefs,monitor:event.target.value||null}})}>
          <option value="">跟随前台窗口</option>
          {prefs.monitor&&!displays.some(d=>d.name===prefs.monitor)&&<option value={prefs.monitor}>上次使用的显示器（暂不可用）</option>}
          {displays.map(d=><option key={d.name} value={d.name}>{d.name} · {d.width} × {d.height}</option>)}
        </select></label>
      <label className={styles.field}>提醒电量<select value={settings.battery_threshold||20} disabled={disabled||!prefs.battery||settings.battery_threshold===0}
          onChange={event=>onChange({battery_threshold:Number(event.target.value)})}>
          {[10,20,30].map(n=><option key={n} value={n}>{n}%</option>)}
        </select></label>
      <label className={styles.field}>显示时长<select aria-label="配置提示显示时长" value={settings.overlay_duration_ms??2500} disabled={disabled}
          onChange={event=>onChange({overlay_duration_ms:Number(event.target.value)})}>
          {Array.from(new Set([1000,2500,4000,6000,8000,settings.overlay_duration_ms??2500])).sort((a,b)=>a-b).map(ms=><option key={ms} value={ms}>{ms/1000} 秒</option>)}
        </select></label>
      <div className={styles.actions}>
        <button type="button" className="secondary-btn" disabled={disabled} onClick={()=>{setOverlayError(null);void invoke('preview_overlay').catch(error=>setOverlayError(String(error)));}}>预览配置提示</button>
      </div>
      {overlayError&&<p className={styles.error} role="alert">{overlayError}</p>}
      <p>提示会自动消失，不抢游戏焦点、不影响点击。支持窗口化和无边框全屏（独占全屏可能不显示，建议改用无边框全屏）。</p>
    </PreferenceGroup>;
}
