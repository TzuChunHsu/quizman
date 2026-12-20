/** Present queue state without conflating an unpublished admission result with a closed queue. */
export function arenaQueueState(available: boolean | undefined, scheduled: boolean) {
  if (!scheduled || available === false) return '休息中';
  if (available === undefined) return '等待開放確認';
  return '開放配對';
}
