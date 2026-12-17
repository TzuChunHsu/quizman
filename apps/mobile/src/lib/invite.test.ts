import { describe, expect, it } from 'vitest';
import { pendingInviteFrom, pendingInviteHref, PENDING_INVITE_TTL_MS } from './invite.logic';

describe('pending invite', () => {
  it('captures a well-formed invite route and replays it after sign-in', () => {
    const p = pendingInviteFrom(['r', '[code]'], { code: 'ABCD23', t: 'tok_9-x' }, 1_000);
    expect(p).toEqual({ code: 'ABCD23', token: 'tok_9-x', at: 1_000 });
    expect(pendingInviteHref(p, 2_000)).toBe('/r/ABCD23?t=tok_9-x');
    expect(pendingInviteHref({ code: 'ABCD23', at: 1_000 }, 2_000)).toBe('/r/ABCD23');
  });
  it('ignores other routes, bad codes and odd tokens', () => {
    expect(pendingInviteFrom(['(tabs)'], { code: 'ABCD23' }, 0)).toBeNull();
    expect(pendingInviteFrom(['r', '[code]'], { code: 'ABCDI1' }, 0)).toBeNull(); // I and 1 are not in the alphabet
    expect(pendingInviteFrom(['r', '[code]'], { code: ['abcd23'] }, 0)).toEqual({ code: 'ABCD23', at: 0 });
    expect(pendingInviteFrom(['r', '[code]'], { code: 'ABCD23', t: '../x?y' }, 0)).toEqual({ code: 'ABCD23', at: 0 });
  });
  it('expires', () => {
    const p = { code: 'ABCD23', at: 0 };
    expect(pendingInviteHref(p, PENDING_INVITE_TTL_MS)).toBe('/r/ABCD23');
    expect(pendingInviteHref(p, PENDING_INVITE_TTL_MS + 1)).toBeNull();
    expect(pendingInviteHref(null, 0)).toBeNull();
  });
});
