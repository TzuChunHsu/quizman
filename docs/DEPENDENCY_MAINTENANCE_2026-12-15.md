# Dependency and security maintenance, 2026-12-15

Audited `origin/main` at `d44cab763f97ba0fc32bc8a3c824c957562b2270`. The latest baseline
[CI run](https://github.com/TzuChunHsu/quizman/actions/runs/49383107366) passed its checks, mobile and security jobs.
The repository reports auto-merge disabled. This work covers T01-06, T01-08, KI-SEC-01, KI-SEC-02 and KI-DEV-01.

## Original pull requests

| PR                                                   | Proposed change                                  | Observed CI and disposition                                                                                                                                                                                                                                         |
| ---------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [#1](https://github.com/TzuChunHsu/quizman/pull/1)   | Development PostgreSQL 16.6 to 18.6              | CI failed on formatting. Use the verified PostgreSQL 16.16 pin. PostgreSQL 18 would require a separately approved upgrade and a volume migration.                                                                                                                   |
| [#2](https://github.com/TzuChunHsu/quizman/pull/2)   | Directus database PostgreSQL 16.6 to 18.6        | CI failed on formatting. Use the same PostgreSQL 16.16 pin as development and CI.                                                                                                                                                                                   |
| [#3](https://github.com/TzuChunHsu/quizman/pull/3)   | Mobile Vitest 4.1.12 to 5.1.2                    | CI passed. Retain 4.1.12, the current 4.x release. The lockfile audits give no security reason to migrate the mobile runner ahead of the workspace.                                                                                                                 |
| [#4](https://github.com/TzuChunHsu/quizman/pull/4)   | Reanimated 4.7.1 to 4.8.1                        | Mobile clean install failed. Reanimated 4.8.1 requires Worklets 0.14.x. Expo 58 validates Reanimated 4.7.1 and Worklets 0.13.0 together.                                                                                                                            |
| [#5](https://github.com/TzuChunHsu/quizman/pull/5)   | React 19.3.0 to 19.3.1 and React types to 19.3.x | CI passed. Adopt the Expo-recommended 19.3 types with the SDK maintenance update. Keep the Expo-recommended React 19.3.0 with React DOM 19.3.0.                                                                                                                     |
| [#6](https://github.com/TzuChunHsu/quizman/pull/6)   | React DOM 19.3.0 to 19.3.1                       | Mobile clean install failed. React DOM 19.3.1 requires React ^19.3.1. Maintain the aligned Expo 58 pair.                                                                                                                                                            |
| [#7](https://github.com/TzuChunHsu/quizman/pull/7)   | Gesture Handler ~3.3.0 to ~3.5.1                 | CI passed unit tests. Retain Expo 58's ~3.3.0 native recommendation. The lockfile audits give no security reason to take the standalone native update.                                                                                                              |
| [#12](https://github.com/TzuChunHsu/quizman/pull/12) | Stacked 2026 Q4 LiveOps and rebrand              | Closed with an English explanation. Its head `2535dc52` is an ancestor of the [#13](https://github.com/TzuChunHsu/quizman/pull/13) head `a151a9732` and of `main`. The #13 merge `5d3e0698` is on `main`. All three `git merge-base --is-ancestor` checks exited 0. |

## Version changes

| Dependency                                               | Before               | Maintenance pin                                 |
| -------------------------------------------------------- | -------------------- | ----------------------------------------------- |
| PostgreSQL, development, CMS Compose, and GitHub Actions | 16.6-alpine          | 16.16-alpine                                    |
| Expo SDK                                                 | 58.1.2               | 58.1.3                                          |
| Expo development client                                  | 58.0.22              | 58.0.23                                         |
| Expo Asset                                               | 58.0.21 (transitive) | 58.0.21 (direct Expo Audio peer)                |
| Expo Router                                              | 58.0.35              | 58.1.0                                          |
| React types                                              | 19.2.18 (locked)     | 19.3.4                                          |
| Mobile TypeScript                                        | 5.9.3                | 6.0.3                                           |
| Mobile Node types                                        | 26.6.11 (transitive) | 22.20.7 (explicit, aligned with the CI runtime) |
| Expo Fingerprint's minimatch                             | 10.2.6               | 11.0.13                                         |
| React Native SVG's css-select                            | 5.2.2                | 7.0.0                                           |
| React Native SVG's css-what                              | 6.2.2                | 8.1.0                                           |
| Directus                                                 | 12.7.0               | 12.7.0, same local and hosted image references  |

Unchanged Expo companion versions: React and React DOM 19.3.0, React Native 0.88.2, Reanimated 4.7.1,
Worklets 0.13.0 and Gesture Handler 3.3.0 (locked). RevenueCat 12.1.0, Google Mobile Ads 17.6.0 and
Vitest 4.1.12 are unchanged. Workspace TypeScript stays on 5.9.3. TypeScript 6 requires an explicit Node type entry for mobile tests.
Expo Doctor identified an undeclared Expo Audio peer and an obsolete configuration key. Expo Asset is now a direct
pin, and the obsolete `newArchEnabled` key is removed because Expo 58 always uses the new architecture.

## Database evidence

PostgreSQL [16.16](https://www.postgresql.org/docs/release/16.16/) is the supported security release for major 16.
The Docker Hub Registry returned manifest-list digest
`sha256:38fc304aa5b136f221507ef048367b45c83eb46f171b72bb944de128966a79d6`. The amd64 image manifest resolved to
`sha256:5d522d0586817f1c679d9ae2c1952fc2989fefe65d48738982b48501c558f6ee` and the arm64 manifest resolved to
`sha256:5b14fc9616acf889e2ed93fb21c5c74a2dbc905ee73950a5bae31a0f6c81f5ce`.

The exact Linux amd64 image files were verified by digest and exercised in isolated local processes. A disposable data
directory was initialized on 16.6, populated with 38 QuizMan migrations and a separate CMS fixture row, backed up with
`pg_dump -Fc`, and started on 16.16 using that same directory. The migration count and fixture row persisted.
`pg_restore --exit-on-error` restored the dump to an empty database. The migration count and schema-only dump matched.
This rehearsal used synthetic data. Existing Compose volume names and the PostgreSQL data mount are preserved.
Supabase `SHOW server_version` equivalent confirmed 17.12 on both QuizMan projects. The game project has 26 applied
QuizMan migrations through `0026_large_grants_and_clawbacks.sql`. Supabase manages its database engine independently.
Release notes for 16.15 and 16.16 include extension and index checks that apply according to the contents of a given
existing cluster. The local fixture used the repository's extensions and schemas.

## Security findings

The baseline mobile registry audit reported six affected packages at moderate severity, from five underlying
advisories. `GHSA-c859-jr93-m5j4` and `GHSA-g3hv-75wg-m249` affect minimatch in Expo Fingerprint, which processes
project-controlled build inputs. `GHSA-4x64-245j-54h4`, `GHSA-2xp8-p559-r942`, and `GHSA-9j36-46c5-8qff` affect
the SVG CSS selector parsing stack. QuizMan renders source-defined SVG primitives and has no feature that passes a
remote SVG or CSS string to this parser. The npm overrides are scoped to the affected dependency trees. The updated
lockfiles returned zero registry audit findings and zero OSV source findings without exceptions. All five exception
entries were removed and their expiry dates were left unextended.

Trivy 0.77.0 evaluated the verified image files. The comparison counts package/advisory instances in the same scan:

| Image                         | Critical | High | Medium | Low | Unknown |
| ----------------------------- | -------: | ---: | -----: | --: | ------: |
| PostgreSQL 16.6 Alpine        |        7 |  106 |    110 |  46 |       6 |
| PostgreSQL 16.16 Alpine       |        1 |   25 |     31 |   3 |      13 |
| Directus 12.7.0 DHI candidate |        1 |   26 |      1 |   1 |       0 |

The remaining Critical PostgreSQL finding, CVE-2025-68121, is reported against Go's standard library compiled into
`gosu`. Its container startup role is privilege dropping. The advisory concerns TLS certificate verification. The
normal PostgreSQL listener runs the separate `postgres` binary, so this finding is distinct from an exposed
PostgreSQL TLS path. Container findings remain open and the scan is limited to known advisories and package metadata.

The Directus registry lists 12.7.0 as the latest stable standard release. Its `12.7.0-dhi` sibling is an alternate
runtime for the same application release. The DHI scan still reports a Critical `cross-spawn` finding and High
findings involving `tar`, `cross-spawn`, `tedious` and `ws`. Host deployment of any changed CMS image needs an
isolated trial with the Owner's licence, schema/access policies and publishing configuration. A boot entrypoint hash
can be shared across image variants and is insufficient to prove the exact deployed digest. Cloudflare's
[image management documentation](https://developers.cloudflare.com/containers/guides/image-management/) supports
registry digests under the applicable scheduling policy. A pinned Cloudflare Registry image is an option if the
external digest reference fails in an isolated test. The hosted CMS configuration still uses the current Docker Hub tag.

## Validation

The [first maintenance CI run](https://github.com/TzuChunHsu/quizman/actions/runs/49567241910) passed the workspace
frozen installation, formatting, lint, type checks, unit tests, database suite, deploy dry runs, workerd runtime smoke
and both source security scans. The PostgreSQL 16.16 suite passed 354 tests across 50 files, including seven encrypted
backup/restore tests and eight migration-path tests, including the hosted 0026 baseline. The Directus hook passed 80
offline tests covering schema setup, access policy planning and the publish hook. The CMS Worker also passed a
workerd smoke test. Complete Directus publishing and access-policy tests with a licensed running image remain open.

Mobile `npm ci` and the Expo SDK version check passed in that first CI run. The mobile type check exposed TypeScript
6's changed Node type discovery. The follow-up adds explicit Node test types and a direct Expo Asset dependency. Expo Doctor passed 20/20 checks
and the online Expo dependency check reported that dependencies were up to date after the follow-up.
The Linux workspace generated the Android native project successfully. Gradle then failed to download its distribution
because Java could not reach the network from the workspace. A separate PR workflow runs native Gradle assembly on
Linux and an unsigned Xcode simulator build on macOS. These are compilation checks. JavaScript exports and generated
projects by themselves do not prove that either native build succeeded. Store signing and device testing require
separate release credentials and test devices.

## Release boundary

GitHub Actions performs checks only. The checked-in Workers Builds policy describes `main` as the production
branch, with non-production branch builds switched off. The current repository sets `RELEASE_STAGE=closed-test`.
At that stage its deploy script serves the new build immediately on the main Workers. At `public` it uploads a
version for Owner-controlled deployment unless that run is explicitly approved. The Cloudflare dashboard required
sign-in, so live branch controls, deploy commands, secrets and rollback settings could not be verified. Keep the
maintenance branch separate from `main` until the deployment boundary is confirmed for this merge.
