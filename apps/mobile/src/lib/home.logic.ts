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

/** The usual home page, in points at a width of 390: the corgi before its wall, and one poster. */
const BAND = { width: 390, tall: 358, low: 296 };
const POSTER = { width: 104, height: 185, gap: 11, side: 28 };

/**
 * The height of the wall and the width of a poster, so that the whole home page stands on one screen. `room` is what
 * the page leaves for the two after the player row and the foot. They keep their usual size when there is enough of it.
 */
export function fitHome(width: number, room: number, posters: number) {
  const band = (width * BAND.tall) / BAND.width;
  const poster = (width - 2 * POSTER.side - 2 * POSTER.gap) / 3;
  const tall = (poster * POSTER.height) / POSTER.width;
  // the wall gives way first: its pieces only move together. Then both get smaller, down to where names stay readable
  const low = (width * BAND.low) / BAND.width;
  const wall = Math.min(band, Math.max(low, room - tall));
  const share = Math.min(1, Math.max(0.62, room / (wall + tall)));
  const w = Math.floor(poster * share);
  return {
    band: Math.floor(wall * share),
    poster: w,
    // smaller posters spread over the same row
    gap: posters > 1 ? Math.min(28, POSTER.gap + ((poster - w) * 3) / (posters + 1)) : POSTER.gap,
  };
}

/** Where the name, the wall and the corgi stand in a block of this size. */
export function bandShape(width: number, height: number) {
  const tall = (width * BAND.tall) / BAND.width;
  const low = (width * BAND.low) / BAND.width;
  // 1 = the usual block, 0 = the low one; below that everything shrinks around the middle
  const t = Math.min(1, Math.max(0, (height - low) / (tall - low)));
  const unit = Math.min(width, (height * BAND.width) / BAND.low);
  const mix = (a: number, b: number) => a + (b - a) * t;
  const mark = unit * mix(0.6, 0.826);
  const corgi = unit * mix(0.58, 0.7);
  return {
    low: t < 0.5,
    // the picture has a wide empty margin, so its box is larger than the letters
    mark: { left: (width - mark) / 2, top: height * mix(-0.01, -0.026), width: mark, height: mark / 3 },
    band: { left: 0, bottom: height * mix(0.03, 0.06), width, height: (unit * 226) / BAND.width },
    corgi: {
      left: (width - unit) / 2 + unit * mix(0.19, 0.15),
      bottom: height * mix(0, 0.016),
      width: corgi,
      height: corgi,
    },
  };
}
