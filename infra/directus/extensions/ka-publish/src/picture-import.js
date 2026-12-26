// Pictures of a whole-bank import (ADR 0046). The Owner's pictures live in a Google Drive folder that anyone with the
// link can read; a sheet names each one as `drive/<file id>.webp` in media_file. The CMS fetches the file, checks that
// it is a small WebP, and hands it to the API like any other question picture. Nobody uploads thousands of files by
// hand, and the CMS keeps no second copy.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';

export const DRIVE_FILE = /^drive\/([\w-]{20,80})\.webp$/;
/** Same limit as the API's /internal/media. */
export const PICTURE_MAX_BYTES = 1_000_000;
export const PICTURE_BATCH = 40;
const PARALLEL = 4;
const TRIES = 4;

export const driveId = (file) => DRIVE_FILE.exec(file ?? '')?.[1] ?? null;
/** The address holds only the id from the sheet, so an import can never make the CMS call another host. */
export const driveUrl = (id) => `https://drive.usercontent.google.com/download?id=${id}&export=download`;

/** Before a picture is fetched its name stands in for its hash, so the sheet can be checked as a whole first. */
export const pictureStandIns = (csv) =>
  Object.fromEntries(
    [...new Set(csv.match(/drive\/[\w-]{20,80}\.webp/g) ?? [])].map((f) => [
      f,
      createHash('sha256').update(f).digest('hex'),
    ]),
  );

/** A phone shows the picture about 1,080 px wide at most; past this size a player only downloads more. */
export const PICTURE_SIDE = 960;
export const PICTURE_QUALITY = 68;

/** The image library Directus itself uses. An extension cannot import it by name, so it is found through Directus. */
export function directusSharp(from = [join(process.cwd(), 'cli.js'), process.argv[1]]) {
  for (const start of from.filter(Boolean))
    try {
      const sharp = createRequire(createRequire(start).resolve('@directus/api'))('sharp');
      sharp.concurrency(1); // the CMS has a fraction of one CPU
      return sharp;
    } catch {
      // not there: try the next place
    }
  throw new Error('後台找不到圖片壓縮工具，看圖題先不匯入');
}

/** The picture as players get it: WebP, at most PICTURE_SIDE on its long side, and never larger than it came. */
export async function shrinkPicture(sharp, bytes) {
  const out = await sharp(bytes)
    .resize({ width: PICTURE_SIDE, height: PICTURE_SIDE, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: PICTURE_QUALITY })
    .toBuffer();
  return out.length < bytes.length ? out : bytes;
}

const isWebp = (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP';

/**
 * One picture's bytes. A file that is gone or is not a usable picture gives { problem } and only that question is left
 * out; a download that Google holds back (it answers with a page or 403/429 after many files) throws, and the import
 * stops with everything so far kept.
 */
export async function fetchPicture(file, { get = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const id = driveId(file);
  let last = '';
  for (let n = 0; n < TRIES; n++) {
    if (n) await wait(2_000 * 3 ** (n - 1));
    let res;
    try {
      res = await get(driveUrl(id), { signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      last = String(e?.message ?? e);
      continue;
    }
    if (res.status === 404) return { problem: '雲端找不到這張圖' };
    if (!res.ok || !/^(image\/|application\/octet-stream)/.test(res.headers.get('content-type') ?? '')) {
      last = `HTTP ${res.status}`;
      await res.body?.cancel().catch(() => undefined);
      continue;
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!isWebp(bytes)) return { problem: '不是 WebP 圖片' };
    if (bytes.length > PICTURE_MAX_BYTES) return { problem: '圖片超過 1 MB' };
    return { bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  throw new Error(`Google 雲端暫時不給下載圖片（${last}），請過一小時再匯入同一個檔案`);
}

/** Runs `work` over `items`, a few at a time, and keeps the order of the results. */
export async function inParallel(items, work, width = PARALLEL) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(width, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await work(items[i]);
      }
    }),
  );
  return out;
}

const answersOf = (q) => [q.text?.canonical, ...(q.text?.aliases ?? [])].filter(Boolean);

/**
 * Fetches and stores the pictures of one batch. `known` is every picture row of the CMS by the hash of its bytes: the
 * game allows one row per picture, so a picture that is already there is used again, unless its description would give
 * this question's answer away.
 * Returns the questions that can go in, each with its media row id, the new rows, and a line for each one left out.
 */
export async function pictureRows(questions, { known, store, download = fetchPicture, shrink, newId, rightsRef }) {
  const got = await inParallel(questions, async (q) => {
    const p = await download(q.media.file);
    if (p.problem || known.has(p.sha256)) return p;
    // the hash of the file as it came stays the picture's identity, so a later import knows it again
    const small = await shrink(p.bytes).catch((e) => ({
      problem: `圖片打不開：${String(e?.message ?? e).slice(0, 80)}`,
    }));
    if (small.problem) return small;
    const r = await store(small);
    if (r.ok) return { sha256: p.sha256, stored: r.data };
    // a file the API refuses is that file's problem; anything else (rights, storage, network) stops the import
    if (r.status === 400) return { problem: `圖片沒有通過檢查：${r.error?.message ?? r.status}` };
    throw new Error(`圖片存不進媒體庫：${r.error?.message ?? r.status}`);
  });
  const out = { questions: [], mediaIds: [], media: [], left: [] };
  questions.forEach((q, i) => {
    const p = got[i];
    if (p.problem) return void out.left.push(`${q.key}：${p.problem}`);
    let row = known.get(p.sha256);
    if (row && answersOf(q).some((a) => [...a].length >= 2 && (row.alt ?? '').includes(a)))
      return void out.left.push(`${q.key}：和另一題共用同一張圖，圖片說明會洩漏答案`);
    if (!row) {
      const s = p.stored;
      row = {
        id: newId(),
        kind: 'image',
        alt: q.media.alt,
        rights_ref: rightsRef(q.media),
        source_sha256: p.sha256,
        object_key: s.objectKey,
        sha256: s.sha256,
        mime: s.mime,
        width: s.width,
        height: s.height,
        bytes: s.bytes,
        status: 'approved',
        process_note: '整批匯入（Google 雲端）',
      };
      known.set(p.sha256, row);
      out.media.push(row);
    }
    out.questions.push(q);
    out.mediaIds.push(row.id);
  });
  return out;
}
