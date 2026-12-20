/** Present the server's balances without treating the natural recovery cap as a storage limit. */
export function inspirationState(free: number, cap: number, nextAt: string | null, now: number) {
  const fill = 100 * Math.max(0, Math.min(1, free / Math.max(1, cap)));
  const until = nextAt ? Date.parse(nextAt) - now : 0;
  const status = free > cap ? 'surplus' : free === cap ? 'full' : until > 0 ? 'recovering' : 'waiting';
  return { fill, status, nextMs: status === 'recovering' ? until : null };
}
