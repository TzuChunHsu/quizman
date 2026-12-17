/**
 * Throwaway Apple-shaped PKI for tests (ADR 0030). Generated with openssl at test time, so no private key is ever
 * committed: root → intermediate (Apple WWDR OID 1.2.840.113635.100.6.2.1) → leaf (receipt-signing OID
 * 1.2.840.113635.100.6.11.1), plus an unrelated root. Used by test/apple-verifier.test.ts (Node) and
 * test/workerd/apple-vectors.mjs (workerd). These certificates are never trusted by production code, which pins
 * Apple Root CA - G3 (src/services/apple/roots.ts).
 */
import { execFileSync } from 'node:child_process';
import { X509Certificate, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ssl = (dir, ...args) => execFileSync('openssl', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });

/**
 * @param {{ ocspUrl?: string }} [opts] ocspUrl goes into the leaf and intermediate AIA, so online checks call it
 */
export function makeTestPki(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'qm-apple-pki-'));
  try {
    const key = (name) => ssl(dir, 'ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', `${name}.key`);
    const aia = opts.ocspUrl ? `authorityInfoAccess=OCSP;URI:${opts.ocspUrl}\n` : '';
    const selfSigned = (name, cn) => {
      key(name);
      ssl(
        dir,
        'req',
        '-x509',
        '-new',
        '-key',
        `${name}.key`,
        '-subj',
        `/CN=${cn}`,
        '-days',
        '30',
        '-out',
        `${name}.pem`,
        '-addext',
        'basicConstraints=critical,CA:TRUE',
        '-addext',
        'keyUsage=critical,keyCertSign,cRLSign',
      );
    };
    const issued = (name, cn, issuer, ext) => {
      key(name);
      ssl(dir, 'req', '-new', '-key', `${name}.key`, '-subj', `/CN=${cn}`, '-out', `${name}.csr`);
      writeFileSync(join(dir, `${name}.ext`), ext + aia);
      ssl(
        dir,
        'x509',
        '-req',
        '-in',
        `${name}.csr`,
        '-CA',
        `${issuer}.pem`,
        '-CAkey',
        `${issuer}.key`,
        '-CAcreateserial',
        '-days',
        '30',
        '-extfile',
        `${name}.ext`,
        '-out',
        `${name}.pem`,
      );
    };
    selfSigned('root', 'QuizMan Test Root');
    selfSigned('foreign', 'Unrelated Test Root');
    issued(
      'int',
      'QuizMan Test Intermediate',
      'root',
      'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n1.2.840.113635.100.6.2.1=ASN1:NULL\n',
    );
    issued(
      'leaf',
      'QuizMan Test Leaf',
      'int',
      'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\n1.2.840.113635.100.6.11.1=ASN1:NULL\n',
    );
    const der = (name) => new X509Certificate(readFileSync(join(dir, `${name}.pem`))).raw.toString('base64');
    const keys = {
      leaf: readFileSync(join(dir, 'leaf.key')),
      int: readFileSync(join(dir, 'int.key')),
      root: readFileSync(join(dir, 'root.key')),
    };
    const pem = (name) => keys[name];
    const chain = [der('leaf'), der('int'), der('root')];
    const b64u = (s) => Buffer.from(s).toString('base64url');
    /** a compact JWS shaped like Apple's: ES256 with the x5c chain in the header */
    const jws = (payload, signer = 'leaf', x5c = chain) => {
      const h = b64u(JSON.stringify({ alg: 'ES256', x5c }));
      const p = b64u(JSON.stringify(payload));
      const s = sign('sha256', Buffer.from(`${h}.${p}`), { key: pem(signer), dsaEncoding: 'ieee-p1363' });
      return `${h}.${p}.${s.toString('base64url')}`;
    };
    return { rootDer: der('root'), foreignRootDer: der('foreign'), chain, jws };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const TEST_BUNDLE_ID = 'org.codegi.quizman.test';
export const TEST_ACCOUNT_TOKEN = '11111111-2222-4333-8444-555555555555';

/** A consumable StoreKit 2 transaction payload for the test PKI. */
export function testTransaction(overrides = {}) {
  const now = Date.now();
  return {
    transactionId: '2000000123456789',
    originalTransactionId: '2000000123456789',
    bundleId: TEST_BUNDLE_ID,
    productId: 'quizman.gems.600',
    purchaseDate: now,
    originalPurchaseDate: now,
    signedDate: now,
    quantity: 1,
    type: 'Consumable',
    inAppOwnershipType: 'PURCHASED',
    environment: 'Sandbox',
    appAccountToken: TEST_ACCOUNT_TOKEN,
    ...overrides,
  };
}

/**
 * The verification vectors shared by the Node and workerd suites: name → [jws, expected outcome]. Expected outcome is
 * 'OK' or '<KIND>:<STATUS>' as returned by AppleVerifier.verifyTransaction.
 */
export function transactionVectors(pki) {
  const good = pki.jws(testTransaction());
  const [h, , s] = good.split('.');
  const forged = Buffer.from(JSON.stringify(testTransaction({ productId: 'quizman.gems.6500' }))).toString('base64url');
  return {
    genuine: [good, 'OK'],
    tamperedPayload: [`${h}.${forged}.${s}`, 'REJECTED:VERIFICATION_FAILURE'],
    otherBundleId: [pki.jws(testTransaction({ bundleId: 'com.example.other' })), 'REJECTED:INVALID_APP_IDENTIFIER'],
    productionOnSandboxVerifier: [
      pki.jws(testTransaction({ environment: 'Production' })),
      'REJECTED:INVALID_ENVIRONMENT',
    ],
    signedByWrongKey: [pki.jws(testTransaction(), 'int'), 'REJECTED:VERIFICATION_FAILURE'],
    notAJws: ['not-a-jws', 'REJECTED:VERIFICATION_FAILURE'],
    // the chain in the header without its root: Apple's chains always carry three certificates. Library 3.1.0
    // raises INVALID_CHAIN_LENGTH inside a block that reports it as INVALID_CERTIFICATE; either way it is refused
    chainWithoutRoot: [pki.jws(testTransaction(), 'leaf', pki.chain.slice(0, 2)), 'REJECTED:INVALID_CERTIFICATE'],
    // leaf and intermediate in the wrong order: the intermediate does not issue the leaf position
    chainOutOfOrder: [
      pki.jws(testTransaction(), 'leaf', [pki.chain[1], pki.chain[0], pki.chain[2]]),
      'REJECTED:VERIFICATION_FAILURE',
    ],
  };
}
