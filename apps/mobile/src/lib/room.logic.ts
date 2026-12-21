/**
 * Friend-room form helpers. The server re-validates everything (CreateRoomReqZ, validateRoomSettings); these only
 * keep the form from offering choices the server would refuse.
 */

import { topicCategoryLabel } from './topics.logic';

/** Room codes use A–Z and 2–9 without I, O, 0 and 1 (JoinRoomReqZ). Typing is upper-cased and filtered. */
export function normalizeRoomCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-HJ-NP-Z2-9]/g, '')
    .slice(0, 6);
}

export const isRoomCode = (s: string) => /^[A-HJ-NP-Z2-9]{6}$/.test(s);

/** Seat limits to offer: even steps from 2 up to the published maximum, always including the maximum. */
export function playerSteps(max: number): number[] {
  const top = Math.max(2, Math.min(12, Math.floor(max)));
  const out: number[] = [];
  for (let n = 2; n <= top; n += 2) out.push(n);
  if (out[out.length - 1] !== top) out.push(top);
  return out;
}

/** "15 秒" */
export const secondsText = (ms: number) => `${Math.round(ms / 1000)} 秒`;

/** Topics whose name or category contains every word typed; full-width letters and case do not matter. */
export function searchRoomTopics<T extends { name: string; category?: string | null }>(
  topics: readonly T[],
  query: string,
): T[] {
  const fold = (s: string) => s.normalize('NFKC').toLowerCase();
  const words = fold(query).split(/\s+/).filter(Boolean);
  return topics.filter((t) => {
    const text = `${fold(t.name)} ${fold(t.category ? topicCategoryLabel(t.category) : '')}`;
    return words.every((w) => text.includes(w));
  });
}
