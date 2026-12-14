import type {ReactNode} from 'react';
import {useNavigationMotion} from './useStudioMotion';
import styles from './SegmentedControl.module.css';

type Props = {
  value: string | number | boolean;
  'aria-label': string;
  children: ReactNode;
  compact?: boolean;
};

// Keep each option a native button so focus, gamepad navigation and disabled states work unchanged.
export function SegmentedControl({value,children,compact=false,...label}:Props) {
  const {nav}=useNavigationMotion<HTMLDivElement>(String(value),true);
  return <div ref={nav} role="group" {...label} className={styles.group} data-compact={compact}>
    {children}
  </div>;
}
