-- Versi sesi naik setiap password berubah, sehingga JWT lama langsung ditolak.
ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 1;
