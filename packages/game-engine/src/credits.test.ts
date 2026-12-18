import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  DEFAULT_CREDIT_POLICY as V2,
  InsufficientCreditError,
  accrue,
  migratePolicy,
  migrateThrough,
  project,
  refund,
  spend,
  type CreditState,
} from './credits';

const P: typeof V2 = {
  version: 'credit-v1',
  freeCap: 5,
  initial: 5,
  regenAmount: 1,
  regenIntervalMs: 3_600_000,
  reserveCap: 20,
};
const H = 3_600_000;
const T0 = Date.UTC(2027, 0, 1);
const full: CreditState = { freeBalance: 5, reserveBalance: 0, regenAnchorAt: T0 };

describe('play credit regression (T03-V141-01)', () => {
  it('5 initial → 5 runs', () => {
    let s = full;
    for (let i = 0; i < 5; i++) s = spend(P, s, 1, T0).state;
    expect(s.freeBalance).toBe(0);
    expect(() => spend(P, s, 1, T0)).toThrow(InsufficientCreditError);
  });

  it('3599s no regen, 3600s regen 1', () => {
    const s = spend(P, full, 1, T0).state;
    expect(accrue(P, s, T0 + H - 1000).state.freeBalance).toBe(4);
    expect(accrue(P, s, T0 + H).state.freeBalance).toBe(5);
  });

  it('0 → 5 takes 5 hours; partial interval remainder kept', () => {
    let s = full;
    for (let i = 0; i < 5; i++) s = spend(P, s, 1, T0).state;
    const r = accrue(P, s, T0 + 2.5 * H);
    expect(r.state.freeBalance).toBe(2);
    expect(r.state.regenAnchorAt).toBe(T0 + 2 * H);
    expect(accrue(P, r.state, T0 + 5 * H).state.freeBalance).toBe(5);
    expect(accrue(P, s, T0 + 5 * H - 1).state.freeBalance).toBe(4);
  });

  it('free-first: free 1 + reserve 3 → reserve untouched', () => {
    const r = spend(P, { freeBalance: 1, reserveBalance: 3, regenAnchorAt: T0 }, 1, T0);
    expect(r).toMatchObject({ freeSpent: 1, reserveSpent: 0, state: { reserveBalance: 3 } });
    const r2 = spend(P, { freeBalance: 0, reserveBalance: 3, regenAnchorAt: T0 }, 1, T0);
    expect(r2).toMatchObject({ freeSpent: 0, reserveSpent: 1, state: { reserveBalance: 2 } });
  });

  it('spending from full starts timer at spend time; not-full keeps remaining time', () => {
    const r = spend(P, { ...full, regenAnchorAt: T0 - 10 * H }, 1, T0);
    expect(r.state.regenAnchorAt).toBe(T0);
    const partial = { freeBalance: 3, reserveBalance: 0, regenAnchorAt: T0 - 0.5 * H };
    expect(spend(P, partial, 1, T0).state.regenAnchorAt).toBe(T0 - 0.5 * H);
  });

  it('clock going backwards never grants', () => {
    const s = { freeBalance: 2, reserveBalance: 0, regenAnchorAt: T0 };
    const r = accrue(P, s, T0 - 10 * H);
    expect(r).toMatchObject({ added: 0, clockSkew: true });
  });

  it('refund overflow becomes reserve, never truncated', () => {
    const r = refund(P, { freeBalance: 5, reserveBalance: 0, regenAnchorAt: T0 }, 1, 0, T0);
    expect(r).toMatchObject({ freeRefunded: 0, overflowToReserve: 1, state: { freeBalance: 5, reserveBalance: 1 } });
  });

  it('lowered cap does not remove balance; regen paused above cap', () => {
    const lowered = { ...P, freeCap: 3 };
    const r = accrue(lowered, { freeBalance: 5, reserveBalance: 0, regenAnchorAt: T0 }, T0 + 10 * H);
    expect(r.state.freeBalance).toBe(5);
  });

  it('migration keeps accumulated whole credits and drops partial time', () => {
    const s = { freeBalance: 1, reserveBalance: 0, regenAnchorAt: T0 };
    const m = migratePolicy(P, { ...P, regenIntervalMs: H / 2, version: 'v2' }, s, T0 + 1.5 * H);
    expect(m).toEqual({ freeBalance: 2, reserveBalance: 0, regenAnchorAt: T0 + 1.5 * H });
  });

  it('projection: next credit, next entry, full time', () => {
    const p = project(P, { freeBalance: 0, reserveBalance: 0, regenAnchorAt: T0 }, T0 + 10 * 60_000);
    expect(p.nextCreditAt).toBe(T0 + H);
    expect(p.nextEntryAt).toBe(T0 + H);
    expect(p.fullAt).toBe(T0 + 5 * H);
  });

  it('invariants (property): balances never negative, free never exceeds cap via regen', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 3 * H }), fc.boolean()), { maxLength: 60 }), (steps) => {
        let s: CreditState = { ...full };
        let now = T0;
        for (const [dt, doSpend] of steps) {
          now += dt;
          if (doSpend) {
            try {
              s = spend(P, s, 1, now).state;
            } catch (e) {
              if (!(e instanceof InsufficientCreditError)) throw e;
            }
          } else s = accrue(P, s, now).state;
          if (s.freeBalance < 0 || s.reserveBalance < 0 || s.freeBalance > P.freeCap) return false;
        }
        return true;
      }),
    );
  });
});

describe('policy changes while the player is away (KI-REV-08)', () => {
  const v2 = { ...P, regenIntervalMs: H / 2, version: 'v2' };
  const v3 = { ...P, regenIntervalMs: 2 * H, version: 'v3' };

  it('the old policy runs only until the activation time, the new one from then on', () => {
    const s = { freeBalance: 0, reserveBalance: 0, regenAnchorAt: T0 };
    // v2 (30 min) activated at T0+2H; the player comes back at T0+4H
    const m = migrateThrough(P, v2, [{ at: T0 + 2 * H, policy: v2 }], s, T0 + 4 * H);
    expect(m).toEqual({ freeBalance: 2, reserveBalance: 0, regenAnchorAt: T0 + 2 * H });
    expect(accrue(v2, m, T0 + 4 * H).state.freeBalance).toBe(5); // 2 + 4 half-hours, capped at 5
    // the first-access rule this replaces would have given 4 hourly credits and nothing more
    const old = migratePolicy(P, v2, s, T0 + 4 * H);
    expect(accrue(v2, old, T0 + 4 * H).state.freeBalance).toBe(4);
  });

  it('walks several changes in order and skips one that repeats the policy in force', () => {
    const s = { freeBalance: 0, reserveBalance: 0, regenAnchorAt: T0 };
    const changes = [
      { at: T0 + H, policy: P }, // same version as stored: skipped
      { at: T0 + H, policy: v2 },
      { at: T0 + 2 * H, policy: v3 },
    ];
    const m = migrateThrough(P, v3, changes, s, T0 + 6 * H);
    // 1 (P, first hour) + 2 (v2, second hour) = 3 at T0+2H, then v3 adds 2 over four hours
    expect(m).toEqual({ freeBalance: 3, reserveBalance: 0, regenAnchorAt: T0 + 2 * H });
    expect(accrue(v3, m, T0 + 6 * H).state.freeBalance).toBe(5);
  });

  it('clamps an activation before the anchor to the anchor, and falls back to now without a record', () => {
    const s = { freeBalance: 1, reserveBalance: 0, regenAnchorAt: T0 + H };
    const early = migrateThrough(P, v2, [{ at: T0, policy: v2 }], s, T0 + 3 * H);
    expect(early.regenAnchorAt).toBe(T0 + H);
    const none = migrateThrough(P, v2, [], s, T0 + 3 * H);
    expect(none).toEqual(migratePolicy(P, v2, s, T0 + 3 * H));
  });

  it('never lowers balances above a smaller new cap', () => {
    const s = { freeBalance: 5, reserveBalance: 7, regenAnchorAt: T0 };
    const small = { ...P, freeCap: 3, version: 'small' };
    const m = migrateThrough(P, small, [{ at: T0 + H, policy: small }], s, T0 + 5 * H);
    expect(accrue(small, m, T0 + 5 * H).state).toMatchObject({ freeBalance: 5, reserveBalance: 7 });
  });
});

describe('靈感 (Sparks) policy v2, 2026Q4', () => {
  const M = 60_000;
  it('defaults: start 20, natural cap 10, +1 per 30 min, reserve 50', () => {
    expect(V2).toMatchObject({ version: 'credit-v2', initial: 20, freeCap: 10, regenAmount: 1, reserveCap: 50 });
    expect(V2.regenIntervalMs).toBe(30 * M);
  });
  it('a starting balance above the cap is kept and does not regenerate until it drops below 10', () => {
    const s0: CreditState = { freeBalance: 20, reserveBalance: 0, regenAnchorAt: 0 };
    expect(accrue(V2, s0, 10 * H).state.freeBalance).toBe(20);
    let s = s0;
    for (let i = 0; i < 11; i++) s = spend(V2, s, 1, 0).state;
    expect(s.freeBalance).toBe(9);
    expect(accrue(V2, s, 29 * M).state.freeBalance).toBe(9);
    expect(accrue(V2, s, 30 * M).state.freeBalance).toBe(10);
    expect(accrue(V2, s, 10 * H).state.freeBalance).toBe(10);
  });
  it('0 → 10 takes five hours at one per 30 minutes', () => {
    const s0: CreditState = { freeBalance: 0, reserveBalance: 0, regenAnchorAt: 0 };
    expect(accrue(V2, s0, 5 * H - 1).state.freeBalance).toBe(9);
    expect(accrue(V2, s0, 5 * H).state.freeBalance).toBe(10);
  });
  it('moving a v1 player to v2 keeps every whole credit', () => {
    const s: CreditState = { freeBalance: 3, reserveBalance: 7, regenAnchorAt: 0 };
    const m = migratePolicy(P, V2, s, 10 * M);
    expect(m.freeBalance).toBe(3);
    expect(m.reserveBalance).toBe(7);
  });
});
