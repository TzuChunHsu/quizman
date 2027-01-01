import { duelPickOptions, duelTopicOptions } from '../services/duel-topics';
import { settleSurvivalGame, SurvivalHistoryResultZ } from '../services/survival-history';
/**
 * Service-to-service routes (plan §06, §09 internal). Every call carries an HMAC signature over
 * timestamp + method + path(+query) + sha256(body) with a 5-minute replay window.
 *  - CMS (Directus hook / ops tools) signs with PUBLISH_SIGNING_SECRET: releases, admin actions, ops projection.
 *  - Realtime DOs and jobs sign with SERVICE_SIGNING_SECRET: match plans, settlements, reservations, room status.
 * The CMS never receives game DB credentials; this is its only write path.
 */
import { iapOverview } from '../services/iap-overview';
import { Hono, type Context } from 'hono';
import type { AnySql } from '@ka/db';
import {
  AdminActionReqZ,
  AdminApproveReqZ,
  OwnerDecisionReqZ,
  OperatingModeSetReqZ,
  ApiError,
  ConfigValidationError,
  MailDraftZ,
  RedeemCodeBatchReqZ,
  RedeemDraftZ,
  ReferralDraftZ,
  resolveConfig,
  SettlementReqZ,
  uuid,
  verifySignedRequest,
  normalizeFriendCode,
  PushRuleZ,
  PushSettingsZ,
} from '@ka/shared';
import { randomCode } from '@ka/game-engine';
import { deletePushRule, pushReport, savePushRule, savePushSettings, testPush } from '../services/push';
import { decidePlayerReport, playerReportDetails } from '../services/player-reports';
import { decideReport, reportDetails } from '../services/question-reports';
import { checkDraftCsv } from '@ka/question-bank';
import { z } from 'zod';
import { appleSelfTest } from '../services/apple/verifier';

/** Online Apple self-tests (they call Apple's OCSP responders) allowed per window, across all CMS callers. */
export const APPLE_SELFTEST_ONLINE_LIMIT = 6;
export const APPLE_SELFTEST_ONLINE_WINDOW_MS = 10 * 60_000;
import type { AppEnv } from '../app';
import { body, ok, query } from '../lib/http';
import { rateLimit } from '../lib/ratelimit';
import { lockRows, MATCH_LOCK_TTL_MS, transitionLock, validateTicketLock } from '../services/activity-lock';
import { approveAction, ownerDecision, requestAction } from '../services/admin';
import {
  bankPolicy,
  currentCategoryBank,
  pinCategoryBank,
  PublishBanksZ,
  publishCategoryBanks,
  resolvePublishedCategoryBank,
  retireCategoryBanks,
} from '../services/category-banks';
import {
  exportReviewedCandidatesPg,
  ingestCandidateBatchPg,
  listCandidatesForReviewPg,
  reviewCandidatePg,
} from '../services/cs-candidates';

import { activitySeries } from '../services/activity';
import { rivalLooks } from '../services/rival-looks';
import { loadActiveConfig } from '../services/config-provider';
import {
  AnalyticsDayZ,
  checkFilter,
  MAX_REPORT_DAYS,
  questionMetrics,
  reconcile,
  startBackfill,
  toCsv,
  topicMetrics,
  topicTrend,
  windowsFor,
  type AnalyticsFilter,
} from '../services/analytics';
import { campaignStats, upsertDraft } from '../services/mail';
import * as redemption from '../services/redemption';
import * as referral from '../services/referral';
import { publicTopics } from '../services/topics';
import { storeMedia } from '../services/media';
import { releaseConfig } from '../services/content';
import { createMatchPlan, matchRankedLocks, rankedState } from '../services/matches';
import { effectiveMode, modeState, setMode } from '../services/operating-mode';
import { dashboardFigures } from '../services/dashboards';
import { cosmeticUsage } from '../services/cosmetic-usage';
import { forgetRevoked } from '../services/cosmetic-art';
import { auditStorage, syncRevokedStorage } from '../services/cosmetic-revoke';
import type { Deps } from '../deps';
import { poolHealth } from '../services/plans';
import { ackProjection, requestResync, RESYNC_ENTITIES } from '../services/projection';
import { dropParts, partQuestions, storeQuestionPart } from '../services/release-parts';
import { achievementConflicts, activate, PreviewManifestZ, publish, validateManifest } from '../services/releases';
import { cosmeticManifestProblems, cosmeticStoreReview } from '../services/cosmetic-release';
import { releaseRoomEntry, reserveRoomEntry } from '../services/room-entry';
import { settleMatch } from '../services/settlement';

const CMS_PREFIXES = [
  '/internal/releases',
  '/internal/admin',
  '/internal/ops',
  '/internal/mail',
  '/internal/redeem',
  '/internal/referral',
  '/internal/push',
  '/internal/media',
  '/internal/analytics',
  '/internal/question-drafts',
  '/internal/config-check',
  '/internal/config-live',
  '/internal/iap',
];
const AnswerModeZ = z.enum(['MULTIPLE_CHOICE', 'TEXT_ENTRY']);
const SessionIdZ = z.string().min(1).max(128);
const RefIdZ = z.union([uuid, z.enum(['ranked:MULTIPLE_CHOICE', 'ranked:TEXT_ENTRY'])]);
const PlayerLockZ = z.strictObject({ userId: uuid, lockId: uuid, sessionId: SessionIdZ });
const LockChangeZ = z.strictObject({
  userId: uuid,
  lockId: uuid.nullable(),
  refId: RefIdZ,
  to: z.enum(['IN_MATCH', 'DISCONNECTED', 'FORFEITED', 'SETTLEMENT_PENDING', 'CANCELLED']),
  reason: z.string().min(1).max(80),
  matchId: uuid.optional(),
  eventId: uuid.optional(),
  sessionId: SessionIdZ.optional(),
});

const AnalyticsQueryZ = z.object({
  from: AnalyticsDayZ,
  to: AnalyticsDayZ,
  topicId: uuid.optional(),
  answerMode: AnswerModeZ.optional(),
  difficulty: z.enum(['EASY', 'NORMAL', 'HARD']).optional(),
  mediaType: z.enum(['TEXT', 'IMAGE', 'IMAGE_TEXT']).optional(),
  audience: z.enum(['ALL', 'REGISTERED', 'GUEST']).optional(),
  playerType: z.enum(['ALL', 'FIRST_TIME', 'RETURNING']).optional(),
  releaseId: z.string().min(3).max(64).optional(),
  includeSynthetic: z.enum(['true', 'false']).optional(),
  format: z.enum(['json', 'csv']).default('json'),
});

/** The signed CMS bridge supplies the staff ID linked to its authenticated reviewer, never a browser-supplied ID. */
async function requireSurvivalReviewer(sql: AnySql, staffId: string): Promise<'OWNER'> {
  const [staff] = await sql<{ role: 'OWNER' }[]>`
    SELECT role FROM ops.staff WHERE user_id = ${staffId}::uuid AND active AND role = 'OWNER'`;
  if (!staff) throw new ApiError('FORBIDDEN', 'active owner required');
  return staff.role;
}

/**
 * After an executed cosmetic_revoke / cosmetic_unrevoke has committed: this worker forgets its cached revocation set
 * and storage is brought in line (archive + delete + purge, or copy back). A storage problem never undoes the
 * revocation itself; the response says what is left and POST /internal/admin/cosmetics/storage-sync runs it again.
 */
async function afterRevocation<T extends { status: string; result?: unknown }>(
  d: Deps,
  out: T,
  actor: string,
): Promise<T> {
  const rev = (out.result as { cosmeticRevocation?: { assetVersionId: string } } | null | undefined)
    ?.cosmeticRevocation;
  if (out.status !== 'EXECUTED' || !rev) return out;
  forgetRevoked();
  const storage = await revocationStorage(d, rev.assetVersionId, actor);
  return { ...out, result: { ...(out.result as object), storage } };
}

async function revocationStorage(d: Deps, versionId: string, actor: string) {
  const config = (await loadActiveConfig(d.sql, d.now())).config;
  try {
    const r = await syncRevokedStorage(
      d.sql,
      { cosmetic: d.cosmeticStore ?? null, media: d.mediaStore },
      { cdnBase: config.cosmetics.cdnBaseUrl, purge: d.cdnPurge ?? null },
      versionId,
    );
    await auditStorage(d.sql, actor, versionId, r);
    return r;
  } catch (e) {
    d.log('error', 'cosmetic storage sync failed', { versionId, error: (e as Error).message });
    return { complete: false, problems: [`storage sync failed: ${(e as Error).message}; run it again`] };
  }
}

/** A release manifest is up to 26 MB of text; once it is parsed the request must not keep it (128 MB per Worker). */
function dropBodyText(c: Context<AppEnv>) {
  c.req.bodyCache = {};
}

const QuestionPartsZ = z
  .array(z.string().regex(/^[a-f0-9]{64}$/))
  .min(1)
  .max(200)
  .optional();

export function internalRoutes() {
  const r = new Hono<AppEnv>();

  r.use('*', async (c, next) => {
    const d = c.get('deps');
    const url = new URL(c.req.url);
    const path = url.pathname + url.search;
    const secret = CMS_PREFIXES.some((p) => url.pathname.startsWith(p))
      ? d.secrets.publishSigning
      : d.secrets.serviceSigning;
    const ts = Number(c.req.header('X-KA-Timestamp'));
    const sig = c.req.header('X-KA-Signature') ?? '';
    const signed = async () =>
      verifySignedRequest(
        secret!,
        c.req.method,
        path,
        c.req.method === 'GET' ? '' : await c.req.text(),
        ts,
        sig,
        d.now(),
      );
    if (!secret || !(await signed())) throw new ApiError('SIGNATURE_INVALID', 'invalid service signature');
    await next();
  });

  const requireCosmeticFiles = (env: string) => env === 'production' || env === 'staging';
  const gate = (env: string, requested: 'enforce' | 'warn' | undefined, configured: 'enforce' | 'warn') =>
    env === 'production' || env === 'staging' ? 'enforce' : (requested ?? configured);

  // ------------------------------------------------------------ releases (CMS)
  // the questions of a large release, a few hundred at a time (services/release-parts.ts)
  r.post('/releases/parts', async (c) => {
    const raw = await body(c, z.strictObject({ questions: z.unknown() }));
    dropBodyText(c);
    return ok(c, await storeQuestionPart(c.get('deps').mediaStore, raw.questions), 201);
  });

  r.post('/releases/validate', async (c) => {
    const d = c.get('deps');
    const raw = await body(c, z.object({ manifest: z.unknown(), parts: QuestionPartsZ }));
    dropBodyText(c);
    const m = PreviewManifestZ.safeParse(raw.manifest);
    if (!m.success)
      return ok(c, {
        ok: false,
        errors: m.error.issues.slice(0, 50).map((i) => `${i.path.join('.')}: ${i.message}`),
        warnings: [],
      });
    const now = d.now();
    const report = await validateManifest(
      m.data,
      gate(d.environment, undefined, d.poolGate),
      now,
      raw.parts ? { load: partQuestions(d.mediaStore, raw.parts) } : {},
    );
    const review = await cosmeticStoreReview(d.sql, m.data, {
      config: report.config,
      now,
      store: d.cosmeticStore ?? null,
      requireFiles: requireCosmeticFiles(d.environment),
    });
    const errors = [...report.errors, ...(await achievementConflicts(d.sql, m.data)), ...review.errors];
    // the CMS refuses to send a release to review while any of these stand (ASSET-11)
    const cosmeticErrors = [...cosmeticManifestProblems(m.data, report.config, now).errors, ...review.errors];
    return ok(c, {
      ...report,
      ok: errors.length === 0,
      errors,
      warnings: [...report.warnings, ...review.warnings],
      cosmetics: review.preview,
      cosmeticErrors,
    });
  });

  r.post('/releases/publish', async (c) => {
    const d = c.get('deps');
    const raw = await body(
      c,
      z.object({
        manifest: z.unknown(),
        manifestHash: z.string().length(64),
        parts: QuestionPartsZ,
        activate: z.object({ expectedActive: z.string().nullable() }).optional(),
        actor: z.string().min(1).max(64),
      }),
    );
    dropBodyText(c);
    const res = await publish(d.sql, raw, {
      poolGate: gate(d.environment, undefined, d.poolGate),
      reuseContentBanks: d.reuseContentBanks,
      activate: raw.activate,
      actor: raw.actor,
      now: d.now(),
      cosmeticStore: d.cosmeticStore ?? null,
      requireCosmeticFiles: requireCosmeticFiles(d.environment),
      ...(raw.parts ? { load: partQuestions(d.mediaStore, raw.parts) } : {}),
    });
    if (raw.parts)
      await dropParts(d.mediaStore, raw.parts).catch((e) =>
        d.log('warn', 'release parts not removed', { error: (e as Error).message }),
      );
    return ok(c, res, res.replayed ? 200 : 201);
  });

  // activate / rollback = move the CAS pointer to another VERIFIED release
  r.post('/releases/activate', async (c) => {
    const d = c.get('deps');
    const req = await body(
      c,
      z.strictObject({
        releaseId: z.string().min(1).max(64),
        expectedActive: z.string().nullable(),
        reason: z.string().min(5).max(500),
        actor: z.string().min(1).max(64),
      }),
    );
    await d.sql.begin((tx) => activate(tx, req.releaseId, req.expectedActive, req.actor, req.reason, d.now()));
    return ok(c, { active: req.releaseId });
  });

  r.get('/releases', async (c) => {
    const d = c.get('deps');
    const rows =
      await d.sql`SELECT release_id, seq, status, config_hash, manifest_hash, created_at FROM content.releases ORDER BY seq DESC LIMIT 50`;
    const [active] = await d.sql`SELECT release_id FROM content.active_release WHERE id = 1`;
    return ok(c, { active: active?.release_id ?? null, releases: rows });
  });

  // ------------------------------------------------------------ admin actions (CMS)
  r.post('/admin/actions', async (c) => {
    const d = c.get('deps');
    const req = await body(c, AdminActionReqZ);
    const mode = await effectiveMode(d.sql, d.operatingMode);
    const out = await requestAction(d.sql, req, { now: d.now(), rng: d.rng, mode });
    return ok(c, await afterRevocation(d, out, req.requestedBy), 201);
  });

  // the Owner's own confirmation (SINGLE_OWNER) or a cancellation; never counted as an approval
  r.post('/admin/actions/:requestId/owner', async (c) => {
    const d = c.get('deps');
    const req = await body(c, OwnerDecisionReqZ);
    const mode = await effectiveMode(d.sql, d.operatingMode);
    const out = await ownerDecision(
      d.sql,
      uuid.parse(c.req.param('requestId')),
      req.owner,
      req.decision,
      { phrase: req.phrase, reauth: req.reauth },
      { now: d.now(), rng: d.rng, mode },
    );
    return ok(c, await afterRevocation(d, out, req.owner));
  });

  // ------------------------------------------------------------ IAP (ADR 0030)
  /**
   * Apple verification self-test inside the deployed Worker: library load, pinned root, Apple's real chain, a foreign
   * root refused, and with ?online=true Apple's OCSP checks. Reads and writes nothing but its rate-limit counter;
   * signed like every CMS route (the signature covers the query and expires after five minutes). It accepts no input
   * but `online`, so a caller can never supply a certificate, root, URL or date. The online mode reaches Apple's OCSP
   * responders, so it is limited to APPLE_SELFTEST_ONLINE_LIMIT calls per window.
   */
  r.get('/iap/apple-selftest', async (c) => {
    const d = c.get('deps');
    const query = c.req.queries();
    const extra = Object.keys(query).filter((k) => k !== 'online');
    const values = query.online ?? [];
    if (extra.length || values.length > 1 || (values.length === 1 && values[0] !== 'true' && values[0] !== 'false'))
      throw new ApiError('VALIDATION_FAILED', 'only online=true or online=false is accepted');
    const online = values[0] === 'true';
    if (online)
      await rateLimit(
        d.sql,
        'cms',
        'iap.selftest.online',
        APPLE_SELFTEST_ONLINE_LIMIT,
        APPLE_SELFTEST_ONLINE_WINDOW_MS,
        d.now(),
      );
    let report;
    try {
      report = await appleSelfTest({ online });
    } catch (e) {
      // the error's class only: library and certificate messages stay out of logs and responses
      d.log('error', 'apple selftest failed', { error: (e as Error)?.name ?? 'unknown' });
      throw new ApiError('TEMPORARY_UNAVAILABLE', 'Apple verification library unavailable');
    }
    d.log('info', 'apple selftest', { ...report, online });
    return ok(c, report);
  });

  // which operating mode applies, and the CMS user's staff role (releases are checked in the CMS hook)
  r.get('/admin/mode', async (c) => {
    const d = c.get('deps');
    const staffId = uuid.safeParse(c.req.query('staffId'));
    const [s] = staffId.success
      ? await d.sql<
          { role: string; active: boolean }[]
        >`SELECT role, active FROM ops.staff WHERE user_id = ${staffId.data}`
      : [];
    const state = await modeState(d.sql, d.operatingMode);
    return ok(c, { ...state, role: s?.active ? s.role : null });
  });

  // V8 §7: the Owner switches the mode in the CMS (fresh TOTP, reason, audited); unknown values are refused
  r.post('/admin/mode', async (c) => {
    const d = c.get('deps');
    const req = await body(c, OperatingModeSetReqZ);
    return ok(c, await setMode(d.sql, req, d.operatingMode, d.now()));
  });

  r.post('/admin/actions/:requestId/decisions', async (c) => {
    const d = c.get('deps');
    const req = await body(c, AdminApproveReqZ);
    const mode = await effectiveMode(d.sql, d.operatingMode);
    const out = await approveAction(d.sql, uuid.parse(c.req.param('requestId')), req.approver, req.decision, req.note, {
      now: d.now(),
      rng: d.rng,
      mode,
    });
    return ok(c, await afterRevocation(d, out, req.approver));
  });

  // ------------------------------------------------------------ topic analytics (CMS, admin only; NEW-ANALYTICS-*)
  // Reports over analytics.* facts (docs/ANALYTICS_METRICS.md). Rates carry num/den and are null below the minimum
  // sample. `format=csv` returns the same rows as CSV. Synthetic development runs can be included only locally.
  const analyticsFilter = (c: Parameters<typeof query>[0]): AnalyticsFilter & { format: 'json' | 'csv' } => {
    const d = c.get('deps');
    const q = query(c, AnalyticsQueryZ);
    checkFilter({ from: q.from, to: q.to }, MAX_REPORT_DAYS);
    if (q.includeSynthetic === 'true' && (d.environment === 'production' || d.environment === 'staging'))
      throw new ApiError('FORBIDDEN', 'synthetic runs are development data');
    return { ...q, includeSynthetic: q.includeSynthetic === 'true' };
  };
  const send = (c: Parameters<typeof ok>[0], rows: Record<string, unknown>[], format: 'json' | 'csv', name: string) =>
    format === 'csv'
      ? new Response(toCsv(rows), {
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${name}.csv"`,
          },
        })
      : ok(c, { rows });

  r.get('/analytics/topics', async (c) => {
    const { format, ...f } = analyticsFilter(c);
    return send(c, await topicMetrics(c.get('deps').sql, f), format, `topics-${f.from}-${f.to}`);
  });
  r.get('/analytics/trend', async (c) => {
    const { format, ...f } = analyticsFilter(c);
    const period = z.enum(['day', 'week', 'month']).catch('day').parse(c.req.query('period'));
    return send(c, await topicTrend(c.get('deps').sql, f, period), format, `trend-${period}-${f.from}-${f.to}`);
  });
  r.get('/analytics/topics/:topicId/questions', async (c) => {
    const topicId = uuid.safeParse(c.req.param('topicId'));
    if (!topicId.success) throw new ApiError('VALIDATION_FAILED', 'invalid topic id');
    const { format, ...f } = analyticsFilter(c);
    const rows = await questionMetrics(c.get('deps').sql, { ...f, topicId: topicId.data });
    return send(c, rows, format, `questions-${topicId.data}-${f.from}-${f.to}`);
  });
  // LIVEOPS-04. No player, session, transaction or receipt data crosses the HMAC boundary.
  r.get('/analytics/liveops', async (c) => {
    const d = c.get('deps');
    const now = new Date(d.now());

    const from = new Date(now.getTime() - 30 * 86400000);
    const rows = await d.sql`
      SELECT 'ad:'||placement||':'||provider AS id, count(*)::int AS started,
       count(verified_at)::int AS verified, count(claimed_at)::int AS granted, 0 AS refunded
      FROM economy.ad_sessions WHERE method='AD' AND created_at>=${from} AND created_at<${now}
      GROUP BY placement,provider
      UNION ALL
      SELECT 'sku:'||platform||':'||product_id, count(*)::int, NULL, count(*) FILTER(WHERE status='GRANTED')::int,
       count(*) FILTER(WHERE status='REFUNDED')::int
      FROM economy.store_transactions WHERE environment=${d.storeEnvironment} AND created_at>=${from} AND created_at<${now}
      GROUP BY platform,product_id
      UNION ALL
      SELECT 'club:active', NULL, NULL, count(DISTINCT user_id)::int, NULL FROM economy.club_passes
      WHERE status='ACTIVE' AND starts_at<=${now} AND ends_at>${now}`;
    return ok(c, { generatedAt: now.toISOString(), rows });
  });
  // Active players per Taipei day (migration 0051). Aggregates only: no player id crosses the HMAC boundary.
  r.get('/analytics/activity', async (c) => {
    const d = c.get('deps');

    const days = Math.min(Math.max(Number(c.req.query('days') ?? 90) || 90, 1), 400);
    return ok(c, { generatedAt: new Date(d.now()).toISOString(), rows: await activitySeries(d.sql, days) });
  });
  // the four operator dashboards (docs/DASHBOARDS.md): every figure is read from game tables, never estimated
  r.get('/analytics/dashboards', async (c) => {
    const d = c.get('deps');
    const mode = await effectiveMode(d.sql, d.operatingMode);
    return ok(c, await dashboardFigures(d.sql, d.now(), mode));
  });
  // ASSET-13: run the storage step of a revocation again (after a partial run, or once buckets are bound). OWNER only;
  // it only follows the recorded state, it never revokes or restores anything by itself.
  r.post('/admin/cosmetics/storage-sync', async (c) => {
    const d = c.get('deps');
    const req = await body(c, z.strictObject({ assetVersionId: uuid, staffId: uuid }));
    const [s] = await d.sql<{ role: string; active: boolean }[]>`
      SELECT role, active FROM ops.staff WHERE user_id = ${req.staffId}`;
    if (!s?.active || s.role !== 'OWNER') throw new ApiError('FORBIDDEN', 'only the Owner can run the storage sync');
    return ok(c, await revocationStorage(d, req.assetVersionId, req.staffId));
  });

  // native purchase overview for the CMS (IAP-07): ledger with held transactions, notification inbox, Sandbox testers
  r.get('/iap/overview', async (c) => {
    const d = c.get('deps');
    return ok(c, await iapOverview(d.sql, d.now()));
  });
  // cosmetic usage for the CMS (ASSET-10): counts per item and per asset version, no user ids, deleted accounts excluded
  r.get('/analytics/cosmetics', async (c) => {
    const d = c.get('deps');
    return ok(c, await cosmeticUsage(d.sql, d.now()));
  });
  // fixed windows for the Directus projection: every topic, overall and by answer mode / difficulty
  r.get('/analytics/snapshot', async (c) => {
    const d = c.get('deps');
    const includeSynthetic =
      c.req.query('includeSynthetic') === 'true' && !['production', 'staging'].includes(d.environment);
    const windows = [];
    for (const w of windowsFor(d.now()))
      windows.push({ ...w, rows: await topicMetrics(d.sql, { from: w.from, to: w.to, includeSynthetic }) });
    const days = windowsFor(d.now())[2]!;
    const range = { from: days.from, to: days.to, includeSynthetic };
    const trend = [
      ...(await topicTrend(d.sql, range, 'day')).map((t) => ({ ...t, topicId: null })),
      ...(await topicTrend(d.sql, range, 'day', true)),
    ];
    // every live topic with its pool readiness, so topics nobody played still show up (cold topics)
    const active = await loadActiveConfig(d.sql, d.now());
    const topics = (await publicTopics(d.sql, active.config, active.releaseId, null, d.now())).map((t) => ({
      topicId: t.topicId,
      name: t.name,
      category: t.category,
      readyTiers: t.availableDifficulties.filter((x) => x.available).length,
      totalTiers: t.availableDifficulties.length,
      availability: t.availability,
    }));
    return ok(c, { generatedAt: new Date(d.now()).toISOString(), releaseId: active.releaseId, topics, windows, trend });
  });
  r.get('/analytics/reconcile', async (c) => {
    const q = query(c, z.object({ from: AnalyticsDayZ, to: AnalyticsDayZ }));
    return ok(c, await reconcile(c.get('deps').sql, q.from, q.to, false));
  });
  r.post('/analytics/backfill', async (c) => {
    const d = c.get('deps');
    const b = await body(c, z.strictObject({ requestedBy: uuid, fromDay: AnalyticsDayZ }));
    const [staff] = await d.sql<{ role: string }[]>`
      SELECT role FROM ops.staff WHERE user_id = ${b.requestedBy}::uuid AND active AND role IN ('OPS', 'OWNER')`;
    if (!staff) throw new ApiError('FORBIDDEN', 'only active ops or owner staff can start a backfill');
    const r2 = await startBackfill(d.sql, b.fromDay);
    await d.sql`INSERT INTO ops.audit_log (actor, actor_role, action, target, detail)
                VALUES (${b.requestedBy}, ${staff.role}, 'analytics.backfill', ${b.fromDay}, ${d.sql.json(r2 as never)})`;
    return ok(c, r2);
  });

  // ------------------------------------------------------------ media upload (CMS, NEW-TOPIC-02)
  // Directus sends the cropped WebP it made; the API checks it and stores it under its hash. Nothing is published.
  r.post('/media', async (c) => {
    const d = c.get('deps');
    const input = await body(
      c,
      z.strictObject({
        editedBy: uuid,
        dataBase64: z.string().min(1),
        purpose: z.enum(['question', 'cosmetic']).optional(),
        type: z.string().max(32).optional(),
        variant: z.string().max(64).optional(),
      }),
    );
    return ok(c, await storeMedia(d.sql, { media: d.mediaStore, cosmetic: d.cosmeticStore ?? null }, input));
  });

  // ------------------------------------------------------------ config check on save (CMS, KI-CMS-01)
  // The CMS sends every ka_config group as it would be after the save; the same resolver the publish step uses
  // reports each out-of-range or unknown key, so an editor sees the problem at save time, not at publish.
  r.post('/config-check', async (c) => {
    const input = await body(c, z.strictObject({ config: z.record(z.string(), z.unknown()) }));
    try {
      resolveConfig(input.config as never);
      return ok(c, { ok: true, errors: [] });
    } catch (e) {
      const errors =
        e instanceof ConfigValidationError ? e.issues : [{ path: '', message: (e as Error).message ?? String(e) }];
      return ok(c, { ok: false, errors: errors.slice(0, 50) });
    }
  });

  // the config players have now, for the settings page of the CMS, which marks what is saved but not published
  r.get('/config-live', async (c) => {
    const d = c.get('deps');
    const active = await loadActiveConfig(d.sql, d.now(), { fresh: true });
    return ok(c, { releaseId: active.releaseId, config: active.config });
  });

  // ------------------------------------------------------------ question CSV import (CMS, KI-QB-01)
  // Checks a pasted sheet with the same validator as `pnpm qb:import-csv` and returns DRAFT questions only. It reads
  // and writes nothing: the CMS hook creates the draft rows, and a reviewer approves them there.
  r.post('/question-drafts/check', async (c) => {
    const d = c.get('deps');
    const input = await body(
      c,
      z.strictObject({
        csv: z.string().max(2_000_000),
        // image questions: the uploaded pictures by file name, with the sha256 of their bytes
        images: z
          .record(z.string().regex(/^[\w./-]+\.(webp|png|jpe?g)$/i), z.string().regex(/^[a-f0-9]{64}$/))
          .optional(),
      }),
    );
    return ok(c, checkDraftCsv(input.csv, d.now(), input.images));
  });

  // ------------------------------------------------------------ official mailbox drafts (CMS)
  // Drafts only: publishing and cancelling are admin actions (mail_publish / mail_cancel) with approvals.
  r.post('/mail/drafts', async (c) => {
    const d = c.get('deps');
    return ok(c, await upsertDraft(d.sql, await body(c, MailDraftZ)));
  });

  r.get('/mail/campaigns/:campaignId', async (c) => {
    const d = c.get('deps');
    const id = uuid.safeParse(c.req.param('campaignId'));
    if (!id.success) throw new ApiError('VALIDATION_FAILED', 'invalid campaign id');
    return ok(c, await campaignStats(d.sql, id.data, d.now()));
  });

  // ------------------------------------------------------------ custom redemption campaigns (CMS)
  // Drafts and code batches only: activate, pause, resume and cancel are admin actions with approvals.
  // Raw codes appear in exactly one place: the response to a batch request, for the requesting staff member.
  const redeemId = (c: Context<AppEnv>) => {
    const id = uuid.safeParse(c.req.param('campaignId'));
    if (!id.success) throw new ApiError('VALIDATION_FAILED', 'invalid campaign id');
    return id.data;
  };
  r.post('/redeem/drafts', async (c) => {
    const d = c.get('deps');
    return ok(c, await redemption.upsertDraft(d.sql, await body(c, RedeemDraftZ), d.redemptionKeys));
  });
  r.post('/redeem/campaigns/:campaignId/codes', async (c) => {
    const d = c.get('deps');
    const input = await body(c, RedeemCodeBatchReqZ);
    const out = await redemption.generateCodes(d.sql, redeemId(c), input.count, input.requestedBy, d.redemptionKeys);
    c.header('Cache-Control', 'no-store');
    return ok(c, out);
  });
  r.post('/redeem/campaigns/:campaignId/batches/:batchId/disable', async (c) => {
    const d = c.get('deps');
    const batch = uuid.safeParse(c.req.param('batchId'));
    if (!batch.success) throw new ApiError('VALIDATION_FAILED', 'invalid batch id');
    const input = await body(c, z.strictObject({ requestedBy: uuid }));
    return ok(c, await redemption.disableBatch(d.sql, redeemId(c), batch.data, input.requestedBy, d.now()));
  });
  r.get('/redeem/campaigns/:campaignId', async (c) => {
    const d = c.get('deps');
    return ok(c, await redemption.campaignStats(d.sql, redeemId(c), d.now()));
  });

  // ------------------------------------------------------------ push notifications (CMS 推播通知, ADR 0049)
  // A saved change is live at once; there is no release and no second step. Every save is in the audit log.
  const pushId = (c: Context<AppEnv>) => {
    const id = uuid.safeParse(c.req.param('pushId'));
    if (!id.success) throw new ApiError('VALIDATION_FAILED', 'invalid notification id');
    return id.data;
  };
  r.get('/push/report', async (c) => ok(c, await pushReport(c.get('deps').sql, c.get('deps').now())));
  r.post('/push/settings', async (c) => {
    const req = await body(c, z.strictObject({ settings: PushSettingsZ, staffId: uuid }));
    await savePushSettings(c.get('deps').sql, req.settings, req.staffId);
    return ok(c, { saved: true });
  });
  r.post('/push/rules', async (c) => {
    const d = c.get('deps');
    const req = await body(c, z.strictObject({ rule: PushRuleZ, staffId: uuid }));
    return ok(c, await savePushRule(d.sql, req.rule, req.staffId, d.now()));
  });
  r.post('/push/rules/:pushId/delete', async (c) => {
    const req = await body(c, z.strictObject({ staffId: uuid }));
    await deletePushRule(c.get('deps').sql, pushId(c), req.staffId);
    return ok(c, { deleted: true });
  });
  r.post('/push/rules/:pushId/test', async (c) => {
    const d = c.get('deps');
    const req = await body(c, z.strictObject({ friendCode: z.string().min(1).max(20), staffId: uuid }));
    if (!d.push) throw new ApiError('FEATURE_UNAVAILABLE', 'this environment sends no notifications');
    const friendCode = normalizeFriendCode(req.friendCode);
    if (!friendCode) return ok(c, { outcome: 'NO_PLAYER' });
    return ok(c, await testPush(d.sql, d.push, { pushId: pushId(c), friendCode, staffId: req.staffId }));
  });

  // ------------------------------------------------------------ referral campaign 好友集結大作戰 (drafts, numbers, review)
  r.post('/referral/drafts', async (c) => {
    const d = c.get('deps');
    return ok(c, await referral.upsertDraft(d.sql, await body(c, ReferralDraftZ)));
  });
  r.get('/referral/campaigns/:campaignId', async (c) => {
    const d = c.get('deps');
    const id = uuid.safeParse(c.req.param('campaignId'));
    if (!id.success) throw new ApiError('VALIDATION_FAILED', 'invalid campaign id');
    return ok(c, await referral.campaignStats(d.sql, id.data, d.now()));
  });
  r.get('/referral/reviews', async (c) => {
    const d = c.get('deps');
    return ok(c, await referral.openReviews(d.sql));
  });

  // ------------------------------------------------------------ ops projection (CMS reads, minimal PII)
  r.get('/ops/projection', async (c) => {
    const d = c.get('deps');
    const { config } = await loadActiveConfig(d.sql, d.now());
    const q = query(
      c,
      z.object({
        after: z.coerce.number().int().min(0).default(0),
        limit: z.coerce.number().int().min(1).max(1000).optional(),
      }),
    );
    const limit = Math.min(q.limit ?? config.ops.projectionBatchSize, config.ops.projectionBatchSize);
    const rows = await d.sql<
      { cursor: number }[]
    >`SELECT cursor, entity, entity_id, op, payload, created_at FROM ops.projection_outbox WHERE cursor > ${q.after} ORDER BY cursor LIMIT ${limit}`;
    return ok(c, {
      rows,
      nextCursor: rows.length ? rows[rows.length - 1]!.cursor : q.after,
      pollIntervalS: config.ops.projectionIntervalS,
    });
  });

  // the CMS reports the cursor its pull stored up to; acknowledged rows are deleted 14 days later (DBL-06)
  // ------------------------------------------------------------ question reports (CMS 錯題回報)
  r.post('/ops/question-reports', async (c) => {
    const d = c.get('deps');
    const req = await body(c, z.strictObject({ ids: z.array(uuid).max(500) }));
    return ok(c, { rows: await reportDetails(d.sql, req.ids) });
  });
  // ------------------------------------------------------------ player reports (CMS 玩家檢舉)
  r.post('/ops/player-reports', async (c) => {
    const d = c.get('deps');
    const req = await body(c, z.strictObject({ ids: z.array(uuid).max(500) }));
    return ok(c, { rows: await playerReportDetails(d.sql, req.ids) });
  });
  r.post('/ops/player-reports/:reportId/decide', async (c) => {
    const d = c.get('deps');
    const id = uuid.safeParse(c.req.param('reportId'));
    if (!id.success) throw new ApiError('VALIDATION_FAILED', 'invalid report id');
    const req = await body(
      c,
      z.strictObject({ decision: z.enum(['RESET_NAME', 'HANDLED', 'NO_ACTION']), staffId: uuid }),
    );
    return ok(c, await decidePlayerReport(d.sql, id.data, req, d.now(), () => '玩家' + randomCode(d.rng, 5)));
  });
  r.post('/ops/question-reports/:reportId/decide', async (c) => {
    const d = c.get('deps');
    const id = uuid.safeParse(c.req.param('reportId'));
    if (!id.success) throw new ApiError('VALIDATION_FAILED', 'invalid report id');
    const req = await body(
      c,
      z.strictObject({
        decision: z.enum(['VALID', 'INVALID']),
        staffId: uuid,
        reply: z.string().trim().max(500).optional(),
      }),
    );
    const { config } = await loadActiveConfig(d.sql, d.now());
    return ok(c, await decideReport(d.sql, config, id.data, req, d.now()));
  });

  r.post('/ops/projection/ack', async (c) => {
    const d = c.get('deps');
    const req = await body(
      c,
      z.object({ consumer: z.string().min(2).max(32), cursor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }),
    );
    return ok(c, await ackProjection(d.sql, req.consumer, req.cursor, d.now()));
  });

  // full resync of one kind of entity, for a CMS projection that was lost or restored from an old backup
  r.post('/ops/projection/resync', async (c) => {
    const d = c.get('deps');
    const req = await body(c, z.object({ entity: z.enum(RESYNC_ENTITIES), requestedBy: z.string().min(1).max(100) }));
    return ok(c, await requestResync(d.sql, req.entity, req.requestedBy), 201);
  });

  r.get('/ops/pool-health', async (c) => {
    const d = c.get('deps');
    const active = await loadActiveConfig(d.sql, d.now());
    const topics = await d.sql<
      { topic_id: string; slug: string }[]
    >`SELECT topic_id, slug FROM content.release_topics WHERE release_id = ${active.releaseId}`;
    const out = [];
    for (const t of topics)
      out.push({ topic: t.slug, ...(await poolHealth(d.sql, active.config, active.releaseId, t.topic_id, d.now())) });
    return ok(c, { releaseId: active.releaseId, topics: out });
  });

  // ------------------------------------------------------------ realtime DO callbacks
  // full (server-side) config of a release — realtime DOs pin the release a room/match started with
  r.get('/configs/:releaseId', async (c) => {
    const d = c.get('deps');
    const releaseId = z.string().min(1).max(64).parse(c.req.param('releaseId'));
    return ok(c, { releaseId, config: await releaseConfig(d.sql, releaseId) });
  });

  r.get('/configs-active', async (c) => {
    const d = c.get('deps');
    const a = await loadActiveConfig(d.sql, d.now());
    return ok(c, { releaseId: a.releaseId, configHash: a.configHash, config: a.config });
  });

  r.post('/match-plans', async (c) => {
    const d = c.get('deps');
    const req = await body(
      c,
      z.strictObject({
        matchId: uuid,
        kind: z.enum(['RANKED', 'ROOM']),
        answerMode: z.enum(['MULTIPLE_CHOICE', 'TEXT_ENTRY']),
        userIds: z.array(uuid).min(1).max(12),
        rival: z
          .strictObject({ userId: uuid, rating: z.int().nonnegative(), rankedConsent: z.literal(true).optional() })
          .optional(),
        questionCount: z.number().int().min(1).max(30).optional(),
        topicIds: z.array(uuid).max(10).optional(),
        difficulty: z.enum(['EASY', 'NORMAL', 'HARD', 'MIXED']).optional(),
        releaseId: z.string().max(64).optional(),
        timeLimitMs: z.number().int().min(5_000).max(60_000).optional(),
        mode: z.literal('QUIZ_DUEL').optional(),
        // ranked 極限攻防 topic pick: the two players' picks (null = none; the server draws one)
        topicPicks: z.record(uuid, uuid.nullable()).optional(),
      }),
    );
    const now = d.now();
    const active = await loadActiveConfig(d.sql, now);
    return ok(c, await createMatchPlan(d.sql, { rng: d.rng, now, media: d.media }, active, req), 201);
  });

  // ranked 極限攻防: the topics a player may pick (release topics tagged `duel` with typed answers)
  r.post('/duel-topics', async (c) => {
    const d = c.get('deps');
    const req = await body(c, z.strictObject({ releaseId: z.string().min(1).max(64) }));
    const cfg = await releaseConfig(d.sql, req.releaseId);
    return ok(c, { topics: duelPickOptions(await duelTopicOptions(d.sql, cfg, req.releaseId, d.now()), d.rng) });
  });

  // Category Survival: the bank a starting room plays with (server only; see services/category-banks.ts)
  r.post('/category-banks/pin', async (c) => {
    const d = c.get('deps');
    const req = await body(
      c,
      z.strictObject({
        matchId: uuid,
        categoryId: z.string().regex(/^(random|[a-z0-9][a-z0-9-]{0,47})$/),
        playerCount: z.number().int().min(2).max(12),
        releaseId: z.string().max(64),
      }),
    );
    const cfg = await releaseConfig(d.sql, req.releaseId);
    return ok(
      c,
      pinCategoryBank(
        cfg,
        req,
        d.rng,
        cfg.flags.categorySurvival ? await d.categoryBanks?.current(req.categoryId, bankPolicy(cfg)) : undefined,
      ),
    );
  });

  r.post('/settlements', async (c) => {
    const d = c.get('deps');
    const req = await body(c, SettlementReqZ);
    const [plan] = await d.sql<
      { release_id: string; rival: { userId: string; rating: number; owner: string; rankedConsent?: true } | null }[]
    >`SELECT release_id,plan->'rival' AS rival FROM game.match_plans WHERE match_id = ${req.matchId}`;
    if (
      plan &&
      (plan.rival?.userId !== req.rival?.userId ||
        plan.rival?.rating !== req.rival?.rating ||
        (plan.rival && !req.players.some((x) => x.userId === plan.rival!.owner)))
    )
      throw new ApiError('CONFLICT', 'opponent does not match plan');
    // A settled match keeps its receipt (ops.settlement_inbox) forever, but its plan is deleted 7 days after
    // settlement (P0-02): a replay of a stored settlement is answered from the receipt and needs no plan.
    if (!plan) {
      const [receipt] = await d.sql`SELECT 1 FROM ops.settlement_inbox WHERE match_id = ${req.matchId}`;
      if (!receipt) throw new ApiError('NOT_FOUND', 'unknown match');
    }
    const res = await settleMatch(d.sql, req, plan?.release_id ?? null, d.now(), plan?.rival?.rankedConsent === true);
    return ok(c, res);
  });

  r.post('/activity-locks/ranked-state', async (c) => {
    const d = c.get('deps');
    const { answerMode } = await body(c, z.strictObject({ answerMode: AnswerModeZ }));
    const now = d.now();
    return ok(c, await rankedState(d.sql, await loadActiveConfig(d.sql, now, { fresh: true }), answerMode, now));
  });

  r.post('/activity-locks/match', async (c) => {
    const d = c.get('deps');
    const req = await body(
      c,
      z.strictObject({
        rival: z.literal(true).optional(),
        players: z
          .array(PlayerLockZ)
          .min(1)
          .max(2)
          .refine(([a, b]) => !b || a?.userId !== b.userId, 'players must be distinct'),
        matchId: uuid,
        answerMode: AnswerModeZ,
        seasonId: uuid,
        releaseId: z.string().min(1).max(64),
      }),
    );
    await matchRankedLocks(d.sql, req, d.now);
    // Decoration is optional and must never invalidate an already committed handoff.
    const looks = req.rival
      ? await rivalLooks(d.sql, req.releaseId, req.answerMode, d.now(), d.rng).catch(() => undefined)
      : undefined;
    return ok(c, { ok: true, ...(looks ? { rivalLooks: looks } : {}) });
  });

  r.post('/activity-locks/validate', async (c) => {
    const d = c.get('deps');
    const req = await body(c, PlayerLockZ.extend({ refId: RefIdZ, answerMode: AnswerModeZ }));
    await validateTicketLock(d.sql, req, d.now());
    return ok(c, { ok: true });
  });

  r.post('/activity-locks/transitions', async (c) => {
    const d = c.get('deps');
    const { changes } = await body(c, z.strictObject({ changes: z.array(LockChangeZ).min(1).max(50) }));
    await d.sql.begin(async (tx) => {
      await lockRows(
        tx,
        changes.map((change) => change.userId),
      );
      const now = d.now();
      for (const { lockId, eventId, ...change } of changes) {
        if (!lockId || (change.refId.startsWith('ranked:') && change.to !== 'CANCELLED')) continue;
        await transitionLock(
          tx,
          {
            ...change,
            lockId,
            sourceEventId: eventId,
            actor: 'realtime',
            ttlMs: change.to === 'IN_MATCH' && change.matchId ? MATCH_LOCK_TTL_MS : undefined,
          },
          now,
        );
      }
    });
    return ok(c, { ok: true });
  });

  // friend-room shared entry (Owner policy P3): the room takes and returns one player's entry for the whole room
  r.post('/room-entries/reserve', async (c) => {
    const d = c.get('deps');
    const req = await body(c, z.strictObject({ roomId: uuid, userId: uuid, quoteId: uuid, reservationId: uuid }));
    const now = d.now();
    const active = await loadActiveConfig(d.sql, now, { fresh: true });
    return ok(c, await d.sql.begin((tx) => reserveRoomEntry(tx, active, req, now)));
  });

  r.post('/room-entries/release', async (c) => {
    const d = c.get('deps');
    const req = await body(
      c,
      z.strictObject({
        userId: uuid,
        reservationId: uuid,
        reason: z.enum(['CANCELLED', 'PAYER_LEFT', 'START_FAILED', 'ROOM_EXPIRED']),
      }),
    );
    const now = d.now();
    const active = await loadActiveConfig(d.sql, now);
    return ok(c, await d.sql.begin((tx) => releaseRoomEntry(tx, active, req, now)));
  });

  r.post('/rooms/:roomId/status', async (c) => {
    const d = c.get('deps');
    const req = await body(
      c,
      z.strictObject({ status: z.enum(['OPEN', 'PLAYING', 'CLOSED']), hostId: uuid.nullish() }),
    );
    await d.sql`UPDATE game.rooms SET status = ${req.status},host_user_id=COALESCE(${req.hostId ?? null}::uuid,host_user_id) WHERE room_id = ${uuid.parse(c.req.param('roomId'))} AND status <> 'CLOSED'`;
    return ok(c, { status: req.status });
  });

  r.post('/survival/history', async (c) => {
    const d = c.get('deps');
    const result = await body(c, SurvivalHistoryResultZ);
    const now = d.now();
    const { config } = await loadActiveConfig(d.sql, now);
    return ok(c, await settleSurvivalGame(d.sql, config, result, now));
  });

  // Category Survival V2 durable candidate outbox ingestion (A7/A8, signed by realtime DO)
  r.post('/survival/candidates', async (c) => {
    const d = c.get('deps');
    const req = await body(
      c,
      z.strictObject({
        releaseId: z.string().min(1).max(64).optional(),
        matchId: z.string().min(1).max(128),
        groupHash: z.string().min(1).max(128),
        participantCount: z.number().int().min(1).max(64),
        accountHashes: z.array(z.string().min(1).max(128)).max(64).optional(),
        items: z
          .array(
            z.strictObject({
              receiptKey: z.string().min(1).max(200),
              categoryId: z.string().min(1).max(64),
              normalizedAnswer: z.string().min(1).max(200),
              displayAnswer: z.string().min(1).max(200),
              bankVersion: z.number().int().min(0),
              normalizationVersion: z.string().min(1).max(64),
              acceptedAtMs: z.number().int().min(0),
              // V7 §6: rooms send the evidence only for answers that were not accepted unanimously
              evidence: z.enum(['UNANIMOUS', 'MAJORITY', 'UNCHALLENGED']).optional(),
            }),
          )
          .max(100),
      }),
    );
    // Newly deployed rooms send their immutable release. Old outboxes retain the active-config fallback.
    const cfg = req.releaseId
      ? await releaseConfig(d.sql, req.releaseId)
      : (await loadActiveConfig(d.sql, d.now(), { fresh: true })).config;
    if (!cfg.flags.csCommunityCollection)
      throw new ApiError('TEMPORARY_UNAVAILABLE', 'community answer collection is not enabled for this release');
    // Resolve the immutable, approved bank once per coordinate before acknowledging any items.
    const banks = new Map<string, NonNullable<ReturnType<typeof resolvePublishedCategoryBank>>>();
    for (const item of req.items) {
      if (item.categoryId === 'custom') continue;
      const key = `${item.categoryId}:${item.bankVersion}`;
      if (banks.has(key)) continue;
      const bank = d.categoryBanks
        ? await d.categoryBanks.exact(item.categoryId, item.bankVersion)
        : resolvePublishedCategoryBank(item.categoryId, item.bankVersion);
      if (!bank) throw new ApiError('TEMPORARY_UNAVAILABLE', 'the pinned category bank version is not available');
      banks.set(key, bank);
    }
    const result = await ingestCandidateBatchPg(
      d.sql,
      cfg,
      req,
      (id, version) => banks.get(`${id}:${version}`) ?? null,
    );
    return ok(c, result);
  });

  // Directus CMS moderation endpoints for community candidate answers (A9, signed by PUBLISH_SIGNING_SECRET)
  r.post('/admin/survival/candidates/list', async (c) => {
    const d = c.get('deps');
    const q = await body(
      c,
      z.strictObject({
        staffId: uuid,
        status: z.enum(['PENDING', 'NEEDS_REVIEW', 'APPROVED', 'REJECTED', 'MERGED', 'ARCHIVED']).optional(),
        categoryId: z.string().min(1).max(64).optional(),
        limit: z.number().int().min(1).max(200).optional(),
      }),
    );
    const { staffId, ...filters } = q;
    await requireSurvivalReviewer(d.sql, staffId);
    return ok(c, {
      candidates: await listCandidatesForReviewPg(d.sql, filters),
    });
  });

  // 逛三園全部上線 / 下架 in the CMS (ADR 0042). `open`: whether players see the mode in the active release.
  r.post('/admin/survival/banks/publish', async (c) => {
    const d = c.get('deps');
    const { staffId, banks } = await body(c, z.strictObject({ staffId: uuid, banks: PublishBanksZ }));
    const role = await requireSurvivalReviewer(d.sql, staffId);
    const { config } = await loadActiveConfig(d.sql, d.now(), { fresh: true });
    const result = await publishCategoryBanks(d.sql, banks, { staffId, now: d.now() });
    if (result.published.length)
      await d.sql`INSERT INTO ops.audit_log (actor, actor_role, action, target, detail, request_id)
        VALUES (${staffId}, ${role}, 'survival.bank_publish', ${`${result.published.length} categories`},
                ${d.sql.json({ published: result.published })}, ${c.get('requestId')})`;
    const seen = config.flags.aiQuestionsLive || banks.every((b) => b.origin === 'HUMAN');
    return ok(c, { ...result, open: config.flags.categorySurvival && seen });
  });

  r.post('/admin/survival/banks/retire', async (c) => {
    const d = c.get('deps');
    const { staffId, ids } = await body(
      c,
      z.strictObject({ staffId: uuid, ids: z.array(z.string().min(1).max(48)).min(1).max(500) }),
    );
    const role = await requireSurvivalReviewer(d.sql, staffId);
    const retired = await retireCategoryBanks(d.sql, ids);
    if (retired.length)
      await d.sql`INSERT INTO ops.audit_log (actor, actor_role, action, target, detail, request_id)
        VALUES (${staffId}, ${role}, 'survival.bank_retire', ${`${retired.length} categories`},
                ${d.sql.json({ retired })}, ${c.get('requestId')})`;
    return ok(c, { retired });
  });

  // Read-only hand-off for the next private bank version: what the Owner approved and whether new rooms have it yet.
  r.post('/admin/survival/candidates/export', async (c) => {
    const d = c.get('deps');
    const q = await body(
      c,
      z.strictObject({
        staffId: uuid,
        categoryId: z.string().min(1).max(64).optional(),
        limit: z.number().int().min(1).max(1000).optional(),
      }),
    );
    const { staffId, ...filters } = q;
    const role = await requireSurvivalReviewer(d.sql, staffId);
    const result = await exportReviewedCandidatesPg(d.sql, (id) => currentCategoryBank(d.categoryBanks, id), filters);
    const detail = {
      categoryId: filters.categoryId ?? null,
      count: result.candidates.length,
      pending: result.candidates.filter((x) => x.state === 'PENDING_NEXT_VERSION').length,
    };
    await d.sql`INSERT INTO ops.audit_log (actor, actor_role, action, target, detail, request_id)
      VALUES (${staffId}, ${role}, 'survival.candidate_export', ${filters.categoryId ?? 'all'}, ${d.sql.json(detail)}, ${c.get('requestId')})`;
    return ok(c, result);
  });

  r.post('/admin/survival/candidates/:candidateId/review', async (c) => {
    const d = c.get('deps');
    const id = uuid.safeParse(c.req.param('candidateId'));
    if (!id.success) throw new ApiError('VALIDATION_FAILED', 'invalid candidate ID');
    const candidateId = id.data;
    const req = await body(
      c,
      z.strictObject({
        status: z.enum(['APPROVED', 'REJECTED', 'MERGED', 'ARCHIVED']),
        staffId: uuid,
        expectedRevision: z.string().regex(/^(?:PENDING|NEEDS_REVIEW|APPROVED|REJECTED|MERGED|ARCHIVED):[0-9]{1,20}$/),
        reviewReason: z.string().max(500).optional(),
        canonicalAnswerId: z.string().min(1).max(128).optional(),
        sourceReference: z.string().max(500).optional(),
      }),
    );
    const { staffId, expectedRevision, ...decision } = req;
    const candidate = await d.sql.begin(async (tx) => {
      const role = await requireSurvivalReviewer(tx, staffId);
      const [before] = await tx<{ status: string; revision: string }[]>`
        SELECT status, status || ':' || COALESCE((EXTRACT(EPOCH FROM reviewed_at) * 1000000)::bigint, 0)::text AS revision
        FROM game.cs_candidate_answers WHERE candidate_id = ${candidateId}::uuid FOR UPDATE`;
      if (!before) throw new ApiError('NOT_FOUND', 'candidate not found');
      if (before.revision !== expectedRevision) throw new ApiError('CONFLICT', 'candidate changed');
      const result = await reviewCandidatePg(tx, {
        candidateId,
        ...decision,
        reviewedBy: staffId,
      });
      const detail = {
        from: before.status,
        to: result.status,
        canonicalAnswerId: result.canonicalAnswerId,
      };
      await tx`INSERT INTO ops.audit_log (actor, actor_role, action, target, detail, request_id)
        VALUES (${staffId}, ${role}, 'survival.candidate_review', ${candidateId}, ${tx.json(detail)}, ${c.get('requestId')})`;
      return result;
    });
    return ok(c, { candidate });
  });

  return r;
}
