-- Kaitkan audit_logs ke temuan agar UI dapat menampilkan Nomor Laporan audit
-- dan judul temuan. Kolom nullable: log non-temuan tetap NULL.
ALTER TABLE audit_logs ADD COLUMN finding_id TEXT;
CREATE INDEX IF NOT EXISTS audit_logs_finding_idx ON audit_logs(finding_id, created_at);

-- Backfill log lama yang detailnya masih memuat UUID temuan
-- (mis. "Mengedit temuan ID: <uuid>") agar langsung bisa ditelusuri.
UPDATE audit_logs
SET finding_id = substr(details, instr(details, 'ID: ') + 4, 36)
WHERE details LIKE '%ID: %'
  AND substr(details, instr(details, 'ID: ') + 4, 36) IN (SELECT id FROM findings);
