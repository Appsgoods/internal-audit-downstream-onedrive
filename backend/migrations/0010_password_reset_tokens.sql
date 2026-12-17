-- Token reset password: hanya hash SHA-256 yang disimpan; token asli hanya
-- ada di tautan yang dibuat manual oleh Super Admin (Admin) untuk dibagikan
-- lewat kanal pemilik akun. Berlaku 1 jam dan sekali pakai.
CREATE TABLE password_reset_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX password_reset_tokens_hash_idx ON password_reset_tokens(token_hash);
CREATE INDEX password_reset_tokens_user_idx ON password_reset_tokens(user_id, used_at);
