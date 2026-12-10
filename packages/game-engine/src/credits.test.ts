import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  DEFAULT_CREDIT_POLICY as P,
  InsufficientCreditError,
  accrue,
  migratePolicy,
  project,
  refund,
  spend,
  type CreditState,
} from './credits';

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
