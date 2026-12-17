-- Private, idempotent read receipts; no timestamps, message bodies, or aliased external identity.
CREATE TABLE game.announcement_reads (
  user_id uuid NOT NULL REFERENCES game.profiles (user_id) ON DELETE CASCADE,
  release_id text NOT NULL,
  announcement_id uuid NOT NULL,
  PRIMARY KEY (user_id, release_id, announcement_id),
  FOREIGN KEY (release_id, announcement_id)
    REFERENCES content.release_announcements (release_id, announcement_id) ON DELETE CASCADE
);
CREATE INDEX announcement_reads_by_notice ON game.announcement_reads (release_id, announcement_id);
ALTER TABLE game.announcement_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE game.announcement_reads FORCE ROW LEVEL SECURITY;
REVOKE ALL ON game.announcement_reads FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON game.announcement_reads TO ka_api;
CREATE POLICY announcement_reads_api ON game.announcement_reads TO ka_api USING (true) WITH CHECK (true);

-- Normal account deletion and restore tombstone replay both update deleted_at. The API takes this same
-- profile lock before marking a notice, so either the tombstone removes the receipt or a late writer is refused.
CREATE FUNCTION game.forget_announcement_reads_on_deletion() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  DELETE FROM game.announcement_reads WHERE user_id = NEW.user_id;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION game.forget_announcement_reads_on_deletion() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION game.forget_announcement_reads_on_deletion() TO ka_api;
CREATE TRIGGER forget_announcement_reads_on_deletion
  AFTER UPDATE OF deleted_at ON game.profiles
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION game.forget_announcement_reads_on_deletion();
