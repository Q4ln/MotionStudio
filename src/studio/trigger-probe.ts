// Classify only the observed input. Fast pulls can skip intermediate samples.
export type Probe = 'unknown'|'release'|'ready'|'down'|'again'|'second'|'binary'|'analog';

export function observeTrigger(state:Probe, raw:number|undefined):Probe {
  if (raw==null || !Number.isFinite(raw) || raw<0 || raw>1) return state;
  if (raw>0.02 && raw<0.98) return 'analog';
  if (raw<=0.02) {
    if (state==='release') return 'ready';
    if (state==='down') return 'again';
    if (state==='second') return 'binary';
  } else {
    if (state==='ready') return 'down';
    if (state==='again') return 'second';
  }
  return state;
}
