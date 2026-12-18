/**
 * Checks for migrations the API may run before or after (code is deployed before its migration, docs/
 * DB_MINIMIZATION_MIGRATION_PLAN.md). Each is one catalog lookup.
 */
import type { AnySql } from '@ka/db';

/**
 * Migration 0031 applied (P0 database minimization V2): ratings carry their summary (peak, streaks), match rows carry
 * their rating change, profiles carry first_finished_run_at, and history rows may be deleted after retention.
 */
let minimizationV2Seen = false;
export async function minimizationV2Available(sql: AnySql): Promise<boolean> {
  // forward-only migrations: once applied it stays applied for the life of this isolate
  if (minimizationV2Seen) return true;
  const [row] = await sql<{ ok: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'game.match_players'::regclass
                     AND attname = 'rating_delta' AND NOT attisdropped) AS ok`;
  minimizationV2Seen = !!row?.ok;
  return minimizationV2Seen;
}

/** Migration 0032 applied: result rows past retention are deleted only through the cleanup functions (DBL-10). */
export async function cleanupRoleAvailable(sql: AnySql): Promise<boolean> {
  const [row] = await sql<{ ok: boolean }[]>`
    SELECT to_regprocedure('cleanup.purge_solo_runs(uuid[])') IS NOT NULL
       AND to_regprocedure('cleanup.purge_matches(uuid[])') IS NOT NULL AS ok`;
  return !!row?.ok;
}

/** Migration 0038 applied: the Retention V3 cleanup functions exist (they run only while flags.retentionV3 is on). */
export async function retentionV3Available(sql: AnySql): Promise<boolean> {
  const [row] = await sql<{ ok: boolean }[]>`
    SELECT to_regprocedure('cleanup.purge_solo_runs_v3(uuid[])') IS NOT NULL
       AND to_regprocedure('cleanup.purge_matches_v3(uuid[])') IS NOT NULL AS ok`;
  return !!row?.ok;
}

/**
 * Migration 0033 applied (2026Q4 economy rework): rewarded-ad sessions, club passes, store bundle grants and the
 * weekly supply. Without it those features answer FEATURE_UNAVAILABLE and nothing else changes.
 */
let liveOpsSeen = false;
export async function liveOpsAvailable(sql: AnySql): Promise<boolean> {
  // migrations are forward-only, so once seen it stays applied for the life of this isolate
  if (liveOpsSeen) return true;
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('economy.ad_sessions') IS NOT NULL AS ok`;
  liveOpsSeen = !!row?.ok;
  return liveOpsSeen;
}

/** Migration 0035 applied: deleted players' supply progress goes through a cleanup function. */
export async function deletedSupplyCleanupAvailable(sql: AnySql): Promise<boolean> {
  const [row] = await sql<{ ok: boolean }[]>`
    SELECT to_regprocedure('cleanup.forget_deleted_supply(uuid[])') IS NOT NULL AS ok`;
  return !!row?.ok;
}

/**
 * The old ticket table ops.support_requests (support moved to e-mail, P0-06) is still there. A prepared migration
 * (supabase/prepared/0036_retire_rating_history_and_support_requests.sql) drops it once the Owner has handled the open
 * tickets; until then the cleanup rules keep honouring open tickets. Once gone it stays gone for this isolate.
 */
let supportRequestsGone = false;
export async function supportRequestsPresent(sql: AnySql): Promise<boolean> {
  if (supportRequestsGone) return false;
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('ops.support_requests') IS NOT NULL AS ok`;
  supportRequestsGone = !row?.ok;
  return !supportRequestsGone;
}
/** The last answer of supportRequestsPresent, for SQL builders that cannot wait; true until a check saw it gone. */
export function supportRequestsKnownPresent(): boolean {
  return !supportRequestsGone;
}

/** Tests that drop and recreate the schema reset the cached answer. */
export function resetSchemaCapsCache(): void {
  liveOpsSeen = false;
  minimizationV2Seen = false;
  supportRequestsGone = false;
  v7Seen = false;
  v8Seen = false;
  economyDailySeen = false;
  announcementTargetingSeen = false;
  mailTargetingSeen = false;
  activitySeen = false;
  cosmeticAssetsSeen = false;
  iapLedgerSeen = false;
  iapOperationsSeen = false;
  socialSeen = false;
  operationsReadySeen = false;
}

/**
 * Migration 0059 applied: friend codes, friends, presence, room invitations and the referral campaign (ADR 0033).
 * Without it every social route answers FEATURE_UNAVAILABLE and nothing else changes.
 */
let socialSeen = false;
export async function socialAvailable(sql: AnySql): Promise<boolean> {
  if (socialSeen) return true;
  const [row] = await sql<{ ok: boolean }[]>`
    SELECT to_regclass('game.friend_codes') IS NOT NULL AND to_regclass('game.referral_rewards') IS NOT NULL AS ok`;
  socialSeen = !!row?.ok;
  return socialSeen;
}

/** Deploy-code-first compatibility for the optional version-scoped announcement receipts. */
export async function announcementReadsAvailable(sql: AnySql): Promise<boolean> {
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('game.announcement_reads') IS NOT NULL AS ok`;
  return !!row?.ok;
}

/**
 * Migration 0049 applied (announcements V2): notices carry category, priority, pinning, urgency, audience, platform
 * and app-version targeting, a picture and a safe in-app action, and content.announcement_withdrawals exists.
 * Without it the API serves V1 notices and refuses to publish a release that uses any V2 field.
 */
let announcementTargetingSeen = false;
export async function announcementTargetingAvailable(sql: AnySql): Promise<boolean> {
  if (announcementTargetingSeen) return true; // forward-only
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('content.announcement_withdrawals') IS NOT NULL AS ok`;
  announcementTargetingSeen = !!row?.ok;
  return announcementTargetingSeen;
}

/**
 * Migration 0050 applied (reward mailbox V2): COHORT audience, campaign budgets and the claim-history index. Without it
 * a draft that uses either is refused with FEATURE_UNAVAILABLE and every V1 mail keeps working.
 */
let mailTargetingSeen = false;
export async function mailTargetingAvailable(sql: AnySql): Promise<boolean> {
  // forward-only migrations: once applied it stays applied for the life of this isolate
  if (mailTargetingSeen) return true;
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('game.mail_campaign_spend') IS NOT NULL AS ok`;
  mailTargetingSeen = !!row?.ok;
  return mailTargetingSeen;
}

/**
 * Migration 0051 (analytics.player_activity_days, analytics.activity_daily): daily and monthly active players. Until
 * it is applied the activity job does nothing and the internal route answers FEATURE_UNAVAILABLE.
 */
let activitySeen = false;
export async function activityAvailable(sql: AnySql): Promise<boolean> {
  if (activitySeen) return true;
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('analytics.activity_daily') IS NOT NULL AS ok`;
  activitySeen = !!row?.ok;
  return activitySeen;
}

/**
 * Migration 0052 applied (V7 live-ops): candidate evidence counters, paid nickname changes, appearance presets and
 * item attachments for mail and redemption rewards. Without it those features answer FEATURE_UNAVAILABLE (or keep their
 * V6 behaviour) and nothing else changes.
 */
let v7Seen = false;
export async function v7LiveOpsAvailable(sql: AnySql): Promise<boolean> {
  if (v7Seen) return true; // forward-only
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('game.nickname_changes') IS NOT NULL AS ok`;
  v7Seen = !!row?.ok;
  return v7Seen;
}
/** Candidate evidence columns are part of migration 0052. */
export const csEvidenceAvailable = v7LiveOpsAvailable;

/**
 * Migration 0053 applied (V8 operations): gems on reward mail and redemption campaigns, and the stored operating mode.
 * Before it, gems cannot be attached and the operating mode comes from the deploy variable only.
 */
let v8Seen = false;
export async function v8OperationsAvailable(sql: AnySql): Promise<boolean> {
  if (v8Seen) return true; // forward-only
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('ops.operating_mode') IS NOT NULL AS ok`;
  v8Seen = !!row?.ok;
  return v8Seen;
}

/**
 * Migration 0054 applied (V8 dashboards): the per-day economy fold. Before it, the dashboard route answers without the
 * economy part and the fold job does nothing.
 */
let economyDailySeen = false;
export async function economyDailyAvailable(sql: AnySql): Promise<boolean> {
  if (economyDailySeen) return true; // forward-only
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('analytics.economy_daily') IS NOT NULL AS ok`;
  economyDailySeen = !!row?.ok;
  return economyDailySeen;
}

/**
 * Migration 0056 applied (ADR 0029): content.cosmetic_asset_versions, content.cosmetic_revocations and
 * content.release_shop_items.asset_version_id. Without it a release publishes without art, payloads carry none, and a
 * release that carries cosmetic asset versions is refused with FEATURE_UNAVAILABLE.
 */
let cosmeticAssetsSeen = false;
export async function cosmeticAssetsAvailable(sql: AnySql): Promise<boolean> {
  if (cosmeticAssetsSeen) return true; // forward-only
  const [row] = await sql<{ ok: boolean }[]>`
    SELECT to_regclass('content.cosmetic_revocations') IS NOT NULL
       AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'content.release_shop_items'::regclass
                     AND attname = 'asset_version_id' AND NOT attisdropped) AS ok`;
  cosmeticAssetsSeen = !!row?.ok;
  return cosmeticAssetsSeen;
}

/**
 * Migration 0057 applied (ADR 0031): economy.iap_purchase_intents, economy.iap_transactions and
 * economy.iap_transaction_events. Without it the native purchase path answers FEATURE_UNAVAILABLE; RevenueCat
 * settlement never reads these tables and is unaffected.
 */
let iapLedgerSeen = false;
export async function iapLedgerAvailable(sql: AnySql): Promise<boolean> {
  if (iapLedgerSeen) return true; // forward-only
  const [row] = await sql<{ ok: boolean }[]>`
    SELECT to_regclass('economy.iap_transaction_events') IS NOT NULL AS ok`;
  iapLedgerSeen = !!row?.ok;
  return iapLedgerSeen;
}

/**
 * Migration 0058 applied (IAP-03, IAP-04, IAP-06): the Sandbox tester list, the App Store notification inbox and the
 * reconciliation columns of economy.iap_transactions. Without it the notification webhook answers FEATURE_UNAVAILABLE,
 * Sandbox purchases are never accepted under PRODUCTION, and reconciliation does nothing.
 */
let iapOperationsSeen = false;
export async function iapOperationsAvailable(sql: AnySql): Promise<boolean> {
  if (iapOperationsSeen) return true; // forward-only
  const [row] = await sql<{ ok: boolean }[]>`
    SELECT to_regclass('economy.iap_store_notifications') IS NOT NULL AS ok`;
  iapOperationsSeen = !!row?.ok;
  return iapOperationsSeen;
}

/**
 * Migration 0060 applied (operations-ready): release catalogs for achievements and missions, achievement reward
 * claims, mission boards and lifetime counters, unlock-only shop items and announcement banners. Without it the API
 * keeps the built-in achievements without rewards, answers FEATURE_UNAVAILABLE for missions and claims, and publishes
 * neither catalogs nor the new item and announcement columns.
 */
let operationsReadySeen = false;
export async function operationsReadyAvailable(sql: AnySql): Promise<boolean> {
  if (operationsReadySeen) return true;
  const [row] = await sql<{ ok: boolean }[]>`
    SELECT to_regclass('content.release_catalogs') IS NOT NULL
       AND to_regclass('game.mission_boards') IS NOT NULL
       AND to_regclass('game.achievement_claims') IS NOT NULL
       AND to_regclass('game.player_counters') IS NOT NULL AS ok`;
  operationsReadySeen = !!row?.ok;
  return operationsReadySeen;
}

/** Migration 0061 applied: Sign in with Apple refresh tokens can be kept for revocation on account deletion. */
let appleSignInTokensSeen = false;
export async function appleSignInTokensAvailable(sql: AnySql): Promise<boolean> {
  if (appleSignInTokensSeen) return true;
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('ops.apple_signin_tokens') IS NOT NULL AS ok`;
  appleSignInTokensSeen = !!row?.ok;
  return appleSignInTokensSeen;
}
