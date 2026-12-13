import {t} from '../i18n';
import {triggerOutput, triggerToken} from '../trigger-output';
import type {GamepadTarget} from '../types';
import {Range, Toggle} from './Controls';
import {gamepadControlLabel} from './GamepadBindingEditor';

export function TriggerOutputFields({parts, target, canRoute, analog, occupied, onChange, onAnalog}: {
  parts: string[];
  target: GamepadTarget;
  canRoute: boolean;
  analog: boolean;
  occupied: boolean;
  onChange: (parts: string[]) => void;
  onAnalog: (enabled: boolean) => void;
}) {
  const triggers = parts.flatMap((part, index) => {
    const value = triggerOutput(part);
    return value ? [{...value, index}] : [];
  });
  if (!triggers.length) return null;
  return <div style={{display:'grid',gap:10,marginTop:12}}>
    {canRoute && <Toggle label="连续模拟量（保留扳机按压深度）" disabled={occupied}
      value={analog} onChange={enabled => {
        if (enabled) onChange([triggerToken(triggers[0].control, 100)]);
        onAnalog(enabled);
      }}/>}
    {!analog && <>
      {triggers.map(({control, depth, index}) => <Range key={control}
        label={gamepadControlLabel(control, target) + ' · ' + t('输出力度')}
        min={1} max={100} step={1} unit="%" value={depth}
        onChange={value => onChange(parts.map((part,i) => i===index ? triggerToken(control,value) : part))}/>)}
      <small style={{color:'var(--text-mid)'}}>
        {canRoute && occupied && t('此扳机已有模拟量直通，可继续添加固定力度。')}
        {t('多个输入同时生效时取最大力度，松开后恢复其余输入的力度。')}
      </small>
    </>}
  </div>;
}
