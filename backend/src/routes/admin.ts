import { Hono } from "hono";
import type { Env } from "../middleware/auth";
import { hashPassword } from "../lib/password";
import { isValidEmail } from "../lib/validation";
import { writeLog } from "../lib/audit";
import { createNotification } from "../lib/notifications";
import { buildBackupSnapshot } from "../lib/backup";
import { UNASSIGNED_PIC_EMAIL } from "../lib/findings-import";
import { generateResetToken, hashResetToken, resetTokenExpiry } from "../lib/password-reset";
import { resolveAppBaseUrl } from "../lib/appUrl";

const app = new Hono<Env>();

// GET /api/admin/users
app.get("/users", async (c) => {
  const rows = await c.env.DB.prepare(
    "SELECT id, nama, email, role, departemen, is_active, created_at FROM users ORDER BY created_at DESC"
  ).all();
  return c.json({ data: rows.results });
});

// POST /api/admin/users - tambah user
app.post("/users", async (c) => {
  const body = await c.req.json<any>().catch(() => ({}));
  const nama = String(body.nama || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  const role = String(body.role || "");
  const departemen = body.departemen ? String(body.departemen).trim() : null;

  if (!nama || !email || !password || !role) {
    return c.json({ message: "Nama, email, password, dan role wajib diisi" }, 400);
  }
  if (nama.length > 120) return c.json({ message: "Nama terlalu panjang" }, 400);
  if (!isValidEmail(email)) return c.json({ message: "Format email tidak valid" }, 400);
  if (password.length < 10) return c.json({ message: "Password minimal 10 karakter" }, 400);
  if (!["Admin", "Auditor", "PIC"].includes(role)) {
    return c.json({ message: "Role tidak valid" }, 400);
  }
  if (departemen && departemen.length > 120) return c.json({ message: "Departemen terlalu panjang" }, 400);

  const exists = await c.env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
  if (exists) return c.json({ message: "Email sudah terdaftar" }, 409);

  const hash = await hashPassword(password);
  const id = crypto.randomUUID();
  try {
    await c.env.DB.prepare(
      "INSERT INTO users (id, nama, email, password_hash, role, departemen, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)"
    ).bind(id, nama, email, hash, role, departemen, new Date().toISOString()).run();
  } catch (error) {
    if (String((error as Error)?.message || "").includes("UNIQUE")) {
      return c.json({ message: "Email sudah terdaftar" }, 409);
    }
    throw error;
  }
  await writeLog(c.env.DB, c.get("user"), "CREATE_USER", `Membuat akun ${email} dengan role ${role}`);

  return c.json({ id }, 201);
});

// PATCH /api/admin/users/:id - ubah user / nonaktifkan
app.patch("/users/:id", async (c) => {
  const self = c.get("user");
  const id = c.req.param("id");
  const body = await c.req.json<any>().catch(() => ({}));
  if (body.is_active !== undefined && ![true, false, 0, 1].includes(body.is_active)) {
    return c.json({ message: "Status aktif harus berupa boolean atau 0/1" }, 400);
  }
  if (body.role !== undefined && !["Admin", "Auditor", "PIC"].includes(body.role)) {
    return c.json({ message: "Role tidak valid" }, 400);
  }
  const willDeactivate = body.is_active === false || body.is_active === 0;
  const target = await c.env.DB.prepare("SELECT id, role, is_active, nama FROM users WHERE id = ?")
    .bind(id).first<{ id: string; role: string; is_active: number; nama: string }>();
  if (!target) return c.json({ message: "Pengguna tidak ditemukan" }, 404);

  const removesPicResponsibility = target.role === "PIC" &&
    (willDeactivate || (body.role !== undefined && body.role !== "PIC"));
  if (removesPicResponsibility) {
    const assigned = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM action_plans
      WHERE pic_id = ? AND archived_at IS NULL AND status != 'Terverifikasi'`)
      .bind(id).first<{ n: number }>();
    if ((assigned?.n ?? 0) > 0) {
      return c.json({ message: `PIC masih memiliki ${assigned?.n ?? 0} Action Plan yang belum terverifikasi. Alihkan penanggung jawab terlebih dahulu.` }, 409);
    }
  }

  // Proteksi jumlah Admin aktif juga diterapkan di klausa UPDATE agar aman dari dua perubahan bersamaan.
  const removesAdminAccess = target.role === "Admin" &&
    ((body.role !== undefined && body.role !== "Admin") || willDeactivate);

  // Cegah admin menonaktifkan akun sendiri
  if (self.id === id && willDeactivate) {
    return c.json({ message: "Anda tidak bisa menonaktifkan akun sendiri" }, 400);
  }

  const updates: string[] = [];
  const binds: unknown[] = [];

  if (body.is_active !== undefined) {
    updates.push("is_active = ?");
    binds.push(body.is_active ? 1 : 0);
  }
  if (body.role !== undefined) {
    if (!["Admin", "Auditor", "PIC"].includes(body.role)) {
      return c.json({ message: "Role tidak valid" }, 400);
    }
    updates.push("role = ?");
    binds.push(body.role);
  }
  if (body.nama !== undefined) {
    const nama = String(body.nama).trim();
    if (!nama) return c.json({ message: "Nama tidak boleh kosong" }, 400);
    if (nama.length > 120) return c.json({ message: "Nama terlalu panjang" }, 400);
    updates.push("nama = ?");
    binds.push(nama);
  }
  if (body.email !== undefined) {
    const email = String(body.email).trim().toLowerCase();
    if (!email) return c.json({ message: "Email tidak boleh kosong" }, 400);
    if (!isValidEmail(email)) return c.json({ message: "Format email tidak valid" }, 400);
    const exists = await c.env.DB.prepare("SELECT id FROM users WHERE email = ? AND id != ?").bind(email, id).first();
    if (exists) return c.json({ message: "Email sudah digunakan pengguna lain" }, 409);
    updates.push("email = ?");
    binds.push(email);
  }
  if (body.departemen !== undefined) {
    const dep = body.departemen ? String(body.departemen).trim() : null;
    if (dep && dep.length > 120) return c.json({ message: "Departemen terlalu panjang" }, 400);
    updates.push("departemen = ?");
    binds.push(dep);
  }
  if (body.password !== undefined && String(body.password).length > 0) {
    if (String(body.password).length < 10) {
      return c.json({ message: "Password minimal 10 karakter" }, 400);
    }
    updates.push("password_hash = ?");
    binds.push(await hashPassword(String(body.password)));
    updates.push("session_version = session_version + 1");
  }

  if (updates.length === 0) return c.json({ message: "Tidak ada data untuk diubah" }, 400);

  binds.push(id);
  const guard = removesAdminAccess
    ? " AND (role != 'Admin' OR is_active != 1 OR (SELECT COUNT(*) FROM users WHERE role = 'Admin' AND is_active = 1) > 1)"
    : "";
  const result = await c.env.DB.prepare(
    `UPDATE users SET ${updates.join(", ")} WHERE id = ?${guard}`
  ).bind(...binds).run();
  if (!result.success) return c.json({ message: "Gagal memperbarui pengguna" }, 500);
  if ((result.meta?.changes ?? 0) !== 1) {
    return c.json({ message: "Perubahan ditolak: minimal harus ada satu Admin aktif." }, 409);
  }
  await writeLog(c.env.DB, self, "EDIT_USER", `Memperbarui akun ${target.nama} (${id})`);

  return c.json({ message: "User diperbarui" });
});

// Buat tautan reset password untuk pengguna — khusus Super Admin (route /api/admin
// sudah dilindungi allow("Admin")). Token asli hanya dikembalikan sekali di respons ini;
// Super Admin membagikannya lewat kanal tepercaya miliknya kepada pengguna.
app.post("/users/:id/reset-link", async (c) => {
  const self = c.get("user");
  const id = c.req.param("id");
  const target = await c.env.DB.prepare("SELECT id, nama, email, is_active FROM users WHERE id = ?")
    .bind(id).first<{ id: string; nama: string; email: string; is_active: number }>();
  if (!target) return c.json({ message: "Pengguna tidak ditemukan" }, 404);
  if (target.is_active !== 1) return c.json({ message: "Akun belum aktif; tautan reset tidak dibuat." }, 400);
  const nowIso = new Date().toISOString();
  const token = generateResetToken();
  const expiresAt = resetTokenExpiry();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL").bind(nowIso, id),
    c.env.DB.prepare(
      "INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), id, await hashResetToken(token), expiresAt, nowIso),
  ]);
  await writeLog(c.env.DB, self, "RESET_LINK_CREATED", `Membuat tautan reset password untuk ${target.nama} (${target.email})`);
  // Tautan harus mengarah ke origin frontend (Pages), bukan origin Worker.
  const origin = resolveAppBaseUrl(c.env, c.req.header("Origin"), new URL(c.req.url).origin);
  return c.json({ reset_url: `${origin}/reset-password?token=${token}`, expires_at: expiresAt });
});

app.get("/backup", async (c) => {
  const snapshot = await buildBackupSnapshot(c.env.DB);
  await writeLog(c.env.DB, c.get("user"), "BACKUP_EXPORT", "Mengunduh backup data (JSON)");
  return c.json(snapshot);
});

// Ringkasan seluruh bukti untuk pengelolaan kapasitas R2.
app.get("/evidence", async (c) => {
  const rows = await c.env.DB.prepare(`SELECT ef.id, ef.file_name, ef.content_type, ef.size_bytes, ef.created_at,
      ef.finding_id, ef.action_plan_id, f.judul AS finding_judul, f.nomor,
      u.nama AS uploaded_by_nama
    FROM evidence_files ef
    JOIN findings f ON f.id = ef.finding_id
    JOIN users u ON u.id = ef.uploaded_by
    ORDER BY ef.created_at DESC LIMIT 1000`).all();
  const total = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n, COALESCE(SUM(size_bytes), 0) AS bytes FROM evidence_files"
  ).first<{ n: number; bytes: number }>();
  return c.json({ data: rows.results ?? [], total_count: total?.n ?? 0, total_bytes: total?.bytes ?? 0 });
});

// Daftar bukti untuk backup ZIP: metadata + URL unduhan file fisik dari R2
// agar browser dapat memasukkan file asli hasil upload PIC ke dalam ZIP.
app.get("/evidence-files", async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT ef.id, ef.file_name FROM evidence_files ef ORDER BY ef.created_at ASC`
  ).all<{ id: string; file_name: string }>();
  const files = (rows.results ?? []).map((row) => ({
    id: row.id,
    file_name: row.file_name,
    download_url: `/api/evidence/${row.id}`,
  }));
  return c.json({ data: files });
});

// POST /api/admin/findings/archive-all — arsipkan seluruh temuan aktif sekaligus.
// Sengaja berupa pengarsipan lunak (archived_at), bukan DELETE permanen: temuan
// tetap dapat dipulihkan satu per satu oleh Admin dari daftar arsip, dan bukti
// di R2 tidak ikut terhapus. Wajib konfirmasi ketik "HAPUS SEMUA" dari UI.
app.post("/findings/archive-all", async (c) => {
  const user = c.get("user");
  if (user.role !== "Admin") return c.json({ message: "Akses ditolak" }, 403);
  const body = await c.req.json<any>().catch(() => ({}));
  if (body.confirm !== "HAPUS SEMUA") {
    return c.json({ message: "Konfirmasi tidak valid. Ketik HAPUS SEMUA untuk melanjutkan." }, 400);
  }
  const countRow = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM findings WHERE archived_at IS NULL").first<{ n: number }>();
  const archived = countRow?.n ?? 0;
  if (archived === 0) return c.json({ message: "Tidak ada temuan aktif untuk diarsipkan", archived: 0 });

  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE action_plans SET archived_at = ?, updated_at = ?
       WHERE archived_at IS NULL AND finding_id IN (SELECT id FROM findings WHERE archived_at IS NULL)`
    ).bind(now, now),
    c.env.DB.prepare("UPDATE findings SET archived_at = ?, updated_at = ? WHERE archived_at IS NULL").bind(now, now),
  ]);
  await writeLog(c.env.DB, user, "ARCHIVE_ALL_FINDINGS", `Mengarsipkan semua temuan aktif (${archived} temuan beserta action plan-nya)`);
  return c.json({ message: `Berhasil mengarsipkan ${archived} temuan aktif`, archived });
});

// GET /api/admin/action-plans/unassigned — jumlah action plan yang masih
// ber-PIC "PIC Belum Ditentukan" (hasil import dengan nama PIC tak dikenal).
app.get("/action-plans/unassigned", async (c) => {
  const ph = await c.env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(UNASSIGNED_PIC_EMAIL).first<{ id: string }>();
  if (!ph) return c.json({ count: 0, pic_id: null });
  const row = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM action_plans WHERE pic_id = ? AND archived_at IS NULL"
  ).bind(ph.id).first<{ n: number }>();
  return c.json({ count: row?.n ?? 0, pic_id: ph.id });
});

// POST /api/admin/action-plans/reassign-unassigned — tetapkan semua action plan
// "PIC Belum Ditentukan" kepada satu PIC aktif secara massal.
app.post("/action-plans/reassign-unassigned", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<any>().catch(() => ({}));
  const toPicId = String(body.to_pic_id || "");
  if (!toPicId) return c.json({ message: "PIC tujuan wajib dipilih" }, 400);
  const pic = await c.env.DB.prepare("SELECT id, nama FROM users WHERE id = ? AND role = 'PIC' AND is_active = 1")
    .bind(toPicId).first<{ id: string; nama: string }>();
  if (!pic) return c.json({ message: "PIC tujuan tidak ditemukan atau tidak aktif" }, 400);
  const ph = await c.env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(UNASSIGNED_PIC_EMAIL).first<{ id: string }>();
  if (!ph || ph.id === toPicId) return c.json({ message: "Tidak ada action plan yang belum ditentukan", reassigned: 0 });

  const now = new Date().toISOString();
  const res = await c.env.DB.prepare(
    "UPDATE action_plans SET pic_id = ?, updated_at = ? WHERE pic_id = ? AND archived_at IS NULL"
  ).bind(toPicId, now, ph.id).run();
  const reassigned = res.meta?.changes ?? 0;
  if (reassigned > 0) {
    await writeLog(c.env.DB, user, "REASSIGN_UNASSIGNED_PLANS", `Menetapkan ${reassigned} action plan yang belum ditentukan kepada ${pic.nama}`);
    await createNotification(c.env.DB, {
      userId: toPicId,
      type: "PLAN_ASSIGNED",
      title: "Action Plan ditugaskan (massal)",
      message: `${reassigned} action plan ditetapkan kepada Anda melalui penetapan massal Admin.`,
    });
  }
  return c.json({ message: `${reassigned} action plan ditetapkan kepada ${pic.nama}`, reassigned });
});

export default app;
