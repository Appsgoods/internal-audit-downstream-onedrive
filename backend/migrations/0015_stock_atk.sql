PRAGMA foreign_keys = ON;

/*
 * Tabel ATK Items - Data master 70 barang ATK
 * Referensi dari file Excel STOCK ATK - (Monitoring).xlsx
 */
CREATE TABLE atk_items (
  id TEXT PRIMARY KEY,
  no_barang INTEGER UNIQUE NOT NULL,
  merk TEXT NOT NULL,
  nama_barang TEXT NOT NULL,
  uom TEXT NOT NULL,
  stok_awal INTEGER NOT NULL DEFAULT 0,
  stok_minimum INTEGER NOT NULL DEFAULT 0,
  catatan TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  updated_by TEXT
);

-- Indeks untuk pencarian dan validasi unique
CREATE INDEX idx_atk_items_no_barang ON atk_items(no_barang);
CREATE INDEX idx_atk_items_merk ON atk_items(merk);
CREATE INDEX idx_atk_items_nama ON atk_items(nama_barang);
CREATE INDEX idx_atk_items_active ON atk_items(is_active);

/*
 * Tabel ATK Transactions - Riwayat transaksi masuk/keluar
 * Setiap transaksi mengurambah/mengurangi stok items
 */
CREATE TABLE atk_transactions (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES atk_items(id),
  tanggal TEXT NOT NULL,
  jenis TEXT NOT NULL CHECK (jenis IN ('MASUK', 'KELUAR')),
  qty INTEGER NOT NULL CHECK (qty > 0),
  peminta_penerima TEXT,
  keterangan TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  deleted_by TEXT
);
-- Tanggal tidak boleh di masa depan divalidasi di aplikasi
-- (SQLite menolak date('now') non-deterministik dalam CHECK constraint).

-- Indeks untuk query transaksi per barang
CREATE INDEX idx_atk_transactions_item_id ON atk_transactions(item_id);
CREATE INDEX idx_atk_transactions_jenis ON atk_transactions(jenis);
CREATE INDEX idx_atk_transactions_tanggal ON atk_transactions(tanggal);
CREATE INDEX idx_atk_transactions_deleted ON atk_transactions(deleted_at);

-- Seed data awal dari STOCK_ATK_Control.xlsx (sheet MASTER & TRANSAKSI):
-- 70 barang (atk-001..atk-070) dan transaksi KELUAR lama yang memiliki nomor
-- barang valid. Satu baris transaksi Excel bertanggal 12/10/2026 tanpa nomor
-- barang (KELUAR 1, Handrofo) dikecualikan karena tidak bisa merujuk item (FK).
-- Saldo/status/saran beli diturunkan aplikasi dari stok_awal + transaksi.
INSERT OR IGNORE INTO atk_items (id, no_barang, merk, nama_barang, uom, stok_awal, stok_minimum, catatan, is_active, created_at, updated_at, created_by, updated_by) VALUES
('atk-001', 1, 'Joyko', 'Binder Clips 200', 'Pcs', 24, 5, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-002', 2, 'Joyko', 'Binder Clips 105 M', 'Box', 12, 3, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-003', 3, 'Joyko', 'Binder 260', 'Pcs', 8, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-004', 4, 'V-Tec', 'Binder Clips 200', 'Pcs', 7, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-005', 5, 'V-Tec', 'Binder Clips 107', 'Box', 18, 3, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-006', 6, 'V-Tec', 'Binder Clips 155', 'Pcs', 13, 3, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-007', 7, 'Kenko', 'Binder Clips 107', 'Box', 4, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-008', 8, 'Sunwell', 'Blinder Clips 105', 'Box', 1, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-009', 9, 'Joyko', 'IM-42 (Index & Mark)', 'Pcs', 64, 20, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-010', 10, 'Joyko', 'Memo Stick 77x76 mm', 'Pack', 6, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-011', 11, 'Joyko', 'Memo Stick 127x77 mm', 'Pack', 2, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-012', 12, 'Sunwell', 'Sticky Note', 'Pack', 1, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-013', 13, 'So', 'Sharpener (Penghapus)', 'Pcs', 1, 0, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-014', 14, 'Joyko', 'Stapler HD-50 Orange', 'Pcs', 1, 0, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-015', 15, 'Joyko', 'Stapler HD-10 Green', 'Pcs', 1, 0, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-016', 16, 'Joyko', 'Stapler HD-10 Yellow', 'Pcs', 1, 0, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-017', 17, 'Max', 'Stapler HD-50 Gray', 'Pcs', 1, 0, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-018', 18, 'Kenko', 'Stapler HD-10 Blue', 'Pcs', 2, 0, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-019', 19, 'Etona', 'Staples 24/6', 'Box', 2, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-020', 20, 'Etona', 'Stapler No.10', 'Box', 13, 3, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-021', 21, 'Great Wall', 'Staples 24/6', 'Box', 2, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-022', 22, 'Stabilo', 'Penghapus Hitam', 'Pcs', 2, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-023', 23, 'Snowman', 'Pulpen V5', 'Pcs', 11, 3, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-024', 24, 'Staedtler', 'Pensil Biru', 'Pcs', 9, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-025', 25, 'Snowman', 'Pulpen V-1', 'Pcs', 12, 3, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-026', 26, 'Zebra', 'Kokoro Pulpen', 'Pcs', 4, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-027', 27, 'Faber Castell', 'Pensil', 'Pcs', 4, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-028', 28, 'Snowman', 'Pulpen V-7', 'Pcs', 3, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-029', 29, 'Snowman', 'Spidol Hitam', 'Pcs', 5, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-030', 30, 'Snowman', 'Spidol Biru', 'Pcs', 4, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-031', 31, 'Snowman', 'Spidol Silver', 'Pcs', 1, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-032', 32, 'Snowman', 'Spidol Gold', 'Pcs', 1, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-033', 33, 'Stabilo', 'Stabilo Hijau', 'Pcs', 1, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-034', 34, 'Stabilo', 'Stabilo Kuning', 'Pcs', 2, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-035', 35, 'Pilot', 'Pulpen G-2', 'Pcs', 12, 3, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-036', 36, 'Staedtler', 'Penghapus Putih', 'Pcs', 3, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-037', 37, 'Nachi', 'Lakban kuning 24 mm', 'Pcs', 1, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-038', 38, 'Bazic', 'Lakban putih besar', 'Pcs', 1, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-039', 39, 'Kenko', 'Lakban hitam besar', 'Pcs', 1, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-040', 40, 'Kenko', 'Cutter Blades', 'Pcs', 18, 3, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-041', 41, 'Epson', 'Tinta 664 Cyan (Biru)', 'Btl', 1, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-042', 42, 'Epson', 'Tinta 664 Yellow', 'Btl', 1, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-043', 43, 'Epson', 'Tinta 664 Magenta', 'Btl', 1, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-044', 44, 'Paperline', 'Buku tulis A6', 'Pcs', 3, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-045', 45, 'Paperline', 'Buku Tulis Q P', 'Pcs', 4, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-046', 46, 'Paperline', 'Buku tulis E P', 'Pcs', 1, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-047', 47, 'Art Star', 'Cover Buffalo 21,5 x 33 cm (biru)', 'Pcs', 100, 20, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-048', 48, 'Phyton', 'Kertas Buffalo Super 21,5 x 33 cm (Hijau)', 'Pcs', 100, 20, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-049', 49, 'K&C', 'Plastik bening 21,5 x 33 cm', 'Pcs', 100, 20, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-050', 50, 'Clear Holder', 'IM-02 242x350 mm (Map Bening biru)', 'Pcs', 4, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-051', 51, 'Clear Holder', 'IM-02 242x350 mm (Map Bening Hijau)', 'Pcs', 2, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-052', 52, 'Executive', 'Amplop Coklat 235 x 345 mm', 'Pcs', 79, 20, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-053', 53, 'Executive', 'Amplop Besar Coklat', 'Pcs', 98, 20, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-054', 54, 'Executive', 'Amplop Coklat 185 x 270 mm', 'Pcs', 92, 20, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-055', 55, '-', 'Kertas A4', 'Pcs', 16, 3, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-056', 56, '-', 'Kertas F4', 'Pcs', 7, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-057', 57, 'Bantex', 'Bantex Hitam', 'Pcs', 6, 0, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-058', 58, '-', 'Kertas Cover Biru Muda', 'Lbr', 18, 3, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-059', 59, '-', 'Kertas Cover Kuning', 'Lbr', 84, 20, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-060', 60, 'Joyko', 'Ring Plastik Combo Warna Hitam', 'Pcs', 150, 20, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-061', 61, 'Tam', 'Map Batik', 'Pcs', 13, 3, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-062', 62, 'Clear Holder', 'IM-02 242x350 mm (Map Bening Putih)', 'Pcs', 1, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-063', 63, 'Doremi', 'Cover Plastik Bening 21,5 x 33 cm', 'Pcs', 81, 20, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-064', 64, 'Sieco', 'Map Batik', 'Pcs', 2, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-065', 65, 'Bantex', 'Biru', 'Pcs', 1, 0, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-066', 66, 'Kiky', 'Map Batik', 'Pcs', 21, 5, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-067', 67, 'Kingco', 'Map Kuning', 'Pcs', 2, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-068', 68, 'Djago Super', 'Map Kuning', 'Pcs', 1, 2, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-069', 69, 'Paperline', 'Amplop Putih', 'Pcs', 42, 5, NULL, 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system'),
('atk-070', 70, 'Joyko', 'Ring Plastik Combo Warna Hitam (BESAR)', 'Pcs', 100, 20, 'Masuk 09/12/2026', 1, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', 'system', 'system');
INSERT OR IGNORE INTO atk_transactions (id, item_id, tanggal, jenis, qty, peminta_penerima, keterangan, created_at, updated_at) VALUES
('atk-trx-001', 'atk-055', '2026-09-03', 'KELUAR', 1, 'Handrofo', 'Print Report', '2026-09-03T00:00:00.000Z', '2026-09-03T00:00:00.000Z'),
('atk-trx-002', 'atk-059', '2026-09-04', 'KELUAR', 11, 'Hendrik', 'Untuk Report', '2026-09-04T00:00:00.000Z', '2026-09-04T00:00:00.000Z'),
('atk-trx-003', 'atk-049', '2026-09-04', 'KELUAR', 11, 'Hendrik', 'Untuk Report', '2026-09-04T00:00:00.000Z', '2026-09-04T00:00:00.000Z'),
('atk-trx-004', 'atk-060', '2026-09-04', 'KELUAR', 11, 'Hendrik', 'Untuk Report', '2026-09-04T00:00:00.000Z', '2026-09-04T00:00:00.000Z'),
('atk-trx-005', 'atk-010', '2026-09-04', 'KELUAR', 1, 'Handrofo', 'Untuk Kirim Report', '2026-09-04T00:00:00.000Z', '2026-09-04T00:00:00.000Z'),
('atk-trx-006', 'atk-066', '2026-09-07', 'KELUAR', 1, 'Anniy', NULL, '2026-09-07T00:00:00.000Z', '2026-09-07T00:00:00.000Z'),
('atk-trx-007', 'atk-060', '2026-09-08', 'KELUAR', 1, 'Handrofo', 'Untuk Report', '2026-09-08T00:00:00.000Z', '2026-09-08T00:00:00.000Z'),
('atk-trx-008', 'atk-009', '2026-10-14', 'KELUAR', 1, 'Hendrik', 'Untuk Report', '2026-10-14T00:00:00.000Z', '2026-10-14T00:00:00.000Z'),
('atk-trx-009', 'atk-049', '2026-10-14', 'KELUAR', 5, 'Hendrik', 'Untuk Report', '2026-10-14T00:00:00.000Z', '2026-10-14T00:00:00.000Z'),
('atk-trx-010', 'atk-060', '2026-10-14', 'KELUAR', 5, 'Hendrik', 'Untuk Report', '2026-10-14T00:00:00.000Z', '2026-10-14T00:00:00.000Z'),
('atk-trx-011', 'atk-059', '2026-10-14', 'KELUAR', 5, 'Hendrik', 'Untuk Report', '2026-10-14T00:00:00.000Z', '2026-10-14T00:00:00.000Z'),
('atk-trx-012', 'atk-023', '2026-10-26', 'KELUAR', 1, 'Handrofo', NULL, '2026-10-26T00:00:00.000Z', '2026-10-26T00:00:00.000Z'),
('atk-trx-013', 'atk-044', '2026-10-27', 'KELUAR', 1, 'Handrofo', NULL, '2026-10-27T00:00:00.000Z', '2026-10-27T00:00:00.000Z'),
('atk-trx-014', 'atk-059', '2026-12-02', 'KELUAR', 6, 'Yuda', 'Untuk Report', '2026-12-02T00:00:00.000Z', '2026-12-02T00:00:00.000Z'),
('atk-trx-015', 'atk-049', '2026-12-02', 'KELUAR', 5, 'Yuda', 'Untuk Report', '2026-12-02T00:00:00.000Z', '2026-12-02T00:00:00.000Z'),
('atk-trx-016', 'atk-060', '2026-12-02', 'KELUAR', 5, 'Yuda', 'Untuk Report', '2026-12-02T00:00:00.000Z', '2026-12-02T00:00:00.000Z'),
('atk-trx-017', 'atk-023', '2026-12-05', 'KELUAR', 1, 'Yuda', NULL, '2026-12-05T00:00:00.000Z', '2026-12-05T00:00:00.000Z'),
('atk-trx-018', 'atk-023', '2026-12-24', 'KELUAR', 1, 'Handrofo', NULL, '2026-12-24T00:00:00.000Z', '2026-12-24T00:00:00.000Z');
