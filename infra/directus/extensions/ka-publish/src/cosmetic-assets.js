import releaseText from './release.zh-TW.json' with { type: 'json' };
// Cosmetic asset versions in the CMS (ASSET-06, ASSET-07, ASSET-08; docs/COSMETIC_ASSETS.md, ADR 0029).
//
// One ka_cosmetic_assets row is one immutable version of a shop item's art. An editor uploads a master (and, for
// emote packs and animations, extra sources); a job runner renders every registry variant through Directus's asset
// service and uploads each one to the signed /internal/media route with purpose `cosmetic`, which stores it in the
// public cosmetic bucket under its hash. The CMS never holds a bucket credential.
//
// Pure helpers are exported for node:test; the job queue talks to the database through a small `query(sql, params)`
// function (knex `raw` with `?` placeholders in the hook, postgres.js in the API's database test).
import { COSMETIC_RENDER_DEFAULTS, COSMETIC_TYPE_DATA, COSMETIC_TYPES } from './cosmetic-registry.js';
import { cosmeticVersionId } from './manifest.js';

export const ASSET_ID_RE = /^[a-z_]+-[a-z0-9_-]{1,60}$/;
export const APP_VERSION_RE = /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$/;
export const ASSET_STATUSES = ['draft', 'approved', 'retired'];
/** Encoder quality steps toward a variant's target size (the last step is kept either way). */
export const COSMETIC_QUALITIES = [90, 82, 74, 66, 58];
/** Fields an editor may change on a draft; approved and retired rows are locked (only approved → retired). */
export const DRAFT_FIELDS = ['name', 'source', 'extra_sources', 'render', 'rights_ref', 'min_app_version'];
const SOURCE_FIELDS = ['source', 'extra_sources', 'render'];

const isType = (t) => COSMETIC_TYPES.includes(t);
const kb = (n) => `${Math.round(n / 100) / 10} KB`;

/** The spec of one file name in a version's files: a base variant or an emote sticker `sticker_<id>_<name>`. */
export function variantSpec(type, name) {
  const spec = COSMETIC_TYPE_DATA[type];
  if (!spec) return null;
  const base = spec.variants.find((v) => v.name === name);
  if (base) return base;
  const m = /^sticker_([a-z0-9_]{1,24})_(thumb|full)$/.exec(name);
  return m && spec.stickerVariants ? (spec.stickerVariants.find((v) => v.name === m[2]) ?? null) : null;
}

/** Effective budget of a variant: config `cosmetics.budgets` when set, else the registry. */
export function variantBudget(type, name, budgets) {
  const spec = variantSpec(type, name);
  if (!spec) return null;
  const o = /^sticker_/.test(name) ? null : budgets?.[type]?.[name];
  return {
    targetBytes: o?.targetBytes ?? spec.budget.targetBytes,
    warnBytes: o?.warnBytes ?? spec.budget.warnBytes,
    maxBytes: spec.budget.maxBytes,
  };
}

/** Problems with the identity fields of a new row (zh-TW for the editor), or null. */
export function assetIdProblem(row) {
  if (!isType(row?.type)) return `未知的外觀類型：${row?.type ?? '（空白）'}`;
  if (!ASSET_ID_RE.test(String(row.asset_id ?? '')))
    return '素材代碼只能用英文小寫、數字、底線或連字號，並以「類型-」開頭（例如 avatar-corgi-classic）';
  if (!String(row.asset_id).startsWith(`${row.type}-`)) return `素材代碼要以「${row.type}-」開頭`;
  return null;
}

/** The version number of a new row: 1 for a new asset id, else one more than the highest existing version. */
export function nextVersion(existing) {
  return existing.reduce((m, v) => Math.max(m, Number(v) || 0), 0) + 1;
}

/** Extra sources the type needs, as [{ id, file }]; problems in zh-TW. */
export function extraSourcesProblem(type, extra) {
  const spec = COSMETIC_TYPE_DATA[type];
  const list = extra ?? [];
  if (!Array.isArray(list)) return 'extra_sources 要是清單';
  for (const e of list)
    if (!e || typeof e !== 'object' || !/^[a-z0-9_]{1,24}$/.test(String(e.id ?? '')) || !e.file)
      return 'extra_sources 每一項要有 id（英文小寫、數字或底線）與 file';
  if (new Set(list.map((e) => e.id)).size !== list.length) return 'extra_sources 的 id 重複';
  if (spec.extraSources === 'stickers' && list.length === 0) return '表情包至少要一張貼圖（extra_sources）';
  if (spec.extraSources === 'sprite' && !list.some((e) => e.id === 'sprite'))
    return '動畫需要一張連續圖（extra_sources 裡 id 為 sprite）';
  if (!spec.extraSources && list.length) return `${type} 不使用 extra_sources`;
  return null;
}

/** Render parameters with the type's defaults (shallow) for a new row. */
export function defaultRender(type, render) {
  return { ...(COSMETIC_RENDER_DEFAULTS[type] ?? {}), ...(render && typeof render === 'object' ? render : {}) };
}

/**
 * Size report for a version's files: each variant against its target, warning size and hard limit, the source bytes,
 * and the download per use (list, detail, equipped, match). `over` marks a hard-limit breach, which blocks approval.
 */
export function sizeReport(type, files, budgets, sourceBytes = null) {
  const variants = {};
  const perUse = { list: 0, detail: 0, equipped: 0, match: 0 };
  let over = false;
  let warn = false;
  for (const [name, f] of Object.entries(files ?? {})) {
    const b = variantBudget(type, name, budgets);
    const spec = variantSpec(type, name);
    if (!b || !spec) continue;
    const state = f.bytes > b.maxBytes ? 'over' : f.bytes > b.warnBytes ? 'warn' : 'ok';
    if (state === 'over') over = true;
    if (state === 'warn') warn = true;
    variants[name] = { bytes: f.bytes, ...b, state };
    for (const use of spec.use) perUse[use] += f.bytes;
  }
  return { variants, perUse, sourceBytes, over, warn };
}

/** zh-TW summary of a size report for process_note. */
export function sizeNote(report) {
  const lines = Object.entries(report.variants).map(
    ([name, v]) =>
      `${name}：${kb(v.bytes)}（目標 ${kb(v.targetBytes)}）${v.state === 'over' ? '超過上限' : v.state === 'warn' ? '超過建議大小' : ''}`,
  );
  return [`處理完成。列表下載 ${kb(report.perUse.list)}，詳情下載 ${kb(report.perUse.detail)}。`, ...lines].join('\n');
}

/**
 * Save rules for a row (ASSET-06). `prev` is the stored row (null on create), `next` the row after the save, `changed`
 * the keys in the payload. Returns a zh-TW message, or null.
 */
export function cosmeticSaveProblem(prev, next, changed) {
  if (!prev) {
    const id = assetIdProblem(next);
    if (id) return id;
    if ((next.status ?? 'draft') !== 'draft') return '新素材一律從草稿開始';
    return extraSourcesProblem(next.type, next.extra_sources);
  }
  for (const k of ['asset_id', 'type', 'version'])
    if (changed.includes(k) && next[k] !== prev[k]) return '素材代碼、類型與版本號建立後不能改';
  if (prev.status === 'retired') return '已停用的素材版本不能再修改';
  if (prev.status === 'approved') {
    const other = changed.filter((k) => k !== 'status');
    if (other.length || next.status !== 'retired') return '已核准的素材版本不能修改，只能停用；要換圖請建立新版本';
    return null;
  }
  if (changed.includes('extra_sources')) {
    const e = extraSourcesProblem(next.type, next.extra_sources);
    if (e) return e;
  }
  if (next.min_app_version && !APP_VERSION_RE.test(String(next.min_app_version))) return '最低 App 版本格式要像 1.2.3';
  if (next.status === 'approved') {
    if (next.job_status !== 'done') return '處理完成後才能核准';
    if (!next.files || Object.keys(next.files).length === 0) return '還沒有處理好的檔案，不能核准';
    if (next.size_report?.over) return '有尺寸超過大小上限，不能核准';
    if (!String(next.rights_ref ?? '').trim()) return '核准前請填寫授權紀錄（rights_ref）';
    if (SOURCE_FIELDS.some((k) => changed.includes(k))) return '換圖或改顯示參數後要先重新處理，才能核准';
  }
  if (!ASSET_STATUSES.includes(next.status ?? 'draft')) return `未知的狀態：${next.status}`;
  return null;
}

/** True when the save needs a new rendering job (new pixels or render parameters on a draft, or 「重新處理」). */
export function needsJob(prev, next, changed) {
  if ((next.status ?? 'draft') !== 'draft') return false;
  if (!next.source) return false;
  if (!prev) return true;
  return next.reprocess === true || SOURCE_FIELDS.some((k) => changed.includes(k));
}

/** Fields that queue a new job: a fresh job id makes any older run's results unwritable. */
export const queuedJob = (newId, requestedBy) => ({
  job_status: 'queued',
  job_id: newId,
  job_requested_by: requestedBy,
  job_attempt: 0,
  job_error: null,
  next_attempt_at: null,
  lease_owner: null,
  lease_expires_at: null,
  files: null,
  size_report: null,
  preview: null,
  process_note: '排隊等待處理',
  reprocess: false,
});

/** Delete rule (§10.5): approved or retired versions are never deleted; a draft only when no shop item uses it. */
export function deleteProblem(row, usedBy) {
  if (row.status !== 'draft') return '已核准或停用的素材版本不能刪除（請改成停用）';
  if (usedBy > 0) return `有 ${usedBy} 個商品使用這個素材版本，請先改掉商品的素材版本`;
  return null;
}

/** Asset version id sent to the API: stable for the same id, version and files. */
export const assetVersionId = cosmeticVersionId;

// ------------------------------------------------------------------------------------------------ rendering plan

/**
 * The files to make for a version: one entry per base variant and, for emote packs, per sticker. `from` names the
 * file to read (the master or an extra source id); `params` are Directus transformation parameters, or null for an
 * `exact` file taken as uploaded. Quality is filled in per attempt.
 */
export function renderPlan(type, extra = []) {
  const spec = COSMETIC_TYPE_DATA[type];
  const out = [];
  for (const v of spec.variants) {
    if (v.derive === 'exact') {
      out.push({ name: v.name, variant: v, from: v.from === 'sprite' ? 'sprite' : 'master', params: null });
      continue;
    }
    const resize = ['resize', { width: v.width, height: v.height, fit: 'cover' }];
    const transforms = v.derive === 'extract' ? [['extract', v.extract], resize] : [resize];
    out.push({ name: v.name, variant: v, from: v.from === 'sprite' ? 'sprite' : 'master', params: { transforms } });
  }
  if (spec.extraSources === 'stickers')
    for (const e of extra)
      for (const v of spec.stickerVariants ?? [])
        out.push({
          name: `sticker_${e.id}_${v.name}`,
          variant: v,
          from: e.id,
          params: { transforms: [['resize', { width: v.width, height: v.height, fit: 'contain' }]] },
        });
  return out;
}

/** Directus transformation parameters for one attempt. */
export function transformAt(step, quality) {
  return {
    ...step.params,
    format: 'webp',
    quality: step.variant.lossless ? 100 : quality,
  };
}

// ------------------------------------------------------------------------------------------------ job queue (§10.6)

export const JOB = {
  leaseMs: 2 * 60_000,
  heartbeatMs: 30_000,
  backoffMs: [60_000, 5 * 60_000, 15 * 60_000],
  maxAttempts: 3,
};

/** A failure that will not go away by trying again: wrong size, over the hard limit, unreadable source. */
export class PermanentJobError extends Error {}
/** The lease went to another runner (heartbeat or result write touched 0 rows): drop the work. */
export class LeaseLostError extends Error {}

const T = 'ka_cosmetic_assets';
const CLAIMABLE = `((job_status = 'queued' AND (next_attempt_at IS NULL OR next_attempt_at <= ?))
      OR (job_status = 'processing' AND lease_expires_at < ?))`;
const MINE = `id = ? AND job_id = ? AND lease_owner = ? AND job_status = 'processing'`;

/** SQL job store over `query(sql, params) → rows` with `?` placeholders. Times are passed in, never read from SQL. */
export function sqlJobStore(query) {
  const d = (ms) => new Date(ms).toISOString();
  return {
    async candidates(now, limit = 5) {
      return query(
        `SELECT id, job_id FROM ${T} WHERE ${CLAIMABLE} ORDER BY lease_expires_at NULLS FIRST, id LIMIT ${Number(limit)}`,
        [d(now), d(now)],
      );
    },
    async claim(id, jobId, owner, now) {
      const rows = await query(
        `UPDATE ${T} SET job_status = 'processing', lease_owner = ?, lease_expires_at = ?, heartbeat_at = ?,
           job_attempt = coalesce(job_attempt, 0) + 1
         WHERE id = ? AND job_id = ? AND ${CLAIMABLE}
         RETURNING id, job_id, job_attempt, job_requested_by, type, source, extra_sources`,
        [owner, d(now + JOB.leaseMs), d(now), id, jobId, d(now), d(now)],
      );
      return rows[0] ?? null;
    },
    async heartbeat(id, jobId, owner, now) {
      const rows = await query(`UPDATE ${T} SET lease_expires_at = ?, heartbeat_at = ? WHERE ${MINE} RETURNING id`, [
        d(now + JOB.leaseMs),
        d(now),
        id,
        jobId,
        owner,
      ]);
      return rows.length;
    },
    async finish(id, jobId, owner, r) {
      const rows = await query(
        `UPDATE ${T} SET job_status = 'done', files = ?, size_report = ?, preview = ?, process_note = ?,
           job_error = NULL, lease_owner = NULL, lease_expires_at = NULL, next_attempt_at = NULL
         WHERE ${MINE} RETURNING id`,
        [JSON.stringify(r.files), JSON.stringify(r.sizeReport), r.preview, r.note, id, jobId, owner],
      );
      return rows.length;
    },
    async retry(id, jobId, owner, at, error) {
      const rows = await query(
        `UPDATE ${T} SET job_status = 'queued', next_attempt_at = ?, job_error = ?, process_note = ?,
           lease_owner = NULL, lease_expires_at = NULL
         WHERE ${MINE} RETURNING id`,
        [d(at), error, `暫時錯誤，稍後自動重試：${error}`, id, jobId, owner],
      );
      return rows.length;
    },
    async fail(id, jobId, owner, error) {
      const rows = await query(
        `UPDATE ${T} SET job_status = 'failed', job_error = ?, process_note = ?, lease_owner = NULL,
           lease_expires_at = NULL, next_attempt_at = NULL
         WHERE ${MINE} RETURNING id`,
        [error, `處理失敗：${error}`, id, jobId, owner],
      );
      return rows.length;
    },
  };
}

/**
 * Renders one claimed job. `render(fileId, params)` returns WebP bytes (params null = the file as uploaded),
 * `upload(bytes, type, variant, staffId)` returns the API's {ok, data | error, status}. Heartbeats before every file and
 * stops at once when the lease is gone.
 */
export async function renderJob(job, { store, owner, now, render, upload, budgets }) {
  const extra = Array.isArray(job.extra_sources) ? job.extra_sources : [];
  const fileOf = (from) => (from === 'master' ? job.source : extra.find((e) => e.id === from)?.file);
  const files = {};
  for (const step of renderPlan(job.type, extra)) {
    if (!(await store.heartbeat(job.id, job.job_id, owner, now()))) throw new LeaseLostError('lease lost');
    const fileId = fileOf(step.from);
    if (!fileId) throw new PermanentJobError(`缺少 ${step.from} 的檔案`);
    const target = variantBudget(job.type, step.name, budgets).targetBytes;
    let bytes;
    if (!step.params) bytes = await render(fileId, null);
    else
      for (const q of step.variant.lossless ? [100] : COSMETIC_QUALITIES) {
        bytes = await render(fileId, transformAt(step, q));
        if (bytes.length <= target) break;
      }
    const stored = await upload(bytes, job.type, step.name, job.job_requested_by);
    if (!stored.ok) {
      const msg = stored.error?.message ?? stored.error?.code ?? `HTTP ${stored.status ?? '?'}`;
      // the API refused the file itself (size, dimensions, format): trying again gives the same answer
      if (stored.error?.code === 'VALIDATION_FAILED' || stored.status === 400 || stored.status === 413)
        throw new PermanentJobError(`${step.name}：${msg}`);
      throw new Error(`${step.name}：${msg}`);
    }
    files[step.name] = {
      sha256: stored.data.sha256,
      width: stored.data.width,
      height: stored.data.height,
      bytes: stored.data.bytes,
    };
  }
  return files;
}

/**
 * One pass of the runner: claim at most one job and process it. Returns what happened, for logs and tests.
 * Concurrency per container is 1 because the caller never starts a pass while one is running (see createRunner).
 */
export async function runOnce({ store, owner, now, render, upload, budgets, sourceBytes }) {
  for (const c of await store.candidates(now())) {
    const job = await store.claim(c.id, c.job_id, owner, now());
    if (!job) continue; // another runner took it
    if (job.job_attempt > JOB.maxAttempts) {
      await store.fail(job.id, job.job_id, owner, `嘗試 ${JOB.maxAttempts} 次仍未完成`);
      return { id: job.id, outcome: 'failed' };
    }
    try {
      const files = await renderJob(job, { store, owner, now, render, upload, budgets });
      const report = sizeReport(job.type, files, budgets, sourceBytes ? await sourceBytes(job.source) : null);
      const listName = COSMETIC_TYPE_DATA[job.type].variants.find((v) => v.use.includes('list'))?.name;
      const preview = listName && files[listName] ? `${files[listName].sha256}.webp` : null;
      const wrote = await store.finish(job.id, job.job_id, owner, {
        files,
        sizeReport: report,
        preview,
        note: sizeNote(report),
      });
      return { id: job.id, outcome: wrote ? 'done' : 'lost' };
    } catch (e) {
      if (e instanceof LeaseLostError) return { id: job.id, outcome: 'lost' };
      const msg = String(e?.message ?? e);
      if (e instanceof PermanentJobError) {
        await store.fail(job.id, job.job_id, owner, msg);
        return { id: job.id, outcome: 'failed' };
      }
      if (job.job_attempt >= JOB.maxAttempts) {
        await store.fail(job.id, job.job_id, owner, msg);
        return { id: job.id, outcome: 'failed' };
      }
      await store.retry(job.id, job.job_id, owner, now() + JOB.backoffMs[job.job_attempt - 1], msg);
      return { id: job.id, outcome: 'retry' };
    }
  }
  return { outcome: 'idle' };
}

/** Single-flight runner: `kick()` runs passes until idle; a kick during a pass is folded into it. */
export function createRunner(pass) {
  let running = null;
  let again = false;
  const kick = () => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          while ((await pass()).outcome !== 'idle');
        } while (again);
      } finally {
        running = null;
      }
    })();
    return running;
  };
  return { kick, busy: () => running !== null };
}

// ------------------------------------------------------------------------------------------------ shop items (§10.3)

/**
 * Shop item save rules for the asset version link (ASSET-08): the version must be approved and of the same type, and
 * the item's asset_id follows it. Retiring stamps retired_at. Returns { problem } or { patch }.
 */
export function shopItemAssetPatch(prev, next, version, nowIso) {
  const patch = {};
  if (next.asset_version) {
    if (!version) return { problem: '找不到這個素材版本' };
    if (version.status !== 'approved' && !(prev?.asset_version === next.asset_version && version.status === 'retired'))
      return { problem: '商品只能使用已核准的素材版本' };
    if (version.type !== next.type) return { problem: `素材版本是 ${version.type}，商品是 ${next.type}` };
    if (next.asset_id !== version.asset_id) patch.asset_id = version.asset_id;
  }
  if (next.status === 'retired' && prev?.status !== 'retired') patch.retired_at = nowIso;
  if (next.status !== 'retired' && prev?.status === 'retired') patch.retired_at = null;
  return { patch };
}

// ---------------------------------------------------------------------------------------------- usage (ASSET-10)
// The API's /internal/analytics/cosmetics answer, turned into the ana_cosmetic_usage projection (one row per item,
// replaced whole on each sync) and a read-only `usage` summary per asset version row (matched by asset id and
// version, which the game database keeps unique). Counts only: the API sends no user ids and neither do these rows.

export const USAGE_COLLECTION = 'ana_cosmetic_usage';

export function usageRows(data, syncedAt) {
  return (data?.items ?? []).map((i) => ({
    id: i.itemId,
    item_type: i.itemType,
    asset_version_id: i.assetVersionId ?? null,
    owners: Number(i.owners) || 0,
    equipped: Number(i.equipped) || 0,
    on_sale: Boolean(i.onSale),
    releases: Array.isArray(i.releases) ? i.releases : [],
    synced_at: syncedAt,
  }));
}

/** `{ key: 'asset_id|version', usage }` for each version the game database knows. */
export function versionUsage(data, syncedAt) {
  return (data?.versions ?? []).map((v) => ({
    key: `${v.assetId}|${v.version}`,
    usage: {
      asset_version_id: v.assetVersionId,
      owners: Number(v.owners) || 0,
      equipped: Number(v.equipped) || 0,
      on_sale: Boolean(v.onSale),
      releases: Number(v.releases) || 0,
      // when these figures last changed; an unchanged sync leaves the row alone
      updated_at: syncedAt,
    },
  }));
}

/** Rows whose stored usage differs from the new one, so an unchanged sync writes nothing. */
export function usagePatches(rows, data, syncedAt) {
  const fresh = new Map(versionUsage(data, syncedAt).map((u) => [u.key, u.usage]));
  const out = [];
  for (const r of rows ?? []) {
    const next = fresh.get(`${r.asset_id}|${r.version}`) ?? null;
    const prev = r.usage ?? null;
    const same =
      next && prev
        ? ['asset_version_id', 'owners', 'equipped', 'on_sale', 'releases'].every((k) => prev[k] === next[k])
        : next === prev;
    if (!same) out.push({ id: r.id, usage: next });
  }
  return out;
}

// ------------------------------------------------------------------------------------ release review (ASSET-11)
// Sending a release to review asks the API to validate the manifest (/internal/releases/validate). Cosmetic errors,
// such as an on-sale item of a type the app does not draw yet, refuse the submission; the art summary goes into the
// release's review preview, and art that changes for owners makes the release high-risk.

/** Does this manifest carry versioned art? An unreachable API then refuses the submission instead of letting it by. */
export function usesArt(manifest) {
  return (
    (manifest?.cosmeticAssets?.length ?? 0) > 0 ||
    (manifest?.shopItems ?? []).some((s) => s.assetVersionId !== undefined && s.assetVersionId !== null)
  );
}

const MAX_LISTED = 10;

/** The refusal shown on the release form, or null when there is nothing to refuse. */
export function artSubmitProblem(validate, manifest) {
  if (!validate?.ok) {
    const status = Number.isInteger(validate?.status) ? ' (HTTP ' + validate.status + ')' : '';
    return usesArt(manifest) ? releaseText.artServiceUnavailable.replace('{status}', status) : null;
  }
  if (!validate.data?.cosmetics && validate.data?.ok === false && Array.isArray(validate.data.errors)) {
    const fields = validate.data.errors
      .map((e) => String(e).split(':')[0])
      .filter((s) => /^[a-zA-Z0-9_.]{1,100}$/.test(s))
      .slice(0, 5);
    return releaseText.manifestFields.replace('{fields}', fields.join(', ') || releaseText.manifestContent);
  }
  if (usesArt(manifest) && !validate.data?.cosmetics && !validate.data?.cosmeticErrors?.length)
    return releaseText.missingArtReport;
  const errs = validate.data?.cosmeticErrors ?? [];
  if (!errs.length) return null;
  const shown = errs.slice(0, MAX_LISTED).join('；');
  const more = errs.length > MAX_LISTED ? `（另有 ${errs.length - MAX_LISTED} 項）` : '';
  return `外觀素材有問題，請修正後再送審：${shown}${more}`;
}

const kbNumber = (bytes) => Math.round((Number(bytes) || 0) / 100) / 10;

/**
 * The art summary stored in the review preview. When the API could not be asked and the release carries art, the
 * summary says so and counts as high-risk, so the Owner's confirmation still needs the authenticator code.
 */
export function artPreview(validate, manifest) {
  const c = validate?.ok ? validate.data?.cosmetics : null;
  if (!c) return usesArt(manifest) ? { checked: false, highRisk: true } : undefined;
  const changes = c.ownedArtChanges ?? [];
  return {
    checked: true,
    newVersions: (c.newVersions ?? []).map((v) => `${v.assetId} v${v.version}`),
    ownedArtChanges: changes.map((x) => ({
      itemId: x.itemId,
      owners: x.owners,
      note: x.owners === null ? '預設物品：所有玩家都會看到新圖' : `${x.owners} 位擁有者會看到新圖`,
    })),
    goingOnSale: c.goingOnSale ?? [],
    goingOffSale: c.goingOffSale ?? [],
    downloadKB: Object.fromEntries(Object.entries(c.downloadBytes ?? {}).map(([use, b]) => [use, kbNumber(b)])),
    highRisk: Boolean(c.highRisk),
  };
}

// ----------------------------------------------------------------------------------------- revocation (ASSET-13)
// cosmetic_revoke / cosmetic_unrevoke are ordinary admin requests (ops_admin_requests). The Owner may type the CMS
// row id of the asset version as the target; the hook swaps in the id the game database knows and keeps the row id in
// params.cms_asset so the result can be shown on that row. The API decides everything else (OWNER only, preview,
// confirmation, storage).

export const REVOCATION_ACTIONS = ['cosmetic_revoke', 'cosmetic_unrevoke'];

/** The API target for a revocation request, or a zh-TW refusal. `row` is the ka_cosmetic_assets row, if found. */
export function revocationTarget(row) {
  if (!row) return { problem: '找不到這個素材版本；目標請填素材版本那一列的 ID' };
  if (row.status !== 'approved' && row.status !== 'retired') return { problem: '只有核准過的素材版本可以下架或恢復' };
  if (!row.files || Object.keys(row.files).length === 0) return { problem: '這個素材版本還沒有檔案' };
  return { targetId: assetVersionId(row) };
}

/** What to write on the asset version row once the request has an outcome; null when nothing changed yet. */
export function revocationPatch(action, status, result) {
  if (status !== 'EXECUTED' || !REVOCATION_ACTIONS.includes(action)) return null;
  const rev = result?.cosmeticRevocation;
  if (!rev) return null;
  return {
    revoked_at: rev.action === 'REVOKE' ? rev.at : null,
    revoke_storage: result.storage ?? null,
  };
}
