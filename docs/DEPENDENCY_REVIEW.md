# Dependency review

See the [2026-12-15 maintenance audit](DEPENDENCY_MAINTENANCE_2026-12-15.md) for current pins and scan results.

Reviewed 2026-12-10. Policy: [ADR 0010](adr/0010-dependency-baseline.md). Run lockfile and container scans manually from GitHub Actions
(`.github/workflows/osv.yml`). Gitleaks still runs on PRs and pushes to main. The **Approved** column is for the Owner and is empty until signed.

## Scan results (actually executed, 2026-12-10)

| Tool                   | Version / digest                                         | Target                                            | Result                                                                                                                                                                                                                                         |
| ---------------------- | -------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OSV-Scanner            | `ghcr.io/google/osv-scanner:v2.7.1@sha256:a70ffffc…4cde` | `pnpm-lock.yaml`, `apps/mobile/package-lock.json` | First run: **100 known vulnerabilities in 16 packages** (4 critical, 22 high), mostly transitive via hono 4.10, wrangler 4.50 (undici, ws, sharp, zod 3), vitest 3 (tinypool). After the upgrades below: **0 open**, 2 accepted (table below). |
| Gitleaks               | `zricethezav/gitleaks:v8.30.1@sha256:c00b6bd0…b7f`       | working tree + full git history                   | 1 finding: the test-only HS256 key in `services/api/test/helpers.ts` (not a credential) → allow-listed by exact value in `.gitleaks.toml`. Re-scan: no leaks.                                                                                  |
| npm/pnpm audit         | —                                                        | —                                                 | not used (OSV covers the same advisories).                                                                                                                                                                                                     |
| OSV-Scanner image mode | v2.7.1 (verified Windows release checksum)               | Existing Postgres and Directus images             | Postgres 16.6 Alpine returned 215 findings (9 Critical, 46 High). Directus 12.7.0 returned 13 findings (10 High). Both scans exited 1. The pins are existing local baselines. Upgrade and rescan before staging.                               |
| OSV-Scanner image mode | v2.7.1                                                   | Evaluated Supabase Auth v2.199.0 image            | 24 findings (1 Critical, 12 High), exit 1. Excluded from the Windows stack. See ADR 0012.                                                                                                                                                      |

## Upgrades made because of the scan

| Package                                                                       | From        | To              | Why                                                                      |
| ----------------------------------------------------------------------------- | ----------- | --------------- | ------------------------------------------------------------------------ |
| hono                                                                          | 4.10.8      | 4.13.24         | 45 advisories fixed in 4.13.7+ (same major)                              |
| @hono/node-server                                                             | 1.19.6      | 2.1.11          | GHSA-rmxm-3fg6-px4f fixed only in 2.x; used by the local dev server only |
| wrangler                                                                      | 4.50.0      | 4.172.1         | GHSA-36p8-mvp6-cv38 and transitive undici/ws/sharp/zod 3                 |
| vitest                                                                        | 3.2.7       | 4.1.12          | GHSA-82fw-gwwq-j7x9, tinypool, @vitest/mocker (dev only)                 |
| zod                                                                           | 4.1.13      | 4.6.7           | GHSA-mrhx-c7xc-m3w5                                                      |
| postgres, jose, tsx, fast-check, typescript-eslint, @cloudflare/workers-types | patch/minor | latest in major | keep current                                                             |

After upgrading, all typecheck, lint and test suites (including DB integration) were re-run and pass. One code change
was needed: `ok()` in `services/api/src/lib/http.ts` got an explicit `Response` return type (TS7056 with the newer
hono types).

## Accepted exceptions (time-boxed in `osv-scanner.toml`, expire 2027-01-31)

| Advisory                                 | Package          | Path                                                | Reachability                                                                                | Decision                                          |
| ---------------------------------------- | ---------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| GHSA-c859-jr93-m5j4, GHSA-g3hv-75wg-m249 | minimatch 10.2.6 | `expo@58.1.2` → `@expo/fingerprint@0.22.0` (latest) | build-time tool only; glob patterns come from the project, not users; not in the app bundle | accept until Expo ships a fix; re-check at expiry |

## Direct dependencies

| Package                                                                                                                                                               | Version                                        | Licence           | Used by                         | Purpose                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ----------------- | ------------------------------- | ------------------------------------------------- |
| hono                                                                                                                                                                  | 4.13.24                                        | MIT               | api                             | HTTP routing on Workers                           |
| @hono/node-server                                                                                                                                                     | 2.1.11                                         | MIT               | api (dev)                       | local Node server                                 |
| postgres                                                                                                                                                              | 3.4.11                                         | Unlicense         | db, api                         | PostgreSQL driver (works on Workers + Hyperdrive) |
| jose                                                                                                                                                                  | 6.3.1                                          | MIT               | api                             | JWT/JWKS verification                             |
| zod                                                                                                                                                                   | 4.6.7                                          | MIT               | shared, api, realtime, qb       | schemas and validation                            |
| fast-check                                                                                                                                                            | 4.11.0                                         | MIT               | game-engine (dev)               | property-based tests                              |
| wrangler                                                                                                                                                              | 4.172.1                                        | MIT OR Apache-2.0 | api, realtime, invite-web (dev) | Workers dev/deploy CLI                            |
| @cloudflare/workers-types                                                                                                                                             | 4.20260702.1                                   | MIT OR Apache-2.0 | Workers packages (dev)          | types                                             |
| typescript                                                                                                                                                            | 5.9.3                                          | Apache-2.0        | all (dev)                       | compiler (7.x exists; not adopted — new major)    |
| vitest                                                                                                                                                                | 4.1.12                                         | MIT               | all (dev)                       | tests                                             |
| tsx                                                                                                                                                                   | 4.23.15                                        | MIT               | scripts (dev)                   | run TS scripts                                    |
| eslint, @eslint/js                                                                                                                                                    | 9.39.5                                         | MIT               | root (dev)                      | lint (10.x exists; not adopted)                   |
| typescript-eslint                                                                                                                                                     | 8.75.0                                         | MIT               | root (dev)                      | lint                                              |
| prettier                                                                                                                                                              | 3.6.2                                          | MIT               | root (dev)                      | format                                            |
| globals                                                                                                                                                               | 16.5.0                                         | MIT               | root (dev)                      | lint globals                                      |
| expo                                                                                                                                                                  | 58.1.2                                         | MIT               | mobile                          | app runtime (SDK 58)                              |
| expo-router, expo-audio, expo-haptics, expo-image, expo-secure-store, expo-crypto, expo-linking, expo-localization, expo-constants, expo-web-browser, expo-status-bar | ~58.x (Expo-managed ranges, exact in lockfile) | MIT               | mobile                          | navigation, feedback, storage, crypto             |
| react / react-dom                                                                                                                                                     | 19.3.0                                         | MIT               | mobile                          | UI                                                |
| react-native                                                                                                                                                          | 0.88.2                                         | MIT               | mobile                          | UI                                                |
| react-native-reanimated 4.7.1, -worklets 0.13.0, -gesture-handler ~3.3.0, -screens ~4.31.0, -safe-area-context ~5.11.1                                                |                                                | MIT               | mobile                          | Expo-router peers                                 |
| @react-native-async-storage/async-storage                                                                                                                             | 2.2.0                                          | MIT               | mobile                          | query cache persistence                           |
| @supabase/supabase-js                                                                                                                                                 | 2.120.0                                        | MIT               | mobile                          | auth only (no direct table access)                |
| @tanstack/react-query                                                                                                                                                 | 5.108.7                                        | MIT               | mobile                          | server state                                      |
| zustand                                                                                                                                                               | 5.1.0                                          | MIT               | mobile                          | local state                                       |

Mobile uses the `~` ranges that `npx expo install` chooses so Expo modules stay on SDK 58. The lockfile pins exact
versions, and CI installs with `npm ci`.

## Expo development client (T01-02, 2026-12-10)

| Package         | Version | Licence | Used by      | Purpose                                  |
| --------------- | ------- | ------- | ------------ | ---------------------------------------- |
| expo-dev-client | 58.0.22 | MIT     | mobile (dev) | Native development launcher and Metro UI |

The CI-pinned OSV-Scanner scanned both lockfiles and reported `No issues found` after filtering the two existing
`minimatch` advisories above. `npm audit --omit=dev` reported the same advisories through `@expo/fingerprint` and
`expo`. See [ADR 0011](adr/0011-expo-development-client.md).

## Splash screen (NEW-UI-01, 2026-12-11)

| Package            | Version  | Licence | Used by | Purpose                                             |
| ------------------ | -------- | ------- | ------- | --------------------------------------------------- |
| expo-splash-screen | ~58.0.15 | MIT     | mobile  | Native launch screen from the brand icon (ADR 0016) |

`npm audit --omit=dev` in `apps/mobile` reports the same 3 moderate `minimatch` advisories through
`@expo/fingerprint` before and after adding it (already accepted above); no new findings. OSV-Scanner runs in CI.

## UI redesign toolkit (NEW-UI-20, 2026-12-11)

| Package             | Version | Licence | Used by      | Purpose                                                                       |
| ------------------- | ------- | ------- | ------------ | ----------------------------------------------------------------------------- |
| react-native-svg    | 15.16.0 | MIT     | mobile       | Original icon set and resource marks (ADR 0018); Expo SDK 58's pinned version |
| expo-font           | 58.0.12 | MIT     | mobile       | Loads the bundled display face QuizMan Block (already transitive via `expo`)  |
| react-native-web    | 0.21.4  | MIT     | mobile (dev) | Web preview for screenshots only (ADR 0018); never shipped                    |
| @expo/metro-runtime | 58.0.19 | MIT     | mobile (dev) | Metro web runtime for the same preview                                        |

Font: QuizMan Round, a renamed subset of jf open huninn 2.1 (SIL OFL 1.1), see `docs/ASSET_RIGHTS.md` FONT-01.

Scans on 2026-12-11 in the cloud container:

- **OSV-Scanner 2.7.1 did not run to completion**: the container's network policy refuses `api.osv.dev`
  (`Forbidden (agent proxy)`), so it reported 0 findings without querying anything. This is **not** a clean result.
  CI (GitHub Actions) runs the real scan once Actions billing is restored.
- `npm audit` in `apps/mobile` (registry.npmjs.org advisories): 6 moderate, 0 high, 0 critical.
  - 3 × `minimatch` through `expo` → `@expo/fingerprint`: the existing accepted exception above.
  - 3 × `css-what` 6.2.2 through `react-native-svg` → `css-select` 5.2.2: GHSA-4x64-245j-54h4 (selector
    delimiters re-emitted), GHSA-2xp8-p559-r942 and GHSA-9j36-46c5-8qff (deep nesting exhausts the stack). Reachable
    only through `SvgCss` / `SvgXml` parsing of untrusted CSS. The app draws icons with SVG primitives from its own
    code and never parses SVG or CSS strings, so the path is not reachable. Accepted until 2027-03-31
    (`osv-scanner.toml`); re-check when react-native-svg moves to css-select 6.

## Infrastructure pins

| Item                   | Pin                                                                                                                                                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub Actions         | `actions/checkout` v7.0.1 `3d3c42e5…`, `actions/setup-node` v7.2.0 `8fccf151…`, `pnpm/action-setup` v6.1.1 `73e46992…`, `actions/upload-artifact` v7.0.2 `cf430e03…`, `actions/cache` v6.1.0 `55cc8345…` (commit SHAs; the cache action restores download caches only, never build outputs) |
| Postgres image         | `postgres:16.16-alpine@sha256:38fc304a…9d6`                                                                                                                                                                                                                                                 |
| Directus image         | `directus/directus:12.7.0@sha256:f197911d…f2a7`                                                                                                                                                                                                                                             |
| Directus (CMS staging) | `docker.io/directus/directus:12.7.0` pulled by Cloudflare Containers, same release as above; digest pin applies to `infra/directus/Dockerfile` ([ADR 0019](adr/0019-directus-on-cloudflare-containers.md))                                                                                  |
| Scanners               | digests above                                                                                                                                                                                                                                                                               |

## Directus licence finding (needs the Owner)

Checked on 2026-12-11 by running Directus 12.7.0 locally against Postgres with the ka-publish hook loaded from a
storage location, the way the CMS container loads it from R2. Without a licence key Directus applies its built-in
Core entitlements (`DIRECTUS_CORE_LICENSE` in `@directus/license`): 25 active collections, 3 seats, 5 flows, and
`custom_permission_rules_enabled: false`, which refuses every permission that lists fields other than `*` or has a
filter, validation or preset (`@directus/api` `services/permissions.js`). QuizMan's schema has 29 collections and the
access versions 0001–0003 contain 126 such permissions, so an unlicensed CMS stops at the 26th collection
(`ka-publish setup failed: collections limit exceeded`) and cannot create its roles.

Directus's pricing page (read 2026-12-11) lists the Open Innovation Grant: free self-hosting with no feature limits for
organisations under US$5M annual revenue and fewer than 50 employees. The paid Core plan has the same limits as no key.
The Owner applies (docs/OWNER_SETUP_REQUIRED.md C0) and sets the key as the `quizman-cms` secret
`DIRECTUS_LICENSE_KEY`; the Worker passes it to Directus as `LICENSE_KEY` and refuses to start the container without
it (services/cms/src/directus-env.ts). Core also requires telemetry to Directus; whether the Grant changes that is not
verified.

### Follow-up 2026-12-17: permission rules without a licence

The access versions now hold 45 custom rules. `ka-publish` tries to install them natively; when Directus refuses one
(`RESOURCE_RESTRICTED`), it installs the plain form of each such row and enforces the declared rule itself in filter
events on every create, read, update and delete (`infra/directus/extensions/ka-publish/src/guard.js`). With a licence
that includes custom rules the native rows return and the guard does nothing extra. `KA_ACCESS_RULES` forces `native`
or `hook`; the default is `auto`. The collection and seat caps are not something the hook can or should work around,
so the Grant key stays required in production.

CI installs the `directus@12.7.0` npm package (the same release as the pinned image) into a temporary folder for the
runtime test only; it is not added to any lockfile or shipped.

## 2026-12-12 integration · ADR 0024

| Mobile dependency              | Pinned version | Licence    | Purpose                    | Approved |
| ------------------------------ | -------------- | ---------- | -------------------------- | -------- |
| expo-system-ui                 | 58.0.7         | MIT        | Android appearance         | Pending  |
| expo-sharing                   | 58.0.24        | MIT        | Native share sheet         | Pending  |
| react-native-view-shot         | 6.1.1          | MIT        | Capture result PNG         | Pending  |
| react-native-google-mobile-ads | 17.6.0         | Apache-2.0 | Rewarded video and consent | Pending  |

Local pnpm audit reported zero findings. Mobile npm audit reported six moderate affected packages, zero high or critical.
The five underlying advisory IDs for minimatch and css-what are already tracked in osv-scanner.toml.
No new exceptions added. Review at the next compatible patch and before the exceptions expire.
Native transitive binaries, Gitleaks and OSV CI results remain separate checks.

## 2026-12-17 · ADR 0030 (self-hosted IAP, step 1)

| API dependency                  | Pinned version | Licence | Purpose                                               | Approved |
| ------------------------------- | -------------- | ------- | ----------------------------------------------------- | -------- |
| @apple/app-store-server-library | 3.1.0          | MIT     | Verify Apple-signed transactions, notifications, OCSP | Pending  |

Alternatives considered: keep RevenueCat (the Owner chose to replace it), a separate Node.js runtime for Apple's library
(not needed: it runs in workerd with a lazy import), and hand-written verification with `jose` plus Web Crypto (kept
as the fallback below). Maintained by Apple (github.com/apple/app-store-server-library-node).

Transitive runtime packages it adds: jsonwebtoken 9.0.3, jsrsasign 11.1.5, node-fetch 2.7.0, base64url 3.0.1 (all MIT).
`pnpm audit --prod` on 2026-12-17: no known vulnerabilities. OSV-Scanner and Gitleaks run in CI on the PR.

Risk: npm marks jsrsasign 11.1.5 (the newest release, 2026-08-14) "no longer maintained". Apple's library uses it to
read Apple's certificate extensions and to build and parse OCSP requests; signatures and chains use Node's
`crypto.X509Certificate`. Mitigation: exact pins, OSV-Scanner on every PR, and the wrapper in
`services/api/src/services/apple/verifier.ts` isolates the library. Full assessment and the decision path if an
advisory appears: ADR 0030, "Risks". No replacement in IAP-01.

Root certificate: Apple Root CA - G3 is pinned by SHA-256 in `roots.ts`; the CI security job downloads Apple's
published file and fails unless it matches byte for byte (`tools/apple/verify-root-online.mjs`).

Load-time constraint: jsrsasign generates random values while loading, which workerd forbids at module scope, so the
library must be imported lazily. The runtime smoke (real deploy bundle in workerd) fails if that regresses.

Bundle (2026-12-17, after merging main): API 404.8 KiB to 572.3 KiB gzip (+41 %), other Workers unchanged. The runtime smoke now enforces a 2 MiB gzip budget per Worker.

## 2026-12-18 · ADR 0032 (self-hosted IAP, step 3)

| Mobile dependency | Pinned version | Licence | Purpose                                                    | Approved                 |
| ----------------- | -------------- | ------- | ---------------------------------------------------------- | ------------------------ |
| expo-iap          | 6.7.3          | MIT     | StoreKit 2 purchases for the native provider (IAP-05 only) | Owner 2026-12-18 (merge) |

Maintained by hyodotdev (github.com/hyodotdev/openiap), built on the OpenIAP spec. No runtime npm dependencies; the
two Amazon peers are optional and not installed. Its iOS pod pulls OpenIAP 4.4.1 through Swift Package Manager.

Why it is excluded from autolinking: when linked, expo-iap registers an app-delegate subscriber that starts a StoreKit
transaction observer at launch. Two observers (RevenueCat and OpenIAP) in one app could both see a transaction. The
committed `package.json` therefore sets `expo.autolinking.exclude: ["expo-iap"]`, so the default, closed-test and
production binaries contain no expo-iap code; only the `native-iap` EAS profile removes the exclusion
(`apps/mobile/scripts/native-iap-linking.mjs`, tested in CI). The JavaScript is loaded only after
`requireOptionalNativeModule('ExpoIap')` finds the native module.

Alternatives: `react-native-iap` (same maintainers, Nitro modules, larger native surface), RevenueCat's own StoreKit
(the Owner chose to replace RevenueCat), a hand-written Expo module (more native code to own). `npm audit` on
2026-12-18: no known vulnerabilities; OSV-Scanner and Gitleaks run in CI.

API: no new dependency. The App Store Server API client signs its ES256 token with Web Crypto; every signed payload it
receives is verified with `@apple/app-store-server-library` (ADR 0030).

## 2026-12-18 · ADR 0035 (native Sign in with Apple)

| Mobile dependency         | Pinned version | Licence | Purpose                                           | Approved                         |
| ------------------------- | -------------- | ------- | ------------------------------------------------- | -------------------------------- |
| expo-apple-authentication | ~58.0.3        | MIT     | Native Sign in with Apple sheet on iOS (ADR 0035) | Owner 2026-12-18 (login request) |

Maintained by Expo as part of the SDK; the version is the one listed in `expo/bundledNativeModules.json` for SDK 58.
No runtime npm dependencies. On Android it is present but never called (`nativeAppleAvailable` is iOS only).
Alternatives: the existing web OAuth sheet (App Review expects the native sheet), a hand-written Expo module.

API: no new dependency. The Sign in with Apple client secret is signed with Web Crypto (ES256) and stored refresh
tokens are sealed with Web Crypto AES-GCM.

## 2026-12-18 · ADR 0037 (極限攻防 voice input)

| Mobile dependency       | Pinned version | Licence | Purpose                                                   | Approved                                |
| ----------------------- | -------------- | ------- | --------------------------------------------------------- | --------------------------------------- |
| expo-notifications      | 58.1.12        | MIT     | Push permission, device token and taps (ADR 0049)         | Owner request 2026-12-31                |
| expo-speech-recognition | ~58.2.0        | MIT     | Native speech-to-text button for typed answers (ADR 0037) | Owner 2026-12-18 (語音輸入：加原生按鈕) |

Expo module by jamsch (github.com/jamsch/expo-speech-recognition), no runtime npm dependencies, peer dependencies
expo, react and react-native only. It wraps Apple Speech (`SFSpeechRecognizer`) and Android `SpeechRecognizer`; the
config plugin adds `NSMicrophoneUsageDescription`, `NSSpeechRecognitionUsageDescription` and `RECORD_AUDIO` with
zh-TW texts in `app.json`. QuizMan never records or stores audio; recognition is the platform's. Alternatives: the
keyboard's own microphone (no button, no permission; the Owner chose the button), a hand-written Expo module.

## 2026-12-22 · plist override (GHSA-rwwr-mcmf-whxp)

OSV-Scanner reports the advisory (8.7) for `plist` 3.1.1, reached through `expo-sharing` → `@expo/config-plugins` →
`xcode` → `simple-plist`. It is a build-time tool and not in the app bundle. `apps/mobile/package.json` overrides it to
5.0.1, the version the scanner lists as fixed. 5.x is an ES module: `require()` of it needs Node 22.12 or later, which
CI uses. A parse and stringify round trip through `simple-plist` and loading `xcode` were checked. Remove the override
when `simple-plist` moves to a fixed version.

## 2026-12-28 · LevelPlay (LIVEOPS-05 / LIVEOPS-06)

`unity-levelplay-mediation@9.5.0` is the Unity React Native bridge (Unity Terms of Service per bundled LICENSE).
It peers on React and React Native. It pins mediation SDK 9.8.0 on Android and 9.8.0.0 on iOS.
The Expo plugin adds Unity Ads via unityads-adapter 5.17.0 / IronSourceUnityAdsAdapter 5.14.0.0 and
Android Play services ads identifier 18.0.1 and app set 16.0.2. Review native licenses, manifests,
consent and adapter versions with each release. The bridge autolinks even when requests are disabled.
`npm audit --omit=dev` in apps/mobile reported one high finding in the existing node-forge graph.
Updating the lock from 1.4.5 to 1.6.0 cleared it (zero findings). This scan covers npm packages only.
Native builds, SDK privacy review and registered-device tests remain release gates. See ADR 0048.

The 9.5.0 iOS bridge imports React Native's removed RCTImageView.h in an unrelated native ad view.
The mobile postinstall script removes that single unused import, including for ad-disabled builds.
It stops on a different bridge version or a reference to the class. Reassess and remove the fix when
upgrading the bridge. No changes are made to rendering or reward callbacks.
