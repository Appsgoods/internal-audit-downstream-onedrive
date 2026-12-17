-- Langkah 2: import massal temuan (POST /api/findings/import).
-- Kolom baru yang belum ada di skema utama; kolom lama dipakai ulang agar
-- tidak duplikat: no_laporan, nama_pt, judul, faktor_penyebab (Penyebab),
-- indikasi_risiko (Dampak), rekomendasi, nilai_temuan, action_plan,
-- tanggal_audit (Tanggal), prioritas (turunan risk_level: High->Tinggi,
-- Medium->Sedang, Low->Rendah), action_plans.target_tanggal (Due Date).
ALTER TABLE findings ADD COLUMN urutan TEXT NOT NULL DEFAULT '';
ALTER TABLE findings ADD COLUMN risk_level TEXT CHECK (risk_level IN ('High', 'Medium', 'Low'));
ALTER TABLE findings ADD COLUMN follow_up_status TEXT NOT NULL DEFAULT 'Progress';
ALTER TABLE findings ADD COLUMN management_response TEXT;
ALTER TABLE findings ADD COLUMN department TEXT;
ALTER TABLE findings ADD COLUMN pic_name TEXT;
ALTER TABLE findings ADD COLUMN done_date TEXT;

-- Indeks dedup sesuai kunci import: No.Laporan + Urutan + Judul (trim + lowercase).
CREATE INDEX IF NOT EXISTS findings_import_dedup_idx
  ON findings (lower(trim(coalesce(no_laporan, ''))), lower(trim(urutan)), lower(trim(judul)));
