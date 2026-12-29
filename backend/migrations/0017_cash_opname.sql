-- Sesi Cash Opname: Laporan Cash Opname (BA, periode/pertanggal) dan
-- Berita Acara Cash Opname Petty Cash Bulanan.
-- Nilai buku kas TIDAK disimpan — selalu dihitung live dari
-- petty_cash_transactions (konsisten dengan pola saldo di app ini).
-- Yang disimpan: snapshot fisik (denominasi), input manual SAP, penjelasan
-- perbedaan, dan tanda tangan — supaya dokumen tetap utuh sebagai artefak audit.

CREATE TABLE cash_opnames (
  id TEXT PRIMARY KEY,
  -- BA = Format BA Petty Cash (Laporan Cash Opname, periode tanggal)
  -- BULANAN = Format Cash Opname Bulanan (Berita Acara, plafond Rp2.000.000)
  jenis TEXT NOT NULL CHECK (jenis IN ('BA', 'BULANAN')),
  tanggal TEXT NOT NULL,
  -- Awal periode buku kas untuk bagian A (BA): saldo awal = mutasi sebelum tanggal ini.
  periode_awal TEXT,
  plafond INTEGER NOT NULL DEFAULT 2000000,
  -- Hitung fisik: JSON object kunci "K<nominal>"/"L<nominal>" (Kertas/Logam) -> qty.
  -- Contoh: {"K100000":9,"L200":2}. Kunci tanpa nilai dianggap 0.
  denominasi TEXT NOT NULL DEFAULT '{}',
  -- B. System SAP (manual, BA): saldo awal + masuk - keluar = saldo akhir (dihitung server).
  saldo_awal_sap INTEGER NOT NULL DEFAULT 0,
  masuk_sap INTEGER NOT NULL DEFAULT 0,
  keluar_sap INTEGER NOT NULL DEFAULT 0,
  -- Format BA pendukung
  materai INTEGER NOT NULL DEFAULT 0,
  -- JSON rows: [{"tgl":"YYYY-MM-DD","nama":"...","keperluan":"...","jumlah":100000}]
  kasbon TEXT NOT NULL DEFAULT '[]',
  -- JSON rows: [{"keterangan":"...","jumlah":50000}]
  belum_dibukukan TEXT NOT NULL DEFAULT '[]',
  -- Format Bulanan
  nota_outstanding INTEGER NOT NULL DEFAULT 0,
  -- Dana dalam proses reimburse; diisi otomatis (plafond - fisik) saat dibuat, bisa diedit.
  dana_reimburse INTEGER NOT NULL DEFAULT 0,
  -- Saldo sistem SAP pada tanggal opname (Bulanan #7; manual).
  saldo_sap INTEGER NOT NULL DEFAULT 0,
  -- Penjelasan perbedaan 4 kategori (Bulanan a-d; BA memakai teks bebas di penyebab_*):
  -- JSON rows [{"label":"Kesulitan uang kecil","nominal":0}]
  jelas_buku TEXT NOT NULL DEFAULT '[]',
  jelas_sap TEXT NOT NULL DEFAULT '[]',
  -- Penyebab selisih teks bebas (Format BA r49/r54)
  penyebab_buku TEXT,
  penyebab_sap TEXT,
  tempat TEXT,
  catatan TEXT,
  -- Tanda tangan 4 slot (nama + jabatan), JSON:
  -- [{"slot":"disetujui","nama":"","jabatan":""}, ...] slot: disetujui|diketahui|penghitung|pemegang
  ttd TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  updated_by TEXT,
  deleted_at TEXT,
  deleted_by TEXT
);

CREATE INDEX idx_cash_opnames_tanggal ON cash_opnames (tanggal);
CREATE INDEX idx_cash_opnames_jenis ON cash_opnames (jenis);
