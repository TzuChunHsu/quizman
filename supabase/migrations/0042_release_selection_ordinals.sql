-- Opt-in read catalog for immutable release membership. Nothing is populated automatically.
CREATE TABLE content.selection_ordinal_cells (
  release_id text NOT NULL REFERENCES content.releases ON DELETE CASCADE,
  answer_mode text NOT NULL,
  locale text NOT NULL,
  region text NOT NULL,
  difficulty text NOT NULL,
  category text NOT NULL,
  population integer NOT NULL CHECK (population > 0),
  PRIMARY KEY (release_id, answer_mode, locale, region, difficulty, category)
);

CREATE TABLE content.selection_ordinals (
  release_id text NOT NULL REFERENCES content.releases ON DELETE CASCADE,
  answer_mode text NOT NULL,
  locale text NOT NULL,
  region text NOT NULL,
  difficulty text NOT NULL,
  category text NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal >= 0),
  fact_family_id uuid NOT NULL,
  PRIMARY KEY (release_id, answer_mode, locale, region, difficulty, category, ordinal)
);

CREATE TABLE content.selection_ordinal_families (
  release_id text NOT NULL REFERENCES content.releases ON DELETE CASCADE,
  answer_mode text NOT NULL,
  locale text NOT NULL,
  region text NOT NULL,
  fact_family_id uuid NOT NULL,
  variant_count integer NOT NULL CHECK (variant_count > 0),
  variant_ids uuid[] NOT NULL CHECK (cardinality(variant_ids) <= 64),
  CHECK (cardinality(variant_ids) = CASE WHEN variant_count <= 64 THEN variant_count ELSE 0 END),
  PRIMARY KEY (release_id, answer_mode, locale, region, fact_family_id)
);

ALTER TABLE content.selection_ordinal_cells ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.selection_ordinals ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.selection_ordinal_families ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.selection_ordinal_cells FORCE ROW LEVEL SECURITY;
ALTER TABLE content.selection_ordinals FORCE ROW LEVEL SECURITY;
ALTER TABLE content.selection_ordinal_families FORCE ROW LEVEL SECURITY;
CREATE POLICY selection_ordinal_cells_api ON content.selection_ordinal_cells FOR SELECT TO ka_api USING (true);
CREATE POLICY selection_ordinals_api ON content.selection_ordinals FOR SELECT TO ka_api USING (true);
CREATE POLICY selection_ordinal_families_api ON content.selection_ordinal_families FOR SELECT TO ka_api USING (true);
GRANT SELECT ON content.selection_ordinal_cells, content.selection_ordinals, content.selection_ordinal_families TO ka_api;

-- Operator-only, invoker rights. The authorized maintenance role must be able to bypass forced RLS.
-- Build off the request path after verifying a release.
-- Reused releases resolve to their membership owner; rebuilds atomically replace that immutable catalog.
CREATE FUNCTION content.rebuild_selection_ordinals(requested_release text) RETURNS text
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
DECLARE
  owner_id text;
BEGIN
  SELECT coalesce(r.summary->>'bankMembershipReleaseId', r.release_id)
    INTO STRICT owner_id
    FROM content.releases r WHERE r.release_id = requested_release AND r.verified_at IS NOT NULL;
  PERFORM pg_advisory_xact_lock(hashtext('quizman-selection-ordinal'), hashtext(owner_id));

  DELETE FROM content.selection_ordinal_cells WHERE release_id = owner_id;
  DELETE FROM content.selection_ordinals WHERE release_id = owner_id;
  DELETE FROM content.selection_ordinal_families WHERE release_id = owner_id;

  INSERT INTO content.selection_ordinal_families
  SELECT release_id, answer_mode, locale, region, fact_family_id, count(*)::int,
         CASE WHEN count(*) <= 64 THEN array_agg(variant_id ORDER BY variant_id) ELSE ARRAY[]::uuid[] END
  FROM content.release_variants WHERE release_id = owner_id
  GROUP BY release_id, answer_mode, locale, region, fact_family_id;

  INSERT INTO content.selection_ordinals
  SELECT release_id, answer_mode, locale, region, difficulty, category,
         (row_number() OVER (PARTITION BY release_id, answer_mode, locale, region, difficulty, category
                             ORDER BY fact_family_id) - 1)::int, fact_family_id
  FROM (SELECT DISTINCT release_id, answer_mode, locale, region, difficulty, category, fact_family_id
        FROM content.release_variants WHERE release_id = owner_id) cells;

  INSERT INTO content.selection_ordinal_cells
  SELECT release_id, answer_mode, locale, region, difficulty, category, count(*)::int
  FROM content.selection_ordinals WHERE release_id = owner_id
  GROUP BY release_id, answer_mode, locale, region, difficulty, category;
  RETURN owner_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION content.rebuild_selection_ordinals(text) FROM PUBLIC, ka_api;
