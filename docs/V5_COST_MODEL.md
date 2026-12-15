# QuizMan V5 Reproducible Cost Model (100 – 100,000 DAU, Part I: I04)

## Pricing Basis (Official Published Rates, USD/month)

- **Cloudflare Workers Paid**: $5/mo base (includes 10M requests, 30M CPU-ms); overage $0.30/M requests, $0.02/M CPU-ms.
- **Cloudflare Durable Objects**: Included in Workers Paid base (1M requests, 400K GB-s); overage $0.15/M requests, $12.50/M GB-s duration (hibernated sockets incur 0 active duration billing).
- **Cloudflare R2**: Free 10 GB-mo, 1M Class A, 10M Class B; overage $0.015/GB-mo, $4.50/M Class A, $0.36/M Class B, **$0 egress**.
- **Supabase**: Free ($0/mo, 500 MB DB, 5 GB egress, no automatic daily backups/PITR) -> Pro ($25/mo, 8 GB DB, 250 GB egress, 7-day daily backups; PITR add-on starts at +$100/mo; DB storage overage $0.125/GB-mo, egress overage $0.09/GB).

## Assumptions per DAU

- 30 API requests/DAU/day, 20 questions answered/DAU/day, 15% play Category Survival (avg 25 turns/match).
- Average player lifetime seen fact families: 1,000 (V4 PG rows: ~64 KB/user; V5 sparse bitmap: ~2 KB/user — **96.9% reduction**).
- Theme assets served via R2 + CDN (90% cache hit rate, 0 R2 egress fee).

## Monthly Cost Projection: V4 vs. V5 (USD / month)

|     DAU | Active Monthly Base (~5x DAU) | V4 DB Storage (Exposures) | V5 DB Storage (Bitmaps) | V4 Est. Total / mo | V5 Est. Total / mo | Primary Upgrade Threshold                                       |
| ------: | ----------------------------: | ------------------------: | ----------------------: | -----------------: | -----------------: | --------------------------------------------------------------- |
|     100 |                           500 |                     32 MB |                    1 MB |            $0 – $5 |            $0 – $5 | Free tier / Workers Paid ($5)                                   |
|   1,000 |                         5,000 |                    320 MB |                   10 MB |                $30 |                $30 | Supabase Pro ($25) + Workers ($5) for daily backups             |
|   5,000 |                        25,000 |                    1.6 GB |                   50 MB |                $35 |                $31 | Comfortable within Supabase Pro 8 GB & Workers Paid             |
|  10,000 |                        50,000 |                    3.2 GB |                  100 MB |                $52 |                $38 | V4 approaches DB/egress growth; V5 stays well under 8 GB        |
|  50,000 |                       250,000 |                   16.0 GB |                  500 MB |               $195 |               $110 | V4 hits Supabase DB overage + compute upgrade; V5 saves ~$85/mo |
| 100,000 |                       500,000 |                   32.0 GB |                  1.0 GB |               $420 |               $235 | PITR (+$100) + dedicated compute recommended at >=50K DAU       |

## Hidden Costs & Upgrade Gates

- **Supabase Free Plan** has NO automatic backups or PITR — production launch requires Supabase Pro ($25/mo) or verified encrypted R2 backup runner.
- **DO WebSocket Hibernation**: V5 keeps zero polling loops so DO duration remains minimal even during 8s consensus votes.
- **No paid AI API per turn**: V5 deduplication is 100% deterministic on server; zero per-turn LLM billing.
