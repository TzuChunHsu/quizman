import { describe, expect, it } from 'vitest';
import { isQuiet, nextPush, pushDue, PushRuleZ, PushSettingsZ, pushText, type PushRule } from './push';

const at = (s: string) => Date.parse(`${s}+08:00`);
const rule = (o: Partial<PushRule> = {}): PushRule => ({
  pushId: '6f0c5a3e-1111-4222-8333-444455556666',
  kind: 'DAILY',
  enabled: true,
  title: '{name}，今天還沒玩',
  body: '任務在等你',
  screen: 'MISSIONS',
  audience: 'ALL',
  platform: null,
  idleMin: 1,
  idleMax: null,
  sendMinute: 19 * 60,
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  daysBefore: [],
  sendAt: null,
  startsAt: null,
  endsAt: null,
  priority: 50,
  ...o,
});
const season = { id: 's1', endsAt: at('2027-01-10T00:00:00') };

describe('push rules', () => {
  it('refuses words the kind cannot fill in, and missing times', () => {
    expect(PushRuleZ.safeParse(rule()).success).toBe(true);
    expect(PushRuleZ.safeParse(rule({ body: '{friend} 找你' })).success).toBe(false);
    expect(PushRuleZ.safeParse(rule({ kind: 'FRIEND_INVITE', body: '{friend} 找你', sendMinute: null })).success).toBe(
      true,
    );
    expect(PushRuleZ.safeParse(rule({ sendMinute: null })).success).toBe(false);
    expect(PushRuleZ.safeParse(rule({ kind: 'SEASON_END' })).success).toBe(false);
    expect(PushRuleZ.safeParse(rule({ kind: 'CUSTOM' })).success).toBe(false);
    expect(PushRuleZ.safeParse(rule({ title: '字'.repeat(41) })).success).toBe(false);
    expect(
      PushSettingsZ.safeParse({ enabled: true, dailyCap: 0, invitesCapped: true, quietFrom: 0, quietTo: 1 }).success,
    ).toBe(false);
  });
  it('is due from its time for two hours, once a day, on its weekdays', () => {
    expect(pushDue(rule(), at('2027-01-01T18:59:00'), null)).toBeNull();
    expect(pushDue(rule(), at('2027-01-01T19:00:00'), null)).toEqual({ period: '2027-01-01' });
    expect(pushDue(rule(), at('2027-01-01T20:59:00'), null)).toEqual({ period: '2027-01-01' });
    expect(pushDue(rule(), at('2027-01-01T21:00:00'), null)).toBeNull();
    // 1 January 2027 is a Friday
    expect(pushDue(rule({ weekdays: [6, 7] }), at('2027-01-01T19:00:00'), null)).toBeNull();
    expect(nextPush(rule({ weekdays: [6, 7] }), at('2027-01-01T19:00:00'), null)).toBe(at('2027-01-02T19:00:00'));
    expect(pushDue(rule({ endsAt: '2027-01-01T00:00:00+08:00' }), at('2027-01-01T19:00:00'), null)).toBeNull();
  });
  it('counts the days to the end of the season', () => {
    const r = rule({ kind: 'SEASON_END', body: '剩 {days} 天', daysBefore: [3, 1] });
    expect(pushDue(r, at('2027-01-07T19:30:00'), season)).toEqual({ period: 's1:3', days: 3 });
    expect(pushDue(r, at('2027-01-08T19:30:00'), season)).toBeNull();
    expect(pushDue(r, at('2027-01-09T19:30:00'), season)).toEqual({ period: 's1:1', days: 1 });
    expect(pushDue(r, at('2027-01-10T19:30:00'), season)).toBeNull();
    expect(pushDue(r, at('2027-01-07T19:30:00'), null)).toBeNull();
    expect(nextPush(r, at('2027-01-01T00:00:00'), season)).toBe(at('2027-01-07T19:00:00'));
  });
  it('sends a one-time notice once, at its time, and again only when it is moved', () => {
    const r = rule({ kind: 'CUSTOM', sendMinute: null, sendAt: '2027-01-02T12:00:00+08:00' });
    expect(pushDue(r, at('2027-01-02T11:59:00'), null)).toBeNull();
    expect(pushDue(r, at('2027-01-02T12:00:00'), null)).toEqual({ period: 'at:2027-01-02T04:00:00.000Z' });
    expect(pushDue(r, at('2027-01-02T14:00:00'), null)).toBeNull();
    expect(nextPush(r, at('2027-01-03T00:00:00'), null)).toBeNull();
  });
  it('keeps quiet hours across midnight and fills in words', () => {
    const s = { quietFrom: 22 * 60, quietTo: 9 * 60 };
    expect(isQuiet(at('2027-01-01T22:00:00'), s)).toBe(true);
    expect(isQuiet(at('2027-01-01T08:59:00'), s)).toBe(true);
    expect(isQuiet(at('2027-01-01T09:00:00'), s)).toBe(false);
    expect(pushText('{friend} 找 {name}', { friend: '阿柯$&', name: '小明' })).toBe('阿柯$& 找 小明');
  });
});
