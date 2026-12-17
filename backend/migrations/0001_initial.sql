PRAGMA foreign_keys = ON;

-- Tabel pengguna
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  nama TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('Admin', 'Auditor', 'PIC')),
  departemen TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX users_role_idx ON users(role);
CREATE INDEX users_active_idx ON users(is_active);

-- Tabel temuan
CREATE TABLE findings (
  id TEXT PRIMARY KEY,
  nomor TEXT NOT NULL UNIQUE,
  judul TEXT NOT NULL,
  deskripsi TEXT NOT NULL,
  faktor_penyebab TEXT,
  indikasi_risiko TEXT,
  rekomendasi TEXT,
  prioritas TEXT NOT NULL DEFAULT 'Sedang'
    CHECK (prioritas IN ('Tinggi', 'Sedang', 'Rendah')),
  status TEXT NOT NULL DEFAULT 'Open'
    CHECK (status IN ('Open', 'In Progress', 'Menunggu Verifikasi', 'Perlu Perbaikan', 'Closed')),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX findings_status_idx ON findings(status);
CREATE INDEX findings_created_by_idx ON findings(created_by);
CREATE INDEX findings_prioritas_idx ON findings(prioritas);
CREATE INDEX findings_nomor_idx ON findings(nomor);

-- Tabel action plan
CREATE TABLE action_plans (
  id TEXT PRIMARY KEY,
  finding_id TEXT NOT NULL REFERENCES findings(id),
  tindakan TEXT NOT NULL,
  jenis TEXT NOT NULL DEFAULT 'Korektif'
    CHECK (jenis IN ('Korektif', 'Preventif')),
  pic_id TEXT NOT NULL REFERENCES users(id),
  target_tanggal TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Belum Jalan'
    CHECK (status IN ('Belum Jalan', 'Jalan', 'Selesai', 'Terverifikasi', 'Perlu Perbaikan')),
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX action_plans_pic_idx ON action_plans(pic_id);
CREATE INDEX action_plans_finding_idx ON action_plans(finding_id);
CREATE INDEX action_plans_deadline_idx ON action_plans(target_tanggal);
CREATE INDEX action_plans_status_idx ON action_plans(status);

-- Rate limit login (Bab 11) - bukan fitur, hanya infrastruktur keamanan
CREATE TABLE login_attempts (
  email TEXT PRIMARY KEY,
  failed_count INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT
);
