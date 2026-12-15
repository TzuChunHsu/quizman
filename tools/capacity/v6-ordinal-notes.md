# DB-01 ordinal catalog experiment

## Scope and decision

The experiment builds the actual migration 0042 algorithm against a deterministic synthetic release, then stores the same catalog using integer pool and cell dictionaries. Pool identity remains `(release, answer mode, locale, region)`; cell identity adds difficulty and category. Exact UUID family identity, sorted capped variant arrays, >64-variant overflow markers, all cell populations, and ordinal assignment are compared in both directions for equality. The same slot batches are used for both lookup timings. A follow-up can carry the internal cell ID returned by the existing population read into the compact lookup, removing the repeated dictionary join; that optimization is not measured here.

Keep the existing exact selector and disabled-by-default catalog unchanged pending native PostgreSQL results. This prototype is a storage alternative, not yet a shipping setting or migration. Locale and region are not redundant simply because the game has a shared market: they can still express language or content applicability. This alternative preserves both fields without repeating them in hot rows.

- **Reuse exposure sequence IDs:** saves more ordinal bytes, but couples catalog population to a separately maintained exposure ID map. Requires a defined lifecycle for durable ID assignment to all selectable families and rollback/cleanup verification. Not needed to test dictionary savings.
- **Native family membership index instead of variant arrays:** may simplify storage, but introduces a new potentially large membership index and can add a lookup for every family draw. Token count, fallback frequency, and p95 need comparison before retiring capped arrays.
- **Packed binary catalog:** avoids tuple overhead but needs chunked storage and independent correctness tests around random seeking, membership revision, filtering, and privacy. Higher complexity than the integer-key alternative.

## Reproduction

Run `node tools/capacity/v6-ordinal-benchmark.mjs /tmp/<disposable-socket> <port>` after a locked workspace install. Set `cluster_name=quizman-v6-ordinal-bench`. The server must listen exclusively on its Unix socket or, with `--loopback <port>`, on `127.0.0.1`. It must have neither QuizMan's content schema nor its API role. Default sizes are 10k, 100k, 500k, and 1M memberships. Higher sizes can be passed as a comma-separated third argument. No database credentials are read from application configuration.

For a storage diagnostic only, use `--pglite /absolute/path/to/pglite/dist/index.js` instead of socket and port. This mode uses an isolated in-memory WASM database, not the hosted database. Report it separately; it does not measure native PostgreSQL latency, WAL, network bytes, or worker CPU.

Build timing excludes synthetic fixture generation. Lookup timing is 30 warm batches (nearest-rank percentiles), not end-to-end selection. Build and lookup compare catalog operations only; the compact prototype does not include a deployable RLS and rollback contract. Required before switching defaults: benchmark native execution plans and WAL; verify actual worker egress/CPU, fallback rate, fairness, rank/time/revocation filtering, least privilege, and release/rollback behavior with the same application test corpus.

### Measured diagnostic

| Synthetic members | 0042 total bytes | Integer-key total bytes | Reduction | 0042 / compact point-lookup p95 |
| ----------------- | ---------------: | ----------------------: | --------: | ------------------------------: |
| 10,000            |        4,497,408 |               1,884,160 |     58.1% |                27.02 / 58.74 ms |
| 100,000           |       43,810,816 |              17,080,320 |     61.0% |                 9.97 / 13.60 ms |
| 500,000           |      218,718,208 |              84,664,320 |     61.3% |                    Not measured |
| 1,000,000         |      437,354,496 |             169,140,224 |     61.3% |                    Not measured |

Both catalog layouts were exactly equivalent in these cases. At 500,000 rows, measured build time was 29.61 s (0042) versus 14.31 s (compact); at one million it was 44.50 s versus 27.22 s. The run is an independent synthetic baseline, not the earlier 491 MB fixture. Latency was measured in PGlite with concurrent local benchmark activity; use it only to identify the potential penalty of the extra join, not as hosted latency or a stable regression ratio. Unix socket binding was unavailable in the sandbox, so native measurements use a separate disposable loopback-only PostgreSQL 17.12 cluster.

### Native PostgreSQL 17.12

The same synthetic membership and parity test ran on a local loopback-only server. These are catalog build and metadata lookup results, not game-runtime or hosted Supabase measurements. The WAL delta is local cluster WAL while building each catalog, not the compressed backup size. Checkpointing and cache differences make single-run latency figures directional.

| Synthetic members | 0042 total bytes | Integer-key total bytes | 0042 / compact build WAL bytes | 0042 / compact build ms | 0042 / compact lookup p95 ms |
| ----------------- | ---------------: | ----------------------: | -----------------------------: | ----------------------: | ---------------------------: |
| 10,000            |        4,481,024 |               1,867,776 |          5,479,376 / 2,892,768 |               300 / 153 |                 10.37 / 4.35 |
| 100,000           |       43,794,432 |              17,063,936 |        55,276,416 / 28,866,816 |           3,830 / 2,385 |                12.62 / 11.53 |
| 500,000           |      218,718,208 |              84,664,320 |      276,928,216 / 144,376,376 |         21,902 / 14,006 |                15.02 / 19.81 |
| 1,000,000         |      437,354,496 |             169,123,840 |      553,395,944 / 291,320,088 |         43,242 / 24,974 |               240.20 / 26.12 |

The 1M run was retried on the workspace volume after the prior temporary volume exhausted during the equality check. Both designs in the retry used the same volume and exact fixture. At 1M the compact catalog is 61.3% smaller and generated 47.4% less build WAL. Probe p50 was 11.84 vs 11.01 ms, far closer than the p95 values, and 500k p95 favored the baseline. Do not infer a stable latency multiplier from these samples.
