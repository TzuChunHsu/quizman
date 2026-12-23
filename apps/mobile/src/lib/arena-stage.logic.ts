/** Present queue state without conflating an unpublished admission result with a closed queue. */
export function arenaQueueState(available: boolean | undefined, scheduled: boolean) {
  if (!scheduled) return '休息中';
  if (available === false) return '準備中';
  if (available === undefined) return '等待開放確認';
  return '開放配對';
}

/** A normal route visit is never an automatic queue opt-in. */
export function rankedAutoEntry(start: unknown, requeue: unknown, mode: unknown) {
  if ((start !== '1' && requeue !== '1') || (mode !== 'TEXT_ENTRY' && mode !== 'MULTIPLE_CHOICE')) return null;
  return mode;
}

export function rankedAutoState(available: boolean | undefined, scheduled: boolean, failed: boolean) {
  if (!scheduled || failed || available === false) return 'stop';
  return available === true ? 'join' : 'checking';
}
