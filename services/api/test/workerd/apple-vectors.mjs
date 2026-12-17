#!/usr/bin/env node
/**
 * Apple verification inside workerd (ADR 0030). Bundles test/workerd/apple-vectors.worker.ts with wrangler, using the
 * API Worker's compatibility date and flags, runs it in workerd and checks every vector: the six transaction vectors of
 * test/fixtures/apple-test-pki.mjs, a foreign root, an unreachable OCSP responder (must be retryable) and the offline
 * self-test against Apple's real chain. No network and no Cloudflare account are used.
 *
 *   cd services/api && node test/workerd/apple-vectors.mjs
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeTestPki, TEST_BUNDLE_ID, testTransaction, transactionVectors } from '../fixtures/apple-test-pki.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const apiDir = resolve(here, '../..');
const toml = readFileSync(join(apiDir, 'wrangler.toml'), 'utf8');
const compatibilityDate = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml)?.[1];
const compatibilityFlags = JSON.parse(/^compatibility_flags\s*=\s*(\[[^\]]*\])/m.exec(toml)?.[1] ?? '[]');
if (!compatibilityDate) throw new Error('compatibility_date not found in wrangler.toml');

const pki = makeTestPki();
const vectors = transactionVectors(pki);
const ocspPki = makeTestPki({ ocspUrl: 'http://127.0.0.1:9/ocsp' });
const expected = {
  ...Object.fromEntries(Object.entries(vectors).map(([k, [, want]]) => [k, want])),
  foreignRoot: 'REJECTED:VERIFICATION_FAILURE',
  ocspUnreachable: 'RETRYABLE:RETRYABLE_VERIFICATION_FAILURE',
};
const expectedSelfTest = {
  library: 'loaded',
  rootPinned: true,
  realChain: 'OK',
  foreignRoot: 'REJECTED',
  ocsp: 'SKIPPED',
  ocspCategory: null,
  // the self-test leaf (roots.ts); the offline chain check uses a fixed date, so it passes after this too
  leafValidUntil: '2027-10-13T17:47:23.000Z',
  leafExpired: Date.now() > Date.parse('2027-10-13T17:47:23.000Z'),
};

// a throwaway config with the API Worker's compatibility settings (never deployed)
const confDir = mkdtempSync(join(tmpdir(), 'qm-apple-vectors-'));
const confPath = join(confDir, 'wrangler.toml');
writeFileSync(
  confPath,
  [
    'name = "quizman-apple-vectors-test"',
    `main = ${JSON.stringify(join(here, 'apple-vectors.worker.ts'))}`,
    `compatibility_date = ${JSON.stringify(compatibilityDate)}`,
    `compatibility_flags = ${JSON.stringify(compatibilityFlags)}`,
  ].join('\n'),
);

const wrangler = await import(pathToFileURL(createRequire(join(apiDir, 'package.json')).resolve('wrangler')).href);
let dev;
let failed = 0;
try {
  dev = await wrangler.unstable_dev(join(here, 'apple-vectors.worker.ts'), {
    config: confPath,
    local: true,
    ip: '127.0.0.1',
    port: 0,
    inspectorPort: 0,
    logLevel: process.env.SMOKE_LOG ?? 'error',
    persist: false,
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const res = await dev.fetch('/', {
    method: 'POST',
    body: JSON.stringify({
      bundleId: TEST_BUNDLE_ID,
      rootDer: pki.rootDer,
      foreignRootDer: pki.foreignRootDer,
      vectors,
      ocsp: { rootDer: ocspPki.rootDer, jws: ocspPki.jws(testTransaction()) },
    }),
  });
  const text = await res.text();
  if (res.status !== 200) throw new Error(`worker answered ${res.status}: ${text.slice(0, 500)}`);
  const { outcomes, selfTest } = JSON.parse(text);
  for (const [name, want] of Object.entries(expected)) {
    const got = outcomes[name];
    if (got === want) console.log(`✓ ${name}: ${got}`);
    else {
      failed += 1;
      console.error(`✗ ${name}: expected ${want}, got ${got}`);
    }
  }
  if (JSON.stringify(selfTest) === JSON.stringify(expectedSelfTest))
    console.log('✓ self-test (real Apple chain, offline)');
  else {
    failed += 1;
    console.error(`✗ self-test: ${JSON.stringify(selfTest)}`);
  }
} catch (e) {
  failed += 1;
  console.error(`✗ apple vectors in workerd: ${e.stack ?? e}`);
} finally {
  await dev?.stop().catch(() => {});
  rmSync(confDir, { recursive: true, force: true });
}
console.log(failed ? `apple workerd vectors: ${failed} failed` : 'apple workerd vectors passed');
setTimeout(() => process.exit(failed ? 1 : 0), 200);
