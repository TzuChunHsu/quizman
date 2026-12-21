import releaseText from './release.zh-TW.json' with { type: 'json' };
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  revocationPatch,
  revocationTarget,
  artPreview,
  artSubmitProblem,
  usesArt,
  usagePatches,
  usageRows,
  versionUsage,
  JOB,
  assetIdProblem,
  assetVersionId,
  cosmeticSaveProblem,
  createRunner,
  defaultRender,
  deleteProblem,
  extraSourcesProblem,
  needsJob,
  nextVersion,
  queuedJob,
  renderPlan,
  runOnce,
  shopItemAssetPatch,
  sizeReport,
  transformAt,
  variantBudget,
} from './cosmetic-assets.js';
import { COSMETIC_TYPE_DATA } from './cosmetic-registry.js';

const draft = (o = {}) => ({
  asset_id: 'avatar-corgi',
  type: 'avatar',
  version: 1,
  name: '柯基',
  status: 'draft',
  source: 'file-1',
  job_status: 'done',
  files: { icon: { sha256: 'a'.repeat(64), width: 96, height: 96, bytes: 7000 } },
  size_report: { over: false },
  rights_ref: 'license-2026-001',
  render: {},
  ...o,
});

test('asset ids need the type prefix and the allowed characters', () => {
  assert.equal(assetIdProblem({ type: 'avatar', asset_id: 'avatar-corgi_2' }), null);
  assert.match(assetIdProblem({ type: 'avatar', asset_id: 'frame-corgi' }), /avatar-/);
  assert.match(assetIdProblem({ type: 'avatar', asset_id: 'Avatar-Corgi' }), /英文小寫/);
  assert.match(assetIdProblem({ type: 'sticker', asset_id: 'sticker-x' }), /未知/);
});

test('the next version is one more than the highest', () => {
  assert.equal(nextVersion([]), 1);
  assert.equal(nextVersion([1, 3, 2]), 4);
});

test('extra sources follow the type', () => {
  assert.equal(extraSourcesProblem('avatar', []), null);
  assert.match(extraSourcesProblem('avatar', [{ id: 'x', file: 'f' }]), /不使用/);
  assert.match(extraSourcesProblem('emote_pack', []), /至少/);
  assert.equal(extraSourcesProblem('emote_pack', [{ id: 'wave', file: 'f' }]), null);
  assert.match(
    extraSourcesProblem('emote_pack', [
      { id: 'wave', file: 'f' },
      { id: 'wave', file: 'g' },
    ]),
    /重複/,
  );
  assert.match(extraSourcesProblem('answer_effect', [{ id: 'other', file: 'f' }]), /sprite/);
  assert.equal(extraSourcesProblem('answer_effect', [{ id: 'sprite', file: 'f' }]), null);
});

test('default render parameters come from the registry', () => {
  assert.equal(defaultRender('frame').holeRadiusRatio, 0.390625);
  assert.equal(defaultRender('frame', { holeRadiusRatio: 0.4 }).holeRadiusRatio, 0.4);
});

test('a new row starts as a draft with a valid id', () => {
  assert.equal(cosmeticSaveProblem(null, draft({ status: 'draft' }), []), null);
  assert.match(cosmeticSaveProblem(null, draft({ status: 'approved' }), []), /草稿/);
});

test('identity fields never change after create', () => {
  for (const k of ['asset_id', 'type', 'version'])
    assert.match(cosmeticSaveProblem(draft(), draft({ [k]: k === 'version' ? 2 : 'frame' }), [k]), /建立後不能改/);
});

test('approval needs finished files, no hard-limit breach and a rights record', () => {
  const prev = draft();
  assert.equal(cosmeticSaveProblem(prev, draft({ status: 'approved' }), ['status']), null);
  assert.match(
    cosmeticSaveProblem(prev, draft({ status: 'approved', job_status: 'processing' }), ['status']),
    /處理完成/,
  );
  assert.match(cosmeticSaveProblem(prev, draft({ status: 'approved', files: null }), ['status']), /檔案/);
  assert.match(
    cosmeticSaveProblem(prev, draft({ status: 'approved', size_report: { over: true } }), ['status']),
    /上限/,
  );
  assert.match(cosmeticSaveProblem(prev, draft({ status: 'approved', rights_ref: ' ' }), ['status']), /授權/);
  assert.match(
    cosmeticSaveProblem(prev, draft({ status: 'approved', source: 'file-2' }), ['status', 'source']),
    /重新處理/,
  );
  assert.match(cosmeticSaveProblem(prev, draft({ min_app_version: '1.2' }), ['min_app_version']), /1\.2\.3/);
});

test('approved versions can only be retired, and retired versions are locked', () => {
  const approved = draft({ status: 'approved' });
  assert.equal(cosmeticSaveProblem(approved, draft({ status: 'retired' }), ['status']), null);
  assert.match(cosmeticSaveProblem(approved, draft({ status: 'approved', name: 'x' }), ['name']), /只能停用/);
  assert.match(cosmeticSaveProblem(approved, draft({ status: 'draft' }), ['status']), /只能停用/);
  assert.match(cosmeticSaveProblem(approved, draft({ status: 'retired', name: 'x' }), ['status', 'name']), /只能停用/);
  assert.match(cosmeticSaveProblem(draft({ status: 'retired' }), draft({ status: 'retired' }), ['name']), /停用/);
});

test('new pixels, new render parameters or 重新處理 queue a job on drafts only', () => {
  const prev = draft();
  assert.equal(needsJob(null, draft(), []), true);
  assert.equal(needsJob(null, draft({ source: null }), []), false);
  assert.equal(needsJob(prev, draft(), ['name']), false);
  assert.equal(needsJob(prev, draft(), ['source']), true);
  assert.equal(needsJob(prev, draft(), ['render']), true);
  assert.equal(needsJob(prev, draft({ reprocess: true }), ['reprocess']), true);
  assert.equal(needsJob(prev, draft({ status: 'approved' }), ['status']), false);
  const q = queuedJob('job-2', 'staff-1');
  assert.equal(q.job_requested_by, 'staff-1');
  assert.equal(q.job_status, 'queued');
  assert.equal(q.job_id, 'job-2');
  assert.equal(q.files, null);
  assert.equal(q.reprocess, false);
});

test('only unused drafts can be deleted', () => {
  assert.equal(deleteProblem({ status: 'draft' }, 0), null);
  assert.match(deleteProblem({ status: 'draft' }, 2), /2 個商品/);
  assert.match(deleteProblem({ status: 'approved' }, 0), /不能刪除/);
  assert.match(deleteProblem({ status: 'retired' }, 0), /不能刪除/);
});

test('asset version ids are stable and follow the files', () => {
  const a = assetVersionId(draft());
  assert.equal(a, assetVersionId(draft()));
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.notEqual(a, assetVersionId(draft({ version: 2 })));
  assert.notEqual(a, assetVersionId(draft({ files: { icon: { sha256: 'b'.repeat(64) } } })));
});

test('the render plan covers every registry variant and every sticker', () => {
  for (const [type, spec] of Object.entries(COSMETIC_TYPE_DATA)) {
    const names = renderPlan(type, [{ id: 'wave', file: 'f' }]).map((s) => s.name);
    for (const v of spec.variants) assert.ok(names.includes(v.name), `${type}.${v.name}`);
  }
  const emote = renderPlan('emote_pack', [
    { id: 'wave', file: 'a' },
    { id: 'cry', file: 'b' },
  ]);
  assert.ok(emote.some((s) => s.name === 'sticker_wave_thumb' && s.from === 'wave'));
  assert.ok(emote.some((s) => s.name === 'sticker_cry_full' && s.from === 'cry'));
  const nameplate = renderPlan('nameplate').find((s) => s.name === 'preview_short');
  assert.deepEqual(nameplate.params.transforms[0], ['extract', { left: 0, top: 0, width: 588, height: 240 }]);
  const sprite = renderPlan('answer_effect').find((s) => s.params === null);
  assert.equal(sprite.from, 'sprite');
  const lossless = renderPlan('emote_pack', [{ id: 'wave', file: 'a' }]).find((s) => s.variant.lossless);
  assert.equal(transformAt(lossless, 58).quality, 100);
  assert.equal(transformAt(renderPlan('avatar')[0], 74).format, 'webp');
});

test('size reports compare against config budgets and flag hard-limit breaches', () => {
  assert.equal(variantBudget('avatar', 'icon', { avatar: { icon: { targetBytes: 5000 } } }).targetBytes, 5000);
  const r = sizeReport(
    'avatar',
    {
      icon: { bytes: 7000 },
      thumb: { bytes: 31000 },
      full: { bytes: 500000 },
    },
    {},
  );
  assert.equal(r.variants.icon.state, 'ok');
  assert.equal(r.variants.thumb.state, 'warn');
  assert.equal(r.variants.full.state, 'over');
  assert.equal(r.over, true);
  assert.equal(r.perUse.list, 38000);
  assert.equal(r.perUse.match, 7000);
});

test('shop items may only link approved versions of the same type', () => {
  const v = { status: 'approved', type: 'avatar', asset_id: 'avatar-corgi' };
  assert.deepEqual(shopItemAssetPatch(null, { type: 'avatar', asset_version: 'v1' }, v, 'now').patch, {
    asset_id: 'avatar-corgi',
  });
  assert.match(shopItemAssetPatch(null, { type: 'frame', asset_version: 'v1' }, v, 'now').problem, /avatar/);
  assert.match(
    shopItemAssetPatch(null, { type: 'avatar', asset_version: 'v1' }, { ...v, status: 'draft' }, 'now').problem,
    /已核准/,
  );
  assert.match(shopItemAssetPatch(null, { type: 'avatar', asset_version: 'v1' }, null, 'now').problem, /找不到/);
  // an item that already uses a version that was later retired can still be saved (e.g. to retire the item)
  const retired = { ...v, status: 'retired' };
  assert.equal(
    shopItemAssetPatch(
      { asset_version: 'v1' },
      { type: 'avatar', asset_version: 'v1', asset_id: 'avatar-corgi' },
      retired,
      'now',
    ).problem,
    undefined,
  );
  assert.equal(
    shopItemAssetPatch({ status: 'approved' }, { type: 'avatar', status: 'retired' }, null, 'T1').patch.retired_at,
    'T1',
  );
  assert.equal(
    shopItemAssetPatch({ status: 'retired' }, { type: 'avatar', status: 'approved' }, null, 'T1').patch.retired_at,
    null,
  );
});

// ------------------------------------------------------------------------------------------------ job runner

/** In-memory store with the same contract as sqlJobStore, including the lease and job id guards. */
function memoryStore(rows) {
  const mine = (r, jobId, owner) => r && r.job_id === jobId && r.lease_owner === owner && r.job_status === 'processing';
  const claimable = (r, now) =>
    (r.job_status === 'queued' && (r.next_attempt_at == null || r.next_attempt_at <= now)) ||
    (r.job_status === 'processing' && r.lease_expires_at < now);
  const by = (id) => rows.find((r) => r.id === id);
  return {
    rows,
    async candidates(now) {
      return rows.filter((r) => claimable(r, now)).map((r) => ({ id: r.id, job_id: r.job_id }));
    },
    async claim(id, jobId, owner, now) {
      const r = by(id);
      if (!r || r.job_id !== jobId || !claimable(r, now)) return null;
      Object.assign(r, {
        job_status: 'processing',
        lease_owner: owner,
        lease_expires_at: now + JOB.leaseMs,
        job_attempt: (r.job_attempt ?? 0) + 1,
      });
      return { ...r };
    },
    async heartbeat(id, jobId, owner, now) {
      const r = by(id);
      if (!mine(r, jobId, owner)) return 0;
      r.lease_expires_at = now + JOB.leaseMs;
      return 1;
    },
    async finish(id, jobId, owner, res) {
      const r = by(id);
      if (!mine(r, jobId, owner)) return 0;
      Object.assign(r, {
        job_status: 'done',
        files: res.files,
        size_report: res.sizeReport,
        preview: res.preview,
        process_note: res.note,
        lease_owner: null,
      });
      return 1;
    },
    async retry(id, jobId, owner, at, error) {
      const r = by(id);
      if (!mine(r, jobId, owner)) return 0;
      Object.assign(r, { job_status: 'queued', next_attempt_at: at, job_error: error, lease_owner: null });
      return 1;
    },
    async fail(id, jobId, owner, error) {
      const r = by(id);
      if (!mine(r, jobId, owner)) return 0;
      Object.assign(r, {
        job_status: 'failed',
        job_error: error,
        process_note: `處理失敗：${error}`,
        lease_owner: null,
      });
      return 1;
    },
  };
}

const avatarJob = (o = {}) => ({
  id: 'a1',
  job_id: 'j1',
  job_status: 'queued',
  job_requested_by: 'staff-1',
  type: 'avatar',
  source: 'f1',
  ...o,
});
const fakeRender = (sizes = {}) => {
  const calls = [];
  return {
    calls,
    render: async (file, params) => {
      calls.push({ file, params });
      const w = params?.transforms?.at(-1)?.[1]?.width ?? 0;
      const want = sizes[w];
      return Buffer.alloc(typeof want === 'function' ? want(params.quality) : (want ?? 1000));
    },
  };
};
let hashN = 0;
const fakeUpload = (fail) => async (bytes, type, variant, staffId) => {
  assert.equal(staffId, 'staff-1');
  if (fail) return fail(variant);
  const spec = COSMETIC_TYPE_DATA[type].variants.find((v) => v.name === variant);
  return {
    ok: true,
    data: { sha256: String(++hashN).padStart(64, '0'), width: spec.width, height: spec.height, bytes: bytes.length },
  };
};

test('a queued job is rendered, uploaded and finished with a size report', async () => {
  const store = memoryStore([avatarJob()]);
  const r = fakeRender({ 1024: (q) => (q > 74 ? 200000 : 90000) });
  const out = await runOnce({
    store,
    owner: 'w1',
    now: () => 1000,
    render: r.render,
    upload: fakeUpload(),
    budgets: {},
  });
  assert.deepEqual(out, { id: 'a1', outcome: 'done' });
  const row = store.rows[0];
  assert.equal(row.job_status, 'done');
  assert.deepEqual(Object.keys(row.files).sort(), ['full', 'icon', 'thumb']);
  assert.equal(row.files.full.bytes, 90000);
  // the full variant stepped down the quality until it met its target
  assert.deepEqual(
    r.calls.filter((c) => c.params.transforms[0][1].width === 1024).map((c) => c.params.quality),
    [90, 82, 74],
  );
  assert.equal(row.size_report.over, false);
  assert.match(row.preview, /^0+\d+\.webp$/);
  assert.match(row.process_note, /處理完成/);
  assert.deepEqual(
    await runOnce({ store, owner: 'w1', now: () => 1000, render: r.render, upload: fakeUpload(), budgets: {} }),
    {
      outcome: 'idle',
    },
  );
});

test('temporary failures retry with backoff and fail after three attempts', async () => {
  const store = memoryStore([avatarJob()]);
  let now = 0;
  const upload = fakeUpload(() => ({ ok: false, status: 503, error: { code: 'MEDIA_UNAVAILABLE' } }));
  const go = () => runOnce({ store, owner: 'w1', now: () => now, render: fakeRender().render, upload, budgets: {} });
  assert.equal((await go()).outcome, 'retry');
  assert.equal(store.rows[0].next_attempt_at, JOB.backoffMs[0]);
  assert.equal((await go()).outcome, 'idle'); // not due yet
  now = JOB.backoffMs[0];
  assert.equal((await go()).outcome, 'retry');
  now += JOB.backoffMs[1];
  assert.equal((await go()).outcome, 'failed');
  assert.equal(store.rows[0].job_status, 'failed');
  assert.equal(store.rows[0].job_attempt, 3);
});

test('a refused file fails at once with the reason', async () => {
  const store = memoryStore([avatarJob()]);
  const upload = fakeUpload(() => ({
    ok: false,
    status: 400,
    error: { code: 'VALIDATION_FAILED', message: 'cosmetic avatar.icon must be 96x96' },
  }));
  const out = await runOnce({ store, owner: 'w1', now: () => 0, render: fakeRender().render, upload, budgets: {} });
  assert.equal(out.outcome, 'failed');
  assert.match(store.rows[0].process_note, /96x96/);
});

test('a lost lease drops the work and writes nothing', async () => {
  const store = memoryStore([avatarJob()]);
  let uploads = 0;
  const upload = async (bytes, type, variant, staffId) => {
    uploads++;
    // another runner reclaims the job (e.g. after a long pause) while this one is between files
    store.rows[0].lease_owner = 'w2';
    return fakeUpload()(bytes, type, variant, staffId);
  };
  const out = await runOnce({ store, owner: 'w1', now: () => 0, render: fakeRender().render, upload, budgets: {} });
  assert.equal(out.outcome, 'lost');
  assert.equal(uploads, 1);
  assert.equal(store.rows[0].files, undefined);
  assert.equal(store.rows[0].job_status, 'processing');
});

test('a new job id makes an older run unable to write its result', async () => {
  const store = memoryStore([avatarJob()]);
  const upload = async (bytes, type, variant, staffId) => {
    if (variant === 'full') Object.assign(store.rows[0], queuedJob('j2', 's1'));
    return fakeUpload()(bytes, type, variant, staffId);
  };
  const out = await runOnce({ store, owner: 'w1', now: () => 0, render: fakeRender().render, upload, budgets: {} });
  assert.equal(out.outcome, 'lost');
  assert.equal(store.rows[0].job_status, 'queued');
  assert.equal(store.rows[0].job_id, 'j2');
});

test('an expired lease is reclaimed by another runner', async () => {
  const store = memoryStore([
    avatarJob({ job_status: 'processing', lease_owner: 'dead', lease_expires_at: 10, job_attempt: 1 }),
  ]);
  const opts = { store, render: fakeRender().render, upload: fakeUpload(), budgets: {} };
  assert.equal((await runOnce({ ...opts, owner: 'w1', now: () => 5 })).outcome, 'idle');
  assert.equal((await runOnce({ ...opts, owner: 'w1', now: () => 11 })).outcome, 'done');
  assert.equal(store.rows[0].job_attempt, 2);
});

test('the runner runs one pass at a time and folds kicks into the running pass', async () => {
  let active = 0;
  let max = 0;
  let left = 3;
  const runner = createRunner(async () => {
    active++;
    max = Math.max(max, active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    return left-- > 0 ? { outcome: 'done' } : { outcome: 'idle' };
  });
  const a = runner.kick();
  const b = runner.kick();
  assert.equal(a, b);
  assert.equal(runner.busy(), true);
  await a;
  assert.equal(max, 1);
  assert.equal(runner.busy(), false);
});

test('usage rows carry counts only, one per item', () => {
  const data = {
    items: [
      {
        itemId: 'av-a',
        itemType: 'avatar',
        assetVersionId: 'v-1',
        owners: 3,
        equipped: 1,
        onSale: true,
        releases: ['r2', 'r1'],
      },
      {
        itemId: 'np-b',
        itemType: 'nameplate',
        assetVersionId: null,
        owners: 0,
        equipped: 0,
        onSale: false,
        releases: ['r1'],
      },
    ],
  };
  const rows = usageRows(data, 'T');
  assert.deepEqual(rows[0], {
    id: 'av-a',
    item_type: 'avatar',
    asset_version_id: 'v-1',
    owners: 3,
    equipped: 1,
    on_sale: true,
    releases: ['r2', 'r1'],
    synced_at: 'T',
  });
  assert.equal(rows[1].asset_version_id, null);
  assert.deepEqual(usageRows({}, 'T'), []);
});

test('version usage is written only where it changed', () => {
  const data = {
    versions: [
      { assetVersionId: 'v-1', assetId: 'avatar-a', version: 1, owners: 2, equipped: 1, onSale: true, releases: 1 },
      { assetVersionId: 'v-2', assetId: 'avatar-a', version: 2, owners: 0, equipped: 0, onSale: false, releases: 0 },
    ],
  };
  const [first] = versionUsage(data, 'T1');
  assert.equal(first.key, 'avatar-a|1');
  const rows = [
    { id: 'a1', asset_id: 'avatar-a', version: 1, usage: { ...first.usage, updated_at: 'T0' } },
    { id: 'a2', asset_id: 'avatar-a', version: 2, usage: null },
    { id: 'a3', asset_id: 'avatar-a', version: 3, usage: { owners: 5 } },
    { id: 'a4', asset_id: 'avatar-a', version: 4, usage: null },
  ];
  const patches = usagePatches(rows, data, 'T1');
  // a1 unchanged; a2 gains figures; a3 is not in the game database (never published) so its stale figures clear
  assert.deepEqual(
    patches.map((p) => p.id),
    ['a2', 'a3'],
  );
  assert.equal(patches[0].usage.updated_at, 'T1');
  assert.equal(patches[1].usage, null);
});

test('a release with art is refused when the API cannot check it or reports cosmetic errors', () => {
  const art = { shopItems: [{ itemId: 'a', assetVersionId: 'v' }] };
  const plain = { shopItems: [{ itemId: 'a' }] };
  assert.equal(usesArt(art), true);
  assert.equal(usesArt(plain), false);
  assert.equal(usesArt({ cosmeticAssets: [{}], shopItems: [] }), true);
  assert.match(artSubmitProblem({ ok: false }, art), /無法向 API 檢查/);
  assert.equal(artSubmitProblem({ ok: false }, plain), null);
  assert.equal(artSubmitProblem({ ok: true, data: { cosmetics: {}, cosmeticErrors: [] } }, art), null);
  assert.match(
    artSubmitProblem({ ok: true, data: { ok: false, errors: ['approvedBy: too small'] } }, art),
    /approvedBy/,
  );
  assert.match(artSubmitProblem({ ok: false, status: 503 }, art), /503/);
  assert.equal(artSubmitProblem({ ok: true, data: {} }, art), releaseText.missingArtReport);
  const many = Array.from({ length: 12 }, (_, i) => `shop x${i}: bad`);
  const msg = artSubmitProblem({ ok: true, data: { cosmeticErrors: many } }, plain);
  assert.match(msg, /shop x0: bad/);
  assert.match(msg, /另有 2 項/);
  assert.doesNotMatch(msg, /shop x10/);
});

test('the art preview summarises the API review and fails safe to high-risk', () => {
  const art = { shopItems: [{ itemId: 'a', assetVersionId: 'v' }] };
  assert.deepEqual(artPreview({ ok: false }, art), { checked: false, highRisk: true });
  assert.equal(artPreview({ ok: false }, { shopItems: [] }), undefined);
  const p = artPreview(
    {
      ok: true,
      data: {
        cosmetics: {
          newVersions: [{ assetId: 'avatar-a', version: 2 }],
          ownedArtChanges: [
            { itemId: 'av-a', owners: 3 },
            { itemId: 'av-default', owners: null },
          ],
          goingOnSale: ['av-b'],
          goingOffSale: [],
          downloadBytes: { list: 12345, detail: 0, equipped: 0, match: 0 },
          highRisk: true,
        },
      },
    },
    art,
  );
  assert.deepEqual(p.newVersions, ['avatar-a v2']);
  assert.equal(p.ownedArtChanges[0].note, '3 位擁有者會看到新圖');
  assert.match(p.ownedArtChanges[1].note, /所有玩家/);
  assert.equal(p.downloadKB.list, 12.3);
  assert.equal(p.highRisk, true);
});

// revocation (ASSET-13)
const revRow = {
  id: 'row-1',
  asset_id: 'avatar-shiba',
  version: 2,
  status: 'approved',
  files: { icon: { sha256: 'a'.repeat(64) } },
};
test('revocation maps the CMS row to the API version id and refuses drafts and empty rows', () => {
  assert.deepEqual(revocationTarget(revRow), { targetId: assetVersionId(revRow) });
  assert.match(revocationTarget(null).problem, /找不到/);
  assert.match(revocationTarget({ ...revRow, status: 'draft' }).problem, /核准/);
  assert.match(revocationTarget({ ...revRow, files: {} }).problem, /檔案/);
});
test('revocation writes the outcome only when the request ran', () => {
  const at = '2026-12-17T16:00:00.000Z';
  const storage = { state: 'REVOKED', complete: true };
  assert.equal(revocationPatch('cosmetic_revoke', 'AWAITING_CONFIRMATION', {}), null);
  assert.equal(revocationPatch('ban', 'EXECUTED', { cosmeticRevocation: { action: 'REVOKE', at } }), null);
  assert.deepEqual(
    revocationPatch('cosmetic_revoke', 'EXECUTED', { cosmeticRevocation: { action: 'REVOKE', at }, storage }),
    { revoked_at: at, revoke_storage: storage },
  );
  assert.deepEqual(
    revocationPatch('cosmetic_unrevoke', 'EXECUTED', { cosmeticRevocation: { action: 'UNREVOKE', at } }),
    { revoked_at: null, revoke_storage: null },
  );
});
