import type { MailBinding } from './services/account-mail';
import type { LevelPlayApp } from './services/levelplay';
import type { CategoryBankSource } from './services/category-banks';
import type { OperatingMode } from './services/owner-mode';
import type { Sql } from '@ka/db';
import type { Rng } from '@ka/game-engine';
import type { AuthVerifier } from './lib/auth';
import type { EdgeLimits } from './lib/edge-limit';
import type { HumanCheck } from './services/turnstile';
import type { AppStoreServerApi } from './services/apple/server-api';
import type { PlayApi } from './services/google/play-api';
import type { PushVerifier } from './services/google/push-auth';
import type { PushSender } from './services/expo-push';
import type { AppleSignInClient } from './services/apple/sign-in';
import type { AppleVerifier } from './services/apple/verifier';
import type { MediaSigner } from './services/content';

export type RealtimeAccountRevocation = {
  userId: string;
  lockId: string;
  kind: 'ROOM' | 'QUEUE';
  ref: string;
};

export type RealtimeProbe = 'ok' | 'unreachable' | 'service_secret' | 'ticket_secret' | 'callback';

export interface RealtimeClient {
  /** Create/prime a room Durable Object with immutable settings. */
  createRoom(input: {
    roomId: string;
    code: string;
    hostUserId: string;
    settings: unknown;
    configHash: string;
    releaseId: string;
  }): Promise<void>;
  /** Ask the room or match Durable Object whether this user may reconnect (already a player, or expected ranked). */
  memberStatus(input: {
    roomId: string;
    userId: string;
  }): Promise<{ member: boolean; answerMode: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY' | null }>;
  /** The host's new settings for an open lobby; `refused` names the room's reason (not the host, too many players). */
  changeRoomSettings(input: {
    roomId: string;
    userId: string;
    settings: unknown;
  }): Promise<{ previous: unknown } | { refused: { code: string; message: string } }>;
  leaveRoom(input: { roomId: string; userId: string; lockId: string }): Promise<{ phase: string | null }>;
  revokeAccount?(notice: RealtimeAccountRevocation): Promise<unknown>;
  /** Signed round trip API -> realtime -> API, for GET /health/realtime. Returns a fixed word, never a detail. */
  probe?(ticketSecret: string): Promise<RealtimeProbe>;
}

/** Media objects (R2 in production, a folder in local dev, in-memory in tests). Only `/internal/media` writes. */
export interface MediaStore {
  get(key: string): Promise<{ body: ReadableStream | ArrayBuffer | Uint8Array; contentType: string } | null>;
  /** `cacheControl` is set as the object's Cache-Control metadata (public cosmetic bucket, ADR 0029) */
  putIfAbsent?(key: string, bytes: Uint8Array, contentType: string, cacheControl?: string): Promise<boolean>;
  put?(key: string, bytes: Uint8Array, contentType: string, cacheControl?: string): Promise<void>;
  /** object exists (release validation checks every cosmetic file before publish) */
  head?(key: string): Promise<boolean>;
  /**
   * Which of `keys` exist, in a few list calls instead of one HEAD per key. A release can reference thousands of
   * cosmetic files, and one Worker invocation may only make a bounded number of R2 calls.
   */
  existing?(keys: readonly string[]): Promise<Set<string>>;
  /** only the cosmetic revoke path (services/cosmetic-revoke.ts) deletes objects */
  delete?(key: string): Promise<void>;
}

export interface Secrets {
  publishSigning: string;
  serviceSigning: string;
  ticket: string;
}

/**
 * Dedicated, versioned HMAC keys for redemption code digests (REDEMPTION_HMAC_KEYS). Never a signing or payment
 * secret. New codes use `active`; lookups try every listed version so a rotation keeps old codes working.
 */
export interface RedemptionKeys {
  active: number;
  keys: Record<number, string>;
}

export interface Deps {
  sql: Sql;
  now: () => number;
  rng: Rng;
  auth: AuthVerifier;
  secrets: Secrets;
  environment: 'development' | 'test' | 'staging' | 'production';
  /** OPERATING_MODE: who may carry out back-office actions that need approvals (services/owner-mode.ts) */
  operatingMode: OperatingMode;
  poolGate: 'enforce' | 'warn';
  reuseContentBanks?: boolean;
  realtime: RealtimeClient;
  realtimePublicUrl: string;
  inviteBaseUrl: string;
  /** IAP environment accepted by this deployment */
  levelplay?: LevelPlayApp[];
  admobUnits?: Record<string, string[]>;
  storeEnvironment: 'SANDBOX' | 'PRODUCTION';
  /** signs short-lived media URLs; null disables image prompts (MEDIA_UNAVAILABLE) */
  media: MediaSigner | null;
  mediaStore: MediaStore | null;
  /** public cosmetic art bucket (COSMETIC_BUCKET, ADR 0029); null: cosmetic uploads answer MEDIA_UNAVAILABLE */
  cosmeticStore?: MediaStore | null;
  /** CF_CACHE_PURGE_TOKEN + zone: purge-by-URL on the cosmetic CDN host after a revoke; absent: URLs are listed */
  cdnPurge?: { zoneId: string; token: string } | null;
  categoryBanks?: CategoryBankSource;
  /** flood limits in front of the database (ADR 0052); absent in local development and tests */
  edge?: EdgeLimits | null;
  /** the one website that may call /v1/web/* (WEB_ORIGIN); absent: no browser page may */
  webOrigin?: string | null;
  /** TURNSTILE_SECRET; absent: the website cannot redeem */
  humanCheck?: HumanCheck | null;
  /** absent: custom redemption answers FEATURE_UNAVAILABLE whatever the flag says */
  redemptionKeys?: RedemptionKeys | null;
  /**
   * Apple signed-data verifier for the deployed store environment (ADR 0031, 0032). Built from APPLE_BUNDLE_ID (and
   * APPLE_APP_APPLE_ID for Production); absent: the native routes and the Apple notification webhook answer
   * FEATURE_UNAVAILABLE.
   */
  appleVerifier?: AppleVerifier | null;
  /** Sandbox verifier where the API takes PRODUCTION events: TestFlight purchases by Sandbox testers (IAP-03) */
  appleSandboxVerifier?: AppleVerifier | null;
  /**
   * App Store Server API clients by store environment (IAP-04, IAP-06), built from the APPLE_IAP_* secrets; a missing
   * client turns off reconciliation and the CMS test notification for that environment.
   */
  appleServerApi?: (environment: 'Production' | 'Sandbox') => Promise<AppStoreServerApi | null>;
  /** Google Play Developer API (ADR 0040), built from ANDROID_PACKAGE_NAME and GOOGLE_PLAY_SERVICE_ACCOUNT */
  playApi?: PlayApi | null;
  /** authenticates Google Play's Pub/Sub notifications; absent: /webhooks/google answers FEATURE_UNAVAILABLE */
  playPush?: PushVerifier | null;
  /**
   * Sign in with Apple token exchange and revocation (ADR 0035), built from APPLE_BUNDLE_ID, APPLE_TEAM_ID and the
   * APPLE_SIGNIN_* secrets; absent: the authorization-code route answers FEATURE_UNAVAILABLE and deletion skips the
   * Apple revocation step.
   */
  appleSignIn?: AppleSignInClient | null;
  /** mail to a player about the account (ADR 0050); null = no mail goes out */
  mail?: MailBinding | null;
  /** Expo push service (ADR 0049); absent (local development, most tests): nothing is ever sent */
  push?: PushSender | null;
  log: (level: 'info' | 'warn' | 'error', msg: string, fields?: Record<string, unknown>) => void;
}
