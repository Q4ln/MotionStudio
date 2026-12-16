import type {Device} from './types';

export function isHidMaestro(d:Device) {
  return /hidmaestro/i.test(d.name);
}

export function isInputDevice(d:Device) {
  return d.origin!=='virtual' && !isHidMaestro(d);
}

export function setupControllers(devices:readonly Device[] = []) {
  return devices.filter(d=>isInputDevice(d)&&d.origin==='physical'&&d.gamepad&&d.path&&!d.open_error);
}

export function suggestedDevicePath(devices:readonly Device[]) {
  const physical=setupControllers(devices);
  if(physical.length===1)return physical[0].path;
  const gyro=physical.filter(d=>d.gyro);
  return gyro.length===1?gyro[0].path:'';
}

export function hasPhysicalRawInput(devices: readonly Device[] = []) {
  return devices.some(d => isInputDevice(d) && d.origin === 'physical' && !d.gamepad);
}

// The setup wizard only offers verified physical pads. Its empty list can
// still correspond to a usable GameInput endpoint in the manual picker.
export function controllerConnectionHint(devices: readonly Device[] = []) {
  if (devices.some(d => isInputDevice(d) && d.gamepad && d.path && d.origin === 'unknown' && !d.open_error))
    return '已发现手柄，暂时无法确认它是否为实体设备。可跳过向导，在「设备输入」中手动选择。';
  if (devices.some(d => isInputDevice(d) && d.gamepad && d.open_error))
    return '已发现手柄，但无法读取。请在「设备输入」中查看具体原因。';
  if (hasPhysicalRawInput(devices))
    return '已检测到原始接口，正在等待标准手柄。若一直无法连接，请按 Win + R，运行 joy.cpl 检查手柄状态。';
  return '请通过 USB、蓝牙或无线接收器连接手柄。';
}
