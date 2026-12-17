import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// ASSET-16: the cosmetic art mirror and its restore drill (services/backup/local/cosmetics-backup.mjs)
type Buf = Buffer;
interface Io {
  gameProbe(): Promise<boolean>;
  gameRows(): Promise<unknown[]>;
  cmsRows(): Promise<unknown[] | null>;
  fetchCdn(url: string): Promise<Buf | null>;
  getObject(bucket: string, key: string): Promise<Buf | null>;
  putObject?(
    bucket: string,
    key: string,
    buf: Buf,
    meta: { contentType?: string; cacheControl?: string },
  ): Promise<void>;
}
interface Result {
  target: string;
  ok: boolean;
  stage: string;
  error?: string;
  note?: string;
  files?: number;
  masters?: number;
}
const mod = (await import('../local/cosmetics-backup.mjs' as string)) as {
  COSMETIC_CACHE_CONTROL: string;
  cdnBase(v?: string): string;
  filePath(root: string, sha: string): string;
  backupCosmetics(a: {
    dir: string;
    io: Io;
    cdn?: string;
    archiveBucket: string;
    cmsBucket: string;
  }): Promise<{ result: Result; index?: { files: Record<string, number>; masters: { sha256: string }[] } }>;
  restoreCosmetics(a: {
    dir: string;
    io: Io;
    bucket?: string;
    archiveBucket?: string;
    mastersBucket?: string;
    live?: boolean;
  }): Promise<{
    ok: boolean;
    planned: number;
    put: number;
    verified: number;
    mastersSkipped: number;
    problems: string[];
  }>;
};
const runner = (await import('../local/local-backup.mjs' as string)) as {
  cosmeticRestoreArgs(a: string[]): { bucket?: string; archiveBucket?: string; mastersBucket?: string; live: boolean };
};

const sha = (b: Buf) => createHash('sha256').update(b).digest('hex');
const blob = (s: string) => Buffer.from(`RIFF-webp-${s}`);
const A = { icon: blob('shared-icon'), full: blob('a-full') };
const B = { full: blob('b-full') }; // only used by the revoked version
const masterA = Buffer.from('master-a-png');
const sprite = Buffer.from('sprite-png');
const CDN = 'https://quizman-cdn.codegi.org';

const versions = [
  {
    id: 'v-a',
    assetId: 'avatar-a',
    version: 1,
    type: 'avatar',
    revoked: false,
    files: { icon: { sha256: sha(A.icon) }, full: { sha256: sha(A.full) } },
  },
  {
    id: 'v-b',
    assetId: 'avatar-b',
    version: 1,
    type: 'avatar',
    revoked: true,
    files: { icon: { sha256: sha(A.icon) }, full: { sha256: sha(B.full) } },
  },
];
const cms = [
  { assetId: 'avatar-a', version: 1, status: 'approved', role: 'master', disk: 'm-a.png' },
  { assetId: 'answer_effect-x', version: 1, status: 'draft', role: 'extra:sprite', disk: 's-x.png' },
];

/** A fake world: the CDN serves live files, the media bucket holds the archive, the CMS bucket the masters. */
function world(over: Partial<Io> = {}) {
  const calls = { cdn: [] as string[], get: [] as string[], put: [] as string[] };
  const buckets: Record<string, Map<string, { buf: Buf; meta?: object }>> = {
    media: new Map([[`cosmetic-archive/${sha(B.full)}.webp`, { buf: B.full }]]),
    cms: new Map([
      ['m-a.png', { buf: masterA }],
      ['s-x.png', { buf: sprite }],
    ]),
  };
  const cdn = new Map([
    [`${CDN}/${sha(A.icon)}.webp`, A.icon],
    [`${CDN}/${sha(A.full)}.webp`, A.full],
  ]);
  const io: Io = {
    gameProbe: async () => true,
    gameRows: async () => versions,
    cmsRows: async () => cms,
    async fetchCdn(url) {
      calls.cdn.push(url);
      return cdn.get(url) ?? null;
    },
    async getObject(bucket, key) {
      calls.get.push(`${bucket}/${key}`);
      return buckets[bucket]?.get(key)?.buf ?? null;
    },
    async putObject(bucket, key, buf, meta) {
      calls.put.push(`${bucket}/${key}`);
      (buckets[bucket] ??= new Map()).set(key, { buf: Buffer.from(buf), meta });
    },
    ...over,
  };
  return { io, calls, buckets, cdn };
}

const dirs: string[] = [];
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'qm-cos-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const args = { archiveBucket: 'media', cmsBucket: 'cms' };

describe('cosmetics backup target (ASSET-16)', () => {
  it('accepts only an https base on the allowlisted CDN host', () => {
    expect(mod.cdnBase(undefined)).toBe(CDN);
    expect(mod.cdnBase(`${CDN}/`)).toBe(CDN);
    expect(() => mod.cdnBase('http://quizman-cdn.codegi.org')).toThrow();
    expect(() => mod.cdnBase('https://evil.example.com')).toThrow();
    expect(() => mod.cdnBase('https://user:pw@quizman-cdn.codegi.org')).toThrow();
  });

  it('is skipped, not failed, on a database without migration 0056', async () => {
    const { io, calls } = world({ gameProbe: async () => false });
    const out = await mod.backupCosmetics({ dir: tempDir(), io, ...args });
    expect(out.result).toMatchObject({ target: 'cosmetics', ok: true, stage: 'skipped' });
    expect(calls.cdn).toEqual([]);
  });

  it('mirrors live files from the CDN, revoked-only files from the archive and masters from the CMS bucket', async () => {
    const dir = tempDir();
    const { io, calls } = world();
    const out = await mod.backupCosmetics({ dir, io, ...args });
    expect(out.result).toMatchObject({ target: 'cosmetics', ok: true, stage: 'verify', files: 3, masters: 2 });
    // the revoked-only file is not asked from the CDN (it was deleted there); the shared icon is
    expect(calls.cdn.sort()).toEqual([`${CDN}/${sha(A.full)}.webp`, `${CDN}/${sha(A.icon)}.webp`].sort());
    expect(calls.get).toContain(`media/cosmetic-archive/${sha(B.full)}.webp`);
    for (const b of [A.icon, A.full, B.full])
      expect(readFileSync(mod.filePath(join(dir, 'cosmetics'), sha(b)))).toEqual(b);
    expect(out.index!.masters.map((m) => m.sha256).sort()).toEqual([sha(masterA), sha(sprite)].sort());
    const man = JSON.parse(readFileSync(join(dir, 'cosmetics', 'index.manifest.json'), 'utf8'));
    expect(man.index.sha256).toBe(sha(readFileSync(join(dir, 'cosmetics', 'index.json'))));
    expect(man.counts).toEqual({ versions: 2, files: 3, masters: 2 });
  });

  it('downloads nothing on a second run and fetches a damaged copy again', async () => {
    const dir = tempDir();
    await mod.backupCosmetics({ dir, io: world().io, ...args });
    const second = world();
    await mod.backupCosmetics({ dir, io: second.io, ...args });
    expect(second.calls.cdn).toEqual([]);
    expect(second.calls.get).toEqual([]);
    writeFileSync(mod.filePath(join(dir, 'cosmetics'), sha(A.full)), 'bit rot');
    const third = world();
    const out = await mod.backupCosmetics({ dir, io: third.io, ...args });
    expect(third.calls.cdn).toEqual([`${CDN}/${sha(A.full)}.webp`]);
    expect(out.result.ok).toBe(true);
  });

  it('falls back to the archive when the CDN copy is missing or wrong, and fails when neither has it', async () => {
    const w = world();
    w.cdn.set(`${CDN}/${sha(A.full)}.webp`, Buffer.from('tampered'));
    w.cdn.delete(`${CDN}/${sha(A.icon)}.webp`);
    const out = await mod.backupCosmetics({ dir: tempDir(), io: w.io, ...args });
    expect(out.result.ok).toBe(false);
    expect(out.result.stage).toBe('mirror');
    expect(out.result.error).toContain(sha(A.full));
    expect(out.result.error).toContain(sha(A.icon));
  });

  it('reports masters it cannot back up', async () => {
    const noCms = await mod.backupCosmetics({ dir: tempDir(), io: world({ cmsRows: async () => null }).io, ...args });
    expect(noCms.result).toMatchObject({ ok: false, error: expect.stringContaining('CMS_DB_URL') });
    const w = world();
    w.buckets.cms!.delete('s-x.png');
    const missing = await mod.backupCosmetics({ dir: tempDir(), io: w.io, ...args });
    expect(missing.result.error).toContain('answer_effect-x v1 extra:sprite');
  });
});

describe('restore-cosmetics drill (ASSET-16)', () => {
  async function mirrored() {
    const dir = tempDir();
    await mod.backupCosmetics({ dir, io: world().io, ...args });
    return dir;
  }

  it('reproduces every referenced object in an empty test bucket and reads each one back', async () => {
    const dir = await mirrored();
    const w = world();
    const r = await mod.restoreCosmetics({
      dir,
      io: w.io,
      bucket: 'quizman-cosmetics-test',
      archiveBucket: 'drill-archive',
      mastersBucket: 'drill-masters',
    });
    expect(r).toMatchObject({ ok: true, planned: 5, put: 5, verified: 5, mastersSkipped: 0, problems: [] });
    const live = w.buckets['quizman-cosmetics-test']!;
    expect([...live.keys()].sort()).toEqual([`${sha(A.full)}.webp`, `${sha(A.icon)}.webp`].sort());
    expect(live.get(`${sha(A.icon)}.webp`)!.meta).toEqual({
      contentType: 'image/webp',
      cacheControl: mod.COSMETIC_CACHE_CONTROL,
    });
    // a revoked version's own file goes back to the archive, never to the public bucket
    expect([...w.buckets['drill-archive']!.keys()]).toEqual([`cosmetic-archive/${sha(B.full)}.webp`]);
    expect([...w.buckets['drill-masters']!.keys()].sort()).toEqual(['m-a.png', 's-x.png']);
  });

  it('reports masters left out and read-back differences', async () => {
    const dir = await mirrored();
    const w = world();
    const put = w.io.putObject!;
    w.io.putObject = async (b, k, buf, m) => put(b, k, k.startsWith(sha(A.full)) ? Buffer.from('x') : buf, m);
    const r = await mod.restoreCosmetics({ dir, io: w.io, bucket: 'drill' });
    expect(r.ok).toBe(false);
    expect(r.mastersSkipped).toBe(2);
    expect(r.problems).toEqual([`drill/${sha(A.full)}.webp: read-back sha256 differs`]);
  });

  it('refuses a live bucket without --live, a missing bucket and an index that does not match its manifest', async () => {
    const dir = await mirrored();
    const { io } = world();
    await expect(mod.restoreCosmetics({ dir, io, bucket: 'quizman-cosmetics' })).rejects.toThrow('--live');
    await expect(
      mod.restoreCosmetics({ dir, io, bucket: 'drill', mastersBucket: 'quizman-cms-media' }),
    ).rejects.toThrow('--live');
    await expect(mod.restoreCosmetics({ dir, io })).rejects.toThrow('bucket');
    writeFileSync(join(dir, 'cosmetics', 'index.json'), '{"format":"quizman-cosmetics-backup/1","versions":[]}');
    await expect(mod.restoreCosmetics({ dir, io, bucket: 'drill' })).rejects.toThrow('index');
  });

  it('parses the command line', () => {
    expect(
      runner.cosmeticRestoreArgs(['drill-bucket', '--archive-bucket', 'a-b', '--masters-bucket', 'm-b', '--live']),
    ).toEqual({ bucket: 'drill-bucket', archiveBucket: 'a-b', mastersBucket: 'm-b', live: true });
    expect(() => runner.cosmeticRestoreArgs(['drill', '--masters-bucket'])).toThrow();
    expect(() => runner.cosmeticRestoreArgs(['drill', '--nope'])).toThrow();
    expect(() => runner.cosmeticRestoreArgs(['Bad_Name'])).toThrow();
    expect(() => runner.cosmeticRestoreArgs(['a-b', 'c-d'])).toThrow();
  });
});
