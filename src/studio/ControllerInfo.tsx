import {t} from '../i18n';
import type {Status} from '../types';
import {gamepadNames} from './Controls';

function connectionLabel(power?:Status['power']) {
  return power?.connection==='bluetooth'?'Bluetooth':power?.connection==='wired'?t('有线'):
    power?.connection==='wireless'?t('无线'):'';
}

export function powerLabel(power?:Status['power']) {
  if(!power)return '';
  return [connectionLabel(power),power.percent!=null?power.percent+'%':'',power.charging?t('充电中'):power.charged?t('已充满'):''].filter(Boolean).join(' · ');
}

export function ControllerInfo({status}:{status:Status}){
  const pad=status.output_gamepad;
  const output=status.emitting?(pad?.connected?t(gamepadNames[pad.target]):pad?t('虚拟手柄连接异常'):t('键盘与鼠标')):'';
  const state=status.ui_navigation?'手柄操作中':status.binding_capture?'正在录入':status.emitting?'映射中':
    status.state==='observing'?'仅观察':status.state==='idle'?'映射已关闭':status.message;
  return <span title={[status.profile_name,...(status.active_layers??[])].filter(Boolean).join(' · ')}>
    <small>{[connectionLabel(status.power),t(state)].filter(Boolean).join(' · ')}</small>
    {status.emitting&&<small translate="no">{[output,status.profile_name,...(status.active_layers??[])].filter(Boolean).join(' · ')}</small>}
  </span>;
}
