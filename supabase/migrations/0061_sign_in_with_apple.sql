-- Sign in with Apple token revocation (ADR 0035, docs/ACCOUNT_DELETION_BOUNDARY.md). Forward-only and additive.
--
-- * One row per player who signed in with Apple natively and whose app sent the one-time authorization code. The API
--   exchanges the code at Apple and keeps only Apple's refresh token, sealed with AES-GCM under the Worker secret
--   APPLE_SIGNIN_TOKEN_KEY (the database never sees the key). The sealed token is cleared once it is revoked.
-- * The account deletion job revokes the token at Apple (best effort, bounded retries); a deletion never waits for it.
-- * Code deployed before this migration answers FEATURE_UNAVAILABLE for the code route and skips the revocation step
--   (services/api/src/services/schema-caps.ts appleSignInTokensAvailable).

CREATE TABLE ops.apple_signin_tokens (
  user_id          uuid PRIMARY KEY,
  apple_sub        text NOT NULL CHECK (length(apple_sub) BETWEEN 1 AND 255),
  client_id        text NOT NULL CHECK (length(client_id) BETWEEN 3 AND 155),
  -- base64url(iv || AES-GCM ciphertext); NULL after a successful revocation
  token_sealed     text CHECK (token_sealed IS NULL OR length(token_sealed) BETWEEN 16 AND 8192),
  status           text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED', 'FAILED')),
  revoke_attempts  int NOT NULL DEFAULT 0 CHECK (revoke_attempts BETWEEN 0 AND 100),
  last_attempt_at  timestamptz,
  revoked_at       timestamptz,
  stored_at        timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'REVOKED') = (revoked_at IS NOT NULL)),
  CHECK (status <> 'REVOKED' OR token_sealed IS NULL)
);
CREATE TRIGGER apple_signin_tokens_touch BEFORE UPDATE ON ops.apple_signin_tokens
  FOR EACH ROW EXECUTE FUNCTION ops.touch_updated_at();
-- the deletion job looks for rows that still hold a token
CREATE INDEX apple_signin_tokens_pending ON ops.apple_signin_tokens (last_attempt_at NULLS FIRST)
  WHERE token_sealed IS NOT NULL;

-- ---------------------------------------------------------------- access: API runtime role only
ALTER TABLE ops.apple_signin_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.apple_signin_tokens FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ops.apple_signin_tokens FROM PUBLIC, anon, authenticated;
CREATE POLICY api_all ON ops.apple_signin_tokens TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON ops.apple_signin_tokens TO ka_api;
