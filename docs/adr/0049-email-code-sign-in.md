# ADR 0049: Email sign-in and binding with a 6-digit code

Status: accepted (Owner request, 2026-12-31), OWN-1231-02. Ships dark: `auth.providers.email` defaults to off, and
the hosted project cannot mail players until the Owner connects a mail sender. No migration, no new dependency, no new
secret in a Worker or in the app.

## Context

The Owner wants a sign-in method for players who do not want to use Google or Apple. An email address also works on both
platforms, which Apple sign-in does not. Supabase Auth already issues every session, so a separate login system would
only add password storage, token rotation and recovery to look after.

## Decision

1. **A code, no password.** The player enters an address, receives six digits and enters them. The same two steps sign
   in on another phone. There is nothing to forget, leak or reset.
2. **Binding keeps the user id.** A guest calls `updateUser({ email })` and `verifyOtp({ type: 'email_change' })`.
   Supabase clears `is_anonymous` on the same user, so the API treats the account as registered without a change.
   An email-bound account therefore has the same rights as a Google or Apple one: ranked, leaderboards, top-ups.
3. **A new player is a guest first, on a separate client.** For an unknown address, the welcome screen opens a
   draft client in memory, signs it in anonymously, binds the address there and hands the session over once the code is
   right. `signInWithOtp` with user creation is never used: it stores the address on an unconfirmed user at once,
   and a player who gave up, played as a guest and later tried to bind the same address would be refused.
4. **Conflicts follow guest rule 4.** `email_exists` opens the existing choice: stay, or switch after a second
   confirmation. The guest session stays on the phone, and nothing is merged. The same code from a provider link
   (the Google or Apple account uses an address that is already on another QuizMan account) is now a conflict too,
   instead of an English error.
5. **The address cannot be removed or added in the Account Center.** A code reaches the account while any linked provider
   uses the same address, so removing it would promise something untrue. Adding an address to a registered account
   needs codes from the old and the new address (secure email change), which this form does not ask for.
6. **Mail goes through Cloudflare Email Sending over SMTP**, configured in Supabase. The Workers Paid plan the account
   already uses includes 3,000 mails a month, then USD 0.35 per 1,000. The built-in Supabase sender delivers only to
   project members, two mails an hour. Another SMTP provider can replace it without a change in the app.
7. **One template for three mails**, `supabase/templates/email-code.html`. It holds the code and no link, so a mail
   scanner that opens links cannot use the code up.
   Its header picture is loaded from `https://quizman.codegi.org/assets/mail/code-mail.jpg` (the quizmanWeb repository);
   the mail stays complete without it.

## Activation (Owner)

In this order. Never paste the token into a chat, an issue or this repository.

1. **Cloudflare → Compute → Email Service → Email Sending → Onboard Domain:** `mail.codegi.org`. It adds records on
   `cf-bounce.mail.codegi.org`, `cf-bounce._domainkey.mail.codegi.org` and `_dmarc.mail.codegi.org` only. Do not
   onboard `codegi.org` itself; nothing of Songla changes. Check the daily limit shown there and ask for more if it is
   lower than the sign-ins expected at launch.
2. **Cloudflare → API token** with the single permission "Email Sending: Edit".
3. **Supabase (project `quizman`) → Authentication → Emails → SMTP Settings:** sender `noreply@mail.codegi.org`, name
   考考你, host `smtp.mx.cloudflare.net`, port `465`, username `api_token`, password: the token. Minimum interval per
   user: 60 seconds.
4. **Authentication → Emails → Templates:** paste `supabase/templates/email-code.html` into "Magic link or OTP",
   "Change email address" and "Confirm sign up", with the subject `考考你驗證碼：{{ .Token }}`. All three are needed.
5. **Authentication → Sign In / Providers → Email:** enabled, "Confirm email" on, code length 6, expiry 600 seconds (the mail
   says 10 minutes).
6. **Authentication → Rate Limits:** emails per hour, 30 by default. Keep it below the Cloudflare daily limit.
7. **Test before showing the button:** a build of this version against a release with `auth.providers.email` on, with
   Gmail, Yahoo, Outlook and iCloud addresses. Check the spam folder as well.
8. **Publish** `auth.providers.email = true` (CMS, settings group `auth`). Add email to the privacy policy, the store
   listing text and the App Review notes in the same step.

Rollback: publish the switch off. Accounts already bound by email then have no sign-in button on a new phone, so
after launch turn it off only for an outage.

## Verification

- `apps/mobile/src/lib/email-auth.test.ts`: the flow on fake clients, input cleaning, wording.
- Run once on 2026-12-31 with the real `supabase-js` against a local Supabase Auth v2.201.0 (release binary, PostgreSQL 16,
  local SMTP sink): bind, wrong code, lost answer, sign-in on a second client, taken address, switch and return to the
  guest, abandoned address, new player.
- The same day in the web preview with the local API: welcome sign-in, bind and switch; `game.profiles.is_guest` turned
  false on the same user id.
- **Not run:** the hosted project, Cloudflare delivery, a phone, and Google or Apple on an address that is already bound.

## Known limits

- Creating accounts is cheaper with email than with Google or Apple. Watch referral rewards and ranked for multiple
  accounts; there is no CAPTCHA (ADR 0035).
- A stranger who knows the public key can start a sign-up for someone else's address, which reserves it unconfirmed. The
  owner of the address gets in through "switch" with a code, and Supabase drops the stranger's password.
- The address of a deleted account stays in Supabase Auth for 14 days (ADR 0050, needs migration 0073).
