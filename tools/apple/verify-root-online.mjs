#!/usr/bin/env node
// Online check of the pinned Apple root (ADR 0030): downloads Apple Root CA - G3 from Apple's own certificate page and
// fails unless it is byte-for-byte the certificate pinned in services/api/src/services/apple/roots.ts and its SHA-256
// matches the pinned fingerprint. Apple publishes no fingerprint on that page, so the file itself is the reference.
// Run by CI (security job). It never changes anything; a network failure fails the check instead of passing it.
import { createHash, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const URL_G3 = 'https://www.apple.com/certificateauthority/AppleRootCA-G3.cer';
const rootsPath = fileURLToPath(new URL('../../services/api/src/services/apple/roots.ts', import.meta.url));

export function pinnedFromSource(text) {
  const sha = /APPLE_ROOT_CA_G3_SHA256 = '([0-9a-f]{64})'/.exec(text)?.[1];
  const block = /APPLE_ROOT_CA_G3_BASE64 =([\s\S]*?);/.exec(text)?.[1];
  if (!sha || !block) throw new Error('could not read the pinned root from roots.ts');
  const b64 = [...block.matchAll(/'([A-Za-z0-9+/=]+)'/g)].map((m) => m[1]).join('');
  return { sha, der: Buffer.from(b64, 'base64') };
}

export function compare(pinned, downloaded) {
  const problems = [];
  const sha = createHash('sha256').update(downloaded).digest('hex');
  if (sha !== pinned.sha) problems.push(`downloaded SHA-256 ${sha} differs from the pinned ${pinned.sha}`);
  if (!downloaded.equals(pinned.der)) problems.push('downloaded certificate bytes differ from the pinned DER');
  const subject = new X509Certificate(downloaded).subject;
  if (!/CN=Apple Root CA - G3/.test(subject)) problems.push(`unexpected subject: ${subject}`);
  return { sha, problems };
}

async function download(attempts = 4) {
  let last;
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetch(URL_G3, { signal: AbortSignal.timeout(20_000), redirect: 'error' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      last = e;
      if (i < attempts) await new Promise((r) => setTimeout(r, 2_000 * i));
    }
  }
  throw new Error(`could not download ${URL_G3}: ${last?.message ?? last}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pinned = pinnedFromSource(readFileSync(rootsPath, 'utf8'));
  const { sha, problems } = compare(pinned, await download());
  if (problems.length) {
    console.error(problems.map((p) => `✗ ${p}`).join('\n'));
    process.exit(1);
  }
  console.log(`✓ Apple Root CA - G3 from ${URL_G3} matches the pin (SHA-256 ${sha})`);
}
