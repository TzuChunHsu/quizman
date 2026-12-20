/**
 * Home screen presentation rules (docs/DESIGN_SYSTEM.md §Home). Formatting only; every number is server data.
 */

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
/** Taiwan has no daylight saving time since 1979, so Asia/Taipei is a fixed UTC+8. */
const TAIPEI_OFFSET_MS = 8 * 3600_000;

/** Chalkboard date line in Taipei time, e.g. "12 月 11 日 星期五". */
export function taipeiBoardDate(nowMs: number): string {
  const d = new Date(nowMs + TAIPEI_OFFSET_MS);
  return `${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日 星期${WEEKDAYS[d.getUTCDay()]}`;
}

/**
 * The home sign's line by Taipei hour, written for adults as much as students (no school-day vocabulary). Two
 * short lines, broken at the comma, so a narrow phone never leaves one character alone on the second line.
 */
export function boardGreeting(nowMs: number): string {
  const h = new Date(nowMs + TAIPEI_OFFSET_MS).getUTCHours();
  if (h < 5) return '還沒睡？\n來一題就好';
  if (h < 11) return '早安，\n先來一題醒腦';
  if (h < 14) return '午休時間，\n考一題就好？';
  if (h < 18) return '下午有點累？\n來比一場提神';
  // 20:00 typing hint (2026Q4 retention): evening is when typed-answer play peaks
  if (h === 20) return '晚上八點，\n來一局打字題？';
  return '收工了嗎？\n讓我考考你！';
}

export type ModeEntry = { title: string; caption: string } & (
  | { key: 'topics'; href: '/topics' }
  | { key: 'room'; href: '/room' }
  | { key: 'ranked' }
);

/** The three mode tiles under the buzzer, in the order the published home config lists them. */
export function modeEntries(cards: readonly string[] | undefined): ModeEntry[] {
  const all: Record<ModeEntry['key'], ModeEntry> = {
    topics: { key: 'topics', title: '主題挑戰', caption: '10 題拚三星', href: '/topics' },
    room: { key: 'room', title: '好友房', caption: '房號揪朋友', href: '/room' },
    ranked: { key: 'ranked', title: '排位競技', caption: '1 對 1 即時對決' },
  };
  const order = [...new Set(cards ?? [])].filter((k): k is ModeEntry['key'] =>
    Object.prototype.hasOwnProperty.call(all, k),
  );
  for (const k of ['topics', 'ranked', 'room'] as const) if (!order.includes(k)) order.push(k);
  return order.map((k) => all[k]);
}

/** HUD play-credit text: "5/5", or "3/5 +2" when reserve credits are waiting. */
export function creditText(c: { free: number; freeCap: number; reserve: number }): string {
  return `${c.free}/${c.freeCap}${c.reserve ? ` +${c.reserve}` : ''}`;
}

/** Compact counter for the HUD: 12,345 → "1.2萬" so three counters fit on a small phone. */
export function compactCount(n: number): string {
  if (n >= 100_000_000) return `${Math.floor(n / 10_000_000) / 10}億`;
  if (n >= 10_000) return `${Math.floor(n / 1_000) / 10}萬`;
  return String(n);
}
