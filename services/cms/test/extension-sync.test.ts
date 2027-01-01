import { describe, expect, it } from 'vitest';
import { EXTENSION_FILES } from '../src/extension-files.generated';
import {
  EXTENSION_PREFIX,
  MANAGED_PREFIXES,
  REVIEW_MODULE_PREFIX,
  SETTINGS_MODULE_PREFIX,
  syncExtension,
} from '../src/extension-sync';

/** Enough of an R2 bucket for the sync: list with metadata, put, delete. */
function fakeBucket() {
  const objects = new Map<string, { body: string; sha256?: string }>();
  const calls: string[] = [];
  const bucket = {
    async list({ prefix, cursor }: { prefix?: string; cursor?: string }) {
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix ?? '')).sort();
      const start = cursor ? Number(cursor) : 0;
      const page = keys.slice(start, start + 2); // small pages, so paging is exercised
      const truncated = start + 2 < keys.length;
      return {
        objects: page.map((key) => ({ key })),
        truncated,
        cursor: truncated ? String(start + 2) : undefined,
        delimitedPrefixes: [],
      };
    },
    async head(key: string) {
      calls.push(`head ${key}`);
      const o = objects.get(key);
      return o ? { key, customMetadata: { sha256: o.sha256 } } : null;
    },
    async put(key: string, body: string, opts?: { customMetadata?: Record<string, string> }) {
      calls.push(`put ${key}`);
      objects.set(key, { body, sha256: opts?.customMetadata?.sha256 });
      return null;
    },
    async delete(keys: string | string[]) {
      for (const k of [keys].flat()) {
        calls.push(`delete ${k}`);
        objects.delete(k);
      }
    },
  };
  return { bucket: bucket as unknown as R2Bucket, objects, calls };
}

describe('ka-publish hook files in R2', () => {
  it('embeds the hook, its package.json and every schema file the hook reads, and no tests', () => {
    const keys = Object.keys(EXTENSION_FILES);
    expect(keys.every((k) => MANAGED_PREFIXES.some((p) => k.startsWith(p)))).toBe(true);
    for (const k of ['package.json', 'src/index.js', 'src/setup.js', 'src/access.js', 'schema/collections.json'])
      expect(keys).toContain(`${EXTENSION_PREFIX}${k}`);
    expect(keys.some((k) => k.startsWith(`${EXTENSION_PREFIX}schema/access/0001_`))).toBe(true);
    expect(keys.some((k) => k.endsWith('.test.js'))).toBe(false);
    expect(JSON.parse(EXTENSION_FILES[`${EXTENSION_PREFIX}package.json`]!)['directus:extension'].path).toBe(
      'src/index.js',
    );
  });

  it('writes everything into an empty bucket, then nothing on the next start', async () => {
    const { bucket, calls } = fakeBucket();
    const first = await syncExtension(bucket, EXTENSION_FILES);
    expect(first.written.length).toBe(Object.keys(EXTENSION_FILES).length);
    calls.length = 0;
    const second = await syncExtension(bucket, EXTENSION_FILES);
    expect(second).toEqual({ written: [], removed: [], unchanged: Object.keys(EXTENSION_FILES).length });
    expect(calls.filter((c) => !c.startsWith('head '))).toEqual([]);
  });

  it('rewrites only changed files, removes stale hook files and leaves uploads alone', async () => {
    const { bucket, objects } = fakeBucket();
    await syncExtension(bucket, EXTENSION_FILES);
    objects.set(`${EXTENSION_PREFIX}src/old.js`, { body: 'x' });
    objects.set('3f1c0d9e-upload.png', { body: 'image' });
    const changed = { ...EXTENSION_FILES, [`${EXTENSION_PREFIX}src/index.js`]: '// new' };
    const r = await syncExtension(bucket, changed);
    expect(r.written).toEqual([`${EXTENSION_PREFIX}src/index.js`]);
    expect(r.removed).toEqual([`${EXTENSION_PREFIX}src/old.js`]);
    expect(objects.has('3f1c0d9e-upload.png')).toBe(true);
  });

  it('ships the candidate review module with its package.json and runtime sources only', () => {
    const keys = Object.keys(EXTENSION_FILES).filter((k) => k.startsWith(REVIEW_MODULE_PREFIX));
    expect(keys.sort()).toEqual([
      `${REVIEW_MODULE_PREFIX}package.json`,
      `${REVIEW_MODULE_PREFIX}src/bank-core.js`,
      `${REVIEW_MODULE_PREFIX}src/bank.js`,
      `${REVIEW_MODULE_PREFIX}src/index.js`,
      `${REVIEW_MODULE_PREFIX}src/review-client.js`,
    ]);
    const pkg = JSON.parse(EXTENSION_FILES[`${REVIEW_MODULE_PREFIX}package.json`]!);
    expect(pkg['directus:extension']).toMatchObject({ type: 'module', path: 'src/index.js' });
  });

  it('ships the settings page as a bundle: the app file, and the empty server file a bundle has to have', () => {
    const keys = Object.keys(EXTENSION_FILES).filter((k) => k.startsWith(SETTINGS_MODULE_PREFIX));
    const pkg = JSON.parse(EXTENSION_FILES[`${SETTINGS_MODULE_PREFIX}package.json`]!)['directus:extension'];
    expect(pkg).toMatchObject({ type: 'bundle', path: { app: 'src/app.js', api: 'src/api.js' } });
    for (const f of Object.values(pkg.path)) expect(keys).toContain(`${SETTINGS_MODULE_PREFIX}${f}`);
    expect(keys.every((k) => !k.endsWith('.test.js'))).toBe(true);
  });

  it('removes stale files in either managed folder and nothing else', async () => {
    const { bucket, objects } = fakeBucket();
    await syncExtension(bucket, EXTENSION_FILES);
    objects.set(`${REVIEW_MODULE_PREFIX}src/old.js`, { body: 'x' });
    objects.set('extensions/someone-else/index.js', { body: 'y' });
    const r = await syncExtension(bucket, EXTENSION_FILES);
    expect(r.removed).toEqual([`${REVIEW_MODULE_PREFIX}src/old.js`]);
    expect(objects.has('extensions/someone-else/index.js')).toBe(true);
  });

  it('refuses a file outside the hook folder', async () => {
    const { bucket } = fakeBucket();
    await expect(syncExtension(bucket, { 'settings.json': '{}' })).rejects.toThrow(/outside/);
  });
});
