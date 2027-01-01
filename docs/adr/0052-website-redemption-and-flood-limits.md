# ADR 0052: Codes on the website, none in the iPhone app, and flood limits

Status: accepted (Owner request, 2027-01-01), OWN-0101-03. Migration 0076. Replaces the iOS part of ADR 0027.

## Context

App Store Guideline 3.1.1 forbids an app's own mechanisms, such as license keys, to unlock content, and names in-game
currency as something in-app purchase is for. It says nothing about free promotion codes, so a code field in the iPhone
app is a review risk without a clear rule. Well-known games let iPhone players redeem on their website instead.
Guideline 3.1.3(b) allows multi-platform games to give access to items from a website when they are also sold in the
app; 汪鑽 are. The Owner also asked for protection of the website and the game against malicious traffic.

## Decision

1. **The iPhone app has no code entry.** `src/components/redeem-page.android.tsx` is the page; every other build gets an empty
   redirect. `flags.customRedeemIos` is gone: a switch that could open a hidden entry after review would itself break
   Guideline 2.5.19. The server serves the app route to Android only. Android keeps its entry and pays at once.
2. **The website leaves the reward in the in-game mailbox.** `POST /v1/web/redeem` uses the code up under the same
   limits, budget and lockout as the app, and writes one `game.redemption_mail` row. The claim pays through the same
   function under the same ledger key (`REDEEM`, redemption id), so nothing can be paid twice. The mail has no end date,
   and a trigger keeps a claimed mail claimed.
3. **The website never starts an account.** It serves players who exist: Google, Apple or a 6-digit email code, which is
   requested with `create_user: false`. Signing in with an unused Google or Apple
   account makes an empty Supabase Auth user, which would then block linking that account in the app, so the API removes
   it at once (`cleanup.forget_unused_login`: no player row, at most one hour old, not a guest).
4. **Only our page, with a person in front of it.** CORS answers `WEB_ORIGIN` only, under `/v1/web/` only, without
   credentials. Each redemption needs a fresh Cloudflare Turnstile token of our host name and form. Without
   `TURNSTILE_SECRET` the route is closed.
5. **Flood limits in front of everything.** Two Workers rate limiting bindings: 2,000 requests a minute per network
   address, checked before the token and the database, and 300 a minute per signed-in account. They are wide on purpose:
   a mobile carrier puts many players behind one address. They fail open, because the limits of each feature in
   PostgreSQL stay as they are.
6. **Two gaps closed on the way.** Per-address limits now count an IPv6 connection by its /64, because one connection
   can use any address in it. A game socket that sends more than 200 messages in 10 seconds is closed before its
   messages reach the room's queue.

## What this does not do

- Turnstile protects the website form. The Android route has no human check; there the lockout after 5 wrong codes, 20
  tries an hour per account and 60 per network apply.
- The bindings count per Cloudflare location, not worldwide, and a request they refuse still counts as a Worker request.
  Volumetric attacks are Cloudflare's own DDoS protection, which is always on.

- Codes by email are limited by Supabase Auth only: one a minute per address, and an hourly total for the project that
  the app shares. Only addresses of existing accounts get a mail.

## Alternatives

- One mail campaign per redemption: every mailbox read would scan them all, and campaigns need a staff approval.
- Typing a player id on the website without signing in: anybody could redeem, and use up codes, for somebody else.
