import { Hono } from "hono";
import type { Env } from "../middleware/auth";
import { getSafeUploadExtension, sanitizeFileName, validateUpload, validateUploadFileName, validateUploadSignature } from "../lib/validation";
import { findingAuditLabel, getFindingRef, writeLog } from "../lib/audit";
import { canDeleteEvidence, canViewEvidence, isFindingLockedForPlanMutation } from "../lib/finding-status";
import { createNotification } from "../lib/notifications";
import { getEvidenceStorage } from "../lib/storage";

const app = new Hono<Env>();

app.post("/upload", async (c) => {
  const user = c.get("user");
  const form = await c.req.parseBody();
  const file = form.file;
  const findingId = String(form.finding_id || "");
  const actionPlanId = String(form.action_plan_id || "");
  if (!(file instanceof File) || !findingId || !actionPlanId)
    return c.json({ message: "File, ID Temuan, dan ID Action Plan wajib diisi" }, 400);
  if (!/^[0-9a-fA-F-]{20,64}$/.test(findingId) || !/^[0-9a-fA-F-]{20,64}$/.test(actionPlanId)) {
    return c.json({ message: "ID temuan atau action plan tidak valid" }, 400);
  }
  const validation = validateUpload(file.type, file.size);
  if (validation) return c.json({ message: validation }, 400);
  const nameValidation = validateUploadFileName(file.name, file.type);
  if (nameValidation) return c.json({ message: nameValidation }, 400);
  const signatureError = await validateUploadSignature(file, file.type);
  if (signatureError) return c.json({ message: signatureError }, 400);

  const plan = await c.env.DB.prepare(`SELECT ap.id, ap.pic_id, ap.status, f.status AS finding_status FROM action_plans ap
    JOIN findings f ON f.id = ap.finding_id
    WHERE ap.id = ? AND ap.finding_id = ? AND ap.archived_at IS NULL AND f.archived_at IS NULL`)
    .bind(actionPlanId, findingId).first<{ id: string; pic_id: string; status: string; finding_status: string }>();
  if (!plan) return c.json({ message: "Action plan atau temuan tidak ditemukan" }, 404);
  if (user.role === "PIC" && plan.pic_id !== user.id) return c.json({ message: "Akses ditolak" }, 403);
  // Super Admin (Admin) boleh menambah bukti kapan pun, termasuk pada plan Terverifikasi/temuan Closed.
  if (user.role !== "Admin" && isFindingLockedForPlanMutation(plan.finding_status)) {
    return c.json({ message: "Temuan sudah ditutup; bukti tidak dapat diubah" }, 409);
  }
  if (user.role !== "Admin" && plan.status === "Terverifikasi") return c.json({ message: "Action Plan sudah diverifikasi; bukti tidak dapat diubah" }, 409);

  const ext = getSafeUploadExtension(file.type, file.name);
  const r2Key = `evidence/${findingId}/${actionPlanId}/${crypto.randomUUID()}.${ext}`;
  const safeName = sanitizeFileName(file.name);
  let storage;
  try {
    storage = getEvidenceStorage(c.env);
    await storage.put(r2Key, file.stream(), file.type);
  } catch (err) {
    return c.json({ message: err instanceof Error ? err.message : "Penyimpanan bukti tidak tersedia" }, 503);
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO evidence_files
        (id, action_plan_id, finding_id, uploaded_by, r2_key, file_name, content_type, size_bytes, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, actionPlanId, findingId, user.id, r2Key, safeName, file.type, file.size, now),
      c.env.DB.prepare(`INSERT INTO action_plan_activities
        (id, action_plan_id, actor_user_id, actor_role, activity_type, detail, created_at)
        VALUES (?, ?, ?, ?, 'EVIDENCE_UPLOAD', ?, ?)`)
        .bind(crypto.randomUUID(), actionPlanId, user.id, user.role, `Mengunggah bukti: ${safeName.slice(0, 200)}`, now),
    ]);
  } catch (error) {
    await storage.delete(r2Key).catch(() => undefined);
    throw error;
  }
  try {
    const findingRef = await getFindingRef(c.env.DB, findingId);
    await writeLog(c.env.DB, user, "UPLOAD_EVIDENCE",
      `Mengunggah bukti pada ${findingAuditLabel(findingRef)}: ${safeName.slice(0, 200)}`, findingId);
  } catch (error) {
    console.error("Audit log evidence upload failed:", error);
  }
  if (user.role !== "PIC" && plan.pic_id && plan.pic_id !== user.id) {
    await createNotification(c.env.DB, {
      userId: plan.pic_id,
      findingId,
      actionPlanId,
      type: "EVIDENCE_UPLOADED",
      title: "Bukti baru diunggah",
      message: `${user.nama} mengunggah bukti untuk action plan Anda.`,
    });
  }
  return c.json({ id, file_name: safeName }, 201);
});

app.get("/:id", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");
  if (!/^[0-9a-fA-F-]{20,64}$/.test(id)) return c.json({ message: "ID file tidak valid" }, 400);
  const ev = await c.env.DB.prepare(`SELECT ef.*, ap.pic_id, ap.status AS plan_status, ap.archived_at AS plan_archived_at,
      f.status AS finding_status, f.archived_at AS finding_archived_at
    FROM evidence_files ef
    JOIN action_plans ap ON ap.id = ef.action_plan_id
    JOIN findings f ON f.id = ef.finding_id
    WHERE ef.id = ?`)
    .bind(id).first<any>();
  if (!ev) return c.json({ message: "File tidak ditemukan" }, 404);
  const viewCheck = canViewEvidence(user.role, {
    isArchived: Boolean(ev.plan_archived_at || ev.finding_archived_at),
    findingStatus: String(ev.finding_status || ""),
    planStatus: String(ev.plan_status || ""),
  });
  if (!viewCheck.ok) return c.json({ message: viewCheck.message }, viewCheck.status);
  if (user.role === "PIC" && ev.pic_id !== user.id) return c.json({ message: "Akses ditolak" }, 403);
  let object;
  try {
    object = await getEvidenceStorage(c.env).get(ev.r2_key);
  } catch (err) {
    return c.json({ message: err instanceof Error ? err.message : "Penyimpanan bukti tidak tersedia" }, 503);
  }
  if (!object) return c.json({ message: "File fisik tidak ditemukan" }, 404);
  const safeName = sanitizeFileName(String(ev.file_name || "evidence"));
  return new Response(object.body, { headers: {
    "Content-Type": ev.content_type || "application/octet-stream",
    "Content-Disposition": `attachment; filename="${safeName}"`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  }});
});

// Hapus bukti permanen (objek R2 + baris DB) untuk menjaga kapasitas penyimpanan.
// Hanya Admin/Auditor; PIC tidak boleh menghapus bukti.
app.delete("/:id", async (c) => {
  const user = c.get("user");
  if (user.role === "PIC") return c.json({ message: "Akses ditolak" }, 403);
  const id = c.req.param("id");
  if (!/^[0-9a-fA-F-]{20,64}$/.test(id)) return c.json({ message: "ID file tidak valid" }, 400);
  const ev = await c.env.DB.prepare(`SELECT ef.*, ap.pic_id, ap.status AS plan_status, ap.archived_at AS plan_archived_at,
      f.status AS finding_status, f.archived_at AS finding_archived_at
    FROM evidence_files ef
    JOIN action_plans ap ON ap.id = ef.action_plan_id
    JOIN findings f ON f.id = ef.finding_id
    WHERE ef.id = ?`)
    .bind(id).first<any>();
  if (!ev) return c.json({ message: "File tidak ditemukan" }, 404);
  const delCheck = canDeleteEvidence(user.role, {
    isArchived: Boolean(ev.plan_archived_at || ev.finding_archived_at),
    findingStatus: String(ev.finding_status || ""),
    planStatus: String(ev.plan_status || ""),
  });
  if (!delCheck.ok) return c.json({ message: delCheck.message }, delCheck.status);

  // Hapus baris bukti, jejak aktivitas, dan audit log dalam satu batch DB
  // (atomik). Objek R2 baru dihapus sesudah batch commit berhasil, sehingga
  // kegagalan DB tidak pernah meninggalkan file hilang tanpa jejak audit.
  // Kegagalan hapus R2 sesudah commit dicatat untuk dibersihkan manual dan
  // tidak mengubah respons sukses.
  const now = new Date().toISOString();
  const fileName = String(ev.file_name || "");
  const batchResult = await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM evidence_files WHERE id = ?").bind(id),
    c.env.DB.prepare(`INSERT INTO action_plan_activities
      (id, action_plan_id, actor_user_id, actor_role, activity_type, detail, created_at)
      VALUES (?, ?, ?, ?, 'EVIDENCE_DELETE', ?, ?)`)
      .bind(crypto.randomUUID(), ev.action_plan_id, user.id, user.role,
        `Menghapus bukti: ${fileName.slice(0, 200)}`, now),
    c.env.DB.prepare(
      "INSERT INTO audit_logs (id, user_id, user_nama, user_role, action, details, finding_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), user.id, user.nama, user.role, "DELETE_EVIDENCE",
      `Menghapus bukti ${fileName}`, ev.finding_id || null, now),
  ]);
  if (batchResult.some((item) => !item.success)) {
    return c.json({ message: "Penghapusan bukti gagal disimpan" }, 500);
  }
  try {
    await getEvidenceStorage(c.env).delete(ev.r2_key);
  } catch (error) {
    console.error("Evidence R2 delete failed after DB commit (orphan object needs cleanup):", ev.r2_key, error);
  }
  return c.json({ message: "Bukti berhasil dihapus" });
});

export default app;
