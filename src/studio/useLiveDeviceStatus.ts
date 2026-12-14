import {useEffect,useState} from 'react';
import {listen} from '@tauri-apps/api/event';
import type {Device,Status} from '../types';

export function useLiveDeviceStatus(device?: Device | null, fallback?: Status) {
  const [sample, setSample] = useState<{status: Status; received: number}>();
  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return;
    let disposed = false;
    const sub = listen<Status>('engine-status', ({payload}) => {
      if (!disposed && !document.hidden) setSample({status: payload, received: performance.now()});
    });
    void sub.catch(() => {});
    return () => {
      disposed = true;
      void sub.then(unlisten => unlisten()).catch(() => {});
    };
  }, []);

  const latest = sample && performance.now() - sample.received < 500 ? sample.status : fallback;
  const active = !!latest && latest.state !== 'faulted' && latest.state !== 'waiting' && latest.state !== 'idle';
  const matches = !device || latest?.device?.path === device.path;
  return active && matches ? latest : undefined;
}
