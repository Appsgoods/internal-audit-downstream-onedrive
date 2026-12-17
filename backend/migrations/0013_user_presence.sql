-- Kehadiran pengguna (status online): denyut terakhir tiap pengguna yang
-- mengirim heartbeat dari aplikasi. Online = last_seen_at < 90 detik lalu.
CREATE TABLE user_presence (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_seen_at TEXT NOT NULL
);
