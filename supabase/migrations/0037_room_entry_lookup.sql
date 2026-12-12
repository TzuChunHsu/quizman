-- Bound the shared entry lookup to the current room. Existing API versions
-- need no changes. Schedule the index build during a low-write window.
CREATE INDEX entry_quotes_room_used ON economy.entry_quotes (topic_id, quote_id)
  WHERE mode = 'FRIEND_ROOM' AND used_at IS NOT NULL;
