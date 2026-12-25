/** 逛三園 categories published from the CMS (ADR 0042): publish, play, correct, take down. Real Postgres. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { seededRng, type CategoryBank } from '@ka/game-engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { createDbCategoryBankSource } from '../src/services/category-banks';
import { SECRETS, call, newIsolate, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

const draft = (id: string, patch: Partial<CategoryBank> = {}): CategoryBank => ({
  ...JSON.parse(readFileSync(resolve(__dirname, `../../../content/category-bank/categories/${id}.json`), 'utf8')),
  origin: 'AI_DRAFT',
  isTestData: false,
  ...patch,
});
const owner = uid();
let h: Harness;
const config = (aiQuestionsLive: boolean) =>
  ({ ...TEST_CONFIG_LAYER, flags: { categorySurvival: true, aiQuestionsLive } }) as never;

const publish = (banks: unknown[], staffId = owner, secret = SECRETS.publishSigning) =>
  signedCall(h, 'POST', '/internal/admin/survival/banks/publish', { staffId, banks }, secret);
const retire = (ids: string[]) =>
  signedCall(h, 'POST', '/internal/admin/survival/banks/retire', { staffId: owner, ids }, SECRETS.publishSigning);
const pin = (categoryId: string, releaseId: string) =>
  signedCall(
    h,
    'POST',
    '/internal/category-banks/pin',
    { matchId: uid(), categoryId, playerCount: 2, releaseId },
    SECRETS.serviceSigning,
  );
const catalog = async () =>
  (await call(h, 'GET', '/v1/survival/categories', { token: await token(h, uid()) })).body.data as {
    categories: { id: string }[];
  };
const ids = async () => (await catalog()).categories.map((c) => c.id);

beforeAll(async () => {
  h = await setup('category_bank_publish');
  h.deps.categoryBanks = createDbCategoryBankSource(h.deps.sql, seededRng(1));
  await h.admin`INSERT INTO ops.staff (user_id, role, active) VALUES (${owner}, 'OWNER', true)`;
  await publishSynthetic(h, { releaseId: 'r-cb-1', seq: 1, config: config(true) });
});
afterAll(async () => h?.close());

describe('category banks from the CMS', () => {
  it('needs the CMS signature and an active Owner', async () => {
    expect((await publish([draft('fruits')], owner, SECRETS.serviceSigning)).status).toBe(401);
    expect((await publish([draft('fruits')], uid())).status).toBe(403);
    expect(await ids()).toEqual([]);
  });

  it('publishes AI drafts, shows them without answers and hands the bank to a room', async () => {
    const r = await publish([draft('fruits'), draft('animals')]);
    expect(r.status, JSON.stringify(r.body.error)).toBe(200);
    expect(r.body.data).toEqual({ published: ['fruits', 'animals'], unchanged: [], open: true });
    expect(await ids()).toEqual(['animals', 'fruits']);
    expect(JSON.stringify(await catalog())).not.toMatch(/"answers"|aliases|canonical/);

    const named = await pin('fruits', 'r-cb-1');
    expect(named.body.data).toMatchObject({ categoryId: 'fruits', bank: { review: { reviewer: 'AI 自動上架' } } });
    expect(named.body.data.bank.answers.length).toBe(draft('fruits').answers.length);
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) seen.add((await pin('random', 'r-cb-1')).body.data.categoryId);
    expect([...seen].sort()).toEqual(['animals', 'fruits']);

    const room = await call(h, 'POST', '/v1/rooms', {
      token: await token(h, uid()),
      body: { mode: 'CATEGORY_SURVIVAL', categoryId: 'fruits', outcome: 'LAST_SURVIVOR', maxPlayers: 4 },
    });
    expect(room.status, JSON.stringify(room.body.error)).toBe(201);
  });

  it('a repeat changes nothing, a new version replaces the old one, and the old one stays readable', async () => {
    expect((await publish([draft('fruits')])).body.data).toMatchObject({ published: [], unchanged: ['fruits'] });
    const base = draft('fruits');
    const next = { ...base, version: base.version + 1, answers: base.answers.slice(0, -1) };
    expect((await publish([{ ...next, version: base.version }])).status).toBe(400);
    expect((await publish([next])).body.data.published).toEqual(['fruits']);
    expect((await pin('fruits', 'r-cb-1')).body.data.version).toBe(base.version + 1);
    expect((await h.deps.categoryBanks!.exact('fruits', base.version))?.answers.length).toBe(base.answers.length);
  });

  it('refuses the whole call when one bank cannot be judged', async () => {
    const bad = draft('animals', { version: 99 });
    bad.answers = [...bad.answers, { ...bad.answers[0]!, id: 'animals.9999' }];
    const r = await publish([draft('fruits', { version: 50 }), bad]);
    expect(r.status).toBe(400);
    expect(r.body.error?.message).toContain('animals');
    expect(await h.deps.categoryBanks!.exact('fruits', 50)).toBeNull();
    expect((await publish([draft('fruits', { version: 51, isTestData: true })])).status).toBe(400);
  });

  it('takes a category down and brings it back', async () => {
    expect((await retire(['animals', 'nothing'])).body.data).toEqual({ retired: ['animals'] });
    expect(await ids()).toEqual(['fruits']);
    expect((await pin('animals', 'r-cb-1')).status).toBe(409);
    expect((await publish([draft('animals')])).body.data.published).toEqual(['animals']);
    expect(await ids()).toEqual(['animals', 'fruits']);
    const [audit] = await h.admin`SELECT count(*)::int AS n FROM ops.audit_log WHERE action LIKE 'survival.bank_%'`;
    expect(audit!.n).toBeGreaterThanOrEqual(4);
  });

  it('AI drafts leave play when flags.aiQuestionsLive is turned off, and come back with it', async () => {
    await publishSynthetic(h, { releaseId: 'r-cb-2', seq: 2, config: config(false) }, 'r-cb-1');
    expect(await ids()).toEqual([]);
    expect((await pin('random', 'r-cb-2')).status).toBe(409);
    expect((await publish([draft('fruits', { version: 60 })])).body.data).toMatchObject({
      published: ['fruits'],
      open: false,
    });
    expect(await ids()).toEqual([]);
    expect((await publish([draft('fruits', { version: 61, origin: 'HUMAN' })])).body.data.published).toEqual([
      'fruits',
    ]);
    expect(await ids()).toEqual(['fruits']);
  });

  it('a database without the table has no categories', async () => {
    await h.admin`ALTER TABLE content.category_banks RENAME TO category_banks_away`;
    newIsolate();
    expect(await ids()).toEqual([]);
    expect((await pin('fruits', 'r-cb-1')).status).toBe(409);
    await h.admin`ALTER TABLE content.category_banks_away RENAME TO category_banks`;
  });
});
