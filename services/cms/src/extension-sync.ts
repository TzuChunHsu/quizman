/**
 * Puts the ka-publish hook, the CMS schema files and the Owner-only candidate review module (embedded at build time,
 * scripts/embed-extension.mjs) into the CMS bucket before Directus starts, so Directus loads the extensions that
 * match this deploy (EXTENSIONS_LOCATION = r2). Writes only files whose content changed (sha256 kept in the object's
 * metadata) and removes files under the managed folders that the deploy no longer has. Nothing outside those folders
 * is touched.
 */
export const EXTENSION_PREFIX = 'extensions/ka-publish/';
export const REVIEW_MODULE_PREFIX = 'extensions/ka-candidate-review/';
export const SETTINGS_MODULE_PREFIX = 'extensions/ka-settings/';
export const MANAGED_PREFIXES = [EXTENSION_PREFIX, REVIEW_MODULE_PREFIX, SETTINGS_MODULE_PREFIX] as const;

type Bucket = Pick<R2Bucket, 'list' | 'head' | 'put' | 'delete'>;

async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const contentType = (key: string) =>
  key.endsWith('.json') ? 'application/json' : key.endsWith('.js') ? 'text/javascript' : 'text/plain';

export async function syncExtension(
  bucket: Bucket,
  files: Record<string, string>,
): Promise<{ written: string[]; removed: string[]; unchanged: number }> {
  const have = new Set<string>();
  for (const prefix of MANAGED_PREFIXES) {
    let cursor: string | undefined;
    do {
      const page = await bucket.list({ prefix, cursor });
      for (const o of page.objects) have.add(o.key);
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }

  const written: string[] = [];
  let unchanged = 0;
  for (const [key, text] of Object.entries(files)) {
    if (!MANAGED_PREFIXES.some((p) => key.startsWith(p)))
      throw new Error(`extension file outside ${MANAGED_PREFIXES.join(', ')}: ${key}`);
    const hash = await sha256(text);
    if (have.has(key) && (await bucket.head(key))?.customMetadata?.sha256 === hash) {
      unchanged += 1;
      continue;
    }
    await bucket.put(key, text, { httpMetadata: { contentType: contentType(key) }, customMetadata: { sha256: hash } });
    written.push(key);
  }
  const removed = [...have.keys()].filter((k) => !(k in files));
  if (removed.length) await bucket.delete(removed);
  return { written, removed, unchanged };
}
