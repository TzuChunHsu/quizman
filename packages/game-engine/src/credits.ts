/**
 * 愛的小手 (play_credit) lazy regeneration and free-first spending (plan §04.3).
 * Times are epoch milliseconds from the SERVER clock only.
 */
export interface CreditPolicy {
  version: string;
  freeCap: number;
  initial: number;
  regenAmount: number;
  regenIntervalMs: number;
  reserveCap: number;
}

/**
 * 靈感 (Sparks) policy, 2026Q4 rework (docs/ECONOMY_REWORK_2026Q4.md): new players start with 20, natural regen
 * refills to 10 at +1 per 30 min, the reserve (purchased, exchanged, rewarded) holds up to 50. A balance above the
 * free cap (the starting 20) is kept and simply stops regenerating until it falls below the cap.
 */
export const DEFAULT_CREDIT_POLICY: CreditPolicy = {
  version: 'credit-v2',
  freeCap: 10,
  initial: 20,
  regenAmount: 1,
  regenIntervalMs: 1_800_000,
  reserveCap: 50,
};

/** The first policy, kept so tests and the economy simulation can compare against it. */
export const LEGACY_CREDIT_POLICY_V1: CreditPolicy = {
  version: 'credit-v1',
  freeCap: 5,
  initial: 5,
  regenAmount: 1,
  regenIntervalMs: 3_600_000,
  reserveCap: 20,
};

export interface CreditState {
  freeBalance: number;
  reserveBalance: number;
  /** epoch ms; meaningful only while free < cap */
  regenAnchorAt: number;
}

export interface AccrueResult {
  state: CreditState;
  added: number;
  /** server clock went backwards relative to anchor — alert, never grant */
  clockSkew: boolean;
}

/** Materialize natural regeneration up to `now`. */
export function accrue(policy: CreditPolicy, s: CreditState, now: number): AccrueResult {
  const clockSkew = now < s.regenAnchorAt;
  const effectiveNow = Math.max(s.regenAnchorAt, now);
  if (s.freeBalance >= policy.freeCap) {
    // full (or above a lowered cap): discard waiting time
    return { state: { ...s, regenAnchorAt: effectiveNow }, added: 0, clockSkew };
  }
  const ticks = Math.floor((effectiveNow - s.regenAnchorAt) / policy.regenIntervalMs);
  if (ticks <= 0) return { state: { ...s }, added: 0, clockSkew };
  const add = Math.min(ticks * policy.regenAmount, policy.freeCap - s.freeBalance);
  const free = s.freeBalance + add;
  const anchor = free >= policy.freeCap ? effectiveNow : s.regenAnchorAt + ticks * policy.regenIntervalMs;
  return { state: { ...s, freeBalance: free, regenAnchorAt: anchor }, added: add, clockSkew };
}

export interface SpendResult {
  state: CreditState;
  freeSpent: number;
  reserveSpent: number;
}

export class InsufficientCreditError extends Error {
  constructor(public readonly nextCreditAt: number | null) {
    super('INSUFFICIENT_PLAY_CREDIT');
  }
}

/** Accrue then spend `cost`, free slots first, then reserve. */
export function spend(policy: CreditPolicy, s0: CreditState, cost: number, now: number): SpendResult {
  if (!Number.isInteger(cost) || cost < 0) throw new RangeError('cost must be a non-negative integer');
  const { state: s } = accrue(policy, s0, now);
  if (cost === 0) return { state: s, freeSpent: 0, reserveSpent: 0 };
  if (s.freeBalance + s.reserveBalance < cost) throw new InsufficientCreditError(nextCreditAt(policy, s, now));
  const wasFull = s.freeBalance >= policy.freeCap;
  const freeSpent = Math.min(cost, s.freeBalance);
  const reserveSpent = cost - freeSpent;
  const free = s.freeBalance - freeSpent;
  let anchor = s.regenAnchorAt;
  // spending from a full free slot starts the regen timer now; otherwise keep remaining time
  if (freeSpent > 0 && wasFull && free < policy.freeCap) anchor = Math.max(now, s.regenAnchorAt);
  return {
    state: { freeBalance: free, reserveBalance: s.reserveBalance - reserveSpent, regenAnchorAt: anchor },
    freeSpent,
    reserveSpent,
  };
}

/** Refund to original sources; free overflow becomes non-expiring reserve-compensation (never truncated). */
export function refund(
  policy: CreditPolicy,
  s0: CreditState,
  freeAmount: number,
  reserveAmount: number,
  now: number,
): { state: CreditState; freeRefunded: number; overflowToReserve: number } {
  const { state: s } = accrue(policy, s0, now);
  const room = Math.max(0, policy.freeCap - s.freeBalance);
  const toFree = Math.min(room, freeAmount);
  const overflow = freeAmount - toFree;
  const free = s.freeBalance + toFree;
  return {
    state: {
      freeBalance: free,
      reserveBalance: s.reserveBalance + reserveAmount + overflow,
      regenAnchorAt: free >= policy.freeCap ? Math.max(now, s.regenAnchorAt) : s.regenAnchorAt,
    },
    freeRefunded: toFree,
    overflowToReserve: overflow,
  };
}

/** Adding purchased reserve respects reserveCap for NEW purchases only. */
export function canAddReserve(policy: CreditPolicy, s: CreditState, amount: number): boolean {
  return s.reserveBalance + amount <= policy.reserveCap;
}

export function nextCreditAt(policy: CreditPolicy, s: CreditState, now: number): number | null {
  const { state } = accrue(policy, s, now);
  if (state.freeBalance >= policy.freeCap) return null;
  return state.regenAnchorAt + policy.regenIntervalMs;
}

export interface CreditProjection {
  freeBalance: number;
  reserveBalance: number;
  freeCap: number;
  reserveCap: number;
  nextCreditAt: number | null;
  /** when the player can next start a 1-credit run (now if balance>0) */
  nextEntryAt: number;
  fullAt: number | null;
  policyVersion: string;
}

/** Read-only projection for GET /v1/me/credits. */
export function project(policy: CreditPolicy, s0: CreditState, now: number, entryCost = 1): CreditProjection {
  const { state: s } = accrue(policy, s0, now);
  const next = s.freeBalance >= policy.freeCap ? null : s.regenAnchorAt + policy.regenIntervalMs;
  const have = s.freeBalance + s.reserveBalance;
  let nextEntryAt = now;
  if (have < entryCost && next !== null) {
    const missing = entryCost - have;
    nextEntryAt = s.regenAnchorAt + Math.ceil(missing / policy.regenAmount) * policy.regenIntervalMs;
  }
  let fullAt: number | null = null;
  if (s.freeBalance < policy.freeCap) {
    const ticksNeeded = Math.ceil((policy.freeCap - s.freeBalance) / policy.regenAmount);
    fullAt = s.regenAnchorAt + ticksNeeded * policy.regenIntervalMs;
  }
  return {
    freeBalance: s.freeBalance,
    reserveBalance: s.reserveBalance,
    freeCap: policy.freeCap,
    reserveCap: policy.reserveCap,
    nextCreditAt: next,
    nextEntryAt,
    fullAt,
    policyVersion: policy.version,
  };
}

/**
 * Policy migration (plan §04.3): materialize under the old policy up to effectiveAt,
 * keep accumulated whole credits, drop partial old-interval time, never reduce balances.
 */
export function migratePolicy(
  oldP: CreditPolicy,
  newP: CreditPolicy,
  s: CreditState,
  effectiveAt: number,
): CreditState {
  const { state } = accrue(oldP, s, effectiveAt);
  return { ...state, regenAnchorAt: effectiveAt };
}

export interface PolicyChange {
  /** when the release carrying this policy became active (epoch ms) */
  at: number;
  policy: CreditPolicy;
}

/**
 * Policy migration across every change since the player's state was last saved (KI-REV-08): each policy governs the
 * time it was actually active, not the time the player next shows up. `changes` are activations in order; entries
 * whose version equals the policy already in force are skipped. Times are clamped to [anchor, now], so a change from
 * before the anchor applies at the anchor. If the last change does not carry `current`, `current` applies from `now`
 * (the old behaviour, used when no activation record is found).
 */
export function migrateThrough(
  stored: CreditPolicy,
  current: CreditPolicy,
  changes: readonly PolicyChange[],
  s0: CreditState,
  now: number,
): CreditState {
  let s = s0;
  let inForce = stored;
  for (const c of changes) {
    if (c.policy.version === inForce.version) continue;
    const at = Math.min(Math.max(c.at, s.regenAnchorAt), now);
    s = migratePolicy(inForce, c.policy, s, at);
    inForce = c.policy;
  }
  if (inForce.version !== current.version) s = migratePolicy(inForce, current, s, now);
  return s;
}
