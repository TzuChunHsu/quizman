/**
 * V7 live-ops and customization against real PostgreSQL (migration 0052): the wardrobe and its saved presets, the
 * deterministic shop rotation, paid nickname changes, and cosmetic items granted through mail. Every price and reward
 * here is synthetic test data in a throwaway database; real values are Owner decisions.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '@ka/shared';
import { credit } from '../src/services/wallet';
import { isoWeekKey, rankedProgress, rotate } from '../src/services/experience';
import { newId } from '../src/lib/ids';
import { SECRETS, call, idemKey, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
let rel: string;
const ops1 = uid();
const ops2 = uid();
const support = uid();
const ITEMS = [
  { id: 'v7-av-1', type: 'avatar' },
  { id: 'v7-av-2', type: 'avatar' },
  { id: 'v7-fr-1', type: 'frame' },
  { id: 'v7-np-1', type: 'nameplate' },
  { id: 'v7-ti-1', type: 'title' },
];

beforeAll(async () => {
  h = await setup('v7_liveops', { start: Date.now() });
  await publishSynthetic(h, {
    releaseId: 'r-v7-1',
    seq: 1,
    config: {
      flags: { paidRename: true, wardrobe: true, appearancePresets: true, shopRotation: true },
      user: { nicknameChangeCooldownMs: 0, nicknameChangeCurrency: 'coins' },
    },
  } as never);
  const [active] = await h.admin<{ release_id: string }[]>`SELECT release_id FROM content.active_release WHERE id = 1`;
  rel = active!.release_id;
  for (const [n, i] of ITEMS.entries())
    await h.admin`INSERT INTO content.release_shop_items (release_id, item_id, item_type, name, description, rarity,
                    currency, price, asset_id, sort, bundle_items)
                  VALUES (${rel}, ${i.id}, ${i.type}, ${i.id}, '', 'common', 'coins', 10, ${i.id}, ${n}, ${[]})`;
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${ops1}, 'OPS'), (${ops2}, 'OPS'), (${support}, 'SUPPORT')`;
});
afterAll(async () => h?.close());

async function player(o: { coins?: number; guest?: boolean } = {}) {
  const id = uid();
  const tok = await token(h, id, { guest: o.guest, expInS: 86_400 });
  expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(200);
  if (o.coins)
    await h.api.begin((tx) =>
      credit(tx, id, 'coins', o.coins!, { sourceType: 'TEST_GRANT', sourceId: newId(), transactionGroup: newId() }),
    );
  return { id, tok };
}

const own = (userId: string, itemId: string) =>
  h.admin`INSERT INTO economy.inventory (user_id, item_id, source) VALUES (${userId}, ${itemId}, 'REWARD')`;

describe('wardrobe (§10–§12)', () => {
  it('lists owned and shop items with collection progress', async () => {
    const p = await player();
    await own(p.id, 'v7-av-1');
    const r = await call(h, 'GET', '/v1/me/wardrobe', { token: p.tok });
    expect(r.status, JSON.stringify(r.body.error)).toBe(200);
    const items = r.body.data.items as { itemId: string; owned: boolean }[];
    expect(items.find((i) => i.itemId === 'v7-av-1')?.owned).toBe(true);
    expect(items.find((i) => i.itemId === 'v7-av-2')?.owned).toBe(false);
    expect(r.body.data.presetLimit).toBe(3);
  });

  it('equips a whole outfit in one step and refuses items the player does not own', async () => {
    const p = await player();
    await own(p.id, 'v7-av-1');
    await own(p.id, 'v7-fr-1');
    const ok = await call(h, 'POST', '/v1/me/wardrobe/outfit', {
      token: p.tok,
      body: { items: { avatar: 'v7-av-1', frame: 'v7-fr-1' } },
    });
    expect(ok.status, JSON.stringify(ok.body.error)).toBe(200);
    const bad = await call(h, 'POST', '/v1/me/wardrobe/outfit', {
      token: p.tok,
      body: { items: { avatar: 'v7-av-2', frame: null } },
    });
    expect(bad.body.error?.code).toBe('FORBIDDEN');
    // the refused outfit changed nothing, including the frame it tried to clear
    const view = await call(h, 'GET', '/v1/me/wardrobe', { token: p.tok });
    expect(view.body.data.equipped).toMatchObject({ avatar: 'v7-av-1', frame: 'v7-fr-1' });
  });

  it('saves, applies and deletes presets; an item lost later is skipped, never granted', async () => {
    const p = await player();
    await own(p.id, 'v7-av-1');
    await own(p.id, 'v7-np-1');
    const save = await call(h, 'PUT', '/v1/me/wardrobe/presets/1', {
      token: p.tok,
      body: { name: '上學', items: { avatar: 'v7-av-1', nameplate: 'v7-np-1' } },
    });
    expect(save.status, JSON.stringify(save.body.error)).toBe(200);
    expect(
      (await call(h, 'PUT', '/v1/me/wardrobe/presets/4', { token: p.tok, body: { name: 'x', items: {} } })).body.error
        ?.code,
    ).toBe('VALIDATION_FAILED');
    await h.admin`DELETE FROM economy.inventory WHERE user_id = ${p.id} AND item_id = 'v7-np-1'`;
    const apply = await call(h, 'POST', '/v1/me/wardrobe/presets/1/apply', { token: p.tok });
    expect(apply.status, JSON.stringify(apply.body.error)).toBe(200);
    expect(apply.body.data).toMatchObject({ equipped: { avatar: 'v7-av-1' }, skipped: ['nameplate'] });
    const [inv] =
      await h.admin`SELECT count(*)::int AS n FROM economy.inventory WHERE user_id = ${p.id} AND item_id = 'v7-np-1'`;
    expect(inv!.n).toBe(0);
    const del = await call(h, 'DELETE', '/v1/me/wardrobe/presets/1', { token: p.tok });
    expect(del.body.data).toEqual({ deleted: true });
  });
});

describe('shop rotation (§8)', () => {
  it('is the same for every request in a period and marks, never resells, what the player owns', async () => {
    const p = await player();
    await own(p.id, 'v7-av-1');
    const a = await call(h, 'GET', '/v1/shop/rotation', { token: p.tok });
    const b = await call(h, 'GET', '/v1/shop/rotation', { token: p.tok });
    expect(a.status, JSON.stringify(a.body.error)).toBe(200);
    expect(a.body.data).toEqual(b.body.data);
    const shown = [...a.body.data.featured, ...a.body.data.weekly, ...a.body.data.daily] as string[];
    // shelves are the same for every player in a period (operations-ready §6); owned items carry 已擁有 instead
    if (shown.includes('v7-av-1')) expect(a.body.data.owned).toContain('v7-av-1');
    for (const id of a.body.data.owned as string[]) expect(shown).toContain(id);
    const again = await call(h, 'POST', '/v1/shop/quotes', {
      token: p.tok,
      body: { itemId: 'v7-av-1' },
      idem: idemKey(),
    });
    expect(again.body.error?.code).toBe('ALREADY_OWNED');
    expect(new Set(shown).size).toBe(shown.length);
    expect(Date.parse(a.body.data.dailyEndsAt)).toBeGreaterThan(h.clock.now());
  });

  it('picks deterministically from the period and seed only', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    expect(rotate(ids, 'D:2026-12-17', 1, 3)).toEqual(rotate([...ids].reverse(), 'D:2026-12-17', 1, 3));
    expect(rotate(ids, 'D:2026-12-17', 1, 10)).toHaveLength(6);
    expect(isoWeekKey('2027-01-01')).toBe('2026-W53');
    expect(isoWeekKey('2024-12-30')).toBe('2025-W01');
  });
});

describe('ranked progress (§15)', () => {
  it('reads the configured thresholds without touching the rating', () => {
    const t = DEFAULT_CONFIG.tiers.thresholds;
    const p = rankedProgress(DEFAULT_CONFIG, t[0]!);
    expect(p.tier).toBe('SILVER');
    expect(p.pointsToNext).toBe(t[1]! - t[0]!);
    expect(rankedProgress(DEFAULT_CONFIG, t[t.length - 1]! + 500).nextTier).toBeNull();
  });
});

describe('paid nickname change (§9)', () => {
  it('the first two changes are free, later ones need the shown price and charge it once', async () => {
    const p = await player({ coins: 10_000 });
    const q0 = await call(h, 'GET', '/v1/me/nickname/quote', { token: p.tok });
    expect(q0.body.data).toMatchObject({ enabled: true, free: true });
    for (const nickname of ['阿柯零號', '阿柯一號']) {
      const free = await call(h, 'POST', '/v1/me/nickname', { token: p.tok, body: { nickname }, idem: idemKey() });
      expect(free.body.data, JSON.stringify(free.body.error)).toMatchObject({ kind: 'FREE', charged: 0 });
    }

    const q = (await call(h, 'GET', '/v1/me/nickname/quote', { token: p.tok })).body.data;
    expect(q.free).toBe(false);
    const noPrice = await call(h, 'POST', '/v1/me/nickname', {
      token: p.tok,
      body: { nickname: '阿柯二號' },
      idem: idemKey(),
    });
    expect(noPrice.body.error?.code).toBe('PRICE_CHANGED');
    const expect_ = { price: q.price, currency: q.currency, expiresAt: q.expiresAt };
    const key = idemKey();
    const paid = await call(h, 'POST', '/v1/me/nickname', {
      token: p.tok,
      body: { nickname: '阿柯二號', expect: expect_ },
      idem: key,
    });
    expect(paid.body.data, JSON.stringify(paid.body.error)).toMatchObject({ kind: 'PAID', charged: q.price });
    const again = await call(h, 'POST', '/v1/me/nickname', {
      token: p.tok,
      body: { nickname: '阿柯二號', expect: expect_ },
      idem: key,
    });
    expect(again.body.data).toEqual(paid.body.data);
    const [spent] =
      await h.admin`SELECT count(*)::int AS n FROM game.nickname_changes WHERE user_id = ${p.id} AND kind = 'PAID'`;
    expect(spent!.n).toBe(1);
  });

  it('guests cannot pay for a change', async () => {
    const p = await player({ guest: true });
    for (const nickname of ['訪客零', '訪客一'])
      await call(h, 'POST', '/v1/me/nickname', { token: p.tok, body: { nickname }, idem: idemKey() });
    const q = (await call(h, 'GET', '/v1/me/nickname/quote', { token: p.tok })).body.data;
    const r = await call(h, 'POST', '/v1/me/nickname', {
      token: p.tok,
      body: { nickname: '訪客二', expect: { price: q.price, currency: q.currency, expiresAt: q.expiresAt } },
      idem: idemKey(),
    });
    expect(r.body.error?.code).toBe('GUEST_NOT_ALLOWED');
  });
});

describe('item rewards through mail (§4, §18)', () => {
  const draft = (b: Record<string, unknown>) =>
    signedCall(h, 'POST', '/internal/mail/drafts', { editedBy: support, ...b }, SECRETS.publishSigning);
  const act = (b: Record<string, unknown>) =>
    signedCall(
      h,
      'POST',
      '/internal/admin/actions',
      { reason: 'v7 test', params: {}, idempotencyKey: idemKey('adm'), ...b },
      SECRETS.publishSigning,
    );
  async function send(items: string[]) {
    const campaignId = randomUUID();
    const d = await draft({
      campaignId,
      kind: 'EVENT_REWARD',
      title: '造型禮物',
      body: '送你',
      audience: 'ALL_REGISTERED',
      items,
    });
    expect(d.status, JSON.stringify(d.body.error)).toBe(200);
    h.clock.t = Math.max(h.clock.t, Date.now());
    const r = await act({ action: 'mail_publish', targetId: campaignId, requestedBy: support });
    expect(r.status, JSON.stringify(r.body.error)).toBe(201);
    let status = r.body.data.status;
    for (const a of [ops1, ops2]) {
      if (status === 'EXECUTED') break;
      status = (
        await signedCall(
          h,
          'POST',
          `/internal/admin/actions/${r.body.data.requestId}/decisions`,
          { approver: a, decision: 'APPROVE' },
          SECRETS.publishSigning,
        )
      ).body.data.status;
    }
    expect(status).toBe('EXECUTED');
    return campaignId;
  }

  it('refuses unknown items and more than five', async () => {
    expect(
      (
        await draft({
          campaignId: randomUUID(),
          kind: 'EVENT_REWARD',
          title: 't',
          body: 'b',
          audience: 'ALL_REGISTERED',
          items: ['nope'],
        })
      ).body.error?.code,
    ).toBe('VALIDATION_FAILED');
    expect(
      (
        await draft({
          campaignId: randomUUID(),
          kind: 'EVENT_REWARD',
          title: 't',
          body: 'b',
          audience: 'ALL_REGISTERED',
          items: ['a', 'b', 'c', 'd', 'e', 'f'],
        })
      ).body.error?.code,
    ).toBe('VALIDATION_FAILED');
  });

  it('grants the item once, reports duplicates and never replaces them', async () => {
    const p = await player();
    await own(p.id, 'v7-ti-1');
    await send(['v7-fr-1', 'v7-ti-1']);
    const list = (await call(h, 'GET', '/v1/me/mail', { token: p.tok })).body.data.items as {
      mailId: string;
      attachments: { items?: { itemId: string }[] };
    }[];
    const mail = list.find((m) => m.attachments.items?.some((i) => i.itemId === 'v7-fr-1'));
    expect(mail).toBeTruthy();
    const key = idemKey('claim');
    const c1 = await call(h, 'POST', `/v1/me/mail/${mail!.mailId}/claim`, { token: p.tok, idem: key });
    expect(c1.status, JSON.stringify(c1.body.error)).toBe(200);
    expect(c1.body.data.items).toMatchObject({ granted: ['v7-fr-1'], duplicates: ['v7-ti-1'] });
    const c2 = await call(h, 'POST', `/v1/me/mail/${mail!.mailId}/claim`, { token: p.tok, idem: idemKey('claim') });
    expect(c2.status).not.toBe(500);
    const rows = await h.admin`SELECT item_id, source FROM economy.inventory WHERE user_id = ${p.id} ORDER BY item_id`;
    expect(rows.map((r) => r.item_id)).toEqual(['v7-fr-1', 'v7-ti-1']);
  });
});
