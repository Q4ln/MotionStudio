import type {Snapshot,Settings} from './types';
import {isInputDevice} from './controller-discovery';

// One decision per physical arrival. A new engine establishes a baseline only.
export class MappingArrivals {
  private paths?:Set<string>;
  private restart=0;
  private waiting=false;
  consider(snapshot:Snapshot,selected:string,settings:Settings,blocked:boolean) {
    if(!snapshot.engine_ready || snapshot.devices_ready===false)return;
    const {status,devices,restart_count}=snapshot;
    const pads=devices.filter(d=>isInputDevice(d)&&d.origin==='physical'&&d.gamepad&&d.path&&!d.open_error);
    const previous=this.paths;
    const restarted=restart_count!==this.restart;
    this.restart=restart_count;
    this.paths=new Set(pads.map(d=>d.path));
    const resumed=this.waiting && !restarted && status.state==='observing';
    this.waiting=status.state==='waiting';
    const path=selected || (pads.length===1?pads[0].path:'');
    const pad=pads.find(d=>d.path===path);
    if(!pad || blocked || snapshot.game_start_blocked || restarted || status.emitting || status.binding_capture || status.ui_navigation
      || !['idle','observing'].includes(status.state) || status.haptic_probe?.running
      || (status.device && status.device.path!==path))return;
    if(!previous ? settings.auto_start_mapping && restart_count===0 :
      settings.map_on_connect && (!previous.has(path)||resumed))return pad;
  }
}
