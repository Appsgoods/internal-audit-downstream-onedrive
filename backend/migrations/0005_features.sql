PRAGMA foreign_keys = ON;

-- Simpan status hasil transisi secara eksplisit agar snapshot cut-off tidak perlu menebak dari teks detail.
ALTER TABLE action_plan_activities ADD COLUMN status_after TEXT;

-- Lockout login dicatat per (email + IP) agar penyerang dari jaringan lain tidak bisa mengunci akun korban.
CREATE TABLE login_attempts_v2 (
  key TEXT PRIMARY KEY,
  failed_count INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT
);

-- Notifikasi in-app
CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  finding_id TEXT REFERENCES findings(id),
  action_plan_id TEXT REFERENCES action_plans(id),
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX notifications_user_idx ON notifications(user_id, is_read, created_at);
CREATE INDEX notifications_created_idx ON notifications(created_at);

-- Metadata & penilaian risiko tambahan pada temuan
ALTER TABLE findings ADD COLUMN likelihood INTEGER;
ALTER TABLE findings ADD COLUMN impact INTEGER;
ALTER TABLE findings ADD COLUMN sumber TEXT;
ALTER TABLE findings ADD COLUMN tanggal_audit TEXT;
