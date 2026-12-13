/**
 * Media upload from the CMS (NEW-TOPIC-02). Directus crops and encodes covers; this is the only way the files reach
 * the media bucket, so the CMS never holds a storage credential. Files are stored under their SHA-256, which makes
 * the call idempotent and an uploaded file immutable: a changed picture is a new key and needs a new release.
 * Uploading does not publish anything; a file is shown to players only through an approved, released media row.
 */
import type { AnySql } from '@ka/db';
import { ApiError } from '@ka/shared';
import type { MediaStore } from '../deps';
import { webpInfo } from '../lib/webp';

export const MEDIA_MAX_BYTES = 1_000_000;
export const MEDIA_MAX_SIDE = 4096;
const UPLOAD_ROLES = ['CONTENT', 'OPS', 'OWNER'];

export interface StoredMedia {
  objectKey: string;
  sha256: string;
  mime: 'image/webp';
  width: number;
  height: number;
  bytes: number;
  created: boolean;
}

function decodeBase64(s: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4 !== 0)
    throw new ApiError('VALIDATION_FAILED', 'file is not valid base64');
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function storeMedia(
  sql: AnySql,
  store: MediaStore | null,
  input: { editedBy: string; dataBase64: string },
): Promise<StoredMedia> {
  if (!store || (!store.putIfAbsent && !store.put))
    throw new ApiError('MEDIA_UNAVAILABLE', 'media storage is not configured');
  const [staff] = await sql<{ role: string }[]>`
    SELECT role FROM ops.staff WHERE user_id = ${input.editedBy}::uuid AND active`;
  if (!staff || !UPLOAD_ROLES.includes(staff.role))
    throw new ApiError('FORBIDDEN', 'only active content, ops or owner staff can upload media');

  if (input.dataBase64.length > Math.ceil(MEDIA_MAX_BYTES / 3) * 4)
    throw new ApiError('VALIDATION_FAILED', 'file too large', { maxBytes: MEDIA_MAX_BYTES });
  const bytes = decodeBase64(input.dataBase64);
  if (bytes.length > MEDIA_MAX_BYTES)
    throw new ApiError('VALIDATION_FAILED', 'file too large', { maxBytes: MEDIA_MAX_BYTES });
  const info = webpInfo(bytes);
  if (!info) throw new ApiError('VALIDATION_FAILED', 'only still WebP images are accepted');
  if (info.width < 1 || info.height < 1 || info.width > MEDIA_MAX_SIDE || info.height > MEDIA_MAX_SIDE)
    throw new ApiError('VALIDATION_FAILED', 'image size out of range', { maxSide: MEDIA_MAX_SIDE });

  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('');
  const objectKey = `${hash}.webp`;
  const created = store.putIfAbsent
    ? await store.putIfAbsent(objectKey, bytes, 'image/webp')
    : !(await store.get(objectKey));
  if (!store.putIfAbsent && created) await store.put!(objectKey, bytes, 'image/webp');
  await sql`INSERT INTO ops.audit_log (actor, actor_role, action, target, detail)
            VALUES (${input.editedBy}, ${staff.role}, 'media.upload', ${objectKey},
                    ${sql.json({ bytes: bytes.length, width: info.width, height: info.height, created } as never)})`;
  return {
    objectKey,
    sha256: hash,
    mime: 'image/webp',
    width: info.width,
    height: info.height,
    bytes: bytes.length,
    created,
  };
}
