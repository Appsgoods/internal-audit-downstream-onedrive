PRAGMA foreign_keys = ON;

-- Jejak verifikasi & penutupan di level temuan (audit-grade).
ALTER TABLE findings ADD COLUMN verified_by TEXT REFERENCES users(id);
ALTER TABLE findings ADD COLUMN verified_at TEXT;
ALTER TABLE findings ADD COLUMN closed_by TEXT REFERENCES users(id);
ALTER TABLE findings ADD COLUMN closed_at TEXT;
ALTER TABLE findings ADD COLUMN revision_note TEXT;

-- Snapshot versi temuan untuk kebutuhan restore versi oleh Admin.
CREATE TABLE IF NOT EXISTS finding_versions (
  id TEXT PRIMARY KEY,
  finding_id TEXT NOT NULL REFERENCES findings(id),
  snapshot TEXT NOT NULL,
  changed_by TEXT REFERENCES users(id),
  changed_by_nama TEXT,
  reason TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS finding_versions_finding_idx ON finding_versions(finding_id, created_at);

-- Aktivitas level temuan (verifikasi/revisi/tutup/restore), terpisah dari aktivitas Action Plan.
CREATE TABLE IF NOT EXISTS finding_activities (
  id TEXT PRIMARY KEY,
  finding_id TEXT NOT NULL REFERENCES findings(id),
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  actor_role TEXT NOT NULL,
  activity_type TEXT NOT NULL,
  detail TEXT,
  status_after TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS finding_activities_finding_idx ON finding_activities(finding_id, created_at);
