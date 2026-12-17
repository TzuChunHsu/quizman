/**
 * ADR 0030: Apple signed-data verification (src/services/apple). Runs in Node; test/workerd/apple-vectors.mjs runs the
 * same vectors inside workerd, and the runtime smoke calls the deployed self-test route in the real bundle.
 */
import { X509Certificate, createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  makeTestPki,
  TEST_ACCOUNT_TOKEN,
  TEST_BUNDLE_ID,
  testTransaction,
  transactionVectors,
  type TestPki,
} from './fixtures/apple-test-pki.mjs';
import { APPLE_ROOT_CA_G3_BASE64, APPLE_ROOT_CA_G3_SHA256 } from '../src/services/apple/roots';
import {
  appleRootCertificates,
  appleSelfTest,
  createAppleVerifier,
  createAppleVerifierWithRoots,
  loadAppleLibrary,
  pinnedCertificate,
  resetAppleLibraryForTests,
  type AppleLibrary,
} from '../src/services/apple/verifier';

const der = (b64: string) => new Uint8Array(Buffer.from(b64, 'base64'));
const outcome = (r: { ok: true } | { ok: false; kind: string; status: string }) =>
  r.ok ? 'OK' : `${r.kind}:${r.status}`;
const sandbox = { bundleId: TEST_BUNDLE_ID, environment: 'Sandbox' as const, onlineChecks: false };

describe('Apple Root CA - G3 pin', () => {
  it('is Apple Root CA - G3 with the published SHA-256 fingerprint', async () => {
    // Independent copy of the published fingerprint (apple.com/certificateauthority, app-store-server-api): a change
    // to either the certificate or roots.ts must fail here.
    const published = '63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79';
    const cert = new X509Certificate(Buffer.from(APPLE_ROOT_CA_G3_BASE64, 'base64'));
    expect(cert.fingerprint256).toBe(published);
    expect(APPLE_ROOT_CA_G3_SHA256).toBe(published.replaceAll(':', '').toLowerCase());
    expect(cert.subject).toContain('CN=Apple Root CA - G3');
    expect(cert.ca).toBe(true);
    expect(new Date(cert.validTo).getUTCFullYear()).toBe(2039);
    const [root] = await appleRootCertificates();
    expect(createHash('sha256').update(root!).digest('hex')).toBe(APPLE_ROOT_CA_G3_SHA256);
  });

  it('only verifier.ts may build a verifier with other roots, and no test certificate is in src/', () => {
    const src = join(import.meta.dirname, '../src');
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|mjs|js)$/.test(n)) files.push(p);
      }
    };
    walk(src);
    const callers = files.filter((f) => readFileSync(f, 'utf8').includes('createAppleVerifierWithRoots'));
    expect(callers.map((f) => f.slice(src.length + 1))).toEqual(['services/apple/verifier.ts']);
    for (const f of files) expect(readFileSync(f, 'utf8')).not.toMatch(/QuizMan Test (Root|Intermediate|Leaf)/);
  });
});

describe('transaction verification (test PKI, offline)', () => {
  let pki: TestPki;
  beforeAll(() => {
    pki = makeTestPki();
  });

  it('accepts a genuine transaction and rejects every forged or foreign one', async () => {
    const v = await createAppleVerifierWithRoots([der(pki.rootDer)], sandbox);
    const vectors = transactionVectors(pki);
    expect(Object.keys(vectors)).toHaveLength(8);
    for (const [name, [jws, expected]] of Object.entries(vectors)) {
      expect(`${name} → ${outcome(await v.verifyTransaction(jws))}`).toBe(`${name} → ${expected}`);
    }
    const ok = await v.verifyTransaction(vectors.genuine![0]);
    expect(ok.ok && ok.payload.appAccountToken).toBe(TEST_ACCOUNT_TOKEN);
    expect(ok.ok && ok.payload.productId).toBe('quizman.gems.600');
  });

  it('rejects a genuine chain when its root is not trusted', async () => {
    const v = await createAppleVerifierWithRoots([der(pki.foreignRootDer)], sandbox);
    expect(outcome(await v.verifyTransaction(pki.jws(testTransaction())))).toBe('REJECTED:VERIFICATION_FAILURE');
  });

  it('the production verifier trusts Apple only, so test-signed data never passes', async () => {
    const v = await createAppleVerifier({ ...sandbox, onlineChecks: false });
    expect(outcome(await v.verifyTransaction(pki.jws(testTransaction())))).toBe('REJECTED:VERIFICATION_FAILURE');
  });

  it('Production verification needs the App Apple ID', async () => {
    await expect(createAppleVerifier({ ...sandbox, environment: 'Production' })).rejects.toThrow(/App Apple ID/);
    await expect(createAppleVerifier({ ...sandbox, bundleId: 'x' })).rejects.toThrow(/bundle id/);
    const prod = await createAppleVerifierWithRoots([der(pki.rootDer)], {
      ...sandbox,
      environment: 'Production',
      appAppleId: 1234567890,
    });
    expect(outcome(await prod.verifyTransaction(pki.jws(testTransaction())))).toBe('REJECTED:INVALID_ENVIRONMENT');
  });
});

describe('OCSP failures are retryable, never a grant and never a permanent rejection', () => {
  let server: Server;
  let port = 0;
  beforeAll(async () => {
    server = createServer((_req, res) => {
      res.statusCode = 503;
      res.end('unavailable');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
    port = (server.address() as { port: number }).port;
  });
  afterAll(() => new Promise<void>((done) => server.close(() => done())));

  it('an OCSP responder that answers with an error', async () => {
    const pki = makeTestPki({ ocspUrl: `http://127.0.0.1:${port}/ocsp` });
    const v = await createAppleVerifierWithRoots([der(pki.rootDer)], { ...sandbox, onlineChecks: true });
    expect(outcome(await v.verifyTransaction(pki.jws(testTransaction())))).toBe(
      'RETRYABLE:RETRYABLE_VERIFICATION_FAILURE',
    );
  });

  it('an OCSP responder that cannot be reached', async () => {
    const pki = makeTestPki({ ocspUrl: 'http://127.0.0.1:9/ocsp' });
    const v = await createAppleVerifierWithRoots([der(pki.rootDer)], { ...sandbox, onlineChecks: true });
    expect(outcome(await v.verifyTransaction(pki.jws(testTransaction())))).toBe(
      'RETRYABLE:RETRYABLE_VERIFICATION_FAILURE',
    );
  });
});

describe('self-test and library loading', () => {
  it('validates Apple’s real chain offline and refuses it under a foreign root', async () => {
    expect(await appleSelfTest({ online: false, now: new Date('2026-12-17T00:00:00Z') })).toEqual({
      library: 'loaded',
      rootPinned: true,
      realChain: 'OK',
      foreignRoot: 'REJECTED',
      ocsp: 'SKIPPED',
      ocspCategory: null,
      leafValidUntil: '2027-10-13T17:47:23.000Z',
      leafExpired: false,
    });
  });

  it('the offline check uses a fixed date, so it keeps passing after the leaf expires; the report says it expired', async () => {
    const r = await appleSelfTest({ online: false, now: new Date('2028-01-01T00:00:00Z') });
    expect(r).toMatchObject({ realChain: 'OK', foreignRoot: 'REJECTED', leafExpired: true });
  });

  it('a root whose bytes or fingerprint differ from the pin is refused, never used', async () => {
    const tampered = Buffer.from(APPLE_ROOT_CA_G3_BASE64, 'base64');
    const at = tampered.length - 5;
    tampered.writeUInt8(tampered.readUInt8(at) ^ 1, at);
    await expect(pinnedCertificate(tampered.toString('base64'), APPLE_ROOT_CA_G3_SHA256)).rejects.toThrow(/pinned/);
    await expect(pinnedCertificate(APPLE_ROOT_CA_G3_BASE64, '0'.repeat(64))).rejects.toThrow(/pinned/);
    await expect(pinnedCertificate(APPLE_ROOT_CA_G3_BASE64, APPLE_ROOT_CA_G3_SHA256)).resolves.toHaveLength(
      tampered.length,
    );
  });

  it('a failed library load is reported and retried, not cached', async () => {
    resetAppleLibraryForTests();
    const failing = () => Promise.reject(new Error('load failed'));
    await expect(loadAppleLibrary(failing)).rejects.toThrow('load failed');
    await expect(appleSelfTest({ online: false }, failing)).rejects.toThrow('load failed');
    await expect(createAppleVerifierWithRoots([], sandbox, failing)).rejects.toThrow('load failed');
    const real = () => import('@apple/app-store-server-library') as Promise<AppleLibrary>;
    await expect(loadAppleLibrary(real)).resolves.toHaveProperty('SignedDataVerifier');
    resetAppleLibraryForTests();
  });

  it('a library that loads but cannot build a verifier never yields a pass', async () => {
    resetAppleLibraryForTests();
    const real = (await import('@apple/app-store-server-library')) as AppleLibrary;
    const broken = async () =>
      ({
        ...real,
        SignedDataVerifier: class {
          constructor() {
            throw new Error('init failed');
          }
        },
      }) as unknown as AppleLibrary;
    await expect(createAppleVerifierWithRoots([], sandbox, broken)).rejects.toThrow('init failed');
    resetAppleLibraryForTests();
    const r = await appleSelfTest({ online: false }, broken);
    expect(r.realChain).toBe('RETRYABLE:UNEXPECTED_ERROR');
    expect(r.foreignRoot).toBe('RETRYABLE:UNEXPECTED_ERROR');
    resetAppleLibraryForTests();
  });
});

describe('online self-test outcomes (no network: the OCSP step is replaced)', () => {
  type Mode = 'ok' | 'network' | 'revoked' | 'hang';
  const withOnline = (mode: Mode) => async () => {
    const real = (await import('@apple/app-store-server-library')) as AppleLibrary;
    class Verifier extends real.SignedDataVerifier {
      constructor(...args: ConstructorParameters<typeof real.SignedDataVerifier>) {
        super(...args);
        const online = args[1];
        const inner = (this as unknown as { verifyCertificateChain: (...a: unknown[]) => Promise<unknown> })
          .verifyCertificateChain;
        (this as unknown as { verifyCertificateChain: unknown }).verifyCertificateChain = async (...a: unknown[]) => {
          // the offline part (signatures, chain, dates) still runs for real
          const key = await inner.call(Object.assign(Object.create(this), { enableOnlineChecks: false }), ...a);
          if (!online || mode === 'ok') return key;
          if (mode === 'hang') return new Promise(() => {});
          throw new real.VerificationException(
            mode === 'network'
              ? real.VerificationStatus.RETRYABLE_VERIFICATION_FAILURE
              : real.VerificationStatus.VERIFICATION_FAILURE,
          );
        };
      }
    }
    return { ...real, SignedDataVerifier: Verifier } as unknown as AppleLibrary;
  };
  const run = async (mode: Mode, now = new Date('2026-12-17T00:00:00Z')) => {
    resetAppleLibraryForTests();
    const r = await appleSelfTest({ online: true, deadlineMs: 200, now }, withOnline(mode));
    resetAppleLibraryForTests();
    return { ocsp: r.ocsp, ocspCategory: r.ocspCategory, realChain: r.realChain };
  };

  it('OK, a network failure, a timeout and a refusal are told apart', async () => {
    expect(await run('ok')).toEqual({ ocsp: 'OK', ocspCategory: null, realChain: 'OK' });
    expect(await run('network')).toEqual({
      ocsp: 'RETRYABLE:RETRYABLE_VERIFICATION_FAILURE',
      ocspCategory: 'NETWORK',
      realChain: 'OK',
    });
    expect(await run('hang')).toEqual({ ocsp: 'RETRYABLE:TIMEOUT', ocspCategory: 'TIMEOUT', realChain: 'OK' });
    expect(await run('revoked')).toEqual({
      ocsp: 'REJECTED:VERIFICATION_FAILURE',
      ocspCategory: 'CHAIN_OR_REVOCATION',
      realChain: 'OK',
    });
  });

  it('after the leaf expires the online check fails as CERTIFICATE_EXPIRED, never skipped', async () => {
    const r = await run('ok', new Date('2028-01-01T00:00:00Z'));
    expect(r.ocspCategory).toBe('CERTIFICATE_EXPIRED');
    expect(r.ocsp).toMatch(/^REJECTED:/);
  });
});
