import {triggerOutput} from '../trigger-output';
import {t} from '../i18n';
import {isAnalogGamepadBinding,triggerDefaults,hasDelay} from '../mapping-triggers';
import {isSensorOutput} from '../sensor-passthrough';
import {
  chordParts,
  gyroInputs,
  outputLabel,
  wheelOutputs,
  type Action,
  type AimOutput,
  type GamepadBinding,
  type GamepadTarget,
  type Profile,
  type ProfileLayer,
  type TriggerSettings,
  type TurnBinding,
} from '../types';
import padLayout from '../virtual-gamepad-layout.json';
import {actionOutputLabel, gamepadControlLabel, maxGamepadBindings, virtualGamepadControls} from './GamepadBindingEditor';
import {physicalControl} from './controller-mapping-overview';

export type CameraCommandKind =
  | 'gyro_hold'
  | 'gyro_toggle'
  | 'gyro_pause'
  | 'gyro_reset'
  | 'gyro_neutral'
  | 'flick_enable'
  | 'flick_pause';

export type CameraBindingEntry = {
  kind: CameraCommandKind;
  input: string;
  label: string;
  detail?: string;
};

export type CameraSelection =
  | {kind: CameraCommandKind}
  | {kind: 'turn'; degrees: number; duration_ms: number; output: AimOutput; name?: string};

export type CommandRef =
  | {kind: 'action'; index: number}
  | {kind: 'gamepad'; index: number};

const cameraLabels: Record<CameraCommandKind, string> = {
  gyro_hold: '按住启用体感',
  gyro_toggle: '切换体感开关',
  gyro_pause: '按住暂停体感',
  gyro_reset: '重置视角',
  gyro_neutral: '设为中立姿态',
  flick_enable: '按住启用快速转向',
  flick_pause: '按住暂停快速转向',
};

export function cameraCommandLabel(kind: CameraCommandKind): string {
  return t(cameraLabels[kind]);
}

function matchesInput(expression: string | null | undefined, targetInput: string): boolean {
  if (!expression || expression === 'always') return false;
  return gyroInputs(expression).includes(targetInput);
}

export function cameraBindingsForInput(profile: Profile, targetInput: string): CameraBindingEntry[] {
  const result: CameraBindingEntry[] = [];
  const g = profile.gyro;
  const passthrough = isSensorOutput(g.output);
  if (g.enabled && g.activation !== 'always' && matchesInput(g.activation, targetInput)) {
    const kind: CameraCommandKind = g.activation_mode === 'toggle' ? 'gyro_toggle' : 'gyro_hold';
    result.push({kind, input: g.activation, label: cameraCommandLabel(kind)});
  }
  if (matchesInput(g.pause_input, targetInput)) {
    result.push({kind: 'gyro_pause', input: g.pause_input!, label: cameraCommandLabel('gyro_pause')});
  }
  if (!passthrough) {
    if (g.motion.reset_input === targetInput) {
      result.push({kind: 'gyro_reset', input: targetInput, label: cameraCommandLabel('gyro_reset')});
    }
    if (g.motion.neutral_input === targetInput) {
      result.push({kind: 'gyro_neutral', input: targetInput, label: cameraCommandLabel('gyro_neutral')});
    }
    if (g.motion.flick.enable_input === targetInput) {
      result.push({kind: 'flick_enable', input: targetInput, label: cameraCommandLabel('flick_enable')});
    }
    if (g.motion.flick.pause_input === targetInput) {
      result.push({kind: 'flick_pause', input: targetInput, label: cameraCommandLabel('flick_pause')});
    }
  }
  return result;
}

export function cameraBindingsForPhysicalControl(profile: Profile, control: string): CameraBindingEntry[] {
  const result: CameraBindingEntry[] = [];
  const g = profile.gyro;
  const passthrough = isSensorOutput(g.output);
  const addIfMatches = (kind: CameraCommandKind, expr: string | null | undefined) => {
    if (!expr || expr === 'always') return;
    if (gyroInputs(expr).some(pin => physicalControl(pin) === control)) {
      result.push({kind, input: expr, label: cameraCommandLabel(kind)});
    }
  };
  if (g.enabled && g.activation !== 'always') {
    addIfMatches(g.activation_mode === 'toggle' ? 'gyro_toggle' : 'gyro_hold', g.activation);
  }
  addIfMatches('gyro_pause', g.pause_input);
  if (!passthrough) {
    addIfMatches('gyro_reset', g.motion.reset_input);
    addIfMatches('gyro_neutral', g.motion.neutral_input);
    addIfMatches('flick_enable', g.motion.flick.enable_input);
    addIfMatches('flick_pause', g.motion.flick.pause_input);
  }
  return result;
}

export function cameraControlEntries(profile: Profile): Map<string, CameraBindingEntry[]> {
  const map = new Map<string, CameraBindingEntry[]>();
  const add = (kind: CameraCommandKind, expr: string | null | undefined) => {
    if (!expr || expr === 'always') return;
    const seen = new Set<string>();
    for (const pin of gyroInputs(expr)) {
      const ctrl = physicalControl(pin);
      if (seen.has(ctrl)) continue;
      seen.add(ctrl);
      const list = map.get(ctrl) ?? [];
      list.push({kind, input: expr, label: cameraCommandLabel(kind)});
      map.set(ctrl, list);
    }
  };
  const g = profile.gyro;
  const passthrough = isSensorOutput(g.output);
  if (g.enabled && g.activation !== 'always') {
    add(g.activation_mode === 'toggle' ? 'gyro_toggle' : 'gyro_hold', g.activation);
  }
  add('gyro_pause', g.pause_input);
  if (!passthrough) {
    add('gyro_reset', g.motion.reset_input);
    add('gyro_neutral', g.motion.neutral_input);
    add('flick_enable', g.motion.flick.enable_input);
    add('flick_pause', g.motion.flick.pause_input);
  }
  return map;
}

function removePinFromGyroExpr(expr: string, pinToRemove: string): string {
  const sep = expr.includes('|') ? '|' : '+';
  const remaining = gyroInputs(expr).filter(pin => pin !== pinToRemove);
  return remaining.join(sep);
}

export function applyCameraSelection(draft: Profile, input: string, selection: CameraSelection, editTurnIndex?: number | null) {
  const cleanInput = input.trim();
  if (!cleanInput) return;
  const g = draft.gyro;
  if (selection.kind === 'turn') {
    const output: AimOutput = draft.virtual_gamepad === 'none' ? 'mouse' : selection.output;
    const degrees = Math.max(-720, Math.min(720, Math.round(selection.degrees)));
    const duration_ms = Math.max(0, Math.min(5000, Math.round(selection.duration_ms)));
    const defaultName = `${t('转身')} ${degrees > 0 ? '+' : ''}${degrees}°`;
    const turn: TurnBinding = {
      name: selection.name?.trim() || defaultName,
      input: cleanInput,
      degrees,
      duration_ms,
      output,
    };
    if (editTurnIndex != null && g.motion.turns[editTurnIndex]) {
      g.motion.turns[editTurnIndex] = turn;
    } else {
      g.motion.turns.push(turn);
    }
    return;
  }

  const pins = gyroInputs(cleanInput);
  if (selection.kind === 'gyro_hold' || selection.kind === 'gyro_toggle') {
    g.enabled = true;
    g.activation = cleanInput;
    g.activation_mode = selection.kind === 'gyro_toggle' ? 'toggle' : 'hold';
    if (g.pause_input && gyroInputs(g.pause_input).some(p => pins.includes(p))) {
      g.pause_input = null;
    }
    return;
  }
  if (selection.kind === 'gyro_pause') {
    g.enabled = true;
    g.pause_input = cleanInput;
    if (g.activation !== 'always' && gyroInputs(g.activation).some(p => pins.includes(p))) {
      g.activation = 'always';
      g.activation_mode = 'hold';
    }
    return;
  }
  if (selection.kind === 'gyro_reset') {
    g.motion.reset_input = cleanInput;
    return;
  }
  if (selection.kind === 'gyro_neutral') {
    g.motion.neutral_input = cleanInput;
    return;
  }
  if (selection.kind === 'flick_enable') {
    g.motion.flick.enable_input = cleanInput;
    g.motion.flick.pause_input = null;
    return;
  }
  if (selection.kind === 'flick_pause') {
    g.motion.flick.pause_input = cleanInput;
    g.motion.flick.enable_input = null;
  }
}

export function removeCameraBinding(draft: Profile, kind: CameraCommandKind, targetInput: string) {
  const g = draft.gyro;
  if (kind === 'gyro_hold' || kind === 'gyro_toggle') {
    if (g.activation !== 'always') {
      const rest = removePinFromGyroExpr(g.activation, targetInput);
      if (rest) {
        g.activation = rest;
      } else {
        g.activation = 'always';
        g.activation_mode = 'hold';
      }
    }
    return;
  }
  if (kind === 'gyro_pause') {
    if (g.pause_input) {
      const rest = removePinFromGyroExpr(g.pause_input, targetInput);
      g.pause_input = rest || null;
    }
    return;
  }
  if (kind === 'gyro_reset' && g.motion.reset_input === targetInput) {
    g.motion.reset_input = null;
    return;
  }
  if (kind === 'gyro_neutral' && g.motion.neutral_input === targetInput) {
    g.motion.neutral_input = null;
    return;
  }
  if (kind === 'flick_enable' && g.motion.flick.enable_input === targetInput) {
    g.motion.flick.enable_input = null;
    return;
  }
  if (kind === 'flick_pause' && g.motion.flick.pause_input === targetInput) {
    g.motion.flick.pause_input = null;
  }
}

export function autoActionName(
  output: string,
  target: GamepadTarget = 'none',
  layers?: ProfileLayer[],
  cycle = false,
): string {
  const label = actionOutputLabel(output, target, layers, cycle).trim();
  return label || outputLabel(output).trim() || t('新动作');
}

export function isAutoNamed(action: Action, target: GamepadTarget = 'none', layers?: ProfileLayer[]): boolean {
  const current = action.name.trim();
  if (!current) return true;
  if (current === t('新动作') || current === '新动作') return true;
  if (current === outputLabel(action.output).trim()) return true;
  if (current === actionOutputLabel(action.output, target, layers, action.cycle).trim()) return true;
  if (current === actionOutputLabel(action.output, target, layers, !action.cycle).trim()) return true;
  return false;
}

const triggerProgression: NonNullable<TriggerSettings['trigger']>[] = [
  'down',
  'long',
  'double',
  'short',
  'on_release',
  'on_press',
];

export function suggestedNextTrigger(existingTriggers: (TriggerSettings['trigger'] | undefined)[]): NonNullable<TriggerSettings['trigger']> {
  const used = new Set(existingTriggers.map(item => item ?? 'down'));
  for (const mode of triggerProgression) {
    if (!used.has(mode)) return mode;
  }
  return 'down';
}

export function sanitizeActionForSave(action: Action, target: GamepadTarget, layers?: ProfileLayer[]) {
  const parts = chordParts(action.output);
  const hasWheel = parts.some(part => wheelOutputs.includes(part));
  if (!hasWheel) action.repeat_ms = null;
  if (action.cycle && (parts.length < 2 || action.output.includes('layer:'))) {
    action.cycle = false;
  }
  if (action.cycle) {
    action.toggle = false;
    action.turbo_ms = null;
  }
  if (parts.some(part => part.startsWith('layer:hold:'))) {
    action.trigger = 'down';
    action.toggle = false;
  }
  const layerOutputs = parts.filter(part => part.startsWith('layer:'));
  if (layerOutputs.length) {
    action.layer_cues = Object.fromEntries(
      layerOutputs.map(token => [token, action.layer_cues?.[token] ?? {haptic: action.haptic}]),
    );
    delete action.haptic;
  }
  if (action.layer_cues) {
    action.layer_cues = Object.fromEntries(
      Object.entries(action.layer_cues).filter(
        ([token, cue]) => parts.includes(token) && (cue.show_name || (cue.haptic && cue.haptic !== 'off')),
      ),
    );
    if (!Object.keys(action.layer_cues).length) delete action.layer_cues;
  }
  if (!action.name.trim()) {
    action.name = autoActionName(action.output, target, layers, action.cycle);
  }
}

function ensureGamepadList(draft: Profile): GamepadBinding[] {
  if (!draft.gamepad_bindings) {
    draft.gamepad_bindings = virtualGamepadControls(draft.virtual_gamepad).map(output => ({
      input: output,
      output,
    }));
  }
  return draft.gamepad_bindings;
}

export function convertGamepadToAction(draft: Profile, gamepadIndex: number, overrides: Partial<Action> = {}): Action | null {
  const action = takeGamepadBinding(draft, gamepadIndex, overrides);
  if (action) {
    sanitizeActionForSave(action, draft.virtual_gamepad, draft.layers);
    draft.actions.push(action);
  }
  return action;
}

function takeGamepadBinding(draft: Profile, gamepadIndex: number, overrides: Partial<Action>): Action | null {
  const list = ensureGamepadList(draft);
  const current = list[gamepadIndex];
  if (!current) return null;
  list.splice(gamepadIndex, 1);
  const output = overrides.output ?? ('pad:' + current.output);
  const cycle = overrides.cycle ?? false;
  return {
    name: overrides.name ?? autoActionName(output, draft.virtual_gamepad, draft.layers, cycle),
    input: current.input,
    output,
    trigger: current.trigger ?? 'down',
    trigger_ms: current.trigger_ms,
    sustain: current.sustain,
    toggle: current.toggle,
    turbo_ms: current.turbo_ms,
    allow_simultaneous: current.allow_simultaneous,
    chord_wait_ms: current.chord_wait_ms,
    start_delay_ms: current.start_delay_ms,
    end_delay_ms: current.end_delay_ms,
    haptic: current.haptic,
    threshold: current.threshold ?? 0.5,
    ...overrides,
  };
}

type NewCommand = {kind: 'new'; input: string; trigger?: TriggerSettings['trigger']; trigger_ms?: number};

function createDigitalAction(draft: Profile, ref: NewCommand, output: Pick<Action, 'name' | 'output' | 'cycle' | 'repeat_ms'>): Action {
  // If replacing a default passthrough on this exact input when creating the first custom binding
  if (draft.virtual_gamepad !== 'none' && chordParts(ref.input).length === 1 && (ref.trigger ?? 'down') === 'down') {
    const list = ensureGamepadList(draft);
    const passIdx = list.findIndex(
      item =>
        item.input === ref.input &&
        item.output === ref.input &&
        (item.trigger ?? 'down') === 'down' &&
        !item.toggle &&
        !hasDelay(item) && item.turbo_ms == null,
    );
    const preserveTrigger = passIdx >= 0 && isAnalogGamepadBinding(list[passIdx]) &&
      chordParts(output.output).some(part => !!triggerOutput(part));
    if (passIdx >= 0 && !preserveTrigger && !draft.actions.some(a => a.input === ref.input)) {
      list.splice(passIdx, 1);
    }
  }
  const trigger = ref.trigger ?? 'down';
  return {
    name: output.name,
    input: ref.input,
    output: output.output,
    trigger,
    trigger_ms: ref.trigger_ms ?? triggerDefaults(trigger).trigger_ms,
    threshold: ref.input.includes('_stick_') ? 0.35 : 0.5,
    cycle: output.cycle,
    repeat_ms: output.repeat_ms ?? null,
  };
}

type OutputCommandRef = CommandRef | NewCommand;

type IndexedAction = {value: Action; index: number};

// Group only the presentation. Input timing, IDs and layer references belong to each binding.
// Pending rows must remain individually assignable, even if they share a name and output.
export function groupGameActions(entries: IndexedAction[]) {
  const groups: IndexedAction[][] = [];
  const bound = new Map<string, IndexedAction[]>();
  for (const entry of entries) {
    const action = entry.value;
    if (!action.input.trim() || !action.output.trim() || action.output.includes('layer:')) {
      groups.push([entry]);
      continue;
    }
    const key = JSON.stringify([action.name.trim(), action.output, !!action.cycle, action.repeat_ms ?? null]);
    const existing = bound.get(key);
    if (existing) existing.push(entry);
    else {
      const group = [entry];
      bound.set(key, group);
      groups.push(group);
    }
  }
  return groups;
}

// A game action is a profile row, not an output token. Consume an unassigned
// row once. A second binding gets its own identity and independent output.
export function applyGameAction(draft: Profile, ref: OutputCommandRef, sourceIndex: number) {
  const source = draft.actions[sourceIndex];
  if (!source?.output.trim() || source.output.includes('layer:') ||
      (ref.kind === 'action' && ref.index === sourceIndex)) return;
  const pending = !source.input.trim();
  const output = {
    name: source.name, output: source.output, cycle: !!source.cycle, repeat_ms: source.repeat_ms ?? null,
  };
  if (ref.kind === 'action') {
    const current = draft.actions[ref.index];
    if (!current) return;
    Object.assign(current, output);
    sanitizeActionForSave(current, draft.virtual_gamepad, draft.layers);
    if (pending) {
      if (!current.id && source.id) current.id = source.id;
      draft.actions.splice(sourceIndex, 1);
    }
    return;
  }

  const binding = ref.kind === 'gamepad'
    ? takeGamepadBinding(draft, ref.index, output)
    : createDigitalAction(draft, ref, output);
  if (!binding) return;
  if (pending) {
    // Keep the original row and ID (including layer references).
    if (ref.kind === 'new' && (ref.trigger ?? 'down') === 'down') {
      source.input = binding.input;
    } else {
      Object.assign(source, binding);
    }
    sanitizeActionForSave(source, draft.virtual_gamepad, draft.layers);
  } else {
    sanitizeActionForSave(binding, draft.virtual_gamepad, draft.layers);
    draft.actions.push(binding);
  }
}

export function applyOutputToCommand(
  draft: Profile,
  ref: OutputCommandRef,
  nextOutput: string,
  options: {cycle?: boolean; continuousAnalog?: boolean; repeat_ms?: number | null} = {},
) {
  const parts = chordParts(nextOutput);
  if (!parts.length) return;
  const virtual = draft.virtual_gamepad !== 'none';
  const singlePad = parts.length === 1 && parts[0].startsWith('pad:') ? parts[0].slice(4) : '';
  const isStickOut = !!singlePad && padLayout.sticks.includes(singlePad);
  const hasTrigger = parts.some(part => !!triggerOutput(part));
  const occupied = (binding: GamepadBinding) => binding.output === singlePad && isAnalogGamepadBinding(binding);

  if (ref.kind === 'new') {
    const triggerPair =
      !!singlePad &&
      padLayout.triggers.includes(singlePad) &&
      padLayout.triggers.includes(ref.input);
    const usePadList =
      virtual &&
      singlePad &&
      (isStickOut || (triggerPair && options.continuousAnalog === true));
    if (usePadList) {
      const list = ensureGamepadList(draft);
      if (list.length < maxGamepadBindings && !list.some(occupied)) {
        list.push({
          input: isStickOut && !padLayout.sticks.includes(ref.input) ? singlePad : ref.input,
          output: singlePad,
        });
      }
      return;
    }
    const action = createDigitalAction(draft, ref, {
      name: autoActionName(nextOutput, draft.virtual_gamepad, draft.layers, !!options.cycle),
      output: nextOutput, cycle: options.cycle, repeat_ms: options.repeat_ms,
    });
    sanitizeActionForSave(action, draft.virtual_gamepad, draft.layers);
    draft.actions.push(action);
    return;
  }

  if (ref.kind === 'gamepad') {
    const list = ensureGamepadList(draft);
    const current = list[ref.index];
    if (!current) return;
    const triggerPair =
      !!singlePad &&
      padLayout.triggers.includes(singlePad) &&
      padLayout.triggers.includes(current.input);
    const stayInGamepad =
      virtual &&
      singlePad &&
      !options.cycle &&
      (isStickOut ||
        (triggerPair && options.continuousAnalog === true) ||
        (!hasTrigger && !padLayout.sticks.includes(current.input)));
    if (stayInGamepad) {
      if ((isStickOut || triggerPair) && list.some((b, i) => i !== ref.index && occupied(b))) return;
      current.output = singlePad;
      if (isStickOut || (triggerPair && options.continuousAnalog === true)) {
        current.trigger = 'down';
        current.toggle = false;
        current.turbo_ms = null;
        delete current.start_delay_ms;
        delete current.end_delay_ms;
        current.allow_simultaneous = false;
      }
      return;
    }
    // Convert gamepad binding to action (e.g. switched to keyboard/mouse/layer/multi/digital trigger)
    convertGamepadToAction(draft, ref.index, {
      output: nextOutput,
      cycle: !!options.cycle,
      repeat_ms: options.repeat_ms ?? null,
      name: autoActionName(nextOutput, draft.virtual_gamepad, draft.layers, !!options.cycle),
    });
    return;
  }

  // ref.kind === 'action'
  const current = draft.actions[ref.index];
  if (!current) return;
  const triggerPair =
    !!singlePad &&
    padLayout.triggers.includes(singlePad) &&
    padLayout.triggers.includes(current.input);
  if (virtual && singlePad && (isStickOut || (triggerPair && options.continuousAnalog))) {
    const list = ensureGamepadList(draft);
    if (!list.some(occupied) && list.length < maxGamepadBindings) {
      list.push({
        input: isStickOut && !padLayout.sticks.includes(current.input) ? singlePad : current.input,
        output: singlePad,
        haptic: current.haptic,
        threshold: current.threshold,
      });
      draft.actions.splice(ref.index, 1);
      return;
    }
  }
  const keepAuto = isAutoNamed(current, draft.virtual_gamepad, draft.layers);
  current.output = nextOutput;
  if (options.cycle !== undefined) current.cycle = options.cycle;
  if (options.repeat_ms !== undefined) current.repeat_ms = options.repeat_ms;
  if (keepAuto) {
    current.name = autoActionName(nextOutput, draft.virtual_gamepad, draft.layers, current.cycle);
  }
  sanitizeActionForSave(current, draft.virtual_gamepad, draft.layers);
}

export function patchCommand(
  draft: Profile,
  ref: CommandRef,
  patch: Partial<Action>,
) {
  if (ref.kind === 'action') {
    const current = draft.actions[ref.index];
    if (!current) return;
    const prevAuto = isAutoNamed(current, draft.virtual_gamepad, draft.layers);
    Object.assign(current, patch);
    if (patch.name !== undefined && !patch.name.trim()) {
      current.name = autoActionName(current.output, draft.virtual_gamepad, draft.layers, current.cycle);
    } else if (patch.name === undefined && prevAuto && (patch.output !== undefined || patch.cycle !== undefined)) {
      current.name = autoActionName(current.output, draft.virtual_gamepad, draft.layers, current.cycle);
    }
    sanitizeActionForSave(current, draft.virtual_gamepad, draft.layers);
    return;
  }

  const list = ensureGamepadList(draft);
  const current = list[ref.index];
  if (!current) return;

  // If analog trigger binding gets a non-down trigger, toggle, turbo, chord, or custom name, convert to Action so it works cleanly
  const analog = isAnalogGamepadBinding(current);
  const needsDigitalAction =
    (patch.name !== undefined && patch.name.trim() !== '' && patch.name.trim() !== gamepadControlLabel(current.output, draft.virtual_gamepad)) ||
    patch.cycle ||
    patch.layer_cues !== undefined ||
    (analog &&
      ((patch.trigger !== undefined && patch.trigger !== 'down') ||
        !!patch.toggle ||
        patch.turbo_ms != null ||
        (patch.input !== undefined && chordParts(patch.input).length > 1)));

  if (needsDigitalAction && !padLayout.sticks.includes(current.output)) {
    convertGamepadToAction(draft, ref.index, patch);
    return;
  }

  const {
    name: _name,
    output: _output,
    cycle: _cycle,
    repeat_ms: _repeat,
    layer_cues: _layerCues,
    id: _id,
    ...padFields
  } = patch;
  Object.assign(current, padFields);
}
