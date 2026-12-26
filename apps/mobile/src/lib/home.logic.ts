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

/** A balance in full with its commas; only from a million on in 萬, so three counters fit on a small phone. */
export function compactCount(n: number): string {
  if (n >= 100_000_000) return `${Math.floor(n / 10_000_000) / 10}億`;
  if (n >= 1_000_000) return `${Math.floor(n / 1_000) / 10}萬`;
  return n.toLocaleString('zh-TW');
}

/** Keep both balances together when the title and top-up button leave too little space. */
export function stackShopWallet(width: number, fontScale: number, coins: number, gems: number) {
  const length = Math.max(compactCount(coins).length, compactCount(gems).length);
  return fontScale > 1.1 || width < 356 + Math.max(0, length - 3) * 24;
}

/** Keep both currencies together when the three equal-width resource plates no longer fit. */
export function splitHomeWallet(width: number, scale: number, values: string[]) {
  if (values.length !== 3) return false;
  const longest = Math.max(...values.map((v) => v.length));
  return (width - 66) / 3 < 45 + scale * (Math.min(longest, 3) * 12 + Math.max(0, longest - 3) * 8);
}
