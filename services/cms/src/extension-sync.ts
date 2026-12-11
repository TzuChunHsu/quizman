/**
 * Puts the ka-publish hook and the CMS schema files (embedded at build time, scripts/embed-extension.mjs) into the
 * CMS bucket before Directus starts, so Directus loads the hook that matches this deploy (EXTENSIONS_LOCATION = r2).
 * Writes only files whose content changed (sha256 kept in the object's metadata) and removes files under the hook's
 * folder that the deploy no longer has. Nothing outside extensions/ka-publish/ is touched.
 */
export const EXTENSION_PREFIX = 'extensions/ka-publish/';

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
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: EXTENSION_PREFIX, cursor });
    for (const o of page.objects) have.add(o.key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  const written: string[] = [];
  let unchanged = 0;
  for (const [key, text] of Object.entries(files)) {
    if (!key.startsWith(EXTENSION_PREFIX)) throw new Error(`extension file outside ${EXTENSION_PREFIX}: ${key}`);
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
