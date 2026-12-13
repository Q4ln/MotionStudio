import {createContext, useContext} from 'react';
import {t} from '../i18n';
import {StudioIcon} from './StudioIcon';
import type {GameTab} from './game-tabs';
import styles from './GuideLink.module.css';

const tabGuides = {
  actions: 'mapping', gameActions: 'actions', motion: 'gyro', sticks: 'stick',
  flick: 'flick', compensation: 'curve', triggers: 'triggers', feedback: 'dualsense', touch: 'dualsense',
} as const satisfies Record<GameTab, string>;

type GuideTopic = typeof tabGuides[GameTab] | 'gamepad' | 'stabilization' | 'calibration' | 'layers'
  | 'share' | 'plugins' | 'troubleshooting' | 'connect' | 'cover';

export function tabGuide(tab:GameTab, virtual:boolean):GuideTopic {
  return virtual && tab === 'actions' ? 'gamepad' : tabGuides[tab];
}

export const GuideContext = createContext<(topic:GuideTopic)=>void>(()=>{});

export function GuideLink({topic, label='查看教程', compact=false}:{
  topic:GuideTopic; label?:string; compact?:boolean;
}) {
  const open = useContext(GuideContext);
  return <button type="button" className={styles.guide} data-compact={compact}
    title={t(label)} aria-label={t(label)} onClick={event=>{
      event.stopPropagation();
      open(topic);
    }}>
    <StudioIcon name="book" size={16}/><span>{t(label)}</span>
  </button>;
}
