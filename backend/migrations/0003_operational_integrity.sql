PRAGMA foreign_keys = ON;

ALTER TABLE findings ADD COLUMN no_laporan TEXT;
ALTER TABLE findings ADD COLUMN periode TEXT;
ALTER TABLE findings ADD COLUMN nama_pt TEXT;
ALTER TABLE findings ADD COLUMN action_plan TEXT;
ALTER TABLE findings ADD COLUMN tipe_risiko TEXT NOT NULL DEFAULT 'Operasional';
ALTER TABLE findings ADD COLUMN nilai_temuan REAL NOT NULL DEFAULT 0;

CREATE TABLE master_pt (
  id TEXT PRIMARY KEY,
  nama TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  user_nama TEXT NOT NULL,
  user_role TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX audit_logs_created_idx ON audit_logs(created_at);
CREATE INDEX audit_logs_user_idx ON audit_logs(user_id);

CREATE TABLE action_plan_activities (
  id TEXT PRIMARY KEY,
  action_plan_id TEXT NOT NULL REFERENCES action_plans(id),
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  actor_role TEXT NOT NULL,
  activity_type TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX apa_action_plan_idx ON action_plan_activities(action_plan_id);
CREATE INDEX apa_created_at_idx ON action_plan_activities(created_at);

CREATE TABLE monthly_cutoffs (
  id TEXT PRIMARY KEY,
  period TEXT NOT NULL UNIQUE,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  cutoff_at TEXT,
  total_action_plans INTEGER NOT NULL DEFAULT 0,
  followed_up_count INTEGER NOT NULL DEFAULT 0,
  not_followed_up_count INTEGER NOT NULL DEFAULT 0,
  on_progress_count INTEGER NOT NULL DEFAULT 0,
  verified_in_period_count INTEGER NOT NULL DEFAULT 0,
  total_findings INTEGER NOT NULL DEFAULT 0,
  generated_at TEXT,
  generation_status TEXT NOT NULL DEFAULT 'Berjalan'
);
CREATE TABLE monthly_cutoff_items (
  id TEXT PRIMARY KEY,
  monthly_cutoff_id TEXT NOT NULL REFERENCES monthly_cutoffs(id),
  action_plan_id TEXT NOT NULL REFERENCES action_plans(id),
  finding_id TEXT NOT NULL REFERENCES findings(id),
  pic_id TEXT NOT NULL REFERENCES users(id),
  followup_flag TEXT NOT NULL,
  status_at_cutoff TEXT NOT NULL,
  is_on_progress INTEGER NOT NULL DEFAULT 0,
  latest_pic_activity_at TEXT,
  verified_at TEXT,
  UNIQUE(monthly_cutoff_id, action_plan_id)
);
CREATE INDEX mci_pic_idx ON monthly_cutoff_items(pic_id);
CREATE INDEX mci_finding_idx ON monthly_cutoff_items(finding_id);
