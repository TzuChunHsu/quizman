/**
 * Server-time helpers. Reward days use the ruleset timezone (Asia/Taipei, UTC+8, no DST) — plan §08.1.
 * Using Intl keeps this correct even if the configured IANA zone changes in a future ruleset.
 */
export function dayKey(epochMs: number, timeZone = 'Asia/Taipei'): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(epochMs));
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function localMinutes(epochMs: number, timeZone = 'Asia/Taipei'): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(epochMs));
  const h = Number(parts.find((p) => p.type === 'hour')!.value);
  const m = Number(parts.find((p) => p.type === 'minute')!.value);
  return h * 60 + m;
}

/** [start, end) window test in local minutes; supports windows crossing midnight. */
export function inWindow(epochMs: number, window: { start: string; end: string }, timeZone = 'Asia/Taipei'): boolean {
  const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  const now = localMinutes(epochMs, timeZone);
  const a = toMin(window.start);
  const b = toMin(window.end);
  return a <= b ? now >= a && now < b : now >= a || now < b;
}

export function isQueueOpen(
  epochMs: number,
  schedule: { alwaysOpen: boolean; windows: { start: string; end: string }[] },
  timeZone = 'Asia/Taipei',
): boolean {
  return schedule.alwaysOpen || schedule.windows.some((w) => inWindow(epochMs, w, timeZone));
}

export const iso = (ms: number) => new Date(ms).toISOString();
