-- Topic presentation (Owner addendum 2026-12-11 topics & analytics §1, §9, NEW-TOPIC-01/02/06).
-- release_topics already carries cover_media_id (0002); this adds the list thumbnail and the per-topic choices the
-- Owner asked to manage from Directus. Every value is part of a published release, so covers and flags follow the
-- normal versioned publish and roll back with it. Media rows are the approved, content-hashed media_versions.
ALTER TABLE content.release_topics
  ADD COLUMN cover_thumb_media_id uuid REFERENCES content.media_versions,
  ADD COLUMN featured_rank        int CHECK (featured_rank BETWEEN 1 AND 20),
  ADD COLUMN show_play_count      boolean NOT NULL DEFAULT true,
  ADD COLUMN show_pass_rate       boolean NOT NULL DEFAULT false;
ALTER TABLE content.release_topics
  ADD CONSTRAINT release_topics_cover_media_fk FOREIGN KEY (cover_media_id) REFERENCES content.media_versions;

-- Public play counts read distinct players per topic; this keeps that a short index scan.
CREATE INDEX topic_progress_players ON game.topic_progress (topic_id, user_id);
