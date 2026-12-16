import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const base = fileURLToPath(new URL('../../../content/category-bank/categories/', import.meta.url));
const example = JSON.parse(readFileSync(join(base, readdirSync(base).find((name) => name.endsWith('.json'))!), 'utf8'));
const cli = fileURLToPath(new URL('./export-private-banks.ts', import.meta.url));
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

function scenario() {
  const temp = mkdtempSync(join(tmpdir(), 'quizman-bank-export-'));
  const dir = (name: string) => {
    const path = join(temp, name);
    mkdirSync(path, { mode: 0o700 });
    return path;
  };
  const input = dir('input');
  const edit = (version: number, boundaryZhTW = example.boundaryZhTW) => {
    writeFileSync(
      join(input, 'fixture.json'),
      JSON.stringify({
        ...example,
        version,
        boundaryZhTW,
        origin: 'HUMAN',
        publishStatus: 'PUBLISHED',
        enabled: true,
        isTestData: false,
        license: 'CC0-1.0',
        closedSet: { expectedTotal: example.answers.length, asOf: '2026-12-12' },
        review: { status: 'APPROVED', reviewer: 'test-fixture', reviewedAt: '2026-12-12' },
      }),
    );
  };
  const run = (output: string, args: string[] = []) =>
    execFileSync(process.execPath, ['--import', 'tsx', cli, input, output, ...args], { stdio: 'pipe' });
  const manifest = (dirPath: string) => {
    const digest = readFileSync(join(dirPath, 'manifest-sha256.txt'), 'utf8').trim();
    const path = join(dirPath, 'category-banks', 'manifests', digest + '.json');
    const json = readFileSync(path, 'utf8');
    expect(hash(json)).toBe(digest);
    return { path, digest, entries: JSON.parse(json) };
  };
  const prior = (path: string, digest: string) => ['--prior-manifest', path, digest];
  return { temp, dir, edit, run, manifest, prior };
}

it('carries forward an immutable older digest and does not export an unchanged object twice', () => {
  const s = scenario();
  try {
    s.edit(1);
    const first = s.dir('first');
    s.run(first);
    const prior = s.manifest(first);
    s.edit(2);
    const second = s.dir('second');
    s.run(second, s.prior(prior.path, prior.digest));
    const next = s.manifest(second);
    expect(next.entries).toEqual([
      { ...prior.entries[0], current: false },
      { id: example.id, version: 2, sha256: expect.stringMatching(/^[a-f0-9]{64}$/), current: true },
    ]);
    const namespaces = readdirSync(join(second, 'category-banks'));
    expect(namespaces).not.toContain('v1');
    expect(namespaces).toContain('v2');
    const same = s.dir('same');
    s.run(same, s.prior(next.path, next.digest));
    expect(s.manifest(same).digest).toBe(next.digest);
    expect(readdirSync(join(same, 'category-banks'))).toEqual(['manifests']);
  } finally {
    rmSync(s.temp, { recursive: true, force: true });
  }
}, 20_000);

it('refuses bad digests, coordinate rewrites, invalid entries and an oversized combined manifest before writing', () => {
  const s = scenario();
  try {
    s.edit(1);
    const first = s.dir('first');
    s.run(first);
    const prior = s.manifest(first);
    s.edit(1, '與舊版本不同的範圍');
    const output = s.dir('reject');
    expect(() => s.run(output, s.prior(prior.path, '0'.repeat(64)))).toThrow(/digest/i);
    expect(() => s.run(output, s.prior(prior.path, prior.digest))).toThrow(/immutable/i);
    const forged = join(s.temp, 'invalid.json');
    const bad = JSON.stringify([{ id: '../unsafe', version: 1, sha256: '0'.repeat(64), current: false }]);
    writeFileSync(forged, bad);
    expect(() => s.run(output, s.prior(forged, hash(bad)))).toThrow(/invalid previous approval/i);
    const duplicate = JSON.stringify([prior.entries[0], prior.entries[0]]);
    writeFileSync(forged, duplicate);
    expect(() => s.run(output, s.prior(forged, hash(duplicate)))).toThrow(/duplicate/i);
    const large = JSON.stringify(
      Array.from({ length: 128 }, (_, i) => ({
        id: 'historical',
        version: i + 1,
        sha256: '0'.repeat(64),
        current: false,
      })),
    );
    writeFileSync(forged, large);
    expect(() => s.run(output, s.prior(forged, hash(large)))).toThrow(/128/i);
    expect(readdirSync(output)).toEqual([]);
  } finally {
    rmSync(s.temp, { recursive: true, force: true });
  }
}, 20_000);
