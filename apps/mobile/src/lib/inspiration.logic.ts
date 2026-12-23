/** Present the server's balances without treating the natural recovery cap as a storage limit. */
export function inspirationState(free: number, cap: number, nextAt: string | null, now: number) {
  const fill = 100 * Math.max(0, Math.min(1, free / Math.max(1, cap)));
  const until = nextAt ? Date.parse(nextAt) - now : 0;
  const status = free > cap ? 'surplus' : free === cap ? 'full' : until > 0 ? 'recovering' : 'waiting';
  return { fill, status, nextMs: status === 'recovering' ? until : null };
}

/** How many times an exchange offer can be taken right now: today's limit, the room in the reserve and the wallet. */
export function exchangeRoom(
  offer: { price: number; credits: number; perDay: number; leftToday?: number },
  credits: { reserve: number; reserveCap: number },
  balance: number | undefined,
): number {
  return Math.max(
    0,
    Math.min(
      offer.leftToday ?? offer.perDay,
      Math.floor((credits.reserveCap - credits.reserve) / offer.credits),
      balance === undefined ? Infinity : Math.floor(balance / offer.price),
    ),
  );
}

/** The quantity keys: 1, 5, 10 and the most, without repeats. */
export const quickPicks = (most: number): number[] =>
  [...new Set([1, 5, 10, most])].filter((n) => n >= 1 && n <= most).sort((a, b) => a - b);
