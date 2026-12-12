import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import type { Device, Snapshot, Status } from '../types';

export function useDeviceStatus(snapshot: Snapshot | null, device?: Device | null) {
  const [sample, setSample] = useState<{ status: Status; received: number; restartCount?: number }>();
  const restartCount = snapshot?.restart_count;
  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return;
    let disposed = false;
    const subscription = listen<Status>('engine-status', ({ payload }) => {
      if (!disposed && !document.hidden) setSample({ status: payload, received: performance.now(), restartCount });
    });
    // Snapshot polling also covers engines that stop publishing or a missing event bridge.
    void subscription.catch(() => {});
    return () => {
      disposed = true;
      void subscription.then(unlisten => unlisten()).catch(() => {});
    };
  }, [restartCount]);
  const latest = snapshot?.engine_ready && sample && sample.restartCount === restartCount
    && performance.now() - sample.received < 400
    ? sample.status : snapshot?.status;
  const status = latest?.device?.path === device?.path && latest?.state !== 'faulted' && latest?.state !== 'waiting' ? latest : undefined;
  const mapping = !!latest?.emitting || !!latest?.output_backend;
  const stopLabel = latest?.state === 'preparing_output' ? '取消启动' : latest?.state === 'waiting' ? '取消等待'
    : mapping ? '停止映射' : '停止观察';
  return { latest, status, restartCount, mapping, stopLabel };
}
