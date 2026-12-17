import { Hono } from "hono";
import type { Env } from "../middleware/auth";
import { findingAuditLabel, getFindingRef, writeLog } from "../lib/audit";
import { createNotification } from "../lib/notifications";

const app = new Hono<Env>();

async function canAccessFinding(db: D1Database, findingId: string, user: { id: string; role: string }) {
  const finding = await db.prepare("SELECT id FROM findings WHERE id = ? AND archived_at IS NULL").bind(findingId).first();
  if (!finding) return { ok: false as const, status: 404 as const, message: "Temuan tidak ditemukan" };
  if (user.role === "PIC") {
    const assigned = await db.prepare(
      "SELECT id FROM action_plans WHERE finding_id = ? AND pic_id = ? AND archived_at IS NULL LIMIT 1"
    ).bind(findingId, user.id).first();
    if (!assigned) return { ok: false as const, status: 403 as const, message: "Anda tidak memiliki penugasan pada temuan ini" };
  }
  return { ok: true as const };
}

async function getComment(db: D1Database, findingId: string, commentId: string) {
  return db.prepare(`SELECT c.id, c.user_id, c.action_plan_id, ap.pic_id
    FROM comments c LEFT JOIN action_plans ap ON ap.id = c.action_plan_id
    WHERE c.id = ? AND c.finding_id = ? AND c.deleted_at IS NULL AND (c.action_plan_id IS NULL OR ap.archived_at IS NULL)`)
    .bind(commentId, findingId).first<{ id: string; user_id: string; action_plan_id: string | null; pic_id: string | null }>();
}

function picCanSeeComment(user: { id: string; role: string }, row: { action_plan_id: string | null; pic_id: string | null }) {
  return user.role !== "PIC" || row.action_plan_id === null || row.pic_id === user.id;
}

app.get("/:findingId", async (c) => {
  const user = c.get("user");
  const findingId = c.req.param("findingId");
  const access = await canAccessFinding(c.env.DB, findingId, user);
  if (!access.ok) return c.json({ message: access.message }, access.status);
  const rows = await c.env.DB.prepare(`SELECT c.id, c.finding_id, c.action_plan_id, c.user_id, c.content,
    c.created_at, c.edited_at, u.nama, u.role, ap.tindakan AS action_plan_name
    FROM comments c JOIN users u ON u.id = c.user_id
    LEFT JOIN action_plans ap ON ap.id = c.action_plan_id
    WHERE c.finding_id = ? AND c.deleted_at IS NULL
      AND (c.action_plan_id IS NULL OR ap.archived_at IS NULL)
      AND (? != 'PIC' OR c.action_plan_id IS NULL OR ap.pic_id = ?)
    ORDER BY c.created_at ASC`).bind(findingId, user.role, user.id).all();
  return c.json({ data: rows.results || [] });
});

app.post("/:findingId", async (c) => {
  const user = c.get("user");
  const findingId = c.req.param("findingId");
  const body = await c.req.json<any>().catch(() => ({}));
  const content = typeof body.content === "string" ? body.content.trim() : "";
  if (!content) return c.json({ message: "Komentar tidak boleh kosong" }, 400);
  if (content.length > 5000) return c.json({ message: "Komentar maksimal 5.000 karakter" }, 400);
  const access = await canAccessFinding(c.env.DB, findingId, user);
  if (!access.ok) return c.json({ message: access.message }, access.status);
  let planId: string | null = null;
  let planPicId: string | null = null;
  if (body.action_plan_id) {
    planId = String(body.action_plan_id);
    const plan = await c.env.DB.prepare("SELECT id, pic_id FROM action_plans WHERE id = ? AND finding_id = ? AND archived_at IS NULL")
      .bind(planId, findingId).first<{ id: string; pic_id: string }>();
    if (!plan) return c.json({ message: "Action Plan tidak ditemukan pada temuan ini" }, 400);
    if (user.role === "PIC" && plan.pic_id !== user.id) return c.json({ message: "Anda bukan PIC untuk Action Plan ini" }, 403);
    planPicId = plan.pic_id;
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await c.env.DB.prepare("INSERT INTO comments (id, finding_id, action_plan_id, user_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, findingId, planId, user.id, content, now, now).run();
  const createRef = await getFindingRef(c.env.DB, findingId);
  await writeLog(c.env.DB, user, "CREATE_COMMENT", `Menambahkan komentar pada temuan ${findingAuditLabel(createRef)}`, findingId);
  const owner = await c.env.DB.prepare("SELECT created_by FROM findings WHERE id = ?")
    .bind(findingId).first<{ created_by: string }>();
  const recipients = new Set<string>();
  if (planPicId && planPicId !== user.id) recipients.add(planPicId);
  if (owner?.created_by && owner.created_by !== user.id) recipients.add(owner.created_by);
  if (!planPicId) {
    const allPicRows = await c.env.DB.prepare(
      "SELECT DISTINCT pic_id FROM action_plans WHERE finding_id = ? AND archived_at IS NULL"
    ).bind(findingId).all<{ pic_id: string }>();
    for (const row of allPicRows.results ?? []) {
      if (row.pic_id !== user.id) recipients.add(row.pic_id);
    }
  }
  for (const recipient of recipients) {
    await createNotification(c.env.DB, {
      userId: recipient,
      findingId,
      actionPlanId: planId,
      type: "COMMENT",
      title: "Komentar baru",
      message: `${user.nama}: ${content.slice(0, 140)}`,
    });
  }
  return c.json({ id, message: "Komentar berhasil dikirim" }, 201);
});

app.patch("/:findingId/:commentId", async (c) => {
  const user = c.get("user");
  const findingId = c.req.param("findingId");
  const commentId = c.req.param("commentId");
  const access = await canAccessFinding(c.env.DB, findingId, user);
  if (!access.ok) return c.json({ message: access.message }, access.status);
  const row = await getComment(c.env.DB, findingId, commentId);
  if (!row) return c.json({ message: "Komentar tidak ditemukan" }, 404);
  if (!picCanSeeComment(user, row)) return c.json({ message: "Akses ditolak" }, 403);
  if (row.user_id !== user.id && user.role !== "Admin") return c.json({ message: "Hanya penulis atau Admin yang dapat mengedit komentar" }, 403);
  const body = await c.req.json<any>().catch(() => ({}));
  const content = typeof body.content === "string" ? body.content.trim() : "";
  if (!content) return c.json({ message: "Komentar tidak boleh kosong" }, 400);
  if (content.length > 5000) return c.json({ message: "Komentar maksimal 5.000 karakter" }, 400);
  const now = new Date().toISOString();
  await c.env.DB.prepare("UPDATE comments SET content = ?, updated_at = ?, edited_at = ? WHERE id = ? AND deleted_at IS NULL")
    .bind(content, now, now, commentId).run();
  const editRef = await getFindingRef(c.env.DB, findingId);
  await writeLog(c.env.DB, user, "EDIT_COMMENT", `Mengedit komentar pada temuan ${findingAuditLabel(editRef)}`, findingId);
  return c.json({ message: "Komentar diperbarui" });
});

app.delete("/:findingId/:commentId", async (c) => {
  const user = c.get("user");
  const findingId = c.req.param("findingId");
  const commentId = c.req.param("commentId");
  const access = await canAccessFinding(c.env.DB, findingId, user);
  if (!access.ok) return c.json({ message: access.message }, access.status);
  const row = await getComment(c.env.DB, findingId, commentId);
  if (!row) return c.json({ message: "Komentar tidak ditemukan" }, 404);
  if (!picCanSeeComment(user, row)) return c.json({ message: "Akses ditolak" }, 403);
  if (row.user_id !== user.id && user.role !== "Admin" && user.role !== "Auditor")
    return c.json({ message: "Anda tidak memiliki izin menghapus komentar ini" }, 403);
  const now = new Date().toISOString();
  await c.env.DB.prepare("UPDATE comments SET deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
    .bind(now, user.id, now, commentId).run();
  const archiveRef = await getFindingRef(c.env.DB, findingId);
  await writeLog(c.env.DB, user, "ARCHIVE_COMMENT", `Mengarsipkan komentar pada temuan ${findingAuditLabel(archiveRef)}`, findingId);
  return c.json({ message: "Komentar dihapus dari diskusi. Riwayat tetap tersimpan." });
});

export default app;
