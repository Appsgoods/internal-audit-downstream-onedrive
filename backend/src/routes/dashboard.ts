import { Hono } from "hono";
import type { Env } from "../middleware/auth";

const app = new Hono<Env>();

function runQuery(db: D1Database, sql: string, binds: unknown[]) {
  const stmt = db.prepare(sql);
  return binds.length > 0 ? stmt.bind(...binds) : stmt;
}

/*
 * Endpoint dashboard dioptimalkan untuk kuota paket gratis Cloudflare:
 * - Agregasi findings digabung dalam SATU pemindaian tabel (status dan
 *   prioritas dihitung sekaligus di memori), bukan dua query GROUP BY.
 * - Agregasi action plans juga satu pemindaian (status, overdue, aging).
 * - Kelima query independen dijalankan paralel dengan Promise.all.
 * Bentuk respons tidak berubah.
 */
app.get("/", async (c) => {
  const user = c.get("user");
  const isPIC = user.role === "PIC";

  const scopeFinding = isPIC
    ? "AND EXISTS (SELECT 1 FROM action_plans ap WHERE ap.finding_id = f.id AND ap.pic_id = ? AND ap.archived_at IS NULL)"
    : "";
  const bindFinding: unknown[] = isPIC ? [user.id] : [];

  const scopePlan = isPIC ? "AND ap.pic_id = ?" : "";
  const bindPlan: unknown[] = isPIC ? [user.id] : [];

  const dateParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) => dateParts.find((item) => item.type === type)?.value || "";
  const today = `${part("year")}-${part("month")}-${part("day")}`;

  // Halaman riwayat cut-off meminta lebih dari 6 periode terakhir;
  // default tetap 6 agar dashboard utama tetap ringan, maksimum 60.
  const rawCutoffLimit = Number(c.req.query("cutoff_limit") || 6);
  const cutoffLimit = Number.isFinite(rawCutoffLimit)
    ? Math.min(60, Math.max(1, Math.floor(rawCutoffLimit)))
    : 6;

  // 1. Semua agregasi findings dalam satu pemindaian (status + prioritas).
  const findingsAggPromise = runQuery(
    c.env.DB,
    `SELECT f.status, f.prioritas, COUNT(*) AS n
       FROM findings f
       WHERE f.archived_at IS NULL ${scopeFinding}
       GROUP BY f.status, f.prioritas`,
    bindFinding
  ).all<{ status: string; prioritas: string; n: number }>();

  // 2. Semua agregasi action plans dalam satu pemindaian (status + overdue + aging).
  const plansAggPromise = runQuery(
    c.env.DB,
    `SELECT ap.status, COUNT(*) AS n,
            COALESCE(SUM(CASE WHEN ap.target_tanggal < ? THEN 1 ELSE 0 END), 0) AS overdue_n
       FROM action_plans ap
       JOIN findings f ON f.id = ap.finding_id
       WHERE ap.archived_at IS NULL AND f.archived_at IS NULL ${scopePlan}
       GROUP BY ap.status`,
    [today, ...bindPlan]
  ).all<{ status: string; n: number; overdue_n: number }>();

  // 3. Snapshot cut-off bulanan.
  // Auditor/Admin: pakai kolom ringkasan yang sudah dihitung saat snapshot dibuat
  // (total_action_plans, followed_up_count, dst.) — hanya membaca 6 baris,
  // bukan ribuan item. PIC tetap dihitung dari item miliknya sendiri.
  const monthlyPromise = isPIC
    ? runQuery(
        c.env.DB,
        `WITH latest AS (
            SELECT id, period FROM monthly_cutoffs
            WHERE generation_status = 'Selesai'
            ORDER BY period DESC LIMIT ${cutoffLimit}
          )
          SELECT latest.period AS bulan,
                 COUNT(mci.action_plan_id) AS total,
                 COALESCE(SUM(CASE WHEN mci.followup_flag = 'Sudah' THEN 1 ELSE 0 END), 0) AS followed_up,
                 COALESCE(SUM(CASE WHEN mci.followup_flag = 'Belum' THEN 1 ELSE 0 END), 0) AS not_followed_up,
                 COALESCE(SUM(CASE WHEN mci.is_on_progress = 1 THEN 1 ELSE 0 END), 0) AS on_progress,
                 COALESCE(SUM(CASE WHEN mci.status_at_cutoff = 'Terverifikasi' THEN 1 ELSE 0 END), 0) AS verified
          FROM latest
          LEFT JOIN monthly_cutoff_items mci ON mci.monthly_cutoff_id = latest.id AND mci.pic_id = ?
          GROUP BY latest.period
          ORDER BY latest.period DESC`,
        [user.id]
      ).all<{ bulan: string; total: number; followed_up: number; not_followed_up: number; on_progress: number; verified: number }>()
    : runQuery(
        c.env.DB,
        `SELECT period AS bulan, total_action_plans AS total, followed_up_count AS followed_up,
                not_followed_up_count AS not_followed_up, on_progress_count AS on_progress,
                verified_in_period_count AS verified
           FROM monthly_cutoffs
           WHERE generation_status = 'Selesai'
           ORDER BY period DESC LIMIT ${cutoffLimit}`,
        []
      ).all<{ bulan: string; total: number; followed_up: number; not_followed_up: number; on_progress: number; verified: number }>();

  // 5. Worklist prioritas (PIC hanya melihat miliknya).
  const worklistPromise = runQuery(
    c.env.DB,
    `SELECT ap.id, ap.finding_id, f.judul, f.prioritas, ap.tindakan, ap.status, ap.target_tanggal,
            u.nama AS pic_nama,
            CAST(julianday(?) - julianday(ap.target_tanggal) AS INTEGER) AS days_overdue
       FROM action_plans ap
       JOIN findings f ON f.id = ap.finding_id
       JOIN users u ON u.id = ap.pic_id
       WHERE ap.archived_at IS NULL AND f.archived_at IS NULL AND ap.status != 'Terverifikasi' ${scopePlan}
       ORDER BY (ap.target_tanggal < ?) DESC, ap.target_tanggal ASC LIMIT 10`,
    [today, ...bindPlan, today]
  ).all();

  // 5b. Mendekati jatuh tempo (<= 7 hari, belum terverifikasi) untuk widget
  // "Mendekati Jatuh Tempo" — mengikuti scope peran yang sama.
  const dueSoonPromise = runQuery(
    c.env.DB,
    `SELECT ap.id, ap.finding_id, f.judul, ap.tindakan, ap.status, ap.target_tanggal,
            u.nama AS pic_nama,
            CAST(julianday(ap.target_tanggal) - julianday(?) AS INTEGER) AS days_until
       FROM action_plans ap
       JOIN findings f ON f.id = ap.finding_id
       JOIN users u ON u.id = ap.pic_id
       WHERE ap.archived_at IS NULL AND f.archived_at IS NULL AND f.status != 'Closed'
         AND ap.status != 'Terverifikasi'
         AND ap.target_tanggal >= ? AND ap.target_tanggal <= date(?, '+7 days') ${scopePlan}
       ORDER BY ap.target_tanggal ASC LIMIT 5`,
    [today, today, today, ...bindPlan]
  ).all();

  // 6. Agregasi intelijen tambahan: per area (PT), kategori risiko,
  //    level risiko, top PIC, tren temuan closed, dan aktivitas terbaru.
  //    Semua mengikuti scope PIC yang sama; kolom sumber sudah ada di DB.
  const perAreaPromise = runQuery(
    c.env.DB,
    `SELECT COALESCE(NULLIF(TRIM(f.nama_pt), ''), '(Tanpa PT)') AS label, COUNT(*) AS n
       FROM findings f
       WHERE f.archived_at IS NULL ${scopeFinding}
       GROUP BY label ORDER BY n DESC LIMIT 20`,
    bindFinding
  ).all<{ label: string; n: number }>();

  const perTipePromise = runQuery(
    c.env.DB,
    `SELECT COALESCE(NULLIF(TRIM(f.tipe_risiko), ''), '(Tanpa Kategori)') AS label, COUNT(*) AS n
       FROM findings f
       WHERE f.archived_at IS NULL ${scopeFinding}
       GROUP BY label ORDER BY n DESC`,
    bindFinding
  ).all<{ label: string; n: number }>();

  const perRiskLevelPromise = runQuery(
    c.env.DB,
    `SELECT COALESCE(f.risk_level, 'Belum Dinilai') AS label, COUNT(*) AS n
       FROM findings f
       WHERE f.archived_at IS NULL ${scopeFinding}
       GROUP BY label ORDER BY n DESC`,
    bindFinding
  ).all<{ label: string; n: number }>();

  const topPicPromise = runQuery(
    c.env.DB,
    `SELECT u.id AS pic_id, u.nama,
            COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN ap.status = 'Terverifikasi' THEN 1 ELSE 0 END), 0) AS verified,
            COALESCE(SUM(CASE WHEN ap.status != 'Terverifikasi' AND ap.target_tanggal < ? THEN 1 ELSE 0 END), 0) AS overdue
       FROM action_plans ap
       JOIN users u ON u.id = ap.pic_id
       JOIN findings f ON f.id = ap.finding_id
       WHERE ap.archived_at IS NULL AND f.archived_at IS NULL ${scopePlan}
       GROUP BY u.id, u.nama
       ORDER BY verified DESC, total DESC LIMIT 10`,
    [today, ...bindPlan]
  ).all<{ pic_id: string; nama: string; total: number; verified: number; overdue: number }>();

  const trenClosedPromise = runQuery(
    c.env.DB,
    `SELECT substr(f.closed_at, 1, 7) AS bulan, COUNT(*) AS n
       FROM findings f
       WHERE f.archived_at IS NULL AND f.closed_at IS NOT NULL ${scopeFinding}
       GROUP BY bulan ORDER BY bulan DESC LIMIT 6`,
    bindFinding
  ).all<{ bulan: string; n: number }>();

  const [findingsAgg, plansAgg, monthlyRows, worklistRows, dueSoonRows, perAreaRows, perTipeRows, perRiskLevelRows, topPicRows, trenClosedRows] = await Promise.all([
    findingsAggPromise, plansAggPromise, monthlyPromise, worklistPromise, dueSoonPromise,
    perAreaPromise, perTipePromise, perRiskLevelPromise, topPicPromise, trenClosedPromise,
  ]);

  const findings: Record<string, number> = {
    Open: 0, "In Progress": 0, "Menunggu Verifikasi": 0, "Perlu Perbaikan": 0, Closed: 0,
  };
  const prioritas: Record<string, number> = { Tinggi: 0, Sedang: 0, Rendah: 0 };
  for (const r of findingsAgg.results ?? []) {
    if (r.status in findings) findings[r.status] += r.n;
    if (r.prioritas in prioritas) prioritas[r.prioritas] += r.n;
  }
  const totalFindings = Object.values(findings).reduce((s, n) => s + n, 0);
  const closed = findings.Closed || 0;

  let overdueCount = 0;
  let plansWaiting = 0;
  for (const r of plansAgg.results ?? []) {
    if (r.status !== "Terverifikasi") {
      overdueCount += r.overdue_n;
    }
    if (r.status === "Selesai") plansWaiting += r.n;
  }

  return c.json({
    role: user.role,
    total_findings: totalFindings,
    closed_count: closed,
    overdue_count: overdueCount,
    findings,
    prioritas,
    monthly_cutoff: monthlyRows.results ?? [],
    worklist: worklistRows.results ?? [],
    due_soon: dueSoonRows.results ?? [],
    plans_waiting: plansWaiting,
    per_area: perAreaRows.results ?? [],
    per_tipe_risiko: perTipeRows.results ?? [],
    per_risk_level: perRiskLevelRows.results ?? [],
    top_pic: topPicRows.results ?? [],
    tren_closed: [...(trenClosedRows.results ?? [])].reverse(),
  });
});

export default app;
