// Cosmetic art backup for the Owner's computer (ASSET-16, docs/COSMETIC_ASSETS.md, docs/DISASTER_RECOVERY.md).
//
// The game database backup already holds the cosmetic rows (content.cosmetic_asset_versions and the revocation log);
// this target keeps the bytes. It mirrors, content addressed, into BACKUP_STATE_DIR/cosmetics/:
//   files/<aa>/<sha256>.webp  every derivative named by any published asset version, read from the public CDN, or
//                             from cosmetic-archive/<sha256>.webp in the media bucket when the CDN no longer has it
//                             (a revoked version);
//   masters/<aa>/<sha256>     every master and extra source (sprite, stickers) of every CMS asset version, read from
//                             the CMS bucket by its Directus storage key;
//   index.json + index.manifest.json   what belongs to which version, and the index's own sha256 and counts.
// Each run downloads only hashes it does not hold yet and re-hashes every held file, so a damaged copy is fetched again.
// `restore-cosmetics` puts the mirror into a named bucket and reads every object back to compare its sha256.
//
// All I/O goes through `io`, so the tests run without a network, a database or a bucket. Node built-ins only.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const COSMETICS_DIR = 'cosmetics';
export const INDEX_FORMAT = 'quizman-cosmetics-backup/1';
export const ARCHIVE_PREFIX = 'cosmetic-archive/';
/** Same value as the API's COSMETIC_CACHE_CONTROL (services/api/src/services/media.ts). */
export const COSMETIC_CACHE_CONTROL = 'public, max-age=31536000, immutable';
/** Same hosts as the registry (packages/shared/src/cosmetics/registry-data.ts COSMETIC_CDN_HOSTS). */
export const CDN_HOSTS = ['quizman-cdn.codegi.org'];
export const DEFAULT_CDN = 'https://quizman-cdn.codegi.org';
/** Production buckets: a restore into one of them needs --live, so a drill can never overwrite them by a typo. */
export const LIVE_BUCKETS = ['quizman-cosmetics', 'quizman-cms-media', 'quizman-media-staging'];

const SHA = /^[0-9a-f]{64}$/;
export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
export const filePath = (root, sha) => join(root, 'files', sha.slice(0, 2), `${sha}.webp`);
export const masterPath = (root, sha) => join(root, 'masters', sha.slice(0, 2), sha);

/** The game database query: one JSON object per published asset version, with whether it is revoked now. */
export const GAME_SQL = `SELECT json_build_object(
    'id', v.asset_version_id, 'assetId', v.asset_id, 'version', v.version, 'type', v.item_type, 'files', v.files,
    'revoked', EXISTS (SELECT 1 FROM content.cosmetic_revoked_now r WHERE r.asset_version_id = v.asset_version_id))
  FROM content.cosmetic_asset_versions v ORDER BY v.asset_id, v.version`;
/** Whether migration 0056 is on this database (to_regclass is null when the table does not exist). */
export const GAME_PROBE_SQL = `SELECT to_regclass('content.cosmetic_asset_versions') IS NOT NULL`;
/** The CMS query: one JSON object per master or extra source file of every asset version row. */
export const CMS_SQL = `SELECT json_build_object(
    'assetId', a.asset_id, 'version', a.version, 'status', a.status, 'role', x.role,
    'file', f.id, 'disk', f.filename_disk, 'bytes', f.filesize)
  FROM ka_cosmetic_assets a
  CROSS JOIN LATERAL (
    SELECT 'master' AS role, a.source::text AS file
    UNION ALL
    SELECT 'extra:' || (e->>'id'), e->>'file'
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(a.extra_sources::jsonb) = 'array'
                                     THEN a.extra_sources::jsonb ELSE '[]'::jsonb END) e
  ) x
  JOIN directus_files f ON f.id::text = x.file
  ORDER BY a.asset_id, a.version, x.role`;

/** https base on an allowlisted host, without a trailing slash; anything else is refused. */
export function cdnBase(value) {
  const raw = value || DEFAULT_CDN;
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`COSMETIC_CDN_URL is not a URL: ${raw}`);
  }
  if (u.protocol !== 'https:' || !CDN_HOSTS.includes(u.hostname) || u.username || u.password || u.port)
    throw new Error(`COSMETIC_CDN_URL must be https on ${CDN_HOSTS.join(', ')}`);
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

/** Versions from the game database: their files as name → sha256, and the set of all hashes with who needs them. */
export function plannedFiles(versions) {
  const hashes = new Map(); // sha → { revokedOnly: boolean }
  const out = [];
  for (const v of versions) {
    const files = {};
    for (const [name, f] of Object.entries(v.files ?? {})) {
      const sha = typeof f?.sha256 === 'string' ? f.sha256 : '';
      if (!SHA.test(sha)) continue;
      files[name] = sha;
      const prev = hashes.get(sha);
      hashes.set(sha, { revokedOnly: (prev ? prev.revokedOnly : true) && v.revoked === true });
    }
    out.push({ id: v.id, assetId: v.assetId, version: v.version, type: v.type, revoked: v.revoked === true, files });
  }
  return { versions: out, hashes };
}

function writeAtomic(path, buf) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.part`;
  writeFileSync(tmp, buf);
  renameSync(tmp, path);
}

/** True when the file exists and has the expected sha256. */
function holds(path, sha) {
  if (!existsSync(path)) return false;
  return sha256(readFileSync(path)) === sha;
}

/**
 * One mirror run. Returns the result line for status/latest.json ({ target: 'cosmetics', ok, stage, error }) and the
 * index. `io`:
 *   gameProbe() → boolean, gameRows() → versions, cmsRows() → master rows or null when CMS_DB_URL is not set,
 *   fetchCdn(url) → Buffer | null (null for 404), getObject(bucket, key) → Buffer | null.
 */
export async function backupCosmetics({
  dir,
  io,
  cdn,
  archiveBucket,
  cmsBucket,
  now = () => Date.now(),
  log = () => {},
}) {
  const root = join(dir, COSMETICS_DIR);
  const base = cdnBase(cdn);
  if (!(await io.gameProbe()))
    return {
      result: { target: 'cosmetics', ok: true, stage: 'skipped', note: 'migration 0056 is not on the game database' },
    };
  const { versions, hashes } = plannedFiles(await io.gameRows());
  const problems = [];
  let fetched = 0;
  let bytes = 0;
  const sizes = {};
  for (const [sha, need] of hashes) {
    const path = filePath(root, sha);
    if (!holds(path, sha)) {
      let buf = need.revokedOnly ? null : await io.fetchCdn(`${base}/${sha}.webp`);
      if (!buf || sha256(buf) !== sha) buf = await io.getObject(archiveBucket, `${ARCHIVE_PREFIX}${sha}.webp`);
      if (!buf || sha256(buf) !== sha) {
        problems.push(`derivative ${sha} not found on the CDN or in the archive`);
        continue;
      }
      writeAtomic(path, buf);
      fetched += 1;
    }
    const size = readFileSync(path).length;
    sizes[sha] = size;
    bytes += size;
  }

  const masters = [];
  let mastersFetched = 0;
  const cmsRows = await io.cmsRows();
  if (cmsRows === null) {
    if (versions.length) problems.push('CMS_DB_URL is not set, so no master was backed up');
  } else {
    const known = loadIndex(root)?.masters ?? [];
    const shaOf = new Map(known.map((m) => [m.disk, m.sha256]));
    for (const m of cmsRows) {
      if (!m.disk) continue;
      let sha = shaOf.get(m.disk);
      if (!sha || !holds(masterPath(root, sha), sha)) {
        const buf = await io.getObject(cmsBucket, m.disk);
        if (!buf) {
          problems.push(`master ${m.assetId} v${m.version} ${m.role} missing from the CMS bucket`);
          continue;
        }
        sha = sha256(buf);
        writeAtomic(masterPath(root, sha), buf);
        mastersFetched += 1;
      }
      masters.push({
        assetId: m.assetId,
        version: m.version,
        status: m.status,
        role: m.role,
        disk: m.disk,
        sha256: sha,
        bytes: readFileSync(masterPath(root, sha)).length,
      });
    }
  }

  const index = {
    format: INDEX_FORMAT,
    at: new Date(now()).toISOString(),
    cdn: base,
    versions,
    files: sizes,
    masters,
    problems,
  };
  const text = JSON.stringify(index, null, 2);
  writeAtomic(join(root, 'index.json'), Buffer.from(text));
  const manifest = {
    format: INDEX_FORMAT,
    target: 'cosmetics',
    at: index.at,
    index: { bytes: Buffer.byteLength(text), sha256: sha256(Buffer.from(text)) },
    counts: { versions: versions.length, files: Object.keys(sizes).length, masters: masters.length },
    bytes: { files: bytes, masters: masters.reduce((n, m) => n + m.bytes, 0) },
    fetched: { files: fetched, masters: mastersFetched },
  };
  writeAtomic(join(root, 'index.manifest.json'), Buffer.from(JSON.stringify(manifest, null, 2)));
  log(
    `cosmetics: ${manifest.counts.files} 個檔案（新下載 ${fetched}）、${manifest.counts.masters} 個原圖（新下載 ${mastersFetched}）`,
  );
  return {
    result: {
      target: 'cosmetics',
      ok: problems.length === 0,
      stage: problems.length ? 'mirror' : 'verify',
      ...(problems.length ? { error: problems.slice(0, 3).join('; ') } : {}),
      files: manifest.counts.files,
      masters: manifest.counts.masters,
    },
    index,
    manifest,
  };
}

/** The index of the last run, after checking it against its manifest; null when there is none or it does not match. */
export function loadIndex(root) {
  try {
    const text = readFileSync(join(root, 'index.json'));
    const man = JSON.parse(readFileSync(join(root, 'index.manifest.json'), 'utf8'));
    if (man.format !== INDEX_FORMAT || man.index?.sha256 !== sha256(text)) return null;
    return JSON.parse(text.toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * Restore drill (or a real restore with live: true): puts every mirrored derivative into `bucket` (`<sha>.webp`, with
 * the immutable cache header), the files that only revoked versions use into `archiveBucket` under cosmetic-archive/,
 * and the masters into `mastersBucket` under their Directus storage keys. Then reads every object back and compares
 * its sha256. `io.putObject(bucket, key, buf, { contentType, cacheControl })`, `io.getObject(bucket, key)`.
 */
export async function restoreCosmetics({
  dir,
  io,
  bucket,
  archiveBucket,
  mastersBucket,
  live = false,
  log = () => {},
}) {
  if (!bucket) throw new Error('請指定要還原到的 bucket，例如 restore-cosmetics quizman-cosmetics-test');
  for (const b of [bucket, archiveBucket, mastersBucket])
    if (b && LIVE_BUCKETS.includes(b) && !live)
      throw new Error(`${b} 是正式環境的 bucket；演練請用測試 bucket。真的要還原到正式環境請加 --live。`);
  const root = join(dir, COSMETICS_DIR);
  const index = loadIndex(root);
  if (!index) throw new Error('找不到可用的素材備份索引（cosmetics/index.json 不存在或與 index.manifest.json 不符）');
  const { hashes } = plannedFiles(
    index.versions.map((v) => ({
      ...v,
      files: Object.fromEntries(Object.entries(v.files).map(([n, s]) => [n, { sha256: s }])),
    })),
  );
  const planned = [];
  for (const [sha, need] of hashes) {
    const target = need.revokedOnly
      ? { bucket: archiveBucket ?? bucket, key: `${ARCHIVE_PREFIX}${sha}.webp` }
      : { bucket, key: `${sha}.webp` };
    planned.push({ ...target, sha, path: filePath(root, sha), contentType: 'image/webp' });
  }
  const skipped = [];
  for (const m of index.masters) {
    if (!mastersBucket) skipped.push(m.disk);
    else planned.push({ bucket: mastersBucket, key: m.disk, sha: m.sha256, path: masterPath(root, m.sha256) });
  }
  const problems = [];
  let put = 0;
  for (const p of planned) {
    if (!holds(p.path, p.sha)) {
      // every hash a version names must be in the mirror, or the drill does not reproduce the release
      problems.push(`${p.key}: the local copy is missing or damaged`);
      p.absent = true;
      continue;
    }
    await io.putObject(p.bucket, p.key, readFileSync(p.path), {
      contentType: p.contentType,
      cacheControl: p.contentType ? COSMETIC_CACHE_CONTROL : undefined,
    });
    put += 1;
  }
  let verified = 0;
  for (const p of planned) {
    if (p.absent) continue;
    const back = await io.getObject(p.bucket, p.key);
    if (back && sha256(back) === p.sha) verified += 1;
    else problems.push(`${p.bucket}/${p.key}: read-back sha256 differs`);
  }
  const ok = problems.length === 0;
  log(
    `還原${ok ? '成功' : '有問題'}：放入 ${put} 個、讀回比對 ${verified}/${planned.length} 個${
      skipped.length ? `；${skipped.length} 個原圖沒有指定 --masters-bucket，未還原` : ''
    }`,
  );
  return {
    ok,
    planned: planned.length,
    put,
    verified,
    mastersSkipped: skipped.length,
    problems,
    at: new Date().toISOString(),
    indexAt: index.at,
  };
}
