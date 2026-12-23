// 造型圖檔包: one uploaded zip becomes cosmetic asset versions (docs/COSMETIC_ASSETS.md §3). The zip holds manifest.json
// and the pictures it names; tools/cosmetics/art_pack.py builds it. Every row starts as a draft and goes through the
// normal rendering queue. 全部上架 (launch.js) then approves the finished ones and links them to their shop items.
//
// Pure helpers; index.js wires them to Directus.
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { COSMETIC_TYPE_DATA } from './cosmetic-registry.js';
import { assetIdProblem, extraSourcesProblem } from './cosmetic-assets.js';

export const PACK_PREFIX = 'quizman-art-pack';
/** One picture is at most this big, and one pack holds at most this many. */
const MAX_FILE = 12_000_000;
const MAX_FILES = 600;

/** The files of a zip (stored or deflated entries) by name. Throws a zh-TW message when it is not a readable zip. */
export function readZip(bytes) {
  const buf = Buffer.from(bytes);
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('這不是 zip 檔');
  const count = buf.readUInt16LE(end + 10);
  if (count > MAX_FILES) throw new Error(`一包最多 ${MAX_FILES} 個檔案`);
  let at = buf.readUInt32LE(end + 16);
  const out = new Map();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('zip 檔損壞，請重新下載再上傳');
    const method = buf.readUInt16LE(at + 10);
    const packed = buf.readUInt32LE(at + 20);
    const size = buf.readUInt32LE(at + 24);
    const nameLength = buf.readUInt16LE(at + 28);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
    const local = buf.readUInt32LE(at + 42);
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    if (name.endsWith('/')) continue;
    if (size > MAX_FILE) throw new Error(`${name} 太大`);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + packed);
    if (method !== 0 && method !== 8) throw new Error(`${name} 的壓縮方式不支援`);
    const plain = method === 0 ? data : inflateRawSync(data, { maxOutputLength: MAX_FILE });
    if (plain.length !== size) throw new Error(`${name} 不完整`);
    out.set(name, plain);
  }
  return out;
}

export const packKey = (assetId, role, bytes) =>
  `${PACK_PREFIX}:${assetId}:${role}:${createHash('sha256').update(bytes).digest('hex')}`;

/** The rows of a pack: { items: [{ row, source, extras }], problems }. `source` and extras carry { name, bytes, key }. */
export function readArtPack(files) {
  const problems = [];
  let manifest;
  try {
    manifest = JSON.parse(files.get('manifest.json')?.toString('utf8') ?? '');
  } catch {
    return { items: [], problems: ['圖檔包裡沒有可以讀的 manifest.json'] };
  }
  const items = [];
  for (const m of manifest.items ?? []) {
    const spec = COSMETIC_TYPE_DATA[m.type];
    const idProblem = assetIdProblem(m);
    if (idProblem) {
      problems.push(`${m.asset_id ?? '（沒有代碼）'}：${idProblem}`);
      continue;
    }
    const file = (name, role) => {
      const bytes = files.get(name);
      if (!bytes) problems.push(`${m.asset_id}：圖檔包裡找不到 ${name}`);
      return bytes ? { id: role, name, bytes, key: packKey(m.asset_id, role, bytes) } : null;
    };
    const source = file(m.source, 'master');
    const extras = (m.extras ?? []).map((e) => file(e.file, e.id));
    const extraProblem = extraSourcesProblem(m.type, m.extras ?? []);
    if (extraProblem) problems.push(`${m.asset_id}：${extraProblem}`);
    if (!source || extras.includes(null) || extraProblem) continue;
    items.push({
      row: {
        asset_id: m.asset_id,
        type: m.type,
        name: m.name,
        rights_ref: manifest.rights_ref,
        min_app_version: spec.minAppVersion,
        ...(m.render ? { render: m.render } : {}),
      },
      source,
      extras,
    });
  }
  if (!items.length && !problems.length) problems.push('圖檔包是空的');
  if (!String(manifest.rights_ref ?? '').trim()) problems.push('manifest.json 沒有授權紀錄（rights_ref）');
  return { items, problems };
}

/** The shop item's asset code in the asset table: `vs-banner-x` is drawn by `vs_banner-x`. */
const SHOP_PREFIX = {
  emote_pack: 'emote-pack-',
  profile_background: 'profile-bg-',
  battle_background: 'battle-bg-',
  vs_banner: 'vs-banner-',
  answer_effect: 'answer-effect-',
  victory_animation: 'victory-',
};
export function assetIdOfShopItem(item) {
  const prefix = SHOP_PREFIX[item.type];
  return prefix && item.id.startsWith(prefix) ? `${item.type}-${item.id.slice(prefix.length)}` : item.asset_id;
}

/**
 * What 全部上架 does with the versions that came from a pack: approve the finished ones, link each shop item to its
 * newest pack version, and say what still renders or failed. `sources` maps a source file id to its description.
 */
export function linkArt(assets, shopItems, sources) {
  const fromPack = assets.filter((a) => String(sources.get(a.source) ?? '').startsWith(`${PACK_PREFIX}:`));
  const drafts = fromPack.filter((a) => a.status === 'draft');
  const ready = drafts.filter((a) => a.job_status === 'done' && !a.size_report?.over);
  const usable = new Map();
  for (const a of [...fromPack.filter((x) => x.status === 'approved'), ...ready])
    if ((usable.get(a.asset_id)?.version ?? 0) < a.version) usable.set(a.asset_id, a);
  const link = [];
  const known = new Map(assets.map((a) => [a.id, a]));
  for (const item of shopItems) {
    if (item.status === 'retired') continue;
    const next = usable.get(assetIdOfShopItem(item));
    if (!next || next.type !== item.type || next.id === item.asset_version) continue;
    // a newer version an editor linked by hand stays
    const current = known.get(item.asset_version);
    if (current?.asset_id === next.asset_id && current.version > next.version) continue;
    link.push({ item: item.id, version: next.id });
  }
  return {
    approve: ready.map((a) => a.id),
    link,
    rendering: drafts.filter((a) => a.job_status === 'queued' || a.job_status === 'processing').length,
    failed: drafts.filter((a) => a.job_status === 'failed' || a.size_report?.over).map((a) => a.asset_id),
  };
}

export function packReport(r) {
  return [
    `圖檔包：新增 ${r.created} 個素材版本${r.skipped ? `，${r.skipped} 個之前匯過、已略過` : ''}。`,
    r.created
      ? '後台正在產生各種尺寸，每個約數秒到一分鐘。所有圖檔包都匯入後，勾一次「全部商品與玩法上架」就好，系統會等圖片產生完再自動裝上。'
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}
