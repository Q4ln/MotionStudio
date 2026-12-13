import {lazy, Suspense, useEffect, useState} from 'react';
import {listen} from '@tauri-apps/api/event';
import {controllerOrientation, controllerViewPose} from '../controller-pose';
import {t} from '../i18n';
import type {Device, Profile, Status} from '../types';
import type {ControllerPreviewFailure} from './Controller3D';
import styles from './LiveInputPreview.module.css';

const Controller3D = lazy(() => import('./Controller3D'));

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

type SharedProps = {
  profile: Profile;
  device?: Device | null;
  status?: Status;
  canObserve: boolean;
  blocked: boolean;
  onObserve: () => void;
};

const GYRO_BAR_SCALE_DPS = 180;

export function LiveMotionStrip({profile, device, status, canObserve, blocked, onObserve}: SharedProps) {
  const live = useLiveDeviceStatus(device, status);
  const [show3D, setShow3D] = useState(false);
  const [failure, setFailure] = useState<ControllerPreviewFailure>();

  const gyro = live?.gyro ?? [0, 0, 0];
  const speed = Math.hypot(gyro[0] ?? 0, gyro[1] ?? 0, gyro[2] ?? 0);
  const deadzone = profile.gyro.motion.cutoff_dps ?? 0;
  const moving = !!live && speed > Math.max(1.5, deadzone);
  const hz = live?.stats?.gyro_hz ? Math.round(live.stats.gyro_hz) : 0;
  const hasGyro = !device || device.gyro;

  const rawPose = show3D && device?.gyro && live ? controllerOrientation(live) : null;
  const pose = rawPose ? controllerViewPose(rawPose) : null;

  const channels = [
    {label: '上下抬头', value: gyro[0] ?? 0},
    {label: '左右平转', value: gyro[1] ?? 0},
    {label: '左右歪手柄', value: gyro[2] ?? 0},
  ];

  return (
    <section className={styles.strip} aria-label="体感实时输入">
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <span className={styles.dot} data-live={!!live && hasGyro} data-active={moving} aria-hidden="true" />
          <strong>体感实时输入</strong>
          {live && hasGyro && hz > 0 && <span className={styles.badge} translate="no">{hz} Hz</span>}
          {live && hasGyro && (
            <span className={styles.badge} data-active={moving}>
              {moving ? t('运动中 · {0} °/s').replace('{0}', speed.toFixed(1)) : t('静止')}
            </span>
          )}
        </div>
        <div className={styles.actions}>
          {live && device?.gyro && !failure && (
            <button
              type="button"
              className="ghost-btn"
              aria-pressed={show3D}
              onClick={() => setShow3D(v => !v)}
            >
              {show3D ? '收起 3D 姿态' : '3D 姿态'}
            </button>
          )}
          {!live && (
            <button
              type="button"
              className="secondary-btn"
              disabled={!canObserve || blocked}
              onClick={onObserve}
            >
              开始实时预览
            </button>
          )}
        </div>
      </div>

      {!hasGyro ? (
        <p className={styles.hint}>当前连接的手柄未报告陀螺仪传感器。</p>
      ) : !live ? (
        <p className={styles.hint}>点击「开始实时预览」或启动映射后，转动手柄即可在此实时查看角速度与死区响应。</p>
      ) : (
        <div className={[styles.motionBody, show3D && device && pose && !failure && styles.motionBodyWith3D].filter(Boolean).join(' ')}>
          <div className={styles.gyroGrid}>
            {channels.map(ch => {
              const clamped = Math.max(-1, Math.min(1, ch.value / GYRO_BAR_SCALE_DPS));
              const widthPct = Math.abs(clamped) * 50;
              const leftPct = clamped >= 0 ? 50 : 50 - widthPct;
              const overDeadzone = Math.abs(ch.value) > Math.max(1, deadzone);
              return (
                <div key={ch.label} className={styles.gyroRow}>
                  <span className={styles.axisLabel}>{ch.label}</span>
                  <div className={styles.centerBar} aria-hidden="true">
                    <span className={styles.centerAxis} />
                    <span
                      className={styles.centerFill}
                      data-active={overDeadzone}
                      style={{left: `${leftPct}%`, width: `${widthPct}%`}}
                    />
                  </div>
                  <span className={styles.readout} translate="no">
                    {ch.value >= 0 ? '+' : ''}{ch.value.toFixed(1)} °/s
                  </span>
                </div>
              );
            })}
          </div>
          {show3D && device && pose && !failure && (
            <div className={styles.poseBox}>
              <Suspense fallback={<p className={styles.hint}>正在载入 3D 姿态…</p>}>
                <Controller3D device={device} status={live} pose={pose} onUnavailable={setFailure} />
              </Suspense>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
