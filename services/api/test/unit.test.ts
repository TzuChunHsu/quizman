/** Pure (no-DB) checks: nickname rules, room settings, webhook auth, production environment guards. */
import { DEFAULT_CONFIG, ApiError } from '@ka/shared';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { syntheticManifest } from '../src/dev/synthetic';
import { ConfigError, depsFromEnv } from '../src/env';
import { webpInfo } from '../src/lib/webp';
import { verifyWebhookAuth } from '../src/services/iap';
import { validateRoomSettings } from '../src/services/matches';
import { validateNickname } from '../src/services/profiles';
import { isPlaceholderContent, questionContentHash, validateManifest } from '../src/services/releases';

const base = {
  DATABASE_URL: 'postgres://u:p@127.0.0.1:1/x',
  JWT_ISSUER: 'iss',
  PUBLISH_SIGNING_SECRET: 'a',
  SERVICE_SIGNING_SECRET: 'b',
  TICKET_SECRET: 'c',
  REVENUECAT_WEBHOOK_AUTH: 'd',
};

describe('nickname', () => {
  it('normalises and enforces length / reserved words / control chars', () => {
    expect(validateNickname(DEFAULT_CONFIG, '  小明  ')).toBe('小明');
    expect(validateNickname(DEFAULT_CONFIG, 'ＡＢＣ')).toBe('ABC');
    expect(() => validateNickname(DEFAULT_CONFIG, 'a')).toThrow(ApiError);
    expect(() => validateNickname(DEFAULT_CONFIG, '官方小編')).toThrow(/reserved/);
    expect(() => validateNickname(DEFAULT_CONFIG, 'Ad_min')).toThrow(/reserved/);
    expect(() => validateNickname(DEFAULT_CONFIG, 'ab‮cd')).toThrow(/invalid/);
    expect(() => validateNickname(DEFAULT_CONFIG, '一'.repeat(17))).toThrow(/2–16/);
  });
});

describe('room settings (config.room)', () => {
  const ok = {
    answerMode: 'MULTIPLE_CHOICE' as const,
    topicIds: ['00000000-0000-4000-8000-000000000001'],
    difficulty: 'MIXED' as const,
    questionCount: 10 as const,
    timeLimitMs: 15_000,
    maxPlayers: 4,
  };
  it('accepts allowed values and applies defaults', () => {
    expect(validateRoomSettings(DEFAULT_CONFIG, ok)).toMatchObject({
      comboClimax: true,
      speedEnabled: true,
      pressureTrial: false,
    });
  });
  it('rejects disallowed time, players and pressure', () => {
    expect(() => validateRoomSettings(DEFAULT_CONFIG, { ...ok, timeLimitMs: 25_000 })).toThrow(ApiError);
    expect(() => validateRoomSettings(DEFAULT_CONFIG, { ...ok, maxPlayers: 13 })).toThrow(ApiError);
    expect(() => validateRoomSettings(DEFAULT_CONFIG, { ...ok, pressureTrial: true })).toThrow(/pressure/);
  });
});

describe('webhook auth', () => {
  it('constant-time compares the shared header', async () => {
    expect(await verifyWebhookAuth('Bearer x', 'Bearer x')).toBe(true);
    expect(await verifyWebhookAuth('Bearer y', 'Bearer x')).toBe(false);
    expect(await verifyWebhookAuth(undefined, 'Bearer x')).toBe(false);
  });
});

describe('environment guards', () => {
  it('production refuses HS256 test auth, short secrets and sandbox store events', () => {
    expect(() => depsFromEnv({ ...base, ENVIRONMENT: 'production', SUPABASE_JWT_SECRET: 's' })).toThrow(ConfigError);
    expect(() =>
      depsFromEnv({ ...base, ENVIRONMENT: 'production', SUPABASE_JWKS_URL: 'https://x/.well-known/jwks.json' }),
    ).toThrow(/too short/);
    const long = 'x'.repeat(40);
    expect(() =>
      depsFromEnv({
        ...base,
        ENVIRONMENT: 'production',
        SUPABASE_JWKS_URL: 'https://x/jwks',
        PUBLISH_SIGNING_SECRET: long,
        SERVICE_SIGNING_SECRET: long,
        TICKET_SECRET: long,
        REVENUECAT_WEBHOOK_AUTH: long,
      }),
    ).toThrow(/PRODUCTION store/);
  });
  it('reads OPERATING_MODE: unset means SINGLE_OWNER (V7), an unknown value refuses to start', () => {
    const dev = { ...base, ENVIRONMENT: 'development', SUPABASE_JWT_SECRET: 's' };
    expect(depsFromEnv(dev).operatingMode).toBe('SINGLE_OWNER');
    expect(depsFromEnv({ ...dev, OPERATING_MODE: 'MULTI_APPROVER' }).operatingMode).toBe('MULTI_APPROVER');
    expect(depsFromEnv({ ...dev, OPERATING_MODE: 'SINGLE_OWNER' }).operatingMode).toBe('SINGLE_OWNER');
    expect(() => depsFromEnv({ ...dev, OPERATING_MODE: 'single_owner' })).toThrow(ConfigError);
    const cfg = readFileSync(join(__dirname, '..', 'wrangler.toml'), 'utf8');
    expect(cfg.match(/^OPERATING_MODE = "SINGLE_OWNER"$/gm)).toHaveLength(2); // main and test
  });
  it('development forces nothing unsafe into staging/production pool gates', () => {
    const d = depsFromEnv({ ...base, ENVIRONMENT: 'development', SUPABASE_JWT_SECRET: 's', POOL_GATE: 'warn' });
    expect(d.poolGate).toBe('warn');
    const long = 'x'.repeat(40);
    const s = depsFromEnv({
      ...base,
      ENVIRONMENT: 'staging',
      SUPABASE_JWKS_URL: 'https://x/jwks',
      POOL_GATE: 'warn',
      PUBLISH_SIGNING_SECRET: long,
      SERVICE_SIGNING_SECRET: long,
      TICKET_SECRET: long,
      REVENUECAT_WEBHOOK_AUTH: long,
    });
    expect(s.poolGate).toBe('enforce');
    void d.sql.end();
    void s.sql.end();
  });
});

describe('placeholder content gate (QUESTION_IMPORT_SPEC.md)', () => {
  const q = {
    license: 'CC BY 4.0',
    reviewer: '王老師',
    explanation: '玉山是台灣最高峰。',
    prompts: [{ text: '台灣最高峰？' }],
  };
  it('recognises the synthetic generator and CSV placeholder markers', () => {
    expect(isPlaceholderContent(q)).toBe(false);
    expect(isPlaceholderContent({ ...q, license: 'synthetic-test-data' })).toBe(true);
    expect(isPlaceholderContent({ ...q, license: 'TBD' })).toBe(true);
    expect(isPlaceholderContent({ ...q, reviewer: 'synthetic' })).toBe(true);
    expect(isPlaceholderContent({ ...q, explanation: '玉山（PLACEHOLDER，未查證）' })).toBe(true);
    expect(isPlaceholderContent({ ...q, prompts: [{ text: null }] })).toBe(false);
  });
  it('a synthetic release is refused under enforce (always on in staging/production) and only warned in dev', async () => {
    const m = syntheticManifest({ releaseId: 'r-placeholder', seq: 1 }) as Parameters<typeof validateManifest>[0];
    const enforced = await validateManifest(m, 'enforce');
    expect(enforced.ok).toBe(false);
    expect(
      enforced.errors.some((e) => e.includes('placeholder or synthetic content') && e.includes('cannot be published')),
    ).toBe(true);
    const dev = await validateManifest(m, 'warn');
    expect(dev.errors.filter((e) => e.includes('placeholder'))).toEqual([]);
    expect(dev.warnings.some((w) => w.includes('development only'))).toBe(true);
  });
});

describe('question origin gate (KI-QB-01)', () => {
  type M = Parameters<typeof validateManifest>[0];
  const withOrigin = (origin: 'AI_DRAFT' | 'PLACEHOLDER', ranked: boolean) => {
    const m = syntheticManifest({ releaseId: 'r-origin', seq: 1 }) as M;
    const q = m.questions[0]!;
    q.origin = origin;
    for (const v of q.variants) v.rankedEligible = ranked;
    return { m, id: q.questionId };
  };
  const mine = (list: string[], id: string) => list.filter((x) => x.includes(id) && x.includes('origin'));

  it('refuses an AI draft or placeholder in staging/production and only warns in dev', async () => {
    for (const origin of ['AI_DRAFT', 'PLACEHOLDER'] as const) {
      const { m, id } = withOrigin(origin, false);
      expect(mine((await validateManifest(m, 'enforce')).errors, id)).toEqual([
        `question ${id}: origin ${origin} (not written and checked by an editor) cannot be published`,
      ]);
      const dev = await validateManifest(m, 'warn');
      expect(mine(dev.errors, id)).toEqual([]);
      expect(mine(dev.warnings, id)).toHaveLength(1);
    }
  });

  it('never lets a non-HUMAN question be ranked-eligible, not even in dev', async () => {
    const { m, id } = withOrigin('AI_DRAFT', true);
    expect(mine((await validateManifest(m, 'warn')).errors, id)).toEqual([
      `question ${id}: origin AI_DRAFT (not written and checked by an editor) can never be ranked-eligible`,
    ]);
  });

  it('ADR 0038: flags.aiQuestionsLive in the release config lets AI questions go live, never ranked', async () => {
    const live = (m: M) => {
      const patch = m.config as { flags?: Record<string, unknown> };
      patch.flags = { ...patch.flags, aiQuestionsLive: true };
      return m;
    };
    const { m, id } = withOrigin('AI_DRAFT', false);
    const on = await validateManifest(live(structuredClone(m)), 'enforce');
    expect(mine(on.errors, id)).toEqual([]);
    expect(on.warnings.filter((w) => w.includes('flags.aiQuestionsLive'))).toEqual([
      '1 AI questions go live without human review (flags.aiQuestionsLive, ADR 0038); never ranked',
    ]);
    // still never ranked-eligible, and a placeholder is never allowed
    const ranked = withOrigin('AI_DRAFT', true);
    expect(mine((await validateManifest(live(structuredClone(ranked.m)), 'enforce')).errors, ranked.id)).toEqual([
      `question ${ranked.id}: origin AI_DRAFT (not written and checked by an editor) can never be ranked-eligible`,
    ]);
    const ph = withOrigin('PLACEHOLDER', false);
    expect(mine((await validateManifest(live(structuredClone(ph.m)), 'enforce')).errors, ph.id)).toEqual([
      `question ${ph.id}: origin PLACEHOLDER (not written and checked by an editor) cannot be published`,
    ]);
    // off again: refused as before
    expect(mine((await validateManifest(m, 'enforce')).errors, id)).toHaveLength(1);
  });

  it('ADR 0039: AI choice questions may be ranked unless flags.aiQuestionsRanked is off; typed ones never', async () => {
    const run = async (mode: string, ranked: boolean) => {
      const { m, id } = withOrigin('AI_DRAFT', false);
      const q = m.questions.find((x) => x.questionId === id)!;
      const v = q.variants.find((x) => x.answerMode === mode);
      if (!v) return null;
      v.rankedEligible = true;
      const patch = m.config as { flags?: Record<string, unknown> };
      patch.flags = { ...patch.flags, aiQuestionsLive: true, aiQuestionsRanked: ranked };
      return mine((await validateManifest(m, 'enforce')).errors, id).length;
    };
    const modes = [await run('MULTIPLE_CHOICE', true), await run('MULTIPLE_CHOICE', false)];
    if (modes[0] !== null) expect(modes).toEqual([0, 1]);
    const typed = await run('TEXT_ENTRY', true);
    if (typed !== null) expect(typed).toBe(1);
    expect(modes[0] !== null || typed !== null).toBe(true);
  });

  it('an explicit HUMAN origin is the same content as no origin (same version hash)', async () => {
    const m = syntheticManifest({ releaseId: 'r-origin-h', seq: 1 }) as M;
    const q = m.questions[0]!;
    expect(await questionContentHash({ ...q, origin: 'HUMAN' })).toBe(await questionContentHash(q));
  });
});

describe('ranked streaks (NEW-PROF-02)', () => {
  it('counts the current and the best run of wins; draws and losses break it', async () => {
    const { streaks } = await import('../src/services/history');
    expect(streaks([])).toEqual({ current: 0, best: 0 });
    expect(streaks(['WIN', 'WIN', 'DRAW', 'WIN', 'WIN', 'WIN', 'LOSS'])).toEqual({ current: 2, best: 3 });
    expect(streaks(['LOSS', 'WIN'])).toEqual({ current: 0, best: 1 });
  });
});

describe('WebP header check (NEW-TOPIC-02 media upload)', () => {
  const fx = (n: string) => new Uint8Array(readFileSync(join(__dirname, 'fixtures/media', n)));
  it('reads lossy, lossless and extended still images', () => {
    expect(webpInfo(fx('cover-lossy.webp'))).toEqual({ width: 1280, height: 720, lossless: false });
    expect(webpInfo(fx('thumb-lossless.webp'))).toEqual({ width: 480, height: 270, lossless: true });
    expect(webpInfo(fx('alpha-vp8x.webp'))).toEqual({ width: 640, height: 360, lossless: false });
  });
  it('refuses animations, other formats and truncated or padded files', () => {
    expect(webpInfo(fx('animated.webp'))).toBeNull();
    expect(webpInfo(fx('not-webp.png'))).toBeNull();
    const ok = fx('cover-lossy.webp');
    expect(webpInfo(ok.slice(0, ok.length - 10))).toBeNull();
    const padded = new Uint8Array(ok.length + 4);
    padded.set(ok);
    expect(webpInfo(padded)).toBeNull();
  });
});

describe('large payout rules (owner-mode)', () => {
  it('caps per player and across the whole payout', async () => {
    const { LARGE_GRANT, largeGrantPlan, totalProblem } = await import('../src/services/owner-mode');
    expect(largeGrantPlan({ coins: LARGE_GRANT.perPlayerCoins, credits: LARGE_GRANT.perPlayerCredits })).toMatchObject({
      tier: 'TIMELOCK',
      cooldownMinutes: LARGE_GRANT.cooldownHours * 60,
    });
    expect('blocked' in largeGrantPlan({ coins: LARGE_GRANT.perPlayerCoins + 1 })).toBe(true);
    expect('blocked' in largeGrantPlan({ credits: LARGE_GRANT.perPlayerCredits + 1 })).toBe(true);
    expect('blocked' in largeGrantPlan({})).toBe(true);
    expect(totalProblem(200, 5000, 20)).toBeNull();
    expect(totalProblem(201, 5000, 0)).toMatch(/總量上限/);
    expect(totalProblem(201, 0, 20)).toMatch(/總量上限/);
    expect(totalProblem(0, 100, 0)).toMatch(/沒有符合資格/);
  });
});
