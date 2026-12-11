# ADR 0021 — Daily encrypted backups in a private R2 bucket, from a scheduled container

Status: proposed (needs the Owner's approval of the container cost before deploy) · Date: 2026-12-11 · Docs: [DISASTER_RECOVERY.md](../DISASTER_RECOVERY.md), [BACKUP_COST.md](../BACKUP_COST.md)

## Context

Supabase Free has no automatic backups and no point-in-time recovery. The Owner wants daily backups of the game and
CMS databases, encrypted, in the existing Cloudflare Workers Paid account and a private R2 bucket, without their own
computer, with retention, failure alerts, integrity checks and a real restore test, and without upgrading to Pro.
Workers cannot run `pg_dump` and Hyperdrive cannot carry it; Workers Builds has no Docker to build an image.

## Decision

1. A Worker `quizman-backup` (`services/backup`) with a daily cron (08:00 UTC) starts one `basic` Cloudflare Container
   from the official `node:22.24.0-alpine3.24` image and installs PostgreSQL 17 (client, server, contrib) from Alpine's
   signed packages at start. The job script (`container/backup.mjs`, Node built-ins only) is embedded in the Worker.
2. Per database: a read-only REPEATABLE READ transaction exports a snapshot; every table's row count and an
   order-free checksum are taken inside it; `pg_dump --snapshot` writes a custom-format dump of the backed-up schemas
   (game: `auth` and every QuizMan schema; CMS: `public`). This is a full logical backup of those schemas, not a
   partial export.
3. Restore test every run: the dump is restored into a fresh cluster inside the container and every table must match.
4. Encryption: RSA-OAEP-4096 (SHA-256) wraps a fresh AES-256-GCM key per file; chunks are authenticated with their
   index and a last-chunk flag. Only the public key is in Cloudflare. The key pair is made in the Owner's browser
   (`/keygen`, WebCrypto); the private key stays in their password manager.
5. Storage: `daily/<day>/<db>.qmbk` with R2's SHA-256 check on upload, then `<db>.manifest.json` (written last),
   then `status/latest.json`. Retention: 14 days plus the first backup of each of the last 6 months, applied only
   after a fully successful run. Alerts: an optional Discord/Slack webhook, plus `backup_failed` in the logs.
6. Restore: `tools/backup/restore.mjs` (decrypt, hash check, `pg_restore`, row counts) in two modes: data into a new
   Supabase project built from the migration bundle, or a full restore into an empty database.

## Consequences

- Cost: a few minutes of a basic container per day and a few hundred MB of R2; expected to stay inside the Workers
  Paid and R2 included amounts, but it is a new billed resource, so the Owner approves before it is deployed.
- The job uses the `postgres` role through the Supabase session pooler (`GAME_DB_URL`, `CMS_DB_URL` secrets), which
  can read every table; the secrets exist only in this Worker. Supabase Free egress counts the dump size.
- Supabase-internal schemas (storage, realtime, vault, …) are not backed up; QuizMan keeps no data there.
- Point-in-time recovery is not provided: up to 24 hours of data can be lost (RPO 24 h).
- The first cloud run must be checked by hand (package install, pooler snapshot import, role rights), because none
  of it can be exercised from the repository; the local test covers the job end to end on PostgreSQL 16.
