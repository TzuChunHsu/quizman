/**
 * Service-to-service routes (plan §06, §09 internal). Every call carries an HMAC signature over
 * timestamp + method + path(+query) + sha256(body) with a 5-minute replay window.
 *  - CMS (Directus hook / ops tools) signs with PUBLISH_SIGNING_SECRET: releases, admin actions, ops projection.
 *  - Realtime DOs and jobs sign with SERVICE_SIGNING_SECRET: match plans, settlements, reservations, room status.
 * The CMS never receives game DB credentials; this is its only write path.
 */
import { Hono } from 'hono';
import {
  AdminActionReqZ,
  AdminApproveReqZ,
  ApiError,
  MailDraftZ,
  SettlementReqZ,
  uuid,
  verifySignedRequest,
} from '@ka/shared';
import { z } from 'zod';
import type { AppEnv } from '../app';
import { body, ok, query } from '../lib/http';
import { lockRows, MATCH_LOCK_TTL_MS, transitionLock, validateTicketLock } from '../services/activity-lock';
import { approveAction, requestAction } from '../services/admin';
import { loadActiveConfig } from '../services/config-provider';
import { campaignStats, upsertDraft } from '../services/mail';
import { storeMedia } from '../services/media';
import { releaseConfig } from '../services/content';
import { createMatchPlan, matchRankedLocks, rankedState } from '../services/matches';
import { poolHealth } from '../services/plans';
import { activate, ManifestZ, publish, validateManifest } from '../services/releases';
import { settleMatch } from '../services/settlement';

const CMS_PREFIXES = ['/internal/releases', '/internal/admin', '/internal/ops', '/internal/mail', '/internal/media'];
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
    const text = c.req.method === 'GET' ? '' : await c.req.text();
    if (!secret || !(await verifySignedRequest(secret, c.req.method, path, text, ts, sig, d.now())))
      throw new ApiError('SIGNATURE_INVALID', 'invalid service signature');
    await next();
  });

  const gate = (env: string, requested: 'enforce' | 'warn' | undefined, configured: 'enforce' | 'warn') =>
    env === 'production' || env === 'staging' ? 'enforce' : (requested ?? configured);

  // ------------------------------------------------------------ releases (CMS)
  r.post('/releases/validate', async (c) => {
    const d = c.get('deps');
    const raw = await body(c, z.object({ manifest: z.unknown() }));
    const m = ManifestZ.safeParse(raw.manifest);
    if (!m.success)
      return ok(c, {
        ok: false,
        errors: m.error.issues.slice(0, 50).map((i) => `${i.path.join('.')}: ${i.message}`),
        warnings: [],
      });
    return ok(c, await validateManifest(m.data, gate(d.environment, undefined, d.poolGate)));
  });

  r.post('/releases/publish', async (c) => {
    const d = c.get('deps');
    const raw = await body(
      c,
      z.object({
        manifest: z.unknown(),
        manifestHash: z.string().length(64),
        activate: z.object({ expectedActive: z.string().nullable() }).optional(),
        actor: z.string().min(1).max(64),
      }),
    );
    const res = await publish(d.sql, raw, {
      poolGate: gate(d.environment, undefined, d.poolGate),
      activate: raw.activate,
      actor: raw.actor,
      now: d.now(),
    });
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
    return ok(c, await requestAction(d.sql, req, { now: d.now(), rng: d.rng }), 201);
  });

  r.post('/admin/actions/:requestId/decisions', async (c) => {
    const d = c.get('deps');
    const req = await body(c, AdminApproveReqZ);
    return ok(
      c,
      await approveAction(d.sql, uuid.parse(c.req.param('requestId')), req.approver, req.decision, req.note, {
        now: d.now(),
        rng: d.rng,
      }),
    );
  });

  // ------------------------------------------------------------ media upload (CMS, NEW-TOPIC-02)
  // Directus sends the cropped WebP it made; the API checks it and stores it under its hash. Nothing is published.
  r.post('/media', async (c) => {
    const d = c.get('deps');
    const input = await body(c, z.strictObject({ editedBy: uuid, dataBase64: z.string().min(1) }));
    return ok(c, await storeMedia(d.sql, d.mediaStore, input));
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
    return ok(c, await campaignStats(d.sql, id.data));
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
        questionCount: z.number().int().min(1).max(30).optional(),
        topicIds: z.array(uuid).max(10).optional(),
        difficulty: z.enum(['EASY', 'NORMAL', 'HARD', 'MIXED']).optional(),
        releaseId: z.string().max(64).optional(),
        timeLimitMs: z.number().int().min(5_000).max(60_000).optional(),
      }),
    );
    const now = d.now();
    const active = await loadActiveConfig(d.sql, now);
    return ok(c, await createMatchPlan(d.sql, { rng: d.rng, now, media: d.media }, active, req), 201);
  });

  r.post('/settlements', async (c) => {
    const d = c.get('deps');
    const req = await body(c, SettlementReqZ);
    const [plan] = await d.sql<
      { release_id: string }[]
    >`SELECT release_id FROM game.match_plans WHERE match_id = ${req.matchId}`;
    if (!plan) throw new ApiError('NOT_FOUND', 'unknown match');
    const res = await settleMatch(d.sql, req, plan.release_id, d.now());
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
        players: z
          .tuple([PlayerLockZ, PlayerLockZ])
          .refine(([a, b]) => a.userId !== b.userId, 'players must be distinct'),
        matchId: uuid,
        answerMode: AnswerModeZ,
        seasonId: uuid,
        releaseId: z.string().min(1).max(64),
      }),
    );
    await matchRankedLocks(d.sql, req, d.now);
    return ok(c, { ok: true });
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

  r.post('/rooms/:roomId/status', async (c) => {
    const d = c.get('deps');
    const req = await body(c, z.strictObject({ status: z.enum(['OPEN', 'PLAYING', 'CLOSED']) }));
    await d.sql`UPDATE game.rooms SET status = ${req.status} WHERE room_id = ${uuid.parse(c.req.param('roomId'))} AND status <> 'CLOSED'`;
    return ok(c, { status: req.status });
  });

  return r;
}
