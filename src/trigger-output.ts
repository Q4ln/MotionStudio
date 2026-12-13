// Keep the original token for full travel, including all pre-existing profiles.
export function triggerOutput(token: string) {
  const match = /^pad:(left_trigger|right_trigger)(?::([1-9]\d?|100))?$/.exec(token);
  if (!match) return undefined;
  return {control: match[1], depth: Number(match[2] ?? 100)};
}

export function triggerToken(control: string, percent: number) {
  const depth = Math.max(1, Math.min(100, Math.round(percent)));
  return 'pad:' + control + (depth === 100 ? '' : ':' + depth);
}

export function sameOutput(a: string, b: string) {
  if (a === b) return true;
  const trigger = triggerOutput(a);
  return !!trigger && trigger.control === triggerOutput(b)?.control;
}

export function padOutputLabel(token: string, label: (control: string) => string) {
  const trigger = triggerOutput(token);
  if (!trigger) return label(token.slice(4));
  return label(trigger.control) + (trigger.depth === 100 ? '' : ' · ' + trigger.depth + '%');
}
