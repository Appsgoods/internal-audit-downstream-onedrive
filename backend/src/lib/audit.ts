export async function writeLog(db: D1Database, user: any, action: string, details: string, findingId?: string | null) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.prepare(
    "INSERT INTO audit_logs (id, user_id, user_nama, user_role, action, details, finding_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, user.id || "SYSTEM", user.nama || "SYSTEM", user.role || "SYSTEM", action, details, findingId || null, now).run();
}

// Label ringkas temuan untuk audit log: Nomor Laporan audit, atau judul bila nomor kosong.
export function findingAuditLabel(finding: { no_laporan?: string | null; judul?: string | null } | null | undefined): string {
  const noLaporan = String(finding?.no_laporan || "").trim();
  const judul = String(finding?.judul || "").trim();
  if (noLaporan && judul) return `${noLaporan} — ${judul}`;
  return noLaporan || judul || "Temuan";
}

type FindingRef = { id: string; no_laporan: string | null; judul: string | null };

export async function getFindingRef(db: D1Database, findingId: string): Promise<FindingRef | null> {
  return db.prepare("SELECT id, no_laporan, judul FROM findings WHERE id = ?")
    .bind(findingId).first<FindingRef>();
}