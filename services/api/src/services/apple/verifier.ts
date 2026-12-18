/**
 * Apple signed-data verification for the self-hosted IAP path (ADR 0030), built on Apple's official
 * @apple/app-store-server-library (pinned in package.json).
 *
 * Load the library lazily, inside a request, never at module scope: its jsrsasign dependency generates random values
 * while it loads, which workerd forbids in global scope, so a static import stops the whole Worker from starting.
 * {@link loadAppleLibrary} imports it on first use, caches it, and forgets a failed attempt so the next request can
 * try again; if it cannot load, only the IAP routes are affected (the runtime smoke checks the rest of the API).
 *
 * Trust: {@link createAppleVerifier} trusts Apple Root CA - G3 only, and checks its pinned fingerprint before use.
 * {@link createAppleVerifierWithRoots} accepts other roots for tests; test/apple-verifier.test.ts fails if any file in
 * src/ other than this one calls it.
 *
 * Outcomes: REJECTED means the data is not genuine or not ours (bad signature, foreign root, other bundle id or
 * environment) and must never grant. RETRYABLE means verification could not finish (an OCSP or network failure, or an
 * unexpected error): the caller keeps the transaction and tries again later, because the player may have paid.
 */
import { X509Certificate } from 'node:crypto';
import type * as AppleLibraryModule from '@apple/app-store-server-library';
import {
  APPLE_RECEIPT_SIGNING_BASE64,
  APPLE_ROOT_CA_G3_BASE64,
  APPLE_ROOT_CA_G3_SHA256,
  APPLE_SELFTEST_EFFECTIVE_DATE_MS,
  APPLE_WWDR_G6_BASE64,
} from './roots';

export type AppleLibrary = typeof AppleLibraryModule;
export type AppleEnvironment = 'Production' | 'Sandbox';
export type AppleTransaction = AppleLibraryModule.JWSTransactionDecodedPayload;
export type AppleNotification = AppleLibraryModule.ResponseBodyV2DecodedPayload;
export type AppleAppTransaction = AppleLibraryModule.AppTransaction;

export type AppleVerifyOutcome<T> =
  | { ok: true; payload: T }
  | { ok: false; kind: 'REJECTED' | 'RETRYABLE'; status: string };

export interface AppleVerifierConfig {
  bundleId: string;
  /** App Apple ID from App Store Connect; Apple requires it to verify Production data */
  appAppleId?: number;
  environment: AppleEnvironment;
  /** OCSP revocation checks and expiry against the current time; true in every deployed path */
  onlineChecks: boolean;
}

export interface AppleVerifier {
  readonly environment: AppleEnvironment;
  verifyTransaction(signedTransaction: string): Promise<AppleVerifyOutcome<AppleTransaction>>;
  verifyNotification(signedPayload: string): Promise<AppleVerifyOutcome<AppleNotification>>;
  /** StoreKit's signed AppTransaction: proves a genuine install of this app and the store environment it runs in. */
  verifyAppTransaction?(signedAppTransaction: string): Promise<AppleVerifyOutcome<AppleAppTransaction>>;
}

type Importer = () => Promise<AppleLibrary>;
const defaultImporter: Importer = () => import('@apple/app-store-server-library');
let cached: Promise<AppleLibrary> | null = null;

/** The library, imported on first use. A failed import is not cached, so a later request retries it. */
export function loadAppleLibrary(importer: Importer = defaultImporter): Promise<AppleLibrary> {
  if (!cached) {
    const attempt = importer();
    cached = attempt;
    attempt.catch(() => {
      if (cached === attempt) cached = null;
    });
  }
  return cached;
}

/** Test hook: forget the cached library. */
export function resetAppleLibraryForTests(): void {
  cached = null;
}

const fromBase64 = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));

const hex = (buf: ArrayBuffer): string =>
  Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

/** A certificate as DER, only if its SHA-256 fingerprint is the pinned one; anything else throws (never downgrades). */
export async function pinnedCertificate(base64: string, sha256Hex: string): Promise<Uint8Array> {
  const der = fromBase64(base64);
  const digest = hex(await crypto.subtle.digest('SHA-256', der));
  if (digest !== sha256Hex) throw new Error('Apple Root CA - G3 does not match its pinned fingerprint');
  return der;
}

/** Apple Root CA - G3 as DER, after checking it against the pinned fingerprint. */
export async function appleRootCertificates(): Promise<Uint8Array[]> {
  return [await pinnedCertificate(APPLE_ROOT_CA_G3_BASE64, APPLE_ROOT_CA_G3_SHA256)];
}

/** Production verifier: trusts Apple Root CA - G3 only. */
export async function createAppleVerifier(cfg: AppleVerifierConfig): Promise<AppleVerifier> {
  return createAppleVerifierWithRoots(await appleRootCertificates(), cfg);
}

/** Verifier with explicit roots. Tests only (see the file comment); production code calls createAppleVerifier. */
export async function createAppleVerifierWithRoots(
  roots: Uint8Array[],
  cfg: AppleVerifierConfig,
  importer?: Importer,
): Promise<AppleVerifier> {
  if (!/^[A-Za-z0-9.-]{3,155}$/.test(cfg.bundleId)) throw new Error('invalid bundle id');
  if (cfg.environment === 'Production' && !(Number.isSafeInteger(cfg.appAppleId) && cfg.appAppleId! > 0))
    throw new Error('Production verification needs the numeric App Apple ID');
  const lib = await loadAppleLibrary(importer);
  const env = cfg.environment === 'Production' ? lib.Environment.PRODUCTION : lib.Environment.SANDBOX;
  const verifier = new lib.SignedDataVerifier(
    roots.map((r) => Buffer.from(r)),
    cfg.onlineChecks,
    env,
    cfg.bundleId,
    cfg.appAppleId,
  );
  const run = async <T>(work: () => Promise<T>): Promise<AppleVerifyOutcome<T>> => {
    try {
      return { ok: true, payload: await work() };
    } catch (e) {
      return classify(lib, e);
    }
  };
  return {
    environment: cfg.environment,
    verifyTransaction: (jws) => run(() => verifier.verifyAndDecodeTransaction(jws)),
    verifyNotification: (jws) => run(() => verifier.verifyAndDecodeNotification(jws)),
    verifyAppTransaction: (jws) => run(() => verifier.verifyAndDecodeAppTransaction(jws)),
  };
}

function classify(lib: AppleLibrary, e: unknown): { ok: false; kind: 'REJECTED' | 'RETRYABLE'; status: string } {
  if (e instanceof lib.VerificationException) {
    const status = lib.VerificationStatus[e.status] ?? String(e.status);
    return {
      ok: false,
      kind: e.status === lib.VerificationStatus.RETRYABLE_VERIFICATION_FAILURE ? 'RETRYABLE' : 'REJECTED',
      status,
    };
  }
  // Not a verdict from the library: never grant, never drop the transaction.
  return { ok: false, kind: 'RETRYABLE', status: 'UNEXPECTED_ERROR' };
}

export type AppleOnlineCategory = 'NETWORK' | 'TIMEOUT' | 'CERTIFICATE_EXPIRED' | 'CHAIN_OR_REVOCATION';

export interface AppleSelfTestReport {
  library: 'loaded';
  rootPinned: true;
  /** Apple's real chain (G3 → WWDR G6 → receipt signing) validated at a fixed date, offline */
  realChain: 'OK' | string;
  /** the same leaf against a root that is not Apple's must fail */
  foreignRoot: 'REJECTED' | string;
  /** online=true only: Apple's OCSP checks for the real chain at the current time */
  ocsp: 'SKIPPED' | 'OK' | string;
  /**
   * online=true and not OK: what kind of failure, so an operator knows what to do. NETWORK and TIMEOUT: Apple's OCSP
   * responder could not be reached (retry later; nothing is wrong with the certificates). CERTIFICATE_EXPIRED: the
   * self-test leaf is past its end date (replace it, see roots.ts). CHAIN_OR_REVOCATION: Apple answered and the chain
   * did not pass (revoked or invalid): investigate before trusting the deployed verifier.
   */
  ocspCategory: AppleOnlineCategory | null;
  /** end of validity of the self-test leaf (the online check uses the current time and stops passing after it) */
  leafValidUntil: string;
  leafExpired: boolean;
}

type ChainCheck = (
  roots: X509Certificate[],
  leaf: X509Certificate,
  intermediate: X509Certificate,
  effectiveDate: Date,
) => Promise<unknown>;

/** Longest the online part of the self-test may take before it reports TIMEOUT (the library's own limit is 30 s). */
export const APPLE_SELFTEST_ONLINE_DEADLINE_MS = 10_000;

class SelfTestTimeout extends Error {}

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SelfTestTimeout()), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

/**
 * Deployed self-test (GET /internal/iap/apple-selftest). Proves inside the real Worker that the library loads, the
 * pinned root is intact, Apple's real certificate chain validates and a foreign root is refused; with online=true it
 * also runs Apple's OCSP checks against the network, within {@link APPLE_SELFTEST_ONLINE_DEADLINE_MS}. It calls the
 * library's chain check directly (the method Apple's own tests use), because a real Apple-signed transaction for this
 * app does not exist before App Store Connect setup. It takes no certificate, root, URL or date from the caller.
 * Expiry is never skipped: the offline check uses a fixed date inside the leaf's validity, the online check uses the
 * current time. CPU time of a call is visible in Workers Logs (observability is on for the main environment).
 */
export async function appleSelfTest(
  opts: { online: boolean; deadlineMs?: number; now?: Date },
  importer?: Importer,
): Promise<AppleSelfTestReport> {
  const lib = await loadAppleLibrary(importer);
  const [rootDer] = await appleRootCertificates();
  const root = new X509Certificate(Buffer.from(rootDer!));
  const intermediate = new X509Certificate(Buffer.from(fromBase64(APPLE_WWDR_G6_BASE64)));
  const leaf = new X509Certificate(Buffer.from(fromBase64(APPLE_RECEIPT_SIGNING_BASE64)));
  const now = opts.now ?? new Date();
  const leafValidUntil = new Date(leaf.validTo);
  const leafExpired = now.getTime() > leafValidUntil.getTime();
  const chainCheck = (online: boolean) => {
    const v = new lib.SignedDataVerifier([Buffer.from(rootDer!)], online, lib.Environment.PRODUCTION, 'selftest', 1);
    return (v as unknown as { verifyCertificateChain: ChainCheck }).verifyCertificateChain.bind(v);
  };
  type Verdict = { text: string; kind: 'OK' | 'REJECTED' | 'RETRYABLE' | 'TIMEOUT' };
  const verdict = async (work: () => Promise<unknown>, expectOk: boolean): Promise<Verdict> => {
    try {
      await work();
      return expectOk ? { text: 'OK', kind: 'OK' } : { text: 'ACCEPTED', kind: 'OK' };
    } catch (e) {
      if (e instanceof SelfTestTimeout) return { text: 'RETRYABLE:TIMEOUT', kind: 'TIMEOUT' };
      const c = classify(lib, e);
      if (expectOk) return { text: `${c.kind}:${c.status}`, kind: c.kind };
      // only a verdict from the library counts as a refusal; any other error means the check did not run
      return e instanceof lib.VerificationException
        ? { text: 'REJECTED', kind: 'REJECTED' }
        : { text: `${c.kind}:${c.status}`, kind: c.kind };
    }
  };
  const fixed = new Date(APPLE_SELFTEST_EFFECTIVE_DATE_MS);
  const realChain = (await verdict(() => chainCheck(false)([root], leaf, intermediate, fixed), true)).text;
  // the WWDR intermediate posing as the only trusted root: the chain must not validate
  const foreignRoot = (await verdict(() => chainCheck(false)([intermediate], leaf, intermediate, fixed), false)).text;
  let ocsp = 'SKIPPED';
  let ocspCategory: AppleOnlineCategory | null = null;
  if (opts.online) {
    const deadline = opts.deadlineMs ?? APPLE_SELFTEST_ONLINE_DEADLINE_MS;
    const v = await verdict(
      () => withDeadline(Promise.resolve(chainCheck(true)([root], leaf, intermediate, now)), deadline),
      true,
    );
    ocsp = v.text;
    if (v.kind !== 'OK')
      ocspCategory = leafExpired
        ? 'CERTIFICATE_EXPIRED'
        : v.kind === 'TIMEOUT'
          ? 'TIMEOUT'
          : v.kind === 'RETRYABLE'
            ? 'NETWORK'
            : 'CHAIN_OR_REVOCATION';
  }
  return {
    library: 'loaded',
    rootPinned: true,
    realChain,
    foreignRoot,
    ocsp,
    ocspCategory,
    leafValidUntil: leafValidUntil.toISOString(),
    leafExpired,
  };
}

/**
 * The store environment a signed Apple payload claims, read WITHOUT verification. Use it only to pick which verifier
 * (Production or Sandbox) to run; that verifier then checks the signature and refuses a payload from any other
 * environment, so a forged claim can only select a verifier that rejects it. Returns null for anything that is not a
 * JWS with a readable payload.
 */
export function claimedEnvironment(jws: string): AppleEnvironment | null {
  const parts = jws.split('.');
  if (parts.length !== 3 || parts[1]!.length > 32_768) return null;
  try {
    const b64 = parts[1]!.replace(/-/g, '+').replace(/_/g, '/');
    const json = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))) as {
      environment?: unknown;
      data?: { environment?: unknown };
      receiptType?: unknown;
    };
    const env = json.environment ?? json.data?.environment ?? json.receiptType;
    return env === 'Sandbox' || env === 'Production' ? env : null;
  } catch {
    return null;
  }
}
