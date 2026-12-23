/**
 * App Store adapter of the purchase ledger (ADR 0031, ADR 0032): verifies Apple's signed transactions with Apple's
 * official verifier (./apple/verifier.ts) and hands them to ./iap-ledger.ts. The verifier for a payload is chosen by the
 * environment it claims, and that verifier then refuses any other environment.
 */
import type { Sql } from '@ka/db';
import { ApiError, sha256, type GameConfig } from '@ka/shared';
import { claimedEnvironment, type AppleTransaction, type AppleVerifier } from './apple/verifier';
import {
  isSandboxTester,
  settleStoreTransaction,
  type EvidenceSource,
  type StoreTransactionResult,
  type VerifiedStoreTransaction,
} from './iap-ledger';
import type { StoreEnvironment } from './store-settlement';

/** The verifiers the deployed API holds: one for its own store environment, and Sandbox where that differs. */
export interface AppleVerifiers {
  primary: AppleVerifier | null;
  sandbox?: AppleVerifier | null;
}

/** Store environments accepted by an API that takes `storeEnvironment` events (Sandbox also under PRODUCTION). */
export function acceptedEnvironments(
  storeEnvironment: StoreEnvironment,
  verifiers: AppleVerifiers,
): StoreEnvironment[] {
  return storeEnvironment === 'PRODUCTION' && verifiers.sandbox ? ['PRODUCTION', 'SANDBOX'] : [storeEnvironment];
}

/**
 * The verifier for a signed payload: the Sandbox one only when the payload claims Sandbox and the API takes PRODUCTION
 * events. The claim is read unverified and only routes; the chosen verifier refuses any other environment.
 */
export function verifierFor(verifiers: AppleVerifiers, signed: string): AppleVerifier | null {
  if (verifiers.sandbox && verifiers.primary?.environment === 'Production' && claimedEnvironment(signed) === 'Sandbox')
    return verifiers.sandbox;
  return verifiers.primary;
}

export function environmentOf(value: unknown): StoreEnvironment | null {
  if (value === 'Sandbox') return 'SANDBOX';
  if (value === 'Production') return 'PRODUCTION';
  return null;
}

/**
 * Verify an Apple signed transaction with the official verifier. Call outside a database transaction (verification may
 * reach Apple's OCSP responders). Throws SIGNATURE_INVALID when the data is not genuine or not ours (never recorded),
 * TEMPORARY_UNAVAILABLE when verification could not finish (the app keeps the transaction unfinished and retries), and
 * VALIDATION_FAILED for a genuine transaction from another store environment or without usable ids.
 */
export async function verifyAppleTransaction(
  verifier: AppleVerifier,
  signedTransaction: string,
  accepted: StoreEnvironment | StoreEnvironment[],
): Promise<VerifiedStoreTransaction> {
  const verified = await verifier.verifyTransaction(signedTransaction);
  if (!verified.ok) {
    if (verified.kind === 'RETRYABLE')
      throw new ApiError('TEMPORARY_UNAVAILABLE', 'purchase verification could not finish; try again');
    throw new ApiError('SIGNATURE_INVALID', 'the store transaction could not be verified');
  }
  const t: AppleTransaction = verified.payload;
  const txId = t.transactionId;
  const productId = t.productId;
  if (!txId || !productId || txId.length > 128 || productId.length > 128)
    throw new ApiError('VALIDATION_FAILED', 'the store transaction has no usable transaction or product id');
  const environment = environmentOf(t.environment);
  if (!environment || !(Array.isArray(accepted) ? accepted : [accepted]).includes(environment))
    throw new ApiError('VALIDATION_FAILED', `store environment ${String(t.environment)} is not accepted here`);
  return {
    ref: { platform: 'app_store', txId, environment },
    productId,
    appAccountToken: typeof t.appAccountToken === 'string' ? t.appAccountToken.toLowerCase() : null,
    originalTransactionId:
      t.originalTransactionId && t.originalTransactionId.length <= 128 ? t.originalTransactionId : null,
    purchasedAt: typeof t.purchaseDate === 'number' ? new Date(t.purchaseDate) : null,
    revokedAt: typeof t.revocationDate === 'number' ? new Date(t.revocationDate) : null,
    familyShared: t.inAppOwnershipType === 'FAMILY_SHARED',
    evidence: await sha256(signedTransaction),
  };
}

/** Verify, then settle in a transaction of its own. */
export async function recordAppleTransaction(
  sql: Sql,
  verifiers: AppleVerifier | AppleVerifiers,
  input: {
    signedTransaction: string;
    source: EvidenceSource;
    callerUserId: string | null;
    storeEnvironment: StoreEnvironment;
    now: number;
    config?: GameConfig;
  },
): Promise<StoreTransactionResult> {
  const set: AppleVerifiers = 'primary' in verifiers ? verifiers : { primary: verifiers };
  const verifier = verifierFor(set, input.signedTransaction);
  if (!verifier) throw new ApiError('FEATURE_UNAVAILABLE', 'App Store verification is not configured');
  const accepted = acceptedEnvironments(input.storeEnvironment, set);
  const v = await verifyAppleTransaction(verifier, input.signedTransaction, accepted);
  return sql.begin((tx) => settleStoreTransaction(tx, v, input));
}

export interface AppTransactionCheck {
  /** the store environment StoreKit reports for this install */
  environment: StoreEnvironment | 'XCODE';
  appVersion: string | null;
  originalAppVersion: string | null;
  /** whether the signed-in account may settle Sandbox purchases against a PRODUCTION API */
  sandboxTester: boolean;
}

/**
 * IAP-03: verify StoreKit's signed AppTransaction with the official verifier and say which store environment this
 * install runs in. Records nothing. A rejected payload is SIGNATURE_INVALID; a failed check TEMPORARY_UNAVAILABLE.
 */
export async function checkAppTransaction(
  sql: Sql,
  verifier: AppleVerifier,
  signedAppTransaction: string,
  userId: string,
): Promise<AppTransactionCheck> {
  if (!verifier.verifyAppTransaction) throw new ApiError('FEATURE_UNAVAILABLE', 'AppTransaction check unavailable');
  const out = await verifier.verifyAppTransaction(signedAppTransaction);
  if (!out.ok) {
    if (out.kind === 'RETRYABLE') throw new ApiError('TEMPORARY_UNAVAILABLE', 'AppTransaction check could not finish');
    throw new ApiError('SIGNATURE_INVALID', 'the AppTransaction could not be verified');
  }
  const t = out.payload;
  const env = t.receiptType === 'Sandbox' ? 'SANDBOX' : t.receiptType === 'Production' ? 'PRODUCTION' : 'XCODE';
  const short = (v: unknown) => (typeof v === 'string' && v.length <= 64 ? v : null);
  return {
    environment: env,
    appVersion: short(t.applicationVersion),
    originalAppVersion: short(t.originalApplicationVersion),
    sandboxTester: await isSandboxTester(sql, userId),
  };
}
