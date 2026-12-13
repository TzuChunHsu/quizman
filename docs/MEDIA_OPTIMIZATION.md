# Media optimization

## Current path and shipped changes

`ka-publish` reads source metadata and asks Directus to render WebP with the existing focal-point and aspect-ratio behavior. The API rejects unsupported WebP headers, over-limit outputs and unauthorized staff. It hashes the derivative and stores only references and metadata in PostgreSQL. The CMS already stores source relationships and a `rights_ref` for editorial review.

The renderer now rejects malformed dimensions, sources over 40 megapixels or sides over 12,000 pixels before issuing a transformation. Existing quality steps and output resolutions are retained. The editorial process note marks covers above 150 KB, thumbnails above 60 KB and the general image output above 300 KB for review. A 300 KB threshold covers the current shared question-image type, which includes detailed figures. Separate standard and detailed profiles, cosmetic derivative targets, an asset-wide report and systematic EXIF/decoder verification remain open.

For a known SHA-256 object, the R2 binding makes one Class B HEAD in place of one Class B GET; a new object makes HEAD plus a conditional Class A PUT. The Workers API sends an explicit `If-None-Match: *` condition. A local Miniflare race verified one writer succeeds and the existing bytes remain intact. This removes requesting the existing object body on duplicate uploads; it does not reduce the steady Class B operation count. The local adapter keeps its existing hash lookup path. No new migration, service or price tier is required.

## Delivery and client behavior

The current bucket serves both topic derivatives and restricted question media via signed API links. The Worker validates the key and expiry under one signature before reading storage, and the response remains private with a maximum freshness of 300 seconds, additionally capped by the signature lifetime. Browser revalidation after expiration continues to require a fresh signed link. The former archive prefix stays blocked. HMAC protection makes the link a bearer capability until expiry. Immediate takedown of existing signed URLs requires an explicit revocation mechanism; removing an origin object alone cannot invalidate private bytes already served.

Native `expo-image` disk entries can outlive HTTP expiration. Question images consequently load with cache policy `none` and reset on a new signed URL. Topic covers still use their existing signed, bucketed URLs with memory/disk cache. No exact 100 MB cache cap is claimed. Device tests, catalog pagination, image failure UX, thumbnail prefetch, native memory pressure and platform eviction still need evidence.

Public assets can move to an approved separate public namespace/bucket behind a custom domain. Keep drafts, originals, question images and backups on private delivery. Review takedown/purge propagation before stable shared cache identities, and use a live authorization decision before restricted cache hits. Both request and operation counts are needed even though R2 internet egress has no charge.

## Validation and rollback

Directus unit tests cover format, crop, source limit, quality fallback and size notes. API integration tests cover authorization, link expiry, bounded private freshness and upload deduplication. A Cloudflare dashboard sample, real R2 billing sample, and native iOS/Android test are separate acceptance evidence. Revert the code increment to restore prior behavior. Existing object keys, metadata and clients remain compatible.

- [Cloudflare R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)
- [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [Expo Image cache behavior](https://docs.expo.dev/versions/latest/sdk/image/#caching-images)

## Paginated cosmetics

The mobile shelf now requests 24 visible cosmetics at a time from the authenticated catalog route, and asks for the next page only when the player taps the button. Category filtering runs on the server to keep categories usable across pages. The cursor uses the active release and the stable `(sort, item_id)` order; when the release changes, start a fresh query. Ownership and sale-window visibility match the existing route. The mobile top-up screen requests store products without downloading cosmetic rows. Earlier mobile builds can still use the full catalog response.

This bounds rows returned to the new mobile client without requiring a schema migration. The SQL still uses the existing indexes, so a future much larger catalog needs query-plan evidence before a dedicated ordering index is added. The launch shelf still uses its existing lightweight illustrations. Public art/CDN publication, thumbnail derivatives, native image budgets and device profiling are separate checks.
