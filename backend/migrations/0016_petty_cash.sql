-- Buku Petty Cash: pencatatan keluar/masuk uang.
-- Saldo selalu diturunkan (total MASUK - total KELUAR dari transaksi aktif),
-- tidak pernah disimpan — konsisten dengan pola atk_transactions.

CREATE TABLE petty_cash_transactions (
  id TEXT PRIMARY KEY,
  tanggal TEXT NOT NULL,
  jenis TEXT NOT NULL CHECK (jenis IN ('MASUK', 'KELUAR')),
  nominal INTEGER NOT NULL CHECK (nominal > 0),
  keterangan TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  deleted_by TEXT
);

CREATE INDEX idx_petty_cash_tanggal ON petty_cash_transactions (tanggal);
CREATE INDEX idx_petty_cash_jenis ON petty_cash_transactions (jenis);
