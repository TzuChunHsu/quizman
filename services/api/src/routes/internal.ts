/**
 * Service-to-service routes (plan §06, §09 internal). Every call carries an HMAC signature over
 * timestamp + method + path(+query) + sha256(body) with a 5-minute replay window.
 *  - CMS (Directus hook / ops tools) signs with PUBLISH_SIGNING_SECRET: releases, admin actions, ops projection.
 *  - Realtime DOs and jobs sign with SERVICE_SIGNING_SECRET: match plans, settlements, reservations, room status.
 * The CMS never receives game DB credentials; this is its only write path.
 */
import { Hono } from 'hono';
import { AdminActionReqZ, AdminApproveReqZ, ApiError, SettlementReqZ, uuid, verifySignedRequest } from '@ka/shared';
import { z } from 'zod';
import type { AppEnv } from '../app';
import { body, ok, query } from '../lib/http';
import { approveAction, requestAction } from '../services/admin';
import { loadActiveConfig } from '../services/config-provider';
import { releaseConfig } from '../services/content';
import { createMatchPlan, releaseReservation } from '../services/matches';
import { poolHealth } from '../services/plans';
import { activate, ManifestZ, publish, validateManifest } from '../services/releases';
import { settleMatch } from '../services/settlement';

const CMS_PREFIXES = ['/internal/releases', '/internal/admin', '/internal/ops'];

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
    await d.sql.begin((tx) => activate(tx, req.releaseId, req.expectedActive, req.actor, req.reason));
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
      out.push({ topic: t.slug, ...(await poolHealth(d.sql, active.config, active.releaseId, t.topic_id)) });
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
    for (const p of req.players)
      await d.sql`DELETE FROM game.activity_reservations WHERE user_id = ${p.userId} AND kind IN ('MATCH', 'ROOM', 'QUEUE')`;
    return ok(c, res);
  });

  r.post('/reservations/release', async (c) => {
    const d = c.get('deps');
    const req = await body(c, z.strictObject({ userId: uuid, refId: z.string().max(80).optional() }));
    await releaseReservation(d.sql, req.userId, req.refId);
    return ok(c, { released: true });
  });

  r.post('/reservations/match', async (c) => {
    const d = c.get('deps');
    const req = await body(
      c,
      z.strictObject({
        userIds: z.array(uuid).min(1).max(12),
        matchId: uuid,
        answerMode: z.enum(['MULTIPLE_CHOICE', 'TEXT_ENTRY']),
        ttlMs: z.number().int().min(60_000).max(3_600_000),
      }),
    );
    const exp = new Date(d.now() + req.ttlMs);
    for (const u of req.userIds) {
      await d.sql`INSERT INTO game.activity_reservations (user_id, kind, ref_id, answer_mode, expires_at) VALUES (${u}, 'MATCH', ${req.matchId}, ${req.answerMode}, ${exp})
                  ON CONFLICT (user_id) DO UPDATE SET kind = 'MATCH', ref_id = EXCLUDED.ref_id, answer_mode = EXCLUDED.answer_mode, expires_at = EXCLUDED.expires_at`;
    }
    return ok(c, { reserved: req.userIds.length });
  });

  r.post('/rooms/:roomId/status', async (c) => {
    const d = c.get('deps');
    const req = await body(c, z.strictObject({ status: z.enum(['OPEN', 'PLAYING', 'CLOSED']) }));
    await d.sql`UPDATE game.rooms SET status = ${req.status} WHERE room_id = ${uuid.parse(c.req.param('roomId'))} AND status <> 'CLOSED'`;
    return ok(c, { status: req.status });
  });

  return r;
}
