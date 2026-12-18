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

/** ISO week key such as 2026-W51 for a calendar day key (YYYY-MM-DD), the week of the weekly missions and shelves. */
export function isoWeekKey(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const weekday = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - weekday + 3); // Thursday of this week decides the ISO year
  const year = d.getUTCFullYear();
  const week = Math.ceil(((d.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** The next local midnight in `timeZone`, found by stepping; reward zones have whole-hour offsets. */
export function nextLocalMidnight(now: number, timeZone = 'Asia/Taipei'): number {
  const today = dayKey(now, timeZone);
  let t = now - (now % 60_000) + 60_000;
  while (dayKey(t, timeZone) === today) t += 3_600_000;
  while (dayKey(t - 60_000, timeZone) !== today) t -= 60_000;
  return t;
}

/** The start of the next ISO week (Monday 00:00) in `timeZone`. */
export function nextLocalMonday(now: number, timeZone = 'Asia/Taipei'): number {
  let t = now;
  const week = isoWeekKey(dayKey(now, timeZone));
  for (let i = 0; i < 8; i++) {
    const next = nextLocalMidnight(t, timeZone);
    if (isoWeekKey(dayKey(next, timeZone)) !== week) return next;
    t = next;
  }
  return t;
}

/** The previous calendar day key of a day key (YYYY-MM-DD). */
export function previousDayKey(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
