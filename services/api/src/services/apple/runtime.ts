/**
 * Builds the Apple verifiers and App Store Server API clients from Worker bindings (ADR 0032). Nothing is created at
 * module scope or at request start: the official library is imported lazily on first use (ADR 0030 §2) and a failed
 * attempt is retried by the next call. Missing settings turn the dependent feature off; they never stop the Worker.
 */
import { createAppStoreServerApi, type AppStoreServerApi } from './server-api';
import {
  createAppleVerifier,
  type AppleAppTransaction,
  type AppleEnvironment,
  type AppleNotification,
  type AppleTransaction,
  type AppleVerifier,
  type AppleVerifyOutcome,
} from './verifier';

export interface AppleBindings {
  APPLE_BUNDLE_ID?: string;
  APPLE_APP_APPLE_ID?: string;
  APPLE_IAP_KEY_ID?: string;
  APPLE_IAP_ISSUER_ID?: string;
  APPLE_IAP_PRIVATE_KEY?: string;
}

/** A verifier that is created on first use; a failed creation is not cached and reports RETRYABLE (never a grant). */
export function lazyAppleVerifier(environment: AppleEnvironment, create: () => Promise<AppleVerifier>): AppleVerifier {
  let pending: Promise<AppleVerifier> | null = null;
  const get = () => {
    if (!pending) {
      const attempt = create();
      pending = attempt;
      attempt.catch(() => {
        if (pending === attempt) pending = null;
      });
    }
    return pending;
  };
  const via = async <T>(use: (v: AppleVerifier) => Promise<AppleVerifyOutcome<T>>): Promise<AppleVerifyOutcome<T>> => {
    let v: AppleVerifier;
    try {
      v = await get();
    } catch {
      return { ok: false, kind: 'RETRYABLE', status: 'VERIFIER_UNAVAILABLE' };
    }
    return use(v);
  };
  return {
    environment,
    verifyTransaction: (jws) => via<AppleTransaction>((v) => v.verifyTransaction(jws)),
    verifyNotification: (jws) => via<AppleNotification>((v) => v.verifyNotification(jws)),
    verifyAppTransaction: (jws) =>
      via<AppleAppTransaction>((v) =>
        v.verifyAppTransaction
          ? v.verifyAppTransaction(jws)
          : Promise.resolve({ ok: false, kind: 'RETRYABLE', status: 'UNSUPPORTED' }),
      ),
  };
}

export interface AppleRuntime {
  verifier: AppleVerifier | null;
  sandboxVerifier: AppleVerifier | null;
  serverApi: (environment: AppleEnvironment) => Promise<AppStoreServerApi | null>;
}

/**
 * Verifiers: one for the deployed store environment, plus Sandbox where that is PRODUCTION (Sandbox testers, IAP-03).
 * Production verification needs the numeric App Apple ID; without it there is no Production verifier.
 * Server API clients need the key id, issuer id and .p8 key; one is built per environment on first use.
 */
export function appleRuntime(
  env: AppleBindings,
  storeEnvironment: 'PRODUCTION' | 'SANDBOX',
  onlineChecks: boolean,
  fetcher: typeof fetch = (...a) => fetch(...a),
): AppleRuntime {
  const bundleId = env.APPLE_BUNDLE_ID?.trim();
  const appAppleId = env.APPLE_APP_APPLE_ID ? Number(env.APPLE_APP_APPLE_ID) : undefined;
  const make = (environment: AppleEnvironment) =>
    lazyAppleVerifier(environment, () =>
      createAppleVerifier({ bundleId: bundleId!, appAppleId, environment, onlineChecks }),
    );
  let verifier: AppleVerifier | null = null;
  let sandboxVerifier: AppleVerifier | null = null;
  if (bundleId) {
    if (storeEnvironment === 'PRODUCTION') {
      if (Number.isSafeInteger(appAppleId) && appAppleId! > 0) verifier = make('Production');
      sandboxVerifier = make('Sandbox');
    } else verifier = make('Sandbox');
  }
  const apis = new Map<AppleEnvironment, Promise<AppStoreServerApi>>();
  const configured = !!(bundleId && env.APPLE_IAP_KEY_ID && env.APPLE_IAP_ISSUER_ID && env.APPLE_IAP_PRIVATE_KEY);
  return {
    verifier,
    sandboxVerifier,
    async serverApi(environment) {
      if (!configured) return null;
      if (environment === 'Production' && storeEnvironment !== 'PRODUCTION') return null;
      let p = apis.get(environment);
      if (!p) {
        p = createAppStoreServerApi(
          {
            keyId: env.APPLE_IAP_KEY_ID!.trim(),
            issuerId: env.APPLE_IAP_ISSUER_ID!.trim(),
            privateKeyPem: env.APPLE_IAP_PRIVATE_KEY!,
            bundleId: bundleId!,
            environment,
          },
          fetcher,
        );
        apis.set(environment, p);
        p.catch(() => apis.delete(environment));
      }
      try {
        return await p;
      } catch {
        return null;
      }
    },
  };
}
