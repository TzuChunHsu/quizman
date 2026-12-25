import { describe, expect, it } from 'vitest';
import {
  formatFriendCode,
  friendCodeInput,
  friendLink,
  friendShareText,
  nextMilestone,
  normalizeFriendCode,
  pendingFriendCodeFrom,
  pendingFriendCodeHref,
  PENDING_FRIEND_CODE_TTL_MS,
  progressText,
  socialErrorText,
  sentText,
} from './social.logic';

describe('friend codes', () => {
  it('normalises typed codes and rejects look-alike characters', () => {
    expect(normalizeFriendCode(' abcd-2345 ')).toBe('ABCD2345');
    expect(normalizeFriendCode('ＡＢＣＤ２３４５')).toBe('ABCD2345');
    expect(normalizeFriendCode('ABCD0345')).toBeNull();
    expect(normalizeFriendCode('ABCDI345')).toBeNull();
    expect(normalizeFriendCode('ABCD234')).toBeNull();
  });
  it('keeps the input box to the alphabet and groups it', () => {
    expect(friendCodeInput('abcd')).toBe('ABCD');
    expect(friendCodeInput('abcd2345xyz')).toBe('ABCD-2345');
    expect(friendCodeInput('a0o1il-b')).toBe('AB');
    expect(formatFriendCode('ABCD2345')).toBe('ABCD-2345');
  });
  it('only builds a link for a plain host', () => {
    expect(friendLink('invite.quizman.org', 'ABCD2345')).toBe('https://invite.quizman.org/f/ABCD2345');
    expect(friendLink(null, 'ABCD2345')).toBeNull();
    expect(friendLink('evil.com/x?', 'ABCD2345')).toBeNull();
    expect(friendShareText('ABCD2345', null)).toContain('ABCD-2345');
  });
});

describe('copy', () => {
  it('maps refusal reasons and falls back to the server text', () => {
    expect(socialErrorText('INVALID_STATE', { reason: 'WINDOW_CLOSED' }, 'x')).toContain('7 天');
    expect(socialErrorText('GUEST_NOT_ALLOWED', undefined, 'x')).toContain('綁定');
    expect(socialErrorText('INTERNAL', { reason: 'SOMETHING_NEW' }, '伺服器訊息')).toBe('伺服器訊息');
  });
  it('says what an invitee still needs', () => {
    const q = { games: 3, days: 2 };
    expect(progressText({ games: 1, days: 1, reason: null }, q)).toBe('還差：再玩 2 場，再 1 天上線遊玩。');
    expect(progressText({ games: 3, days: 2, reason: null }, q)).toContain('正在確認');
    expect(progressText({ games: 0, days: 0, reason: 'LINK_REQUIRED' }, q)).toContain('綁定帳號');
    expect(progressText(null, q)).toBeNull();
  });
  it('finds the next milestone', () => {
    expect(
      nextMilestone([
        { count: 1, reached: true },
        { count: 3, reached: false },
      ]),
    ).toBe(3);
    expect(nextMilestone([{ count: 1, reached: true }])).toBeNull();
  });
});

describe('pending friend code', () => {
  it('keeps a /f/ code opened while signed out and replays it while fresh', () => {
    const p = pendingFriendCodeFrom(['f', '[code]'], { code: 'abcd2345' }, 1_000);
    expect(p).toEqual({ code: 'ABCD2345', referral: false, at: 1_000 });
    expect(pendingFriendCodeHref(p, 2_000)).toBe('/f/ABCD2345');
    expect(pendingFriendCodeHref({ ...p!, referral: true }, 2_000)).toBe('/f/ABCD2345?ref=1');
    expect(pendingFriendCodeHref(p, 1_000 + PENDING_FRIEND_CODE_TTL_MS + 1)).toBeNull();
    expect(pendingFriendCodeFrom(['r', '[code]'], { code: 'ABCD2345' }, 1)).toBeNull();
    expect(pendingFriendCodeFrom(['f', '[code]'], { code: '<x>' }, 1)).toBeNull();
  });
});

describe('what the host reads after inviting', () => {
  it('says when the friend will see it, and what to do when they are away', () => {
    expect(sentText('ONLINE')).toContain('兩分鐘內');
    expect(sentText('IN_GAME')).toContain('打完這場');
    expect(sentText('OFFLINE')).toContain('傳房號');
  });
});
