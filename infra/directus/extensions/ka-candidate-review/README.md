# Category Survival review module

This local Directus Data Studio module uses the existing authenticated moderation bridge. It never
accepts a reviewer identity and does not publish an answer bank, set a feature flag or write to R2.

For an isolated rehearsal, use the existing local Directus Compose setup with synthetic data. It
mounts `infra/directus/extensions`, so the module is discoverable. In the local Directus project,
enable **Category Survival Moderation** under Settings → Project Settings → Module Bar. Sign in
as a CMS user linked to an active QuizMan Owner, open the module, and select a candidate.
Save a decision; **Merged** requires a canonical answer ID. Refresh after a conflict or an
uncertain result. The form never submits a review twice automatically.

Unlinked and non-Owner accounts cannot list or change the queue. Decisions can be audited in the
Game API audit log. The CMS Worker ships this module with the ka-publish hook: `pnpm --filter @ka/cms extension:embed` embeds its
`package.json` and `src/*.js`, and the Worker syncs them to `extensions/ka-candidate-review/` in the CMS bucket at
container start. The module stays hidden until an administrator adds it to the Module Bar, and only an active
Owner can use the routes behind it. It changes no Cloudflare setting.

Run the standalone client regression tests from the repository root:

```sh
node --test infra/directus/extensions/ka-candidate-review/test/*.test.js
```

For the real Directus/PostgreSQL smoke test, install Directus 12.7.0 under Node 26 in a separate test
workspace and start a disposable PostgreSQL server on loopback. Create a fresh database named
`quizman_cms_review_fixture` on that server, then run:

```sh
DIRECTUS_LOCAL_CLI=/path/to/directus/cli.js DIRECTUS_FIXTURE_PG_PORT=54337 \
  node infra/directus/scripts/e2e-candidate-review.mjs
```

The script starts Directus on local port 8057 and uses a synthetic, signed upstream. To also
exercise the actual browser form, set `DIRECTUS_FIXTURE_BROWSER_DRIVER` to the absolute
Playwright ESM entry and optionally set `DIRECTUS_FIXTURE_CHROMIUM` to a Chromium binary path.
This runtime test validates the CMS, not the deployed Game API, a published bank, or production.

To rehearse exactly the files the hosted CMS receives, add `DIRECTUS_FIXTURE_FROM_EMBED=1` (and
`DIRECTUS_FIXTURE_PG_PASSWORD` if the server needs one). CI runs this mode on every push.
