-- Push notifications (Owner 2026-12-31, ADR 0049). The CMS owns the wording, the schedule and the switches and sends them
-- through signed /internal/push routes; the scheduled tick of the API sends through the Expo push service.
-- Additive: nothing is sent until the Owner turns push_settings.enabled on.

-- one phone of one player. A token belongs to whoever signed in on that phone last.
CREATE TABLE game.push_devices (
  token        text PRIMARY KEY CHECK (token ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,128}\]$'),
  user_id      uuid NOT NULL REFERENCES game.profiles,
  platform     text NOT NULL CHECK (platform IN ('android', 'ios')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  -- the app reports itself once per start, so this is also "last opened"
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_devices_user ON game.push_devices (user_id);

-- At most one row: the switches that apply to every notification. The first save creates it; a migration must not, or a
-- backup could no longer be restored into a freshly migrated database. No row means everything is off.
CREATE TABLE game.push_settings (
  id             boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled        boolean NOT NULL DEFAULT false,
  daily_cap      int NOT NULL DEFAULT 1 CHECK (daily_cap BETWEEN 1 AND 5),
  -- whether a friend's invitation counts towards daily_cap
  invites_capped boolean NOT NULL DEFAULT true,
  -- minutes after midnight in Taipei; nothing is sent from quiet_from until quiet_to
  quiet_from     int NOT NULL DEFAULT 1320 CHECK (quiet_from BETWEEN 0 AND 1439),
  quiet_to       int NOT NULL DEFAULT 540 CHECK (quiet_to BETWEEN 0 AND 1439),
  updated_by     text,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE game.push_rules (
  push_id     uuid PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('FRIEND_INVITE', 'DAILY', 'SEASON_END', 'CUSTOM')),
  enabled     boolean NOT NULL DEFAULT false,
  title       text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 40),
  body        text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 120),
  screen      text CHECK (screen IS NULL OR screen ~ '^[A-Z]{3,20}$'),
  audience    text NOT NULL DEFAULT 'ALL' CHECK (audience IN ('ALL', 'REGISTERED', 'GUESTS')),
  platform    text CHECK (platform IS NULL OR platform IN ('android', 'ios')),
  -- whole Taipei days since the player last opened the app
  idle_min    int NOT NULL DEFAULT 0 CHECK (idle_min BETWEEN 0 AND 365),
  idle_max    int CHECK (idle_max IS NULL OR idle_max BETWEEN 0 AND 365),
  -- DAILY and SEASON_END
  send_minute int CHECK (send_minute IS NULL OR send_minute BETWEEN 0 AND 1439),
  weekdays    int[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}' CHECK (weekdays <@ '{1,2,3,4,5,6,7}'::int[]),
  days_before int[] NOT NULL DEFAULT '{}' CHECK (cardinality(days_before) <= 5),
  -- CUSTOM
  send_at     timestamptz,
  -- DAILY: an optional season for the notification itself
  starts_at   timestamptz,
  ends_at     timestamptz,
  priority    int NOT NULL DEFAULT 50 CHECK (priority BETWEEN 0 AND 100),
  sent        bigint NOT NULL DEFAULT 0,
  opened      bigint NOT NULL DEFAULT 0,
  failed      bigint NOT NULL DEFAULT 0,
  last_sent_at timestamptz,
  updated_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (idle_max IS NULL OR idle_max >= idle_min),
  CHECK (kind NOT IN ('DAILY', 'SEASON_END') OR send_minute IS NOT NULL),
  CHECK (kind <> 'CUSTOM' OR send_at IS NOT NULL)
);

-- One row per player and occasion, written before anything is sent: a tick that dies never sends the same thing twice.
-- Kept 14 days (services/push.ts); the totals above stay.
CREATE TABLE game.push_sends (
  send_id    uuid PRIMARY KEY,
  push_id    uuid NOT NULL,
  user_id    uuid NOT NULL REFERENCES game.profiles,
  -- the occasion: a day, a season countdown, an invitation or 'once'
  period     text NOT NULL,
  day        date NOT NULL,
  state      text NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING', 'SENT', 'CHECKED', 'FAILED')),
  -- [{"token": "...", "id": "..."}] until the receipts are read
  tickets    jsonb,
  created_at timestamptz NOT NULL,
  opened_at  timestamptz,
  UNIQUE (push_id, period, user_id)
);
CREATE INDEX push_sends_user_day ON game.push_sends (user_id, day);
CREATE INDEX push_sends_open ON game.push_sends (state, created_at) WHERE state IN ('PENDING', 'SENT');
CREATE INDEX push_sends_age ON game.push_sends (created_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['game.push_devices', 'game.push_settings', 'game.push_rules', 'game.push_sends'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
    EXECUTE format('CREATE POLICY api_all ON %s TO ka_api USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON game.push_devices, game.push_rules, game.push_sends TO ka_api;
GRANT SELECT, INSERT, UPDATE ON game.push_settings TO ka_api;
