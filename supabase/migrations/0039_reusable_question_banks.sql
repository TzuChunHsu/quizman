-- Full question membership lives in one verified release. Reused releases point to it in one hop.
CREATE TABLE content.question_banks (
  bank_hash text PRIMARY KEY CHECK (bank_hash ~ '^[0-9a-f]{64}$'),
  owner_release_id text NOT NULL UNIQUE REFERENCES content.releases(release_id)
);

ALTER TABLE content.releases
  ADD COLUMN bank_owner_release_id text REFERENCES content.question_banks(owner_release_id),
  ADD CONSTRAINT releases_bank_owner_matches_summary CHECK (
    bank_owner_release_id IS NOT DISTINCT FROM (summary->>'bankMembershipReleaseId')
    AND bank_owner_release_id IS DISTINCT FROM release_id
  );

ALTER TABLE content.question_banks ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.question_banks FORCE ROW LEVEL SECURITY;
CREATE POLICY question_banks_read ON content.question_banks FOR SELECT TO ka_api USING (true);
CREATE POLICY question_banks_publish ON content.question_banks FOR INSERT TO ka_api WITH CHECK (true);
GRANT SELECT, INSERT ON content.question_banks TO ka_api;
