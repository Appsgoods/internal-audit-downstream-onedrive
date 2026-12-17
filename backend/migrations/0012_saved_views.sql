-- Tampilan tersimpan (saved views) per pengguna: preset filter Daftar
-- Temuan. params berisi JSON objek string->string (parameter URL filter).
CREATE TABLE saved_views (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  params TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_saved_views_user_created ON saved_views(user_id, created_at DESC);
