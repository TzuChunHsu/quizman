/**
 * Push notifications (ADR 0049): what the CMS sends to /internal/push, and when a notification is due. The clock rules
 * live here so the API, its tests and the "next time" shown in the CMS agree.
 */
import { z } from 'zod';
import { ANNOUNCEMENT_ACTIONS } from './contracts/announcements';
import { dayKey, inWindow, localMinutes } from './time';

export const PUSH_KINDS = ['FRIEND_INVITE', 'DAILY', 'SEASON_END', 'CUSTOM'] as const;
export type PushKind = (typeof PUSH_KINDS)[number];
/** The player's own switch for each kind (profile settings); a missing key means on. */
export const PUSH_SETTING: Record<PushKind, 'pushInvites' | 'pushDaily' | 'pushSeason' | 'pushNews'> = {
  FRIEND_INVITE: 'pushInvites',
  DAILY: 'pushDaily',
  SEASON_END: 'pushSeason',
  CUSTOM: 'pushNews',
};
/** Words a text may contain, by kind; anything else in braces is refused, so no player ever reads a raw {name}. */
export const PUSH_WORDS: Record<PushKind, readonly string[]> = {
  FRIEND_INVITE: ['name', 'friend'],
  DAILY: ['name'],
  SEASON_END: ['name', 'days'],
  CUSTOM: ['name'],
};
export const PUSH_TITLE_MAX = 40;
export const PUSH_BODY_MAX = 120;

const Minute = z.number().int().min(0).max(1439);
const time = z.string().datetime({ offset: true });
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .refine((s) => [...s].length <= max, `at most ${max} characters`);

export const PushSettingsZ = z
  .strictObject({
    enabled: z.boolean(),
    dailyCap: z.number().int().min(1).max(5),
    invitesCapped: z.boolean(),
    quietFrom: Minute,
    quietTo: Minute,
  })
  .refine((s) => s.quietFrom !== s.quietTo, 'the quiet hours need a start and a different end');
export type PushSettings = z.infer<typeof PushSettingsZ>;

export const PushRuleZ = z
  .strictObject({
    pushId: z.string().uuid(),
    kind: z.enum(PUSH_KINDS),
    enabled: z.boolean(),
    title: text(PUSH_TITLE_MAX),
    body: text(PUSH_BODY_MAX),
    screen: z.enum(ANNOUNCEMENT_ACTIONS).nullable(),
    audience: z.enum(['ALL', 'REGISTERED', 'GUESTS']),
    platform: z.enum(['android', 'ios']).nullable(),
    idleMin: z.number().int().min(0).max(365),
    idleMax: z.number().int().min(0).max(365).nullable(),
    sendMinute: Minute.nullable(),
    weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    daysBefore: z.array(z.number().int().min(1).max(30)).max(5),
    sendAt: time.nullable(),
    startsAt: time.nullable(),
    endsAt: time.nullable(),
    priority: z.number().int().min(0).max(100),
  })
  .superRefine((r, ctx) => {
    const bad = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    for (const field of ['title', 'body'] as const)
      for (const [, word] of r[field].matchAll(/\{([^{}]*)\}/g))
        if (!PUSH_WORDS[r.kind].includes(word!)) bad(field, `unknown word {${word}}`);
    if ((r.kind === 'DAILY' || r.kind === 'SEASON_END') && r.sendMinute === null) bad('sendMinute', 'needs a time');
    if (r.kind === 'SEASON_END' && !r.daysBefore.length) bad('daysBefore', 'needs at least one day');
    if (r.kind === 'CUSTOM' && !r.sendAt) bad('sendAt', 'needs a date and time');
    if (r.idleMax !== null && r.idleMax < r.idleMin) bad('idleMax', 'must not be below idleMin');
    if (r.startsAt && r.endsAt && Date.parse(r.endsAt) <= Date.parse(r.startsAt))
      bad('endsAt', 'must be after startsAt');
  });
export type PushRule = z.infer<typeof PushRuleZ>;

export const PushDeviceZ = z.strictObject({
  token: z.string().regex(/^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,128}\]$/),
  platform: z.enum(['android', 'ios']),
});

export const isQuiet = (now: number, s: Pick<PushSettings, 'quietFrom' | 'quietTo'>) =>
  inWindow(now, { start: clock(s.quietFrom), end: clock(s.quietTo) });

export const clock = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** A notification that could not go out on time (an outage, a long queue) may still go out this much later. */
export const PUSH_LATE_MINUTES = 120;
const DAY = 86_400_000;
const TAIPEI = 8 * 3_600_000;
/** ISO weekday (Monday 1) of a Taipei moment; Taipei has no daylight saving time. */
const weekday = (now: number) => ((new Date(now + TAIPEI).getUTCDay() + 6) % 7) + 1;
const midnight = (now: number) => Math.floor((now + TAIPEI) / DAY) * DAY - TAIPEI;
/** Whole Taipei days from today to the day on which `at` falls. */
const daysUntil = (now: number, at: number) => Math.round((midnight(at) - midnight(now)) / DAY);

export type PushSchedule = Pick<
  PushRule,
  'kind' | 'sendMinute' | 'weekdays' | 'daysBefore' | 'sendAt' | 'startsAt' | 'endsAt'
>;

/** The occasion a scheduled notification is due for right now, or null. Invitations are not on a clock. */
export function pushDue(
  r: PushSchedule,
  now: number,
  season: { id: string; endsAt: number } | null,
): { period: string; days?: number } | null {
  if (r.startsAt && now < Date.parse(r.startsAt)) return null;
  if (r.endsAt && now >= Date.parse(r.endsAt)) return null;
  if (r.kind === 'CUSTOM') {
    const at = r.sendAt ? Date.parse(r.sendAt) : NaN;
    return now >= at && now < at + PUSH_LATE_MINUTES * 60_000 ? { period: `at:${new Date(at).toISOString()}` } : null;
  }
  if (r.kind === 'FRIEND_INVITE' || r.sendMinute === null) return null;
  const late = localMinutes(now) - r.sendMinute;
  if (late < 0 || late >= PUSH_LATE_MINUTES) return null;
  if (r.kind === 'DAILY') return r.weekdays.includes(weekday(now)) ? { period: dayKey(now) } : null;
  if (!season || season.endsAt <= now) return null;
  const days = daysUntil(now, season.endsAt);
  return r.daysBefore.includes(days) ? { period: `${season.id}:${days}`, days } : null;
}

/** The next moment a scheduled notification goes out, for the CMS; null when there is none within 400 days. */
export function nextPush(r: PushSchedule, now: number, season: { id: string; endsAt: number } | null): number | null {
  if (r.kind === 'CUSTOM') return r.sendAt && Date.parse(r.sendAt) > now ? Date.parse(r.sendAt) : null;
  if (r.kind === 'FRIEND_INVITE' || r.sendMinute === null) return null;
  for (let day = midnight(now), i = 0; i < 400; i++, day += DAY) {
    const at = day + r.sendMinute * 60_000;
    if (at > now && pushDue(r, at, season)) return at;
  }
  return null;
}

/** The words of a text filled in. Unknown words cannot occur: PushRuleZ refuses them. */
export const pushText = (template: string, words: Record<string, string | number | undefined>) =>
  template.replace(/\{([^{}]*)\}/g, (all, w: string) => (words[w] === undefined ? all : String(words[w])));
