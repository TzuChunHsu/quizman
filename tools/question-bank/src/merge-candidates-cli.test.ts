import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const fruits = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../content/category-bank/categories/fruits.json', import.meta.url)),
    'utf8',
  ),
);
const merge = fileURLToPath(new URL('./merge-candidates-cli.ts', import.meta.url));
const exporter = fileURLToPath(new URL('./export-private-banks.ts', import.meta.url));
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const node = (args: string[]) =>
  execFileSync(process.execPath, ['--import', 'tsx', ...args], { stdio: 'pipe' }).toString();

it('hand-off → next version → private export keeps the old version for pinned rooms', () => {
  const temp = mkdtempSync(join(tmpdir(), 'quizman-cs-merge-'));
  const dir = (name: string) => {
    const path = join(temp, name);
    mkdirSync(path, { mode: 0o700 });
    return path;
  };
  try {
    const v3 = {
      ...fruits,
      version: 3,
      origin: 'HUMAN',
      publishStatus: 'PUBLISHED',
      enabled: true,
      isTestData: false,
      license: 'CC0-1.0',
      review: { status: 'APPROVED', reviewer: 'test-fixture', reviewedAt: '2026-12-12' },
    };
    const input3 = dir('input3');
    writeFileSync(join(input3, 'fruits.json'), JSON.stringify(v3));
    const first = dir('first');
    node([exporter, input3, first]);
    const firstDigest = readFileSync(join(first, 'manifest-sha256.txt'), 'utf8').trim();

    const handoff = join(temp, 'handoff.json');
    writeFileSync(
      handoff,
      JSON.stringify({
        format: 'quizman-cs-reviewed-candidates',
        version: 1,
        generatedAt: '2026-12-17T00:00:00.000Z',
        currentVersions: { fruits: 3 },
        candidates: [
          {
            candidateId: '00000000-0000-4000-8000-000000000001',
            categoryId: 'fruits',
            status: 'APPROVED',
            displayAnswer: '黃金奇異果',
            canonicalAnswerId: null,
            reviewedAt: '2026-12-16T00:00:00.000Z',
            distinctMatchCount: 7,
            distinctAccountCount: 14,
            state: 'PENDING_NEXT_VERSION',
            detail: null,
          },
        ],
      }),
    );
    const merged = dir('merged');
    const log = node([merge, join(input3, 'fruits.json'), handoff, merged, '--reviewer', 'zj']);
    expect(log).toContain('ADDED   黃金奇異果 → fruits.0101');
    const v4 = JSON.parse(readFileSync(join(merged, 'fruits.json'), 'utf8'));
    expect(v4.version).toBe(4);
    expect(v4.review.reviewer).toBe('zj');
    expect(JSON.parse(readFileSync(join(merged, 'merge-report.json'), 'utf8'))).toHaveLength(1);

    // A second run into a non-empty directory refuses rather than overwriting.
    expect(() => node([merge, join(input3, 'fruits.json'), handoff, merged, '--reviewer', 'zj'])).toThrow();

    const input4 = dir('input4');
    writeFileSync(join(input4, 'fruits.json'), readFileSync(join(merged, 'fruits.json')));
    const second = dir('second');
    node([
      exporter,
      input4,
      second,
      '--prior-manifest',
      join(first, 'category-banks', 'manifests', `${firstDigest}.json`),
      firstDigest,
    ]);
    const digest = readFileSync(join(second, 'manifest-sha256.txt'), 'utf8').trim();
    const manifest = readFileSync(join(second, 'category-banks', 'manifests', `${digest}.json`), 'utf8');
    expect(hash(manifest)).toBe(digest);
    const entries = JSON.parse(manifest);
    expect(entries.map((e: { version: number; current: boolean }) => [e.version, e.current])).toEqual([
      [3, false],
      [4, true],
    ]);
    // Only the new version is emitted; the uploaded v3 object stays as it is.
    expect(readdirSync(join(second, 'category-banks')).sort()).toEqual(['manifests', 'v4']);
    const object = readFileSync(join(second, 'category-banks', 'v4', 'fruits.json'), 'utf8');
    expect(hash(object)).toBe(entries[1].sha256);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
