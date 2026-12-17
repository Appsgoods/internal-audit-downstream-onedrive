-- Pengaturan tampilan aplikasi (key-value). Diisi oleh Super Admin dan
-- dibaca semua pengguna login: kunci "display" berisi JSON
-- { dashboard_sections: {...}, findings_columns: {...} }.
CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);
