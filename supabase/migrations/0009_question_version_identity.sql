-- Question version identity (KI-REV-01, T02A-04, handoff B01).
--
-- A question version is identified by question_version_id, which the CMS derives from the version's whole content
-- (prompts, answer key, aliases, media hash, explanation, source). The API recomputes content_hash from the manifest
-- and refuses a known id with different content, so an edit can never be dropped silently or mutate a published row.
-- The editorial `version` number is a label: two edits saved under the same label are two distinct versions, so the
-- old UNIQUE (question_id, version) is replaced by a plain index.
--
-- Review dates and validity windows are per-release facts (a re-review must not need a new version), so they are
-- copied to content.release_variants, where candidate loading can filter on them (KI-REV-07, KI-CFG-06).

ALTER TABLE content.question_versions
  ADD COLUMN content_hash text CHECK (content_hash IS NULL OR content_hash ~ '^[0-9a-f]{64}$');
ALTER TABLE content.question_versions DROP CONSTRAINT question_versions_question_id_version_key;
CREATE INDEX question_versions_by_question ON content.question_versions (question_id, version);

ALTER TABLE content.release_variants
  ADD COLUMN valid_from  timestamptz,
  ADD COLUMN valid_to    timestamptz,
  ADD COLUMN verified_at timestamptz;
UPDATE content.release_variants rv
SET valid_from = qv.valid_from, valid_to = qv.valid_to, verified_at = qv.verified_at
FROM content.answer_variants av JOIN content.question_versions qv USING (question_version_id)
WHERE av.variant_id = rv.variant_id;

-- Published content rows are immutable. 0002 guarded five tables with ops.forbid_mutation(); this replaces those
-- triggers so the one permitted update (the one-time backfill of content_hash on a version published before this
-- migration) can pass, and extends the guard to aliases and negatives, which 0002 left unguarded.
DROP TRIGGER qv_immutable ON content.question_versions;
DROP TRIGGER pv_immutable ON content.prompt_versions;
DROP TRIGGER av_immutable ON content.answer_variants;
DROP TRIGGER vo_immutable ON content.variant_options;
DROP TRIGGER mv_immutable ON content.media_versions;

CREATE OR REPLACE FUNCTION content.forbid_content_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Nested IFs: the record fields only exist on question_versions, and one SQL boolean is not short-circuited.
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'question_versions' THEN
    IF to_jsonb(OLD) ->> 'content_hash' IS NULL AND to_jsonb(NEW) ->> 'content_hash' IS NOT NULL
       AND (to_jsonb(OLD) - 'content_hash') = (to_jsonb(NEW) - 'content_hash') THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'content.% is immutable (%)', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['question_versions', 'prompt_versions', 'answer_variants', 'variant_options',
                           'answer_aliases', 'answer_negatives', 'media_versions'] LOOP
    EXECUTE format('CREATE TRIGGER %I_immutable BEFORE UPDATE OR DELETE ON content.%I
                    FOR EACH ROW EXECUTE FUNCTION content.forbid_content_mutation()', t, t);
  END LOOP;
END $$;
