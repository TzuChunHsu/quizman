/**
 * Friend-room form helpers. The server re-validates everything (CreateRoomReqZ, validateRoomSettings); these only
 * keep the form from offering choices the server would refuse.
 */

import { playableModes, topicCategoryLabel, type Topic } from './topics.logic';
import type { AnswerMode } from './types';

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

/** The tag of a topic that belongs to 極限攻防's own bank (services/api duel-topics.ts). */
export const DUEL_TOPIC_TAG = 'duel';

/** Topics a host may choose: 極限攻防 takes only its own bank; other rooms take any topic with the answer mode. */
export function roomTopics<T extends Topic | Required<Pick<Topic, 'tags' | 'supportedAnswerModes'>>>(
  topics: readonly T[],
  mode: AnswerMode | 'DUEL',
): T[] {
  const typed = mode === 'DUEL' ? 'TEXT_ENTRY' : mode;
  return topics.filter(
    (t) =>
      (mode !== 'DUEL' || t.tags.includes(DUEL_TOPIC_TAG)) &&
      (t.supportedAnswerModes ?? ('tiers' in t ? playableModes(t) : [])).includes(typed),
  );
}

/** The settings of a finished room as the body of POST /v1/rooms, for 回到房間. */
export function roomSettingsRequest(s: {
  mode?: string;
  topicIds?: string[];
  maxPlayers?: number;
  survival?: object;
  [key: string]: unknown;
}) {
  if (s.mode === 'CATEGORY_SURVIVAL' && s.survival) return { mode: s.mode, maxPlayers: s.maxPlayers, ...s.survival };
  if (s.mode === 'QUIZ_DUEL') return { mode: s.mode, topicIds: s.topicIds };
  const keys = [
    'answerMode',
    'topicIds',
    'difficulty',
    'questionCount',
    'timeLimitMs',
    'maxPlayers',
    'comboClimax',
    'finalBonusEnabled',
    'speedEnabled',
    'pressureTrial',
  ];
  return Object.fromEntries(keys.filter((k) => s[k] !== undefined).map((k) => [k, s[k]]));
}

/**
 * A topic or category name on its key: as large as fits on one line of `width`, and over two lines of about the same
 * length when it is too long for that (a last line of one character looks like a mistake).
 */
export function keyName(name: string, width: number): { text: string; size: number } {
  const units = (t: string) => [...t].reduce((n, ch) => n + (ch.charCodeAt(0) < 256 ? 0.6 : 1), 0);
  const total = units(name);
  for (const size of [16, 15, 14]) if (total * size <= width) return { text: name, size };
  const chars = [...name];
  let best = Math.ceil(chars.length / 2);
  let gap = Infinity;
  for (let i = 1; i < chars.length; i++) {
    // never inside a Latin word
    if (/[\w]/.test(chars[i - 1]!) && /[\w]/.test(chars[i]!)) continue;
    const d = Math.abs(units(chars.slice(0, i).join('').trim()) - units(chars.slice(i).join('').trim()));
    if (d < gap) [best, gap] = [i, d];
  }
  return { text: `${chars.slice(0, best).join('').trim()}\n${chars.slice(best).join('').trim()}`, size: 14 };
}
