import { Hono } from "hono";
import type { Env } from "../middleware/auth";
import { findingAuditLabel, getFindingRef, writeLog } from "../lib/audit";
import { isValidDate } from "../lib/validation";
import { createNotification, notifyRoles } from "../lib/notifications";
import { deriveFindingStatus, getActionPlanNotificationKind, isFindingLockedForPlanMutation } from "../lib/finding-status";

const app = new Hono<Env>();
const STATUSES = ["Open", "In Progress", "Menunggu Verifikasi", "Perlu Perbaikan", "Closed"];
const PRIORITIES = ["Tinggi", "Sedang", "Rendah"];
const PLAN_STATUSES = ["Belum Jalan", "Jalan", "Selesai", "Terverifikasi", "Perlu Perbaikan"];
const RISK_TYPES = ["Risiko Kepatuhan", "Risiko Keuangan", "Risiko Legal", "Risiko Operasional", "Operasional"];

function runQuery(db: D1Database, sql: string, binds: unknown[]) {
  const statement = db.prepare(sql);
  return binds.length ? statement.bind(...binds) : statement;
}

// Menyimpan snapshot kondisi temuan sebelum perubahan agar Admin dapat memulihkan versi.
async function snapshotFinding(
  db: D1Database,
  findingId: string,
  userId: string,
  userName: string,
  reason: string
) {
  try {
    const finding = await db.prepare("SELECT * FROM findings WHERE id = ?").bind(findingId).first<any>();
    if (!finding) return;
    const plans = await db.prepare(
      "SELECT * FROM action_plans WHERE finding_id = ? AND archived_at IS NULL"
    ).bind(findingId).all<any>();
    const snapshot = JSON.stringify({ finding, plans: plans.results ?? [], snapshot_at: new Date().toISOString() });
    await db.prepare(
      `INSERT INTO finding_versions (id, finding_id, snapshot, changed_by, changed_by_nama, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(crypto.randomUUID(), findingId, snapshot, userId, userName, reason, new Date().toISOString()).run();
  } catch (error) {
    console.error("snapshotFinding failed:", error);
  }
}

async function addFindingActivity(
  db: D1Database,
  findingId: string,
  user: { id: string; role: string },
  activityType: string,
  detail: string | null,
  statusAfter: string | null
) {
  await db.prepare(
    `INSERT INTO finding_activities (id, finding_id, actor_user_id, actor_role, activity_type, detail, status_after, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(crypto.randomUUID(), findingId, user.id, user.role, activityType, detail, statusAfter, new Date().toISOString()).run();
}

app.get("/pics", async (c) => {
  if (c.get("user").role === "PIC") return c.json({ message: "Akses ditolak" }, 403);
  const rows = await c.env.DB.prepare(
    "SELECT id, nama, departemen FROM users WHERE role = 'PIC' AND is_active = 1 ORDER BY nama LIMIT 200"
  ).all();
  return c.json({ data: rows.results });
});

function buildFindingFilters(
  getQuery: (key: string) => string | undefined,
  user: { id: string; role: string }
): { error?: string; whereSql: string; binds: unknown[] } {
  const q = (getQuery("q") || "").trim().slice(0, 150);
  const status = getQuery("status") || "";
  const priority = getQuery("prioritas") || "";
  const wantsArchived = getQuery("archived") === "1" && user.role === "Admin";
  const where = [wantsArchived ? "f.archived_at IS NOT NULL" : "f.archived_at IS NULL"];
  const binds: unknown[] = [];

  if (q) {
    where.push("(f.judul LIKE ? OR f.no_laporan LIKE ? OR f.nama_pt LIKE ?)");
    binds.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (status === "open") {
    where.push("f.status != 'Closed'");
  } else if (status === "overdue") {
    const dateParts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date());
    const part = (type: string) => dateParts.find((item) => item.type === type)?.value || "";
    const today = `${part("year")}-${part("month")}-${part("day")}`;
    where.push(`EXISTS (
      SELECT 1 FROM action_plans ap3 WHERE ap3.finding_id = f.id AND ap3.archived_at IS NULL
      AND ap3.status != 'Terverifikasi' AND ap3.target_tanggal < ?
    )`);
    binds.push(today);
  } else if (status) {
    if (!STATUSES.includes(status)) return { error: "Filter status tidak valid", whereSql: "", binds: [] };
    where.push("f.status = ?");
    binds.push(status);
  } else if (user.role === "PIC") {
    // Fokus PIC: temuan Closed disembunyikan dari daftar default. Temuan
    // muncul lagi otomatis bila Auditor meminta revisi (status berubah
    // dari Closed ke Perlu Perbaikan/Open). Filter status eksplisit
    // (mis. status=Closed dari kartu KPI) tetap menghormati pilihan itu.
    where.push("f.status != 'Closed'");
  }

  if (priority) {
    if (!PRIORITIES.includes(priority)) return { error: "Filter prioritas tidak valid", whereSql: "", binds: [] };
    where.push("f.prioritas = ?");
    binds.push(priority);
  }

  // Filter turunan dari dashboard: status action plan, kelompok jatuh tempo,
  // dan snapshot cut-off bulanan. Untuk PIC selalu dibatasi miliknya sendiri.
  const planStatus = getQuery("plan_status") || "";
  if (planStatus) {
    if (!PLAN_STATUSES.includes(planStatus)) return { error: "Filter status action plan tidak valid", whereSql: "", binds: [] };
    where.push(`EXISTS (
      SELECT 1 FROM action_plans ap4 WHERE ap4.finding_id = f.id AND ap4.archived_at IS NULL
      AND ap4.status = ?${user.role === "PIC" ? " AND ap4.pic_id = ?" : ""}
    )`);
    binds.push(planStatus);
    if (user.role === "PIC") binds.push(user.id);
  }

  const due = getQuery("due") || "";
  if (due) {
    if (!["overdue", "soon", "track"].includes(due)) return { error: "Filter jatuh tempo tidak valid", whereSql: "", binds: [] };
    const dateParts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date());
    const part = (type: string) => dateParts.find((item) => item.type === type)?.value || "";
    const today = `${part("year")}-${part("month")}-${part("day")}`;
    const dueCondition = due === "overdue"
      ? "ap5.target_tanggal < ?"
      : due === "soon"
        ? "ap5.target_tanggal >= ? AND ap5.target_tanggal <= date(?, '+7 day')"
        : "ap5.target_tanggal > date(?, '+7 day')";
    where.push(`EXISTS (
      SELECT 1 FROM action_plans ap5 WHERE ap5.finding_id = f.id AND ap5.archived_at IS NULL
      AND ap5.status != 'Terverifikasi' AND ${dueCondition}${user.role === "PIC" ? " AND ap5.pic_id = ?" : ""}
    )`);
    if (due === "overdue") binds.push(today);
    else if (due === "soon") binds.push(today, today);
    else binds.push(today);
    if (user.role === "PIC") binds.push(user.id);
  }

  // Filter sumber data snapshot cut-off bulanan: temuan yang action plan-nya
  // tercatat di monthly_cutoff_items periode tsb. cutoff_group membatasi
  // kelompok status SAAT cut-off (tersimpan di snapshot), bukan status kini:
  // followed/not_followed -> followup_flag, on_progress -> is_on_progress,
  // verified -> status_at_cutoff = 'Terverifikasi'.
  const cutoff = getQuery("cutoff") || "";
  if (cutoff) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(cutoff)) return { error: "Filter cut-off tidak valid", whereSql: "", binds: [] };
    const cutoffGroup = getQuery("cutoff_group") || "";
    const groupCondition =
      cutoffGroup === "followed" ? "AND mci.followup_flag = 'Sudah'"
      : cutoffGroup === "not_followed" ? "AND mci.followup_flag = 'Belum'"
      : cutoffGroup === "on_progress" ? "AND mci.is_on_progress = 1"
      : cutoffGroup === "verified" ? "AND mci.status_at_cutoff = 'Terverifikasi'"
      : "";
    if (!["", "followed", "not_followed", "on_progress", "verified"].includes(cutoffGroup))
      return { error: "Filter kelompok cut-off tidak valid", whereSql: "", binds: [] };
    where.push(`EXISTS (
      SELECT 1 FROM monthly_cutoffs mc
      JOIN monthly_cutoff_items mci ON mci.monthly_cutoff_id = mc.id
      WHERE mc.period = ? AND mc.generation_status = 'Selesai' AND mci.finding_id = f.id
      ${groupCondition}${user.role === "PIC" ? " AND mci.pic_id = ?" : ""}
    )`);
    binds.push(cutoff);
    if (user.role === "PIC") binds.push(user.id);
  }

  // Filter daftar temuan: PIC, kategori risiko, area (PT), dan level risiko.
  // Nilai bebas dibind sebagai parameter; level risiko divalidasi ke enum DB.
  const picId = getQuery("pic_id") || "";
  if (picId) {
    where.push("EXISTS (SELECT 1 FROM action_plans ap6 WHERE ap6.finding_id = f.id AND ap6.archived_at IS NULL AND ap6.pic_id = ?)");
    binds.push(picId);
  }
  const tipeRisiko = getQuery("tipe_risiko") || "";
  if (tipeRisiko) {
    where.push("f.tipe_risiko = ?");
    binds.push(tipeRisiko);
  }
  const namaPt = getQuery("nama_pt") || "";
  if (namaPt) {
    where.push("f.nama_pt = ?");
    binds.push(namaPt);
  }
  const riskLevel = getQuery("risk_level") || "";
  if (riskLevel) {
    if (!["High", "Medium", "Low"].includes(riskLevel)) return { error: "Filter level risiko tidak valid", whereSql: "", binds: [] };
    where.push("f.risk_level = ?");
    binds.push(riskLevel);
  }

  if (user.role === "PIC") {
    where.push("EXISTS (SELECT 1 FROM action_plans ap2 WHERE ap2.finding_id = f.id AND ap2.pic_id = ? AND ap2.archived_at IS NULL)");
    binds.push(user.id);
  }

  return { whereSql: `WHERE ${where.join(" AND ")}`, binds };
}

app.get("/export", async (c) => {
  const user = c.get("user");
  const filter = buildFindingFilters((key) => c.req.query(key), user);
  if (filter.error) return c.json({ message: filter.error }, 400);
  const rows = await runQuery(c.env.DB,
    `SELECT f.no_laporan, f.periode, f.nama_pt, f.judul, f.tipe_risiko, f.prioritas,
            f.nilai_temuan, f.status, f.created_at, f.risk_level,
            (SELECT u.nama FROM action_plans ap JOIN users u ON u.id = ap.pic_id
              WHERE ap.finding_id = f.id AND ap.archived_at IS NULL ORDER BY ap.created_at ASC LIMIT 1) AS pic_nama,
            (SELECT ap.target_tanggal FROM action_plans ap
              WHERE ap.finding_id = f.id AND ap.archived_at IS NULL ORDER BY ap.created_at ASC LIMIT 1) AS target_tanggal,
            (SELECT ap.status FROM action_plans ap
              WHERE ap.finding_id = f.id AND ap.archived_at IS NULL ORDER BY ap.created_at ASC LIMIT 1) AS status_action_plan
     FROM findings f ${filter.whereSql} ORDER BY f.created_at DESC LIMIT 5000`,
    filter.binds).all<any>();
  const cell = (value: unknown) => {
    let text = value == null ? "" : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const header = ["No Laporan", "Periode", "PT", "Judul", "Tipe Risiko", "Prioritas", "Nilai Temuan", "Status", "Dibuat", "Level Risiko", "PIC", "Target Action Plan", "Status Action Plan"];
  const lines = [header.map(cell).join(",")];
  for (const row of rows.results ?? []) {
    lines.push([row.no_laporan, row.periode, row.nama_pt, row.judul, row.tipe_risiko,
      row.prioritas, row.nilai_temuan, row.status, row.created_at, row.risk_level,
      row.pic_nama, row.target_tanggal, row.status_action_plan].map(cell).join(","));
  }
  return new Response("\uFEFF" + lines.join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="temuan-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
});

// Export CSV Action Plan untuk laporan (filter status/PIC/overdue, PIC ter-scope miliknya).
app.get("/export-action-plans", async (c) => {
  const user = c.get("user");
  const status = c.req.query("status") || "";
  if (status && !PLAN_STATUSES.includes(status)) return c.json({ message: "Filter status action plan tidak valid" }, 400);
  const picId = c.req.query("pic_id") || "";
  const overdueOnly = c.req.query("overdue") === "1";
  const q = (c.req.query("q") || "").trim();
  const findingStatus = c.req.query("finding_status") || "";
  const prioritas = c.req.query("prioritas") || "";
  if (findingStatus && findingStatus !== "open" && !STATUSES.includes(findingStatus)) return c.json({ message: "Filter status temuan tidak valid" }, 400);
  if (prioritas && !PRIORITIES.includes(prioritas)) return c.json({ message: "Filter prioritas tidak valid" }, 400);
  const dateParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) => dateParts.find((item) => item.type === type)?.value || "";
  const today = `${part("year")}-${part("month")}-${part("day")}`;

  const where = ["ap.archived_at IS NULL", "f.archived_at IS NULL"];
  const binds: unknown[] = [];
  if (status) { where.push("ap.status = ?"); binds.push(status); }
  if (picId) { where.push("ap.pic_id = ?"); binds.push(picId); }
  if (q) { where.push("(f.judul LIKE ? OR f.no_laporan LIKE ? OR f.nama_pt LIKE ?)"); binds.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (findingStatus === "open") where.push("f.status != 'Closed'");
  else if (findingStatus) { where.push("f.status = ?"); binds.push(findingStatus); }
  if (prioritas) { where.push("f.prioritas = ?"); binds.push(prioritas); }
  if (overdueOnly) { where.push("ap.status != 'Terverifikasi' AND ap.target_tanggal < ?"); binds.push(today); }
  if (user.role === "PIC") { where.push("ap.pic_id = ?"); binds.push(user.id); }

  const rows = await runQuery(c.env.DB,
    `SELECT f.nomor, f.judul, f.nama_pt, u.nama AS pic_nama, ap.tindakan, ap.jenis,
            ap.target_tanggal, ap.status AS status_ap, f.status AS status_temuan,
            CAST(CASE WHEN ap.status != 'Terverifikasi' AND ap.target_tanggal < ? THEN julianday(?) - julianday(ap.target_tanggal) ELSE 0 END AS INTEGER) AS hari_overdue
       FROM action_plans ap
       JOIN users u ON u.id = ap.pic_id
       JOIN findings f ON f.id = ap.finding_id
       WHERE ${where.join(" AND ")}
       ORDER BY ap.target_tanggal ASC LIMIT 5000`,
    [today, today, ...binds]).all<any>();
  const cell = (value: unknown) => {
    let text = value == null ? "" : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const header = ["Nomor Temuan", "Judul Temuan", "PT", "PIC", "Tindakan", "Jenis", "Target", "Status Action Plan", "Status Temuan", "Hari Overdue"];
  const lines = [header.map(cell).join(",")];
  for (const row of rows.results ?? []) {
    lines.push([row.nomor, row.judul, row.nama_pt, row.pic_nama, row.tindakan, row.jenis,
      row.target_tanggal, row.status_ap, row.status_temuan, row.hari_overdue].map(cell).join(","));
  }
  return new Response("\uFEFF" + lines.join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="action-plan${overdueOnly ? "-overdue" : ""}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
});

app.get("/:id", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");
  const finding = await c.env.DB.prepare(
    `SELECT f.*, vu.nama AS verified_by_nama, cu.nama AS closed_by_nama
     FROM findings f
     LEFT JOIN users vu ON vu.id = f.verified_by
     LEFT JOIN users cu ON cu.id = f.closed_by
     WHERE f.id = ? AND f.archived_at IS NULL`
  ).bind(id).first<any>();
  if (!finding) return c.json({ message: "Temuan tidak ditemukan" }, 404);

  let planScope = "";
  const binds: unknown[] = [id];
  if (user.role === "PIC") {
    planScope = " AND ap.pic_id = ?";
    binds.push(user.id);
    const access = await c.env.DB.prepare(
      "SELECT id FROM action_plans WHERE finding_id = ? AND pic_id = ? AND archived_at IS NULL LIMIT 1"
    ).bind(id, user.id).first();
    if (!access) return c.json({ message: "Akses ditolak" }, 403);
  }
  const plans = await runQuery(c.env.DB,
    `SELECT ap.*, u.nama AS pic_nama FROM action_plans ap JOIN users u ON u.id = ap.pic_id
     WHERE ap.finding_id = ? AND ap.archived_at IS NULL${planScope}`, binds).all();
  const evidence = await runQuery(c.env.DB,
    `SELECT ef.id, ef.file_name, ef.created_at, ef.action_plan_id, ef.size_bytes, ef.content_type, u.nama AS uploaded_by_nama
     FROM evidence_files ef JOIN action_plans ap ON ap.id = ef.action_plan_id JOIN users u ON u.id = ef.uploaded_by
     WHERE ef.finding_id = ? AND ap.archived_at IS NULL${user.role === "PIC" ? " AND ap.pic_id = ?" : ""}`,
    user.role === "PIC" ? [id, user.id] : [id]).all();
  const activities = await runQuery(c.env.DB,
    `SELECT a.id, a.action_plan_id, a.actor_user_id, a.actor_role, a.activity_type,
            a.detail, a.created_at, u.nama AS actor_nama, ap.tindakan AS action_plan_name
     FROM action_plan_activities a
     JOIN action_plans ap ON ap.id = a.action_plan_id
     JOIN users u ON u.id = a.actor_user_id
     WHERE ap.finding_id = ? AND ap.archived_at IS NULL${user.role === "PIC" ? " AND ap.pic_id = ?" : ""}
     ORDER BY a.created_at DESC LIMIT 200`,
    user.role === "PIC" ? [id, user.id] : [id]).all();
  const findingActivities = await c.env.DB.prepare(
    `SELECT fa.id, fa.finding_id, fa.actor_user_id, fa.actor_role, fa.activity_type,
            fa.detail, fa.status_after, fa.created_at, u.nama AS actor_nama
     FROM finding_activities fa JOIN users u ON u.id = fa.actor_user_id
     WHERE fa.finding_id = ? ORDER BY fa.created_at DESC LIMIT 200`
  ).bind(id).all();
  return c.json({ data: {
    ...finding,
    action_plans: plans.results || [],
    evidence_files: evidence.results || [],
    activities: activities.results || [],
    finding_activities: findingActivities.results || [],
  } });
});

app.get("/", async (c) => {
  const user = c.get("user");
  const rawPage = Number(c.req.query("page") || 1);
  const page = Number.isFinite(rawPage) ? Math.min(100000, Math.max(1, Math.floor(rawPage))) : 1;
  const limit = 20;
  const filter = buildFindingFilters((key) => c.req.query(key), user);
  if (filter.error) return c.json({ message: filter.error }, 400);
  const totalRow = await runQuery(c.env.DB, `SELECT COUNT(*) AS n FROM findings f ${filter.whereSql}`, filter.binds).first<{ n: number }>();
  // Pengurutan daftar: hanya kolom whitelist yang diizinkan (interpolasi aman
  // karena nilai berasal dari peta konstanta, bukan input bebas).
  const SORT_COLUMNS: Record<string, string> = {
    created_at: "f.created_at",
    nilai_temuan: "f.nilai_temuan",
    judul: "f.judul",
    no_laporan: "f.no_laporan",
  };
  const rawSort = c.req.query("sort") || "";
  const rawDir = c.req.query("dir") || "";
  if ((rawSort && !SORT_COLUMNS[rawSort]) || (rawDir && !["asc", "desc"].includes(rawDir))) {
    return c.json({ message: "Parameter urutan tidak valid" }, 400);
  }
  const sortColumn = SORT_COLUMNS[rawSort] || "f.created_at";
  const sortDir = rawDir === "asc" ? "ASC" : "DESC";
  const planCountScope = user.role === "PIC" ? " AND apc.pic_id = ?" : "";
  // Tiga subquery hitung plan (total/terverifikasi/menunggu) masing-masing
  // membawa satu placeholder scope PIC — bind harus tiga agar posisi
  // parameter filter berikutnya tidak bergeser.
  const planCountBinds: unknown[] = user.role === "PIC" ? [user.id, user.id, user.id] : [];
  // Urutan default Auditor/Admin: temuan dengan plan menunggu verifikasi
  // (status Selesai) selalu di teratas — sinkron dengan badge antrean &
  // notifikasi SUBMISSION, supaya tidak perlu mencari/menyaring manual.
  // Urutan eksplisit dari pengguna (parameter sort) selalu dihormati.
  const waitingFirst = !rawSort && (user.role === "Auditor" || user.role === "Admin");
  const orderSql = waitingFirst
    ? `CASE WHEN EXISTS (SELECT 1 FROM action_plans apw WHERE apw.finding_id = f.id AND apw.archived_at IS NULL AND apw.status = 'Selesai') THEN 0 ELSE 1 END ASC, ${sortColumn} ${sortDir}`
    : `${sortColumn} ${sortDir}`;
  const rows = await runQuery(c.env.DB,
    `SELECT f.*,
            (SELECT COUNT(*) FROM action_plans apc WHERE apc.finding_id = f.id AND apc.archived_at IS NULL${planCountScope}) AS plan_total,
            (SELECT COUNT(*) FROM action_plans apc WHERE apc.finding_id = f.id AND apc.archived_at IS NULL AND apc.status = 'Terverifikasi'${planCountScope}) AS plan_verified,
            (SELECT COUNT(*) FROM action_plans apc WHERE apc.finding_id = f.id AND apc.archived_at IS NULL AND apc.status = 'Selesai'${planCountScope}) AS plan_waiting
       FROM findings f ${filter.whereSql} ORDER BY ${orderSql} LIMIT ? OFFSET ?`,
    [...planCountBinds, ...filter.binds, limit, (page - 1) * limit]).all<any>();
  const list = (rows.results ?? []) as any[];

  // Agregasi diskusi untuk daftar temuan (jumlah + komentar terakhir) dengan filter visibilitas PIC.
  if (list.length) {
    const ids = list.map((row) => row.id);
    const placeholders = ids.map(() => "?").join(",");
    const picFilter = user.role === "PIC"
      ? " AND (c.action_plan_id IS NULL OR EXISTS (SELECT 1 FROM action_plans apx WHERE apx.id = c.action_plan_id AND apx.pic_id = ? AND apx.archived_at IS NULL))"
      : "";
    const agg = await c.env.DB.prepare(
      `SELECT finding_id, content AS last_comment, created_at AS last_comment_at,
              nama AS last_comment_by, cnt AS comment_count
       FROM (
         SELECT c.finding_id, c.content, c.created_at, u.nama,
           COUNT(*) OVER (PARTITION BY c.finding_id) AS cnt,
           ROW_NUMBER() OVER (PARTITION BY c.finding_id ORDER BY c.created_at DESC) AS rn
         FROM comments c JOIN users u ON u.id = c.user_id
         WHERE c.deleted_at IS NULL AND c.finding_id IN (${placeholders})${picFilter}
       ) WHERE rn = 1`
    ).bind(...ids, ...(user.role === "PIC" ? [user.id] : [])).all<any>();
    const aggMap = new Map<string, any>((agg.results ?? []).map((row) => [row.finding_id, row]));
    for (const row of list) {
      const a = aggMap.get(row.id);
      row.comment_count = a?.comment_count ?? 0;
      row.last_comment = a?.last_comment ?? null;
      row.last_comment_at = a?.last_comment_at ?? null;
      row.last_comment_by = a?.last_comment_by ?? null;
    }
  }

  const total = totalRow?.n ?? 0;
  return c.json({ data: list, page, total, total_pages: Math.ceil(total / limit) });
});

app.post("/", async (c) => {
  const user = c.get("user");
  if (user.role === "PIC") return c.json({ message: "Akses ditolak" }, 403);
  const b = await c.req.json<any>().catch(() => ({}));
  const judul = String(b.judul || "").trim();
  const deskripsi = String(b.deskripsi || "").trim();
  const actionPlan = String(b.action_plan || "").trim();
  const picId = String(b.pic_id || "");
  const target = String(b.target_tanggal || "");
  const noLaporan = String(b.no_laporan || "").trim();
  const periode = String(b.periode || "").trim();
  const namaPt = String(b.nama_pt || "").trim();
  const priority = String(b.prioritas || "Sedang");
  const risk = String(b.tipe_risiko || "Operasional");
  const amount = Number(b.nilai_temuan ?? 0);
  const plansProvided = Array.isArray(b.action_plans) && b.action_plans.length > 0;
  if (!judul || !deskripsi || (!actionPlan && !plansProvided) || !picId || !target || !noLaporan || !periode || !namaPt)
    return c.json({ message: "Semua field wajib harus diisi" }, 400);
  if (judul.length > 250 || deskripsi.length > 10000 || actionPlan.length > 10000 ||
      noLaporan.length > 100 || periode.length > 50 || namaPt.length > 150)
    return c.json({ message: "Panjang salah satu field melebihi batas yang diizinkan" }, 400);
  if (!isValidDate(target)) return c.json({ message: "Tanggal target tidak valid" }, 400);
  if (!PRIORITIES.includes(priority) || !RISK_TYPES.includes(risk))
    return c.json({ message: "Prioritas atau tipe risiko tidak valid" }, 400);
  if (!Number.isFinite(amount) || amount < 0) return c.json({ message: "Nilai temuan tidak valid" }, 400);
  const pic = await c.env.DB.prepare(
    "SELECT id FROM users WHERE id = ? AND role = 'PIC' AND is_active = 1"
  ).bind(picId).first();
  if (!pic) return c.json({ message: "PIC tidak ditemukan atau tidak aktif" }, 400);

  // Banyak action plan sekaligus: setiap plan memiliki PIC dan targetnya
  // sendiri. Tanpa array ini, perilaku lama dipertahankan (satu plan dari
  // pic_id/target_tanggal/action_plan di level atas).
  type PlanInput = { tindakan: string; jenis: string; pic_id: string; target_tanggal: string };
  let planInputs: PlanInput[] = [{ tindakan: actionPlan, jenis: "Korektif", pic_id: picId, target_tanggal: target }];
  if (Array.isArray(b.action_plans) && b.action_plans.length > 0) {
    if (b.action_plans.length > 20) return c.json({ message: "Maksimal 20 action plan per temuan" }, 400);
    const parsed: PlanInput[] = [];
    for (const raw of b.action_plans) {
      const p = (raw ?? {}) as Record<string, unknown>;
      const tindakanP = String(p.tindakan || "").trim();
      const jenisP = String(p.jenis || "Korektif");
      const picP = String(p.pic_id || "");
      const targetP = String(p.target_tanggal || "");
      if (!tindakanP || tindakanP.length > 10000) return c.json({ message: "Tindakan salah satu action plan tidak valid" }, 400);
      if (!["Korektif", "Preventif"].includes(jenisP)) return c.json({ message: "Jenis tindakan salah satu action plan tidak valid" }, 400);
      if (!picP) return c.json({ message: "PIC salah satu action plan wajib dipilih" }, 400);
      if (!isValidDate(targetP)) return c.json({ message: "Tanggal target salah satu action plan tidak valid" }, 400);
      parsed.push({ tindakan: tindakanP, jenis: jenisP, pic_id: picP, target_tanggal: targetP });
    }
    for (const uniquePicId of [...new Set(parsed.map((p) => p.pic_id))]) {
      const picRow = await c.env.DB.prepare("SELECT id FROM users WHERE id = ? AND role = 'PIC' AND is_active = 1")
        .bind(uniquePicId).first();
      if (!picRow) return c.json({ message: "Salah satu PIC tidak ditemukan atau tidak aktif" }, 400);
    }
    planInputs = parsed;
  }

  const now = new Date().toISOString();
  const findingId = crypto.randomUUID();
  const planIds = planInputs.map(() => crypto.randomUUID());
  const nomor = `IA-${now.slice(0,10).replace(/-/g,"")}-${crypto.randomUUID().slice(0,8).toUpperCase()}`;
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO findings
      (id, nomor, no_laporan, periode, nama_pt, judul, deskripsi, action_plan, prioritas, tipe_risiko, nilai_temuan, status, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Open', ?, ?, ?)`)
      .bind(findingId, nomor, noLaporan, periode, namaPt, judul, deskripsi, actionPlan || planInputs[0].tindakan, priority, risk, amount, user.id, now, now),
    ...planInputs.map((p, i) => c.env.DB.prepare(`INSERT INTO action_plans
      (id, finding_id, tindakan, jenis, pic_id, target_tanggal, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'Belum Jalan', ?, ?)`)
      .bind(planIds[i], findingId, p.tindakan, p.jenis, p.pic_id, p.target_tanggal, now, now)),
    c.env.DB.prepare(`INSERT INTO finding_activities
      (id, finding_id, actor_user_id, actor_role, activity_type, detail, status_after, created_at)
      VALUES (?, ?, ?, ?, 'FINDING_CREATE', ?, 'Open', ?)`)
      .bind(crypto.randomUUID(), findingId, user.id, user.role, `Temuan dibuat: ${judul}`, now),
  ]);
  await writeLog(c.env.DB, user, "CREATE_FINDING", `Membuat temuan: ${findingAuditLabel({ no_laporan: noLaporan, judul })}`, findingId);
  for (const uniquePicId of [...new Set(planInputs.map((p) => p.pic_id))]) {
    const firstPlanIdx = planInputs.findIndex((p) => p.pic_id === uniquePicId);
    await createNotification(c.env.DB, {
      userId: uniquePicId,
      findingId,
      actionPlanId: planIds[firstPlanIdx],
      type: "ASSIGNMENT",
      title: "Temuan baru ditugaskan",
      message: `${judul} (${nomor})`,
    });
  }
  return c.json({ id: findingId, nomor }, 201);
});

app.patch("/:id", async (c) => {
  const user = c.get("user");
  if (user.role === "PIC") return c.json({ message: "Akses ditolak" }, 403);
  const id = c.req.param("id");
  const existing = await c.env.DB.prepare(
    "SELECT id FROM findings WHERE id = ? AND archived_at IS NULL"
  ).bind(id).first();
  if (!existing) return c.json({ message: "Temuan tidak ditemukan" }, 404);
  const b = await c.req.json<any>().catch(() => ({}));
  const allowed: Record<string, string> = {
    judul: "judul", deskripsi: "deskripsi", action_plan: "action_plan", no_laporan: "no_laporan",
    periode: "periode", nama_pt: "nama_pt", prioritas: "prioritas", tipe_risiko: "tipe_risiko",
    nilai_temuan: "nilai_temuan",
  };
  const updates: string[] = [];
  const values: unknown[] = [];
  let picId: string | undefined;
  let targetDate: string | undefined;
  if (b.pic_id !== undefined) {
    picId = String(b.pic_id || "");
    const pic = await c.env.DB.prepare("SELECT id FROM users WHERE id = ? AND role = 'PIC' AND is_active = 1")
      .bind(picId).first();
    if (!pic) return c.json({ message: "PIC tidak ditemukan atau tidak aktif" }, 400);
  }
  if (b.target_tanggal !== undefined) {
    targetDate = String(b.target_tanggal || "");
    if (!isValidDate(targetDate)) return c.json({ message: "Tanggal target tidak valid" }, 400);
  }
  for (const [key, column] of Object.entries(allowed)) {
    if (b[key] === undefined) continue;
    let value: unknown = b[key];
    if (["judul","deskripsi","action_plan","no_laporan","periode","nama_pt"].includes(key)) {
      value = String(value).trim();
      if (!value) return c.json({ message: `${key} tidak boleh kosong` }, 400);
      const maxLengths: Record<string, number> = { judul: 250, deskripsi: 10000, action_plan: 10000, no_laporan: 100, periode: 50, nama_pt: 150 };
      if (String(value).length > maxLengths[key]) return c.json({ message: `${key} melebihi batas karakter` }, 400);
    }
    if (key === "prioritas" && !PRIORITIES.includes(String(value))) return c.json({ message: "Prioritas tidak valid" }, 400);
    if (key === "tipe_risiko" && !RISK_TYPES.includes(String(value))) return c.json({ message: "Tipe risiko tidak valid" }, 400);
    if (key === "nilai_temuan") {
      value = Number(value);
      if (!Number.isFinite(value) || Number(value) < 0) return c.json({ message: "Nilai temuan tidak valid" }, 400);
    }
    updates.push(`${column} = ?`); values.push(value);
  }
  if (!updates.length && picId === undefined && targetDate === undefined) return c.json({ message: "Tidak ada data untuk diubah" }, 400);

  // Perubahan penugasan (PIC/target) wajib tepat satu Action Plan agar penugasan lain tidak ikut berubah.
  // Perubahan teks Action Plan disinkronkan ke Action Plan aktif tunggal agar data tetap konsisten.
  const hasAssignmentChange = picId !== undefined || targetDate !== undefined;
  const wantsPlanTextSync = b.action_plan !== undefined;
  let plan: { id: string; status: string } | null = null;
  const now = new Date().toISOString();
  if (hasAssignmentChange || wantsPlanTextSync) {
    const activePlans = await c.env.DB.prepare(
      "SELECT id, status FROM action_plans WHERE finding_id = ? AND archived_at IS NULL ORDER BY created_at ASC"
    ).bind(id).all<{ id: string; status: string }>();
    const plans = activePlans.results ?? [];
    if (hasAssignmentChange) {
      if (!plans.length) return c.json({ message: "Action Plan aktif tidak ditemukan; perubahan tidak dapat diterapkan" }, 409);
      if (plans.length !== 1) {
        return c.json({ message: "Temuan memiliki lebih dari satu Action Plan. Ubah PIC dan target melalui pengelolaan masing-masing Action Plan agar penugasan lain tidak ikut berubah." }, 409);
      }
      plan = plans[0];
      // Super Admin (Admin) boleh mengubah penugasan plan Terverifikasi untuk koreksi.
      if (plan.status === "Terverifikasi" && user.role !== "Admin") return c.json({ message: "Action Plan yang sudah diverifikasi tidak dapat diubah" }, 409);
    } else if (wantsPlanTextSync) {
      if (plans.length > 1) {
        return c.json({ message: "Temuan memiliki lebih dari satu Action Plan. Ubah uraian pada masing-masing Action Plan agar data tidak ambigu." }, 409);
      }
      if (plans.length === 1) {
        if (plans[0].status === "Terverifikasi" && user.role !== "Admin") {
          return c.json({ message: "Action Plan yang sudah diverifikasi tidak dapat diubah" }, 409);
        }
        plan = plans[0];
      }
    }
  }

  await snapshotFinding(c.env.DB, id, user.id, user.nama, "Sebelum edit temuan");

  updates.push("updated_at = ?");
  values.push(now);
  values.push(id);
  const statements = [
    c.env.DB.prepare(`UPDATE findings SET ${updates.join(", ")} WHERE id = ? AND archived_at IS NULL`).bind(...values),
  ];
  if (plan) {
    const planUpdates: string[] = [];
    const planValues: unknown[] = [];
    if (picId !== undefined) { planUpdates.push("pic_id = ?"); planValues.push(picId); }
    if (targetDate !== undefined) { planUpdates.push("target_tanggal = ?"); planValues.push(targetDate); }
    if (b.action_plan !== undefined) { planUpdates.push("tindakan = ?"); planValues.push(String(b.action_plan).trim()); }
    planUpdates.push("updated_at = ?");
    planValues.push(now);
    planValues.push(plan.id);
    statements.push(c.env.DB.prepare(`UPDATE action_plans SET ${planUpdates.join(", ")} WHERE id = ? AND archived_at IS NULL`).bind(...planValues));
    const activityDetails = [
      picId !== undefined ? "PIC diperbarui" : "",
      targetDate !== undefined ? `Target diperbarui menjadi ${targetDate}` : "",
      b.action_plan !== undefined ? "Uraian Action Plan diperbarui" : "",
    ].filter(Boolean).join("; ");
    statements.push(c.env.DB.prepare(`INSERT INTO action_plan_activities
      (id, action_plan_id, actor_user_id, actor_role, activity_type, detail, created_at)
      SELECT ?, ?, ?, ?, 'AUDITOR_EDIT', ?, ? WHERE changes() > 0`)
      .bind(crypto.randomUUID(), plan.id, user.id, user.role, activityDetails, now));
  }
  const result = await c.env.DB.batch(statements);
  if (result.some((item) => !item.success)) return c.json({ message: "Perubahan temuan gagal disimpan" }, 500);
  await addFindingActivity(c.env.DB, id, user, "FINDING_EDIT", "Data temuan diperbarui", null);
  const editRef = await getFindingRef(c.env.DB, id);
  await writeLog(c.env.DB, user, "EDIT_FINDING", `Mengedit temuan ${findingAuditLabel(editRef)}`, id);
  if (picId !== undefined && plan) {
    await createNotification(c.env.DB, {
      userId: picId,
      findingId: id,
      actionPlanId: plan.id,
      type: "ASSIGNMENT",
      title: "Penugasan Action Plan diperbarui",
      message: "Anda ditetapkan sebagai PIC untuk Action Plan ini. Silakan tinjau tindak lanjut.",
    });
  }
  return c.json({ message: "Temuan diupdate" });
});

app.delete("/:id", async (c) => {
  const user = c.get("user");
  if (user.role !== "Admin") return c.json({ message: "Hanya Admin yang bisa menghapus" }, 403);
  const id = c.req.param("id");
  const exists = await c.env.DB.prepare("SELECT id FROM findings WHERE id = ? AND archived_at IS NULL").bind(id).first();
  if (!exists) return c.json({ message: "Temuan tidak ditemukan" }, 404);
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE findings SET archived_at = ?, updated_at = ? WHERE id = ?").bind(now, now, id),
    c.env.DB.prepare("UPDATE action_plans SET archived_at = ?, updated_at = ? WHERE finding_id = ? AND archived_at IS NULL").bind(now, now, id),
  ]);
  const archiveRef = await getFindingRef(c.env.DB, id);
  await writeLog(c.env.DB, user, "ARCHIVE_FINDING", `Mengarsipkan temuan ${findingAuditLabel(archiveRef)}`, id);
  return c.json({ message: "Temuan diarsipkan" });
});

app.patch("/:id/restore", async (c) => {
  const user = c.get("user");
  if (user.role !== "Admin") return c.json({ message: "Hanya Admin yang bisa memulihkan" }, 403);
  const id = c.req.param("id");
  const exists = await c.env.DB.prepare("SELECT id FROM findings WHERE id = ? AND archived_at IS NOT NULL")
    .bind(id).first();
  if (!exists) return c.json({ message: "Temuan arsip tidak ditemukan" }, 404);
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE findings SET archived_at = NULL, updated_at = ? WHERE id = ?").bind(now, id),
    c.env.DB.prepare("UPDATE action_plans SET archived_at = NULL, updated_at = ? WHERE finding_id = ? AND archived_at IS NOT NULL").bind(now, id),
  ]);
  const restoreRef = await getFindingRef(c.env.DB, id);
  await writeLog(c.env.DB, user, "RESTORE_FINDING", `Memulihkan temuan ${findingAuditLabel(restoreRef)}`, id);
  return c.json({ message: "Temuan dipulihkan" });
});

// Alur kerja level temuan: verifikasi & tutup, minta revisi, atau tutup manual.
app.post("/:id/workflow", async (c) => {
  const user = c.get("user");
  if (user.role === "PIC") return c.json({ message: "Akses ditolak" }, 403);
  const id = c.req.param("id");
  const finding = await c.env.DB.prepare(
    "SELECT id, status, created_by FROM findings WHERE id = ? AND archived_at IS NULL"
  ).bind(id).first<{ id: string; status: string; created_by: string }>();
  if (!finding) return c.json({ message: "Temuan tidak ditemukan" }, 404);

  const body = await c.req.json<any>().catch(() => ({}));
  const action = String(body.action || "");
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 2000) : "";
  if (!["verify", "close", "reopen"].includes(action))
    return c.json({ message: "Aksi alur temuan tidak valid" }, 400);
  if (action === "close" && user.role !== "Admin")
    return c.json({ message: "Hanya Admin yang dapat menutup temuan secara manual" }, 403);
  if (action === "reopen" && user.role !== "Admin")
    return c.json({ message: "Hanya Super Admin yang dapat membuka kembali temuan" }, 403);

  const now = new Date().toISOString();
  const plans = await c.env.DB.prepare(
    "SELECT id, status FROM action_plans WHERE finding_id = ? AND archived_at IS NULL"
  ).bind(id).all<{ id: string; status: string }>();
  const planList = plans.results ?? [];

  if (action === "verify") {
    if (finding.status === "Closed") return c.json({ message: "Temuan sudah berstatus Closed" }, 409);
    const unfinished = planList.filter((p) => p.status !== "Terverifikasi").length;
    if (!planList.length) return c.json({ message: "Temuan belum memiliki Action Plan untuk diverifikasi" }, 409);
    if (unfinished > 0)
      return c.json({ message: `Masih ada ${unfinished} Action Plan yang belum terverifikasi. Verifikasi Action Plan terlebih dahulu.` }, 409);
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE findings SET status = 'Closed', verified_by = ?, verified_at = ?, closed_by = ?,
         closed_at = ?, revision_note = NULL, updated_at = ? WHERE id = ? AND archived_at IS NULL`
      ).bind(user.id, now, user.id, now, now, id),
      c.env.DB.prepare(
        `INSERT INTO finding_activities (id, finding_id, actor_user_id, actor_role, activity_type, detail, status_after, created_at)
         VALUES (?, ?, ?, ?, 'FINDING_VERIFY', ?, 'Closed', ?)`
      ).bind(crypto.randomUUID(), id, user.id, user.role, note || "Temuan diverifikasi dan ditutup", now),
    ]);
    const verifyRef = await getFindingRef(c.env.DB, id);
    await writeLog(c.env.DB, user, "VERIFY_FINDING", `Memverifikasi dan menutup temuan ${findingAuditLabel(verifyRef)}`, id);
    if (finding.created_by && finding.created_by !== user.id) {
      await createNotification(c.env.DB, {
        userId: finding.created_by,
        findingId: id,
        type: "FINDING_CLOSED",
        title: "Temuan ditutup",
        message: "Temuan telah diverifikasi dan ditutup.",
      });
    }
    return c.json({ message: "Temuan berhasil diverifikasi dan ditutup", status: "Closed" });
  }

  if (action === "close") {
    if (finding.status === "Closed") return c.json({ message: "Temuan sudah berstatus Closed" }, 409);
    await c.env.DB.batch([
      c.env.DB.prepare(
        "UPDATE findings SET status = 'Closed', closed_by = ?, closed_at = ?, updated_at = ? WHERE id = ? AND archived_at IS NULL"
      ).bind(user.id, now, now, id),
      c.env.DB.prepare(
        `INSERT INTO finding_activities (id, finding_id, actor_user_id, actor_role, activity_type, detail, status_after, created_at)
         VALUES (?, ?, ?, ?, 'FINDING_CLOSE', ?, 'Closed', ?)`
      ).bind(crypto.randomUUID(), id, user.id, user.role, note || "Temuan ditutup oleh Admin", now),
    ]);
    const closeRef = await getFindingRef(c.env.DB, id);
    await writeLog(c.env.DB, user, "CLOSE_FINDING", `Menutup temuan ${findingAuditLabel(closeRef)}`, id);
    const closePicRows = await c.env.DB.prepare(
      "SELECT DISTINCT ap.pic_id FROM action_plans ap WHERE ap.finding_id = ? AND ap.archived_at IS NULL"
    ).bind(id).all<{ pic_id: string }>();
    const closeRecipients = new Set<string>((closePicRows.results ?? []).map((r) => r.pic_id));
    if (finding.created_by) closeRecipients.add(finding.created_by);
    closeRecipients.delete(user.id);
    for (const recipient of closeRecipients) {
      await createNotification(c.env.DB, {
        userId: recipient,
        findingId: id,
        type: "FINDING_CLOSED",
        title: "Temuan ditutup",
        message: note || "Temuan ditutup oleh Super Admin.",
      });
    }
    return c.json({ message: "Temuan ditutup", status: "Closed" });
  }

  if (action === "reopen") {
    if (finding.status !== "Closed") return c.json({ message: "Temuan belum berstatus Closed; tidak perlu dibuka kembali" }, 409);
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE findings SET status = 'In Progress', verified_by = NULL, verified_at = NULL,
         closed_by = NULL, closed_at = NULL, revision_note = NULL, updated_at = ?
         WHERE id = ? AND archived_at IS NULL`
      ).bind(now, id),
      c.env.DB.prepare(
        `INSERT INTO finding_activities (id, finding_id, actor_user_id, actor_role, activity_type, detail, status_after, created_at)
         VALUES (?, ?, ?, ?, 'FINDING_REOPEN', ?, 'In Progress', ?)`
      ).bind(crypto.randomUUID(), id, user.id, user.role, note || "Temuan dibuka kembali oleh Super Admin", now),
    ]);
    const reopenRef = await getFindingRef(c.env.DB, id);
    await writeLog(c.env.DB, user, "REOPEN_FINDING", `Membuka kembali temuan ${findingAuditLabel(reopenRef)}`, id);
    if (finding.created_by && finding.created_by !== user.id) {
      await createNotification(c.env.DB, {
        userId: finding.created_by,
        findingId: id,
        type: "FINDING_REOPENED",
        title: "Temuan dibuka kembali",
        message: note || "Temuan dibuka kembali oleh Super Admin untuk diperbaiki.",
      });
    }
    return c.json({ message: "Temuan berhasil dibuka kembali", status: "In Progress" });
  }

});

// Riwayat versi temuan (Admin/Auditor dapat melihat, Admin dapat memulihkan).
app.get("/:id/versions", async (c) => {
  const user = c.get("user");
  if (user.role === "PIC") return c.json({ message: "Akses ditolak" }, 403);
  const id = c.req.param("id");
  const exists = await c.env.DB.prepare("SELECT id FROM findings WHERE id = ?").bind(id).first();
  if (!exists) return c.json({ message: "Temuan tidak ditemukan" }, 404);
  const rows = await c.env.DB.prepare(
    `SELECT id, changed_by, changed_by_nama, reason, created_at
     FROM finding_versions WHERE finding_id = ? ORDER BY created_at DESC LIMIT 100`
  ).bind(id).all();
  return c.json({ data: rows.results ?? [] });
});

// Field yang ikut dipulihkan saat restore (selaras handler restore di bawah).
const VERSION_DIFF_FIELDS = [
  ["judul", "Judul"],
  ["deskripsi", "Deskripsi"],
  ["action_plan", "Action Plan"],
  ["no_laporan", "No. Laporan"],
  ["periode", "Periode"],
  ["nama_pt", "Nama PT"],
  ["prioritas", "Prioritas"],
  ["tipe_risiko", "Tipe Risiko"],
  ["nilai_temuan", "Nilai Temuan"],
] as const;

function diffValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "(kosong)";
  if (typeof value === "number") return value.toLocaleString("id-ID");
  return String(value);
}

// Pratinjau perbedaan satu versi vs kondisi temuan saat ini, sebelum
// Super Admin memutuskan memulihkan (Admin/Auditor dapat melihat).
app.get("/:id/versions/:versionId", async (c) => {
  const user = c.get("user");
  if (user.role === "PIC") return c.json({ message: "Akses ditolak" }, 403);
  const id = c.req.param("id");
  const versionId = c.req.param("versionId");
  const fieldList = VERSION_DIFF_FIELDS.map(([key]) => key).join(", ");
  const current = await c.env.DB.prepare(
    `SELECT ${fieldList} FROM findings WHERE id = ?`
  ).bind(id).first<Record<string, unknown>>();
  if (!current) return c.json({ message: "Temuan tidak ditemukan" }, 404);
  const version = await c.env.DB.prepare(
    "SELECT snapshot, reason, changed_by_nama, created_at FROM finding_versions WHERE id = ? AND finding_id = ?"
  ).bind(versionId, id).first<{ snapshot: string; reason: string | null; changed_by_nama: string | null; created_at: string }>();
  if (!version) return c.json({ message: "Versi tidak ditemukan" }, 404);
  let snapshot: any;
  try {
    snapshot = JSON.parse(version.snapshot);
  } catch {
    return c.json({ message: "Data versi tidak valid" }, 400);
  }
  const vf = snapshot.finding ?? {};
  const changes = VERSION_DIFF_FIELDS
    .filter(([key]) => diffValue(current[key]) !== diffValue(vf[key]))
    .map(([key, label]) => ({
      field: key,
      label,
      current: diffValue(current[key]),
      version: diffValue(vf[key]),
    }));
  return c.json({
    data: {
      id: versionId,
      reason: version.reason,
      changed_by_nama: version.changed_by_nama,
      created_at: version.created_at,
      changes,
    },
  });
});

app.patch("/:id/versions/:versionId/restore", async (c) => {
  const user = c.get("user");
  if (user.role !== "Admin") return c.json({ message: "Hanya Admin yang dapat memulihkan versi" }, 403);
  const id = c.req.param("id");
  const versionId = c.req.param("versionId");
  const activeFinding = await c.env.DB.prepare(
    "SELECT id FROM findings WHERE id = ? AND archived_at IS NULL"
  ).bind(id).first();
  if (!activeFinding) return c.json({ message: "Temuan tidak ditemukan atau sudah diarsipkan" }, 404);
  const version = await c.env.DB.prepare(
    "SELECT snapshot FROM finding_versions WHERE id = ? AND finding_id = ?"
  ).bind(versionId, id).first<{ snapshot: string }>();
  if (!version) return c.json({ message: "Versi tidak ditemukan" }, 404);
  let snapshot: any;
  try {
    snapshot = JSON.parse(version.snapshot);
  } catch {
    return c.json({ message: "Data versi tidak valid" }, 400);
  }
  const f = snapshot.finding ?? {};
  if (!f.judul || !f.deskripsi) return c.json({ message: "Snapshot versi tidak lengkap" }, 400);

  await snapshotFinding(c.env.DB, id, user.id, user.nama, "Sebelum restore versi");
  const now = new Date().toISOString();
  const statements = [
    c.env.DB.prepare(
      `UPDATE findings SET judul = ?, deskripsi = ?, action_plan = ?, no_laporan = ?, periode = ?,
       nama_pt = ?, prioritas = ?, tipe_risiko = ?, nilai_temuan = ?, updated_at = ?
       WHERE id = ? AND archived_at IS NULL`
    ).bind(f.judul, f.deskripsi, f.action_plan ?? null, f.no_laporan ?? null, f.periode ?? null,
      f.nama_pt ?? null, f.prioritas ?? "Sedang", f.tipe_risiko ?? "Operasional", f.nilai_temuan ?? 0, now, id),
    c.env.DB.prepare(
      `INSERT INTO finding_activities (id, finding_id, actor_user_id, actor_role, activity_type, detail, status_after, created_at)
       VALUES (?, ?, ?, ?, 'FINDING_RESTORE_VERSION', ?, NULL, ?)`
    ).bind(crypto.randomUUID(), id, user.id, user.role, `Memulihkan versi ${versionId}`, now),
  ];
  const primaryPlan = await c.env.DB.prepare(
    "SELECT id, status FROM action_plans WHERE finding_id = ? AND archived_at IS NULL ORDER BY created_at ASC LIMIT 1"
  ).bind(id).first<{ id: string; status: string }>();
  if (primaryPlan && primaryPlan.status !== "Terverifikasi" && f.action_plan) {
    statements.push(
      c.env.DB.prepare("UPDATE action_plans SET tindakan = ?, updated_at = ? WHERE id = ? AND archived_at IS NULL")
        .bind(String(f.action_plan), now, primaryPlan.id)
    );
  }
  await c.env.DB.batch(statements);
  const restoreVersionRef = await getFindingRef(c.env.DB, id);
  await writeLog(c.env.DB, user, "RESTORE_FINDING_VERSION", `Memulihkan versi pada temuan ${findingAuditLabel(restoreVersionRef)}`, id);
  return c.json({ message: "Versi temuan dipulihkan" });
});


// Tambah Action Plan baru pada temuan yang ada (Auditor/Admin).
// Satu temuan boleh memiliki lebih dari satu Action Plan.
app.post("/:id/action-plans", async (c) => {
  const user = c.get("user");
  if (user.role === "PIC") return c.json({ message: "Akses ditolak" }, 403);
  const findingId = c.req.param("id");
  const finding = await c.env.DB.prepare("SELECT id, status, archived_at, judul, nomor FROM findings WHERE id = ?")
    .bind(findingId).first<{ id: string; status: string; archived_at: string | null; judul: string; nomor: string }>();
  if (!finding || finding.archived_at) return c.json({ message: "Temuan tidak ditemukan atau sudah diarsipkan" }, 404);
  // Super Admin (Admin) boleh menambah Action Plan kapan pun, termasuk pada temuan Closed.
  if (user.role !== "Admin" && isFindingLockedForPlanMutation(finding.status)) {
    return c.json({ message: "Temuan sudah ditutup; Action Plan baru tidak dapat ditambahkan" }, 409);
  }
  const body = await c.req.json<any>().catch(() => ({}));
  const tindakan = String(body.tindakan || "").trim();
  if (!tindakan || tindakan.length > 10000) return c.json({ message: "Tindakan wajib diisi (maksimal 10.000 karakter)" }, 400);
  const jenis = String(body.jenis || "Korektif");
  if (!["Korektif", "Preventif"].includes(jenis)) return c.json({ message: "Jenis tindakan tidak valid" }, 400);
  const picId = String(body.pic_id || "");
  if (!picId) return c.json({ message: "PIC wajib dipilih" }, 400);
  const pic = await c.env.DB.prepare("SELECT id FROM users WHERE id = ? AND role = 'PIC' AND is_active = 1").bind(picId).first();
  if (!pic) return c.json({ message: "PIC tidak ditemukan atau tidak aktif" }, 400);
  const targetTanggal = String(body.target_tanggal || "");
  if (!isValidDate(targetTanggal)) return c.json({ message: "Tanggal target tidak valid" }, 400);

  const now = new Date().toISOString();
  const planId = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO action_plans (id, finding_id, tindakan, jenis, pic_id, target_tanggal, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'Belum Jalan', ?, ?)`).bind(planId, findingId, tindakan, jenis, picId, targetTanggal, now, now),
    c.env.DB.prepare(`INSERT INTO action_plan_activities (id, action_plan_id, actor_user_id, actor_role, activity_type, detail, status_after, created_at)
      VALUES (?, ?, ?, ?, 'PLAN_CREATED', ?, 'Belum Jalan', ?)`).bind(crypto.randomUUID(), planId, user.id, user.role, `Action Plan dibuat: ${tindakan.slice(0, 120)}`, now),
  ]);
  await createNotification(c.env.DB, {
    userId: picId, findingId, actionPlanId: planId, type: "PLAN_ASSIGNED",
    title: "Action Plan baru",
    message: `${finding.judul} (${finding.nomor}) — target ${targetTanggal}.`,
  });
  const ref = await getFindingRef(c.env.DB, findingId);
  await writeLog(c.env.DB, user, "PLAN_CREATED", `${findingAuditLabel(ref)} — Action Plan baru: ${tindakan.slice(0, 120)}`, findingId);
  return c.json({ message: "Action Plan berhasil ditambahkan", data: { id: planId } }, 201);
});

// Pecah satu Action Plan menjadi beberapa plan baru secara ATOMIK (satu batch D1):
// semua baris divalidasi dulu; bila satu baris gagal, tidak ada plan yang dibuat.
// Bila original_plan_id dikirim dan plan asal milik Super Admin yang belum jalan
// tanpa bukti, plan asal diarsipkan dalam batch yang sama (mengikuti perilaku lama).
app.post("/:id/action-plans/split", async (c) => {
  const user = c.get("user");
  if (user.role === "PIC") return c.json({ message: "Akses ditolak" }, 403);
  const findingId = c.req.param("id");
  const finding = await c.env.DB.prepare("SELECT id, status, archived_at, judul, nomor FROM findings WHERE id = ?")
    .bind(findingId).first<{ id: string; status: string; archived_at: string | null; judul: string; nomor: string }>();
  if (!finding || finding.archived_at) return c.json({ message: "Temuan tidak ditemukan atau sudah diarsipkan" }, 404);
  if (user.role !== "Admin" && isFindingLockedForPlanMutation(finding.status)) {
    return c.json({ message: "Temuan sudah ditutup; Action Plan baru tidak dapat ditambahkan" }, 409);
  }
  const body = await c.req.json<any>().catch(() => ({}));
  const rows = Array.isArray(body?.rows) ? body.rows : [];
  if (!rows.length || rows.length > 20) return c.json({ message: "Baris pemecahan wajib diisi (1–20 baris)" }, 400);

  type SplitRow = { tindakan: string; jenis: string; pic_id: string; target_tanggal: string };
  const normalized: SplitRow[] = [];
  for (const raw of rows) {
    const tindakan = String(raw?.tindakan || "").trim();
    const jenis = String(raw?.jenis || "Korektif");
    const picId = String(raw?.pic_id || "");
    const targetTanggal = String(raw?.target_tanggal || "");
    if (!tindakan || tindakan.length > 10000) return c.json({ message: "Tindakan wajib diisi untuk setiap baris (maksimal 10.000 karakter)" }, 400);
    if (!["Korektif", "Preventif"].includes(jenis)) return c.json({ message: "Jenis tindakan tidak valid" }, 400);
    if (!picId) return c.json({ message: "PIC wajib dipilih untuk setiap baris" }, 400);
    if (!isValidDate(targetTanggal)) return c.json({ message: "Tanggal target tidak valid" }, 400);
    const pic = await c.env.DB.prepare("SELECT id FROM users WHERE id = ? AND role = 'PIC' AND is_active = 1").bind(picId).first();
    if (!pic) return c.json({ message: "PIC tidak ditemukan atau tidak aktif" }, 400);
    normalized.push({ tindakan, jenis, pic_id: picId, target_tanggal: targetTanggal });
  }

  const originalPlanId = body?.original_plan_id ? String(body.original_plan_id) : "";
  let archiveOriginal = false;
  if (originalPlanId) {
    const original = await c.env.DB.prepare("SELECT id, status FROM action_plans WHERE id = ? AND finding_id = ? AND archived_at IS NULL")
      .bind(originalPlanId, findingId).first<{ id: string; status: string }>();
    if (!original) return c.json({ message: "Action Plan asal tidak ditemukan" }, 404);
    if (user.role === "Admin" && original.status === "Belum Jalan") {
      const evidence = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM evidence_files WHERE action_plan_id = ?").bind(originalPlanId).first<{ n: number }>();
      archiveOriginal = (evidence?.n ?? 0) === 0;
    }
  }

  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  const createdIds: string[] = [];
  for (const row of normalized) {
    const planId = crypto.randomUUID();
    createdIds.push(planId);
    statements.push(
      c.env.DB.prepare(`INSERT INTO action_plans (id, finding_id, tindakan, jenis, pic_id, target_tanggal, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'Belum Jalan', ?, ?)`).bind(planId, findingId, row.tindakan, row.jenis, row.pic_id, row.target_tanggal, now, now),
      c.env.DB.prepare(`INSERT INTO action_plan_activities (id, action_plan_id, actor_user_id, actor_role, activity_type, detail, status_after, created_at)
        VALUES (?, ?, ?, ?, 'PLAN_CREATED', ?, 'Belum Jalan', ?)`).bind(crypto.randomUUID(), planId, user.id, user.role, `Action Plan dibuat dari pemecahan: ${row.tindakan.slice(0, 120)}`, now),
    );
  }
  if (archiveOriginal) {
    statements.push(
      c.env.DB.prepare("UPDATE action_plans SET archived_at = ?, updated_at = ? WHERE id = ? AND finding_id = ? AND archived_at IS NULL")
        .bind(now, now, originalPlanId, findingId)
    );
  }
  const batchResult = await c.env.DB.batch(statements);
  if (batchResult.some((item) => !item.success)) return c.json({ message: "Pemecahan Action Plan gagal disimpan. Coba lagi." }, 500);

  for (const picId of new Set(normalized.map((r) => r.pic_id))) {
    await createNotification(c.env.DB, {
      userId: picId, findingId, type: "PLAN_ASSIGNED",
      title: "Action Plan baru",
      message: `${finding.judul} (${finding.nomor}) — hasil pemecahan action plan.`,
    });
  }
  const ref = await getFindingRef(c.env.DB, findingId);
  await writeLog(c.env.DB, user, "PLAN_SPLIT_CREATED", `${findingAuditLabel(ref)} — Action Plan dipecah menjadi ${normalized.length} plan${archiveOriginal ? ", plan asal diarsipkan" : ""}`, findingId);
  return c.json({
    message: archiveOriginal ? "Action Plan berhasil dipecah — plan asal diarsipkan" : "Action Plan baru berhasil dibuat dari pemecahan",
    created: normalized.length, archived_original: archiveOriginal,
  }, 201);
});

// Arsipkan Action Plan (Admin). Plan yang sudah terverifikasi tidak dapat dihapus
// agar rekam bukti verifikasi tetap utuh; pengarsipan bersifat lunak (archived_at).
app.delete("/:id/action-plans/:planId", async (c) => {
  const user = c.get("user");
  if (user.role !== "Admin") return c.json({ message: "Akses ditolak" }, 403);
  const findingId = c.req.param("id");
  const planId = c.req.param("planId");
  const finding = await c.env.DB.prepare("SELECT id, archived_at FROM findings WHERE id = ?")
    .bind(findingId).first<{ id: string; archived_at: string | null }>();
  if (!finding || finding.archived_at) return c.json({ message: "Temuan tidak ditemukan atau sudah diarsipkan" }, 404);
  const plan = await c.env.DB.prepare("SELECT id, status, tindakan FROM action_plans WHERE id = ? AND finding_id = ? AND archived_at IS NULL")
    .bind(planId, findingId).first<{ id: string; status: string; tindakan: string }>();
  if (!plan) return c.json({ message: "Action Plan tidak ditemukan" }, 404);
  // Super Admin (route ini khusus Admin) boleh mengarsipkan plan Terverifikasi sekalipun untuk koreksi.
  if (plan.status === "Terverifikasi" && user.role !== "Admin") return c.json({ message: "Action Plan yang sudah terverifikasi tidak dapat dihapus" }, 409);
  const now = new Date().toISOString();
  await c.env.DB.prepare("UPDATE action_plans SET archived_at = ?, updated_at = ? WHERE id = ? AND finding_id = ? AND archived_at IS NULL")
    .bind(now, now, planId, findingId).run();
  const ref = await getFindingRef(c.env.DB, findingId);
  await writeLog(c.env.DB, user, "PLAN_ARCHIVED", `${findingAuditLabel(ref)} — Action Plan diarsipkan: ${plan.tindakan.slice(0, 120)}`, findingId);
  return c.json({ message: "Action Plan berhasil dihapus" });
});

app.patch("/:id/action-plans/:planId", async (c) => {
  const user = c.get("user");
  const findingId = c.req.param("id");
  const planId = c.req.param("planId");
  const body = await c.req.json<any>().catch(() => ({}));
  const finding = await c.env.DB.prepare("SELECT id, status, archived_at FROM findings WHERE id = ?")
    .bind(findingId).first<{ id: string; status: string; archived_at: string | null }>();
  if (!finding || finding.archived_at) return c.json({ message: "Temuan tidak ditemukan atau sudah diarsipkan" }, 404);
  // Super Admin (Admin) boleh mengubah Action Plan kapan pun, termasuk pada temuan Closed.
  // Minta Revisi per Action Plan (Auditor/Admin) juga dikecualikan dari kunci Closed:
  // plan yang direvisi dibuka kembali tanpa mengganggu plan lain yang sudah terverifikasi.
  const isPlanRevision = String(body.status || "") === "Perlu Perbaikan" && (user.role === "Auditor" || user.role === "Admin");
  if (user.role !== "Admin" && !isPlanRevision && isFindingLockedForPlanMutation(finding.status)) {
    return c.json({ message: "Temuan sudah ditutup; gunakan Minta Revisi pada Action Plan untuk mengembalikannya kepada PIC" }, 409);
  }
  const plan = await c.env.DB.prepare("SELECT id, pic_id, status FROM action_plans WHERE id = ? AND finding_id = ? AND archived_at IS NULL")
    .bind(planId, findingId).first<{ id: string; pic_id: string; status: string }>();
  if (!plan) return c.json({ message: "Action Plan tidak ditemukan" }, 404);

  // Mode edit data penugasan (tindakan/jenis/PIC/target) oleh Auditor/Admin —
  // terpisah dari transisi status agar aturan workflow di bawah tidak berubah.
  const editKeys = ["tindakan", "jenis", "pic_id", "target_tanggal"].filter((key) => body[key] !== undefined);
  if (editKeys.length > 0) {
    if (body.status) return c.json({ message: "Perubahan status dan data Action Plan harus dikirim secara terpisah" }, 400);
    if (user.role === "PIC") return c.json({ message: "PIC tidak dapat mengubah data penugasan Action Plan" }, 403);
    if (plan.status === "Terverifikasi" && user.role !== "Admin") return c.json({ message: "Action Plan yang sudah diverifikasi tidak dapat diubah" }, 409);
    const updates: string[] = [];
    const values: unknown[] = [];
    let newPicId: string | null = null;
    if (body.tindakan !== undefined) {
      const tindakan = String(body.tindakan).trim();
      if (!tindakan || tindakan.length > 10000) return c.json({ message: "Tindakan wajib diisi (maksimal 10.000 karakter)" }, 400);
      updates.push("tindakan = ?"); values.push(tindakan);
    }
    if (body.jenis !== undefined) {
      if (!["Korektif", "Preventif"].includes(String(body.jenis))) return c.json({ message: "Jenis tindakan tidak valid" }, 400);
      updates.push("jenis = ?"); values.push(String(body.jenis));
    }
    if (body.pic_id !== undefined) {
      newPicId = String(body.pic_id || "");
      const pic = await c.env.DB.prepare("SELECT id FROM users WHERE id = ? AND role = 'PIC' AND is_active = 1").bind(newPicId).first();
      if (!pic) return c.json({ message: "PIC tidak ditemukan atau tidak aktif" }, 400);
      updates.push("pic_id = ?"); values.push(newPicId);
    }
    if (body.target_tanggal !== undefined) {
      const target = String(body.target_tanggal || "");
      if (!isValidDate(target)) return c.json({ message: "Tanggal target tidak valid" }, 400);
      updates.push("target_tanggal = ?"); values.push(target);
    }
    const nowEdit = new Date().toISOString();
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE action_plans SET ${updates.join(", ")}, updated_at = ? WHERE id = ? AND finding_id = ? AND archived_at IS NULL`)
        .bind(...values, nowEdit, planId, findingId),
      c.env.DB.prepare(`INSERT INTO action_plan_activities (id, action_plan_id, actor_user_id, actor_role, activity_type, detail, status_after, created_at)
        VALUES (?, ?, ?, ?, 'PLAN_UPDATED', ?, ?, ?)`).bind(crypto.randomUUID(), planId, user.id, user.role, "Data Action Plan diperbarui", plan.status, nowEdit),
    ]);
    const editRef = await getFindingRef(c.env.DB, findingId);
    if (newPicId && newPicId !== plan.pic_id) {
      await createNotification(c.env.DB, {
        userId: newPicId, findingId, actionPlanId: planId, type: "PLAN_ASSIGNED",
        title: "Action Plan ditugaskan kepada Anda",
        message: `${editRef?.judul || "Temuan"} (${editRef?.no_laporan || "-"}) — silakan periksa tindak lanjut Anda.`,
      });
    }
    await writeLog(c.env.DB, user, "PLAN_UPDATED", `${findingAuditLabel(editRef)} — Data Action Plan diperbarui`, findingId);
    return c.json({ message: "Action Plan berhasil diperbarui" });
  }

  const nextStatus = String(body.status || "");
  const note = typeof body.verification_note === "string" ? body.verification_note.trim().slice(0, 2000) : "";

  if (user.role === "PIC") {
    if (plan.pic_id !== user.id) return c.json({ message: "Anda bukan PIC untuk Action Plan ini" }, 403);
    if (!["Jalan", "Selesai"].includes(nextStatus)) return c.json({ message: "PIC hanya dapat mengubah status menjadi Jalan atau Selesai" }, 400);
    if (plan.status === "Terverifikasi") return c.json({ message: "Action Plan yang sudah diverifikasi tidak dapat diubah PIC" }, 409);
    if (plan.status === "Selesai") return c.json({ message: "Action Plan sudah dikirim dan sedang menunggu verifikasi auditor" }, 409);
    if (plan.status === nextStatus) return c.json({ message: "Status Action Plan tidak berubah" }, 409);
    if (nextStatus === "Selesai") {
      const evidence = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM evidence_files WHERE action_plan_id = ?")
        .bind(planId).first<{ n: number }>();
      if ((evidence?.n ?? 0) < 1) return c.json({ message: "Unggah minimal satu bukti sebelum mengirim tindak lanjut untuk verifikasi" }, 409);
    }
  } else if (user.role === "Admin") {
    // Super Admin: bebas menetapkan status plan apa pun dari status apa pun
    // (termasuk dari Terverifikasi, dan pada temuan Closed yang sudah diloloskan di atas).
    if (!PLAN_STATUSES.includes(nextStatus)) return c.json({ message: "Status Action Plan tidak valid" }, 400);
  } else if (user.role === "Auditor") {
    if (!["Terverifikasi", "Perlu Perbaikan"].includes(nextStatus)) return c.json({ message: "Auditor hanya dapat memverifikasi atau mengembalikan Action Plan" }, 400);
    if (nextStatus === "Perlu Perbaikan" && !note) return c.json({ message: "Catatan perbaikan wajib diisi" }, 400);
    if (plan.pic_id === user.id) return c.json({ message: "Pemisahan tugas: pengguna yang menjadi PIC tidak boleh memverifikasi Action Plan miliknya sendiri." }, 403);
    if (nextStatus === "Terverifikasi" && plan.status !== "Selesai") {
      return c.json({ message: "Action Plan harus dikirim ulang oleh PIC sebelum diverifikasi auditor" }, 409);
    }
    if (nextStatus === "Perlu Perbaikan" && !["Selesai", "Terverifikasi"].includes(plan.status)) {
      return c.json({ message: "Hanya Action Plan yang sudah dikirim PIC atau terverifikasi yang dapat diminta revisi" }, 409);
    }
  } else {
    return c.json({ message: "Akses ditolak" }, 403);
  }

  const now = new Date().toISOString();
  const isPic = user.role === "PIC";
  const verifiedAt = nextStatus === "Terverifikasi" ? now : null;
  const verifiedBy = nextStatus === "Terverifikasi" ? user.id : null;
  const activityType = isPic
    ? (nextStatus === "Selesai" ? "PIC_SUBMIT" : "PIC_PROGRESS")
    : user.role === "Admin"
      ? nextStatus === "Terverifikasi" ? "ADMIN_VERIFY" : nextStatus === "Perlu Perbaikan" ? "ADMIN_RETURN" : "ADMIN_EDIT"
      : nextStatus === "Terverifikasi" ? "AUDITOR_VERIFY" : nextStatus === "Perlu Perbaikan" ? "AUDITOR_RETURN" : "AUDITOR_EDIT";
  const detail = !isPic && note ? note : `Status diubah dari ${plan.status} menjadi ${nextStatus}`;
  const update = isPic
    ? c.env.DB.prepare(`UPDATE action_plans
      SET status = ?, updated_at = ?
      WHERE id = ? AND finding_id = ? AND archived_at IS NULL AND status = ?`)
      .bind(nextStatus, now, planId, findingId, plan.status)
    : c.env.DB.prepare(`UPDATE action_plans
      SET status = ?, verified_by = ?, verified_at = ?, verification_note = ?, updated_at = ?
      WHERE id = ? AND finding_id = ? AND archived_at IS NULL AND status = ?`)
      .bind(nextStatus, verifiedBy, verifiedAt, note || null, now, planId, findingId, plan.status);
  const transition = await c.env.DB.batch([
    update,
    c.env.DB.prepare(`INSERT INTO action_plan_activities
      (id, action_plan_id, actor_user_id, actor_role, activity_type, detail, status_after, created_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() > 0`)
      .bind(crypto.randomUUID(), planId, user.id, user.role, activityType, detail, nextStatus, now),
  ]);
  if ((transition[0]?.meta?.changes ?? 0) !== 1) {
    return c.json({ message: "Status Action Plan berubah oleh pengguna lain. Muat ulang data dan coba kembali." }, 409);
  }

  const counts = await c.env.DB.prepare(`SELECT COUNT(*) AS total,
    SUM(CASE WHEN status = 'Terverifikasi' THEN 1 ELSE 0 END) AS verified,
    SUM(CASE WHEN status = 'Perlu Perbaikan' THEN 1 ELSE 0 END) AS returned,
    SUM(CASE WHEN status = 'Selesai' THEN 1 ELSE 0 END) AS waiting,
    SUM(CASE WHEN status = 'Jalan' THEN 1 ELSE 0 END) AS in_progress
    FROM action_plans WHERE finding_id = ? AND archived_at IS NULL`)
    .bind(findingId).first<{ total: number; verified: number | null; returned: number | null; waiting: number | null; in_progress: number | null }>();
  // Perubahan status plan oleh Super Admin pada temuan Closed tidak boleh diam-diam
  // membuka/menutup kembali temuan — status Closed dipertahankan; pembukaan kembali
  // hanya lewat aksi workflow "reopen" yang eksplisit.
  const findingStatus = user.role === "Admin" && finding.status === "Closed" && nextStatus !== "Perlu Perbaikan" ? "Closed" : deriveFindingStatus(counts, finding.status);
  if (finding.status === "Closed" && findingStatus !== "Closed") {
    // Temuan dibuka kembali oleh revisi satu plan: cap verifikasi/penutupan lama dibersihkan.
    await c.env.DB.prepare("UPDATE findings SET status = ?, verified_by = NULL, verified_at = NULL, closed_by = NULL, closed_at = NULL, updated_at = ? WHERE id = ?")
      .bind(findingStatus, now, findingId).run();
  } else {
    await c.env.DB.prepare("UPDATE findings SET status = ?, updated_at = ? WHERE id = ?")
      .bind(findingStatus, now, findingId).run();
  }

  const planFindingRef = await getFindingRef(c.env.DB, findingId);
  await writeLog(c.env.DB, user, activityType, `${findingAuditLabel(planFindingRef)} — Action Plan: ${detail}`, findingId);
  const notificationKind = getActionPlanNotificationKind(isPic, nextStatus);
  if (notificationKind === "SUBMISSION") {
    await notifyRoles(c.env.DB, ["Admin", "Auditor"], {
      findingId,
      actionPlanId: planId,
      type: "SUBMISSION",
      title: "Tindak lanjut menunggu verifikasi",
      message: `${user.nama} mengirim Action Plan untuk diverifikasi.`,
    });
  } else if (notificationKind === "VERIFIED") {
    await createNotification(c.env.DB, {
      userId: plan.pic_id,
      findingId,
      actionPlanId: planId,
      type: "VERIFIED",
      title: "Action Plan diverifikasi",
      message: "Action Plan Anda telah diverifikasi oleh auditor.",
    });
  } else if (notificationKind === "RETURNED") {
    await createNotification(c.env.DB, {
      userId: plan.pic_id,
      findingId,
      actionPlanId: planId,
      type: "RETURNED",
      title: "Action Plan perlu perbaikan",
      message: note || "Silakan perbaiki Action Plan sesuai catatan auditor.",
    });
  }
  return c.json({ message: nextStatus === "Terverifikasi" ? "Action Plan berhasil diverifikasi" : nextStatus === "Perlu Perbaikan" ? "Action Plan dikembalikan kepada PIC" : "Tindak lanjut berhasil diperbarui", status: nextStatus, finding_status: findingStatus });
});

export default app;
