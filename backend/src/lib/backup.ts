// Snapshot backup aplikasi (dipakai unduhan JSON Admin). Backup hanya
// melalui unduhan JSON/ZIP dari panel Admin — tidak ada pengiriman eksternal.

/** Snapshot lengkap aplikasi (tanpa hash kata sandi / versi sesi). */
export async function buildBackupSnapshot(db: D1Database) {
  const tables = [
    "users", "findings", "action_plans", "action_plan_activities", "evidence_files",
    "comments", "audit_logs", "master_pt", "notifications", "monthly_cutoffs",
    "monthly_cutoff_items", "finding_versions", "finding_activities", "saved_views",
    "user_presence",
  ];
  const data: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};
  for (const table of tables) {
    const rows = await db.prepare(`SELECT * FROM ${table}`).all<any>();
    let items = rows.results ?? [];
    if (table === "users") {
      items = items.map((item: any) => {
        const rest: Record<string, unknown> = { ...item };
        delete rest.password_hash;
        delete rest.session_version;
        return rest;
      });
    }
    data[table] = items;
    counts[table] = items.length;
  }
  return { app: "IA-DS", exported_at: new Date().toISOString(), counts, data };
}
