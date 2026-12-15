import {t} from '../i18n';
import {hasAnalogCondition,triggerPeers} from '../mapping-triggers';
import {
  chordParts,
  wheelOutputs,
  type Action,
  type CueStrength,
  type GamepadBinding,
  type LayerCue,
  type Profile,
} from '../types';
import padLayout from '../virtual-gamepad-layout.json';
import {ActionTriggerFields} from './BindingFields';
import {Range, Toggle} from './Controls';
import {actionOutputLabel} from './GamepadBindingEditor';
import {convertGamepadToAction, patchCommand, type CommandRef} from './mapping-commands';
import styles from './ControlCommandList.module.css';

export const cueOptions: readonly (readonly [CueStrength, string])[] = [
  ['off', '关闭'],
  ['low', '轻'],
  ['medium', '中'],
  ['high', '强'],
];

export type CommandGearDrawerProps = {
  profile: Profile;
  refTarget: CommandRef;
  actionValue: Action | null;
  gamepadValue: GamepadBinding | null;
  outputToken: string;
  outputText: string;
  customName: string;
  analogPad: boolean;
  wholeStick?: boolean;
  locked: boolean;
  showNameField?: boolean;
  showTriggerSelector?: boolean;
  onUpdate: (change: (profile: Profile) => void) => void;
  onAddSubCommand: () => void;
  onStartChord: () => void;
  onEditCycle: () => void;
};

export function CommandGearDrawer({
  profile,
  refTarget,
  actionValue,
  gamepadValue,
  outputToken,
  outputText,
  customName,
  analogPad,
  wholeStick = false,
  locked,
  showNameField = true,
  showTriggerSelector = false,
  onUpdate,
  onAddSubCommand,
  onStartChord,
  onEditCycle,
}: CommandGearDrawerProps) {
  const value = actionValue ?? gamepadValue;
  if (!value) return null;

  const inputParts = chordParts(value.input);
  const isChord = inputParts.length > 1;
  const outputParts = chordParts(outputToken);
  const isCycle = !!actionValue?.cycle;
  const layerOutputs = outputParts.filter(p => p.startsWith('layer:'));
  const triggerPair =
    !!gamepadValue && padLayout.triggers.includes(gamepadValue.input) && padLayout.triggers.includes(gamepadValue.output);

  return (
    <div className={styles.gearDrawer}>
      {!wholeStick && (
        <div className={styles.gearActions}>
          <button
            type="button"
            className="secondary-btn"
            disabled={locked || outputParts.length >= 4}
            onClick={onAddSubCommand}
          >
            + 添加同时输出
          </button>
          {!isChord && !analogPad && (
            <button
              type="button"
              className="secondary-btn"
              disabled={locked}
              onClick={onStartChord}
            >
              + 设为组合键
            </button>
          )}
          {!layerOutputs.length && !analogPad && (
            <button
              type="button"
              className="secondary-btn"
              disabled={locked}
              onClick={onEditCycle}
            >
              {isCycle ? '编辑按次循环' : '设为按次循环'}
            </button>
          )}
        </div>
      )}

      <div className={styles.gearSection}>
        {triggerPair && gamepadValue && (
          <Toggle
            label="连续模拟量（保留扳机按压深度）"
            value={analogPad}
            onChange={enabled => {
              if (!enabled && refTarget.kind === 'gamepad') {
                onUpdate(draft => {
                  convertGamepadToAction(draft, refTarget.index, {
                    output: 'pad:' + gamepadValue.output,
                    trigger: 'down',
                  });
                });
              }
            }}
          />
        )}

        <CommandSettings value={value} output={outputToken} analog={analogPad} profile={profile}
          refTarget={refTarget} selector={showTriggerSelector?'dropdown':'hidden'}
          onChange={patch=>onUpdate(draft=>patchCommand(draft,refTarget,patch))}/>

        {showNameField && !wholeStick && (
          <label className={styles.nameField}>
            <span>动作名称</span>
            <input
              type="text"
              maxLength={60}
              value={customName}
              placeholder={outputText}
              disabled={locked}
              onChange={event =>
                onUpdate(draft => patchCommand(draft, refTarget, {name: event.currentTarget.value}))
              }
            />
          </label>
        )}
      </div>
    </div>
  );
}


function CuePicker({label,value,onChange}:{label:string;value?:CueStrength;onChange:(strength:CueStrength)=>void}) {
  return <label className={styles.cueChoice}>
    <span>{label}</span>
    <select aria-label={label} value={value??'off'} onChange={e=>onChange(e.currentTarget.value as CueStrength)}>
      {cueOptions.map(([key,text])=><option key={key} value={key}>{t(text)}</option>)}
    </select>
  </label>;
}

export function CommandSettings({value,output,profile,refTarget,analog,selector,onChange}:{
  value:GamepadBinding & Partial<Omit<Action,"threshold">>;output:string;profile?:Profile;refTarget:CommandRef;
  analog:boolean;selector:'hidden'|'dropdown'|'buttons';onChange:(patch:Partial<Action>)=>void;
}) {
  const parts=chordParts(output);
  const layers=parts.filter(p=>p.startsWith('layer:'));
  const threshold=analog ? value.haptic && value.haptic!=='off' : hasAnalogCondition(value.input);
  return <div className={styles.gearSection}>
    {!analog && <ActionTriggerFields action={value} cycling={value.cycle} selector={selector}
      holdLayer={layers.some(p=>p.startsWith('layer:hold:'))}
      peers={triggerPeers(profile,refTarget.kind,refTarget.index)} onChange={onChange}/>}
    {parts.some(p=>wheelOutputs.includes(p)) && <>
      <Toggle label={value.toggle?'保持期间连续滚动':'按住连续滚动'} value={value.repeat_ms!=null}
        onChange={enabled=>onChange({repeat_ms:enabled?100:null})}/>
      {value.repeat_ms!=null&&<Range label="滚动间隔" value={value.repeat_ms} min={20} max={2000} step={10}
        unit=" ms" onChange={repeat_ms=>onChange({repeat_ms})}/>}
    </>}
    {threshold && <Range label={analog?'触觉触发阈值':'触发阈值'} value={value.threshold??0.5}
      min={0} max={0.95} step={0.05} onChange={threshold=>onChange({threshold})}/>}
    {!layers.length ? <CuePicker label="触发触觉强度" value={value.haptic} onChange={haptic=>onChange({haptic})}/> :
      layers.map(token=>{
        const cue:LayerCue=value.layer_cues?.[token]??{haptic:value.haptic};
        const patch=(update:LayerCue)=>onChange({layer_cues:{...value.layer_cues,[token]:{...cue,...update}}});
        return <div key={token} className={styles.cueRow}>
          <span className={styles.cueHeader}>{actionOutputLabel(token,profile?.virtual_gamepad??'none',profile?.layers)}</span>
          <CuePicker label="切层震动" value={cue.haptic} onChange={haptic=>patch({haptic})}/>
          <Toggle label="切换时显示层名" value={!!cue.show_name} onChange={show_name=>patch({show_name})}/>
        </div>;
      })}
  </div>;
}
