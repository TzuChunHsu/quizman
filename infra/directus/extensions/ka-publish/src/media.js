// Cover and image pipeline (NEW-TOPIC-02). An editor uploads a picture to a ka_media row (`source`) and, if needed,
// sets the focal point or crops it in Directus's own image editor. The hook asks Directus's asset service (sharp
// inside Directus) for a 16:9 WebP around the focal point plus a thumbnail, and sends the bytes to the signed
// /internal/media route. The API stores them under their hash in R2; the CMS never holds a bucket credential.
// New pixels always put the row back to `pending`: nothing reaches players until someone approves it and a release
// includes it.

export const COVER = { maxWidth: 1280, minWidth: 640, thumbWidth: 480 };
export const IMAGE_MAX_SIDE = 1600;
export const TARGET_BYTES = 450_000;
export const SOURCE_MAX_SIDE = 12_000;
export const SOURCE_MAX_PIXELS = 40_000_000;
const REVIEW_BYTES = { cover: 150_000, thumb: 60_000, image: 300_000 };
export const QUALITIES = [82, 72, 62];
const INPUT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/tiff', 'image/avif'];

const even16 = (w) => Math.floor(w / 16) * 16;

/**
 * Output sizes for a source file. Covers are 16:9 and never enlarged: the 16:9 crop of the source must be at least
 * 640 px wide. Other images keep their ratio and are scaled down to fit 1600 px.
 */
export function mediaPlan(kind, file) {
  if (!INPUT_TYPES.includes(file?.type))
    return { error: `不支援的檔案格式（${file?.type ?? '未知'}），請上傳 JPG、PNG 或 WebP。` };
  const w = Number(file.width);
  const h = Number(file.height);
  if (!(Number.isSafeInteger(w) && Number.isSafeInteger(h) && w > 0 && h > 0))
    return { error: '讀不到圖片尺寸，請重新上傳。' };
  if (Math.max(w, h) > SOURCE_MAX_SIDE || w * h > SOURCE_MAX_PIXELS)
    return { error: '原始圖片像素過多，請縮小後重新上傳。' };
  if (kind === 'cover') {
    const cropWidth = Math.min(w, Math.floor((h * 16) / 9));
    if (cropWidth < COVER.minWidth)
      return { error: `圖片太小：裁成 16:9 後只有 ${cropWidth}px 寬，封面至少要 ${COVER.minWidth}px。` };
    const width = Math.min(COVER.maxWidth, even16(cropWidth));
    return {
      outputs: [
        { role: 'cover', width, height: (width * 9) / 16 },
        { role: 'thumb', width: COVER.thumbWidth, height: (COVER.thumbWidth * 9) / 16 },
      ],
    };
  }
  const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(w, h));
  return {
    outputs: [{ role: 'image', width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) }],
  };
}

/** Directus transformation parameters for one output: cover fit keeps the file's focal point (set in Directus). */
export function transformFor(output, quality) {
  return {
    width: output.width,
    height: output.height,
    fit: 'cover',
    format: 'webp',
    quality,
    withoutEnlargement: true,
  };
}

/**
 * Renders and uploads every output of a ka_media row. `render(fileId, params)` returns the WebP bytes,
 * `upload(bytes)` returns the API's {objectKey, sha256, mime, width, height, bytes}.
 * Each output is re-encoded at a lower quality until it fits TARGET_BYTES (the last try is kept either way).
 */
export async function processMedia({ kind, file, render, upload }) {
  const plan = mediaPlan(kind, file);
  if (plan.error) return { error: plan.error };
  const results = {};
  for (const output of plan.outputs) {
    let bytes;
    for (const q of QUALITIES) {
      bytes = await render(file.id, transformFor(output, q));
      if (bytes.length <= TARGET_BYTES) break;
    }
    const stored = await upload(bytes);
    if (!stored.ok) return { error: `上傳失敗：${stored.error?.message ?? stored.error?.code ?? '未知錯誤'}` };
    if (stored.data.width !== output.width || stored.data.height !== output.height)
      return { error: `輸出尺寸不符（${stored.data.width}×${stored.data.height}），請檢查焦點或裁切設定。` };
    results[output.role] = stored.data;
  }
  return { results };
}

/** Fields written back to a ka_media row for one stored file. */
export const rowFields = (stored, note) => ({
  object_key: stored.objectKey,
  sha256: stored.sha256,
  mime: stored.mime,
  width: stored.width,
  height: stored.height,
  bytes: stored.bytes,
  status: 'pending',
  process_note: note,
});

export function sizeNote(asset, role) {
  const size = `${asset.width}×${asset.height} WebP，${Math.round(asset.bytes / 1024)} KiB`;
  return asset.bytes > REVIEW_BYTES[role] ? `${size}（超過建議大小，請確認畫質與檔案大小）` : size;
}
