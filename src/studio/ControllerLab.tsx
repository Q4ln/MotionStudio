import {useState} from 'react';
import type {Device,Snapshot} from '../types';
import {DeviceCheck} from './DeviceCheck';
import {StickPrecision} from './StickPrecision';
import {SignalMonitor} from './SignalMonitor';
import {useDeviceStatus} from './use-device-status';
import {StudioIcon} from './StudioIcon';
import s from './Lab.module.css';
import panel from './DevicePage.module.css';
import styles from './ControllerLab.module.css';

type Props={
  snapshot:Snapshot|null;
  device?:Device|null;
  active:boolean;
  busy:boolean;
  canObserve:boolean;
  onObserve:()=>void;
  onStop:()=>void;
  onDevices:()=>void;
};
const tools=[
  {id:'check',label:'手柄体检',icon:'check'},
  {id:'stick',label:'摇杆精度',icon:'controllerStatus'},
  {id:'gyro',label:'陀螺仪采样',icon:'gyro'},
  {id:'feedback',label:'震动反馈',icon:'feedback'},
] as const;

export function ControllerLab({snapshot,device,active,busy,canObserve,onObserve,onStop,onDevices}:Props){
  const [tool,select]=useState<typeof tools[number]['id']>('check');
  const {latest,status,restartCount,mapping,stopLabel}=useDeviceStatus(snapshot,device);
  const observing=active&&status?.state==='observing';
  const state=latest?.state==='waiting'?'等待连接':status?.emitting?'映射中':observing?'观察中':'未开始观察';
  return <div className={s.page}>
    <section className={panel.connection}>
      <header className={styles.header}>
        <div>
          <h2>手柄实验室</h2>
          {device?<p><span translate="no">{device.name}</span> · {state}</p>:<p>请先在设备输入中选择手柄。</p>}
        </div>
        <div className={s.row}>
          <button type="button" className="secondary-btn" onClick={onDevices}>设备输入</button>
          {active?<button type="button" className={mapping?'danger-btn':'secondary-btn'} disabled={busy} onClick={onStop}>{stopLabel}</button>
            :device&&<button type="button" className="primary-btn" disabled={busy||!canObserve} onClick={onObserve}>开始观察输入</button>}
        </div>
      </header>
      {(latest?.state==='faulted'||latest?.state==='waiting')&&latest.message&&<p role="status">{latest.message}</p>}
    </section>
    <div className={styles.tools} role="group" aria-label="诊断工具">
      {tools.map(item=><button type="button" key={item.id} aria-pressed={tool===item.id} onClick={()=>select(item.id)}>
        <StudioIcon name={item.icon} size={18}/>{item.label}
      </button>)}
    </div>
    {device&&<div key={device.path+':'+restartCount}>
      {tool==='check'&&<DeviceCheck device={device} status={status}/>}
      {tool==='stick'&&<StickPrecision status={status} busy={busy}/>}
      {tool==='gyro'&&!device.gyro&&<p role="status" className={s.panel}>当前手柄接口没有陀螺仪，可在设备输入中切换接口。</p>}
      {(tool==='feedback'||(tool==='gyro'&&device.gyro))&&<section key={tool} className={s.panel}>
        <SignalMonitor gyro={tool==='gyro'} status={status}/>
      </section>}
    </div>}
  </div>;
}
