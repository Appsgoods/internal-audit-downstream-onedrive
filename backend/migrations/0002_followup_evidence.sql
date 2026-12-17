PRAGMA foreign_keys = ON;

CREATE TABLE evidence_files (
  id TEXT PRIMARY KEY,
  action_plan_id TEXT NOT NULL REFERENCES action_plans(id),
  finding_id TEXT NOT NULL REFERENCES findings(id),
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  r2_key TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  content_type TEXT,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  created_at TEXT NOT NULL
);
CREATE INDEX evidence_plan_idx ON evidence_files(action_plan_id);
CREATE INDEX evidence_finding_idx ON evidence_files(finding_id);

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  finding_id TEXT NOT NULL REFERENCES findings(id),
  action_plan_id TEXT REFERENCES action_plans(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  content TEXT NOT NULL CHECK (length(trim(content)) > 0),
  created_at TEXT NOT NULL
);
CREATE INDEX comments_finding_idx ON comments(finding_id);
CREATE INDEX comments_plan_idx ON comments(action_plan_id);

ALTER TABLE action_plans ADD COLUMN verified_by TEXT REFERENCES users(id);
ALTER TABLE action_plans ADD COLUMN verified_at TEXT;
ALTER TABLE action_plans ADD COLUMN verification_note TEXT;
ALTER TABLE action_plans ADD COLUMN updated_at TEXT;
ALTER TABLE findings ADD COLUMN updated_at TEXT;
