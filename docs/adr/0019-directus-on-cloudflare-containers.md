# ADR 0019 — Host the staging CMS (Directus) in a Cloudflare Container behind Cloudflare Access

Status: accepted for the staging trial (Owner, 2026-12-11) · Date: 2026-12-11 · Tasks: T00-08 (CMS hosting), Owner request 2026-12-11 (cloud-only deploys)

## Context

Directus was only runnable through `infra/directus/docker-compose.yml` on a developer machine. The Owner wants
staging built and deployed in the cloud, without their Windows computer, and manages Cloudflare resources by hand.
Workers Builds runs `wrangler deploy` but its build image has no Docker, so a container image cannot be built there.
The CMS must keep its own database and no credentials to the game database (plan §06): its only path into the game is
the signed `/internal` API.

## Decision

1. **Cloudflare Containers** run Directus for staging (`services/cms`, Worker `quizman-cms`; first named `quizman-cms-staging`). One Durable
   Object instance owns one `basic` container (¼ vCPU, 1 GiB), started on the first request and stopped after
   5 minutes without traffic (`CMS_IDLE_MINUTES`). No instance is kept running. Owner decision 2026-12-11: start
   with the cheapest size and propose `standard-1` only if staging shows 1 GiB is not enough. Directus's Node heap
   is capped at 768 MB so a memory problem shows in the logs instead of the container being killed.
2. **Image:** the official `docker.io/directus/directus:12.7.0`, pulled by Cloudflare, so a deploy needs no Docker.
   The `ka-publish` hook is loaded from the private R2 bucket `quizman-cms-media` (`EXTENSIONS_LOCATION`), which
   also holds uploaded files, because the container's disk does not survive a restart. The hook's `schema/` folder
   (copies of `infra/directus/schema/collections.json` and `dashboards.json`) lets it add missing tables, fields,
   relations and dashboards on every start (`src/setup.js`), so nobody has to run `bootstrap.mjs` from a computer.
   It only adds; roles and permissions stay manual.
   `infra/directus/Dockerfile` bakes the hook into the image for later, when a pipeline with Docker can push to
   Cloudflare's registry. Wrangler 4.172.1 warns that pulling from Docker Hub uses the legacy scheduling policy; the
   newer policy needs that registry, so the Dockerfile is also the way off the warning.
3. **Access:** Cloudflare Access on the Worker's hostname admits only the Owner's listed emails. The Worker also
   verifies the `Cf-Access-Jwt-Assertion` token itself (team domain and AUD tag), and refuses every request while
   either setting is missing, so removing the Access application by mistake closes the CMS instead of opening it.
   Directus keeps its own login behind that.
4. **Database:** a separate Supabase project for the CMS is recommended. `supabase/optional/directus_same_project.sql`
   is the fallback: a `quizman_directus` role owning only a `directus` schema, with no rights on the game schemas.
5. **No new npm dependency:** the Worker uses the Durable Object container API directly instead of
   `@cloudflare/containers`, and `jose` 6.3.1, already pinned for the API.

## Consequences

- Cost: Containers are billed by use on Workers Paid, beyond the included amount. Nothing is deployed until the Owner
  approves it; the 5-minute sleep keeps an idle CMS from running. Each start and stop is logged
  (`cms_container_started`, `cms_container_stopped` with `idleSeconds`), so staging measures the real stop delay.
- The game never calls the CMS. Players are not affected while it sleeps or if it fails, and all game background
  work (sweeps, deletions, analytics facts) runs in the API Worker's cron. The CMS's own syncs (mail stats, ops
  projection, analytics dashboards) catch up when an admin next opens it: they resume from their cursors.
- The first request after a sleep waits for Directus to start (about a minute on first boot); the Worker shows a
  page that refreshes itself meanwhile.
- All requests in the Durable Object share one start (`services/cms/src/startup.ts`): the R2 extension sync, the
  `start()` call and the `/server/ping` wait run once, `running` is checked again right before `start()`, and a failed
  start backs off (2 s doubling to 60 s) before the next request retries. Added after the 2026-12-11 staging error,
  where two requests started the container during the sync and the second `start()` threw (Error 1101). The idle
  timeout and `monitor()` are set again when the Durable Object restarts with the container still running.
- Each start is bounded (2026-12-11 22:47 UTC report: the page stayed on "waiting for /server/ping"). Measured on the
  12.7.0 image, Directus reads its extensions from R2 and checks its licence before it listens, so a silent R2
  endpoint kept the container `running` with no HTTP server for 6 minutes. R2 now has 5 s connect and 20 s idle
  timeouts; a start still silent after 8 minutes is stopped and counted as failed; after 3 failed starts in a row the
  CMS is FAILED (kept in Durable Object storage): the page stops refreshing itself and no request starts the container
  until the Owner presses the retry button or a container setting changes. Each start also logs DNS/TCP/TLS-offer to
  the database, R2 and licence reachability from the Worker, and every change in what `/server/ping` sees.
- The R2 key is checked before each start (2026-12-11 23:42 UTC report: exit code 1 after 11 s). The image's
  entrypoint runs `directus bootstrap` first and exits with code 1 when it fails; on an installed database bootstrap
  reads the extensions from R2 before anything else, so an R2 key that R2 refuses ends the container in seconds.
  The Worker now signs a ListObjectsV2 on the CMS bucket with the container's own key (SigV4 checked against AWS's
  test vectors and the image's `@smithy/signature-v4`). A definite refusal (`SignatureDoesNotMatch`,
  `InvalidAccessKeyId`, `AccessDenied`, `NoSuchBucket`, HTTP 401) makes the CMS FAILED with that reason and no
  container is started; anything else starts as before. `DB_SSL__CA` stays inline: Directus reads `DB_SSL__CA_FILE`
  into the same `ssl.ca`, and the stock image has no file to point it at.
- Superseded in part on 2026-12-12 (report: empty database, 0 tables, exit code 1 after 10 s; analysis in
  `docs/CMS_RUNTIME_ROOT_CAUSE.md`). In 12.7.0 the CLI's first database query (`isInstalled`) runs before bootstrap's
  own retries, and on an empty database Directus does not read R2 until it has installed: a refused R2 key there
  creates the tables and exits with code 2, so the R2 check no longer stops a start. It now lists, puts, reads back and
  deletes a throwaway object and reports `accepted`, `rejected` or `inconclusive` on the status page. The container
  starts through a boot supervisor (`services/cms/container/boot.cjs`, passed as `node -e` in place of the image's
  entrypoint, so the image is unchanged) that checks the database stage by stage from inside the container (CA, DNS,
  TCP, TLS with the CA and host name verified, login, a query, the right to create a table), runs bootstrap exactly as
  the image would with its output kept, and serves a report on an internal port. The Worker reads it, logs each stage,
  stops the container with the container's own reason when it says the boot failed, and shows it behind Access.
  `CMS_DB_SSL_CA` is required and certificate verification has no fallback.
- Requests reach Directus over plain HTTP on the internal origin `http://cms` (2026-12-12: the Worker had passed the
  browser's https request straight to `getTcpPort().fetch()`, which workerd refuses for container ports, so every page
  failed while the http health check passed). As in Cloudflare's container example, the request is rebuilt with the same
  method, path, query, headers and streamed body, without `host` and connection-level headers, and with
  `X-Forwarded-Proto/Host/For`; Directus builds its links from `PUBLIC_URL`. Access is still checked first, and the
  container port is not exposed.
- Directus 12 needs a licence key for this schema (29 collections, field and row permissions). The Owner applies for
  the Open Innovation Grant and sets `DIRECTUS_LICENSE_KEY`; the Worker will not start the container without it
  (DEPENDENCY_REVIEW.md, 2026-12-11).
- Cloudflare now marks the application-wide (`default`) container scheduling as deprecated (wrangler 4.172 warns on
  every deploy; no end date published, 2026-12-11). The replacement, `durable_object` scheduling, is in public beta,
  takes images only from Cloudflare's registry (no Docker Hub, so it needs a Docker push that Workers Builds cannot do)
  and has no `max_instances`. The CMS stays on `default` for now. The Worker already drives the container through the
  Durable Object container API and keeps one instance by name, and Directus keeps no state in the container or its
  Durable Object, so a later move to a replacement application loses nothing.
- Production hosting is not decided by this ADR.
