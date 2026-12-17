-- Otorisasi OneDrive dengan delegated permission (OAuth authorization code).
-- Token HANYA hidup di backend: refresh_token tidak pernah dikirim ke frontend.
CREATE TABLE onedrive_auth (
  id TEXT PRIMARY KEY,                -- selalu 'primary' (satu akun penghubung)
  account_name TEXT,
  scope TEXT,
  access_token TEXT,
  refresh_token TEXT,
  expires_at TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL
);

-- State acak sekali pakai untuk memvalidasi callback OAuth.
CREATE TABLE onedrive_oauth_states (
  state TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);
