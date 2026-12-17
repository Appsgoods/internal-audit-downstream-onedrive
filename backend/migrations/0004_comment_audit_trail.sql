PRAGMA foreign_keys = ON;
ALTER TABLE comments ADD COLUMN updated_at TEXT;
ALTER TABLE comments ADD COLUMN edited_at TEXT;
ALTER TABLE comments ADD COLUMN deleted_at TEXT;
ALTER TABLE comments ADD COLUMN deleted_by TEXT REFERENCES users(id);
CREATE INDEX comments_visible_idx ON comments(finding_id, deleted_at, created_at);
