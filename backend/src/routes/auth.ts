import { Hono } from "hono";
import type { Env } from "../middleware/auth";
import { auth } from "../middleware/auth";
import { hashPassword, needsRehash, verifyPassword } from "../lib/password";
import { notifyRoles } from "../lib/notifications";
import { createToken } from "../lib/jwt";
import { isValidEmail } from "../lib/validation";
import { writeLog } from "../lib/audit";
import { hashResetToken } from "../lib/password-reset";

const app = new Hono<Env>();
const MAX_FAILED = 5;
const LOCK_MINUTES = 5;

function timingSafeEqualText(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

app.post("/login", async (c) => {
  if (!c.env.JWT_SECRET || c.env.JWT_SECRET.length < 32) return c.json({ message: "Konfigurasi keamanan server belum lengkap" }, 503);
  const body: { email?: string; password?: string } =
    await c.req.json<{ email?: string; password?: string }>().catch(() => ({} as { email?: string; password?: string }));
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!email || !password) return c.json({ message: "Email dan password wajib diisi" }, 400);
  if (!isValidEmail(email)) return c.json({ message: "Format email tidak valid" }, 400);

  const now = new Date();
  const nowIso = now.toISOString();
  // Kunci percobaan per (email + IP) supaya akun korban tidak bisa dikunci dari jaringan lain.
  const ip = c.req.header("CF-Connecting-IP")
    || c.req.header("X-Forwarded-For")?.split(",")[0].trim()
    || "unknown";
  const attemptKey = `${email}|${ip}`;
  const attempt = await c.env.DB.prepare(
    "SELECT failed_count, locked_until FROM login_attempts_v2 WHERE key = ?"
  ).bind(attemptKey).first<{ failed_count: number; locked_until: string | null }>();

  if (attempt?.locked_until && attempt.locked_until > nowIso) {
    const minutes = Math.ceil((new Date(attempt.locked_until).getTime() - now.getTime()) / 60000);
    return c.json({ message: `Akun terkunci sementara. Coba lagi dalam ${minutes} menit.` }, 429);
  }

  // Bootstrap hanya untuk first-user yang sah: email bootstrap belum memiliki
  // akun apa pun dan belum ada Admin aktif. Tidak pernah menimpa akun yang
  // sudah ada (password/role akun lama tidak diubah di jalur ini).
  const activeAdmin = await c.env.DB.prepare(
    "SELECT id FROM users WHERE role = 'Admin' AND is_active = 1 LIMIT 1"
  ).first();
  if (!activeAdmin) {
    const bootEmail = c.env.BOOTSTRAP_ADMIN_EMAIL?.toLowerCase().trim();
    const bootPass = c.env.BOOTSTRAP_ADMIN_PASSWORD;
    const bootUser = await c.env.DB.prepare("SELECT id FROM users WHERE email = ?")
      .bind(email).first<{ id: string }>();
    if (bootEmail && bootPass && !bootUser
      && bootEmail === email && timingSafeEqualText(bootPass, password)) {
      const hash = await hashPassword(password);
      const newAdminId = crypto.randomUUID();
      try {
        await c.env.DB.prepare(
          "INSERT INTO users (id, nama, email, password_hash, role, is_active, created_at) VALUES (?, ?, ?, ?, 'Admin', 1, ?)"
        ).bind(newAdminId, "Admin", email, hash, nowIso).run();
        await writeLog(c.env.DB, { id: newAdminId, nama: "Admin", role: "Admin" },
          "BOOTSTRAP_ADMIN_CREATE", "Membuat Admin pertama melalui bootstrap login");
      } catch (error) {
        if (!String((error as Error)?.message || "").includes("UNIQUE")) throw error;
      }
    }
  }

  const user = await c.env.DB.prepare(
    "SELECT id, nama, email, password_hash, role, departemen, is_active, session_version FROM users WHERE email = ?"
  ).bind(email).first<any>();
  if (user && await verifyPassword(password, user.password_hash)) {
    if (user.is_active !== 1) {
      return c.json({ message: "Akun belum aktif. Jika baru mendaftar, tunggu persetujuan Admin." }, 403);
    }
    if (needsRehash(user.password_hash)) {
      await c.env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?")
        .bind(await hashPassword(password), user.id).run();
    }
    await c.env.DB.prepare("DELETE FROM login_attempts_v2 WHERE key = ?").bind(attemptKey).run();
    const token = await createToken(user.id, c.env.JWT_SECRET, Number(user.session_version ?? 1));
    return c.json({ token, user: {
      id: user.id, nama: user.nama, email: user.email, role: user.role, departemen: user.departemen,
    } });
  }

  const previousCount = attempt?.locked_until && attempt.locked_until <= nowIso ? 0 : (attempt?.failed_count ?? 0);
  const nextCount = previousCount + 1;
  const lockedUntil = nextCount >= MAX_FAILED
    ? new Date(now.getTime() + LOCK_MINUTES * 60000).toISOString() : null;
  await c.env.DB.prepare(
    `INSERT INTO login_attempts_v2 (key, failed_count, locked_until) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET failed_count = excluded.failed_count, locked_until = excluded.locked_until`
  ).bind(attemptKey, nextCount, lockedUntil).run();
  return c.json({ message: lockedUntil
    ? `Terlalu banyak percobaan gagal. Akun dikunci ${LOCK_MINUTES} menit.`
    : "Email atau password salah" }, lockedUntil ? 429 : 401);
});

// Pendaftaran publik hanya boleh membuat akun PIC dan harus disetujui Admin sebelum bisa login.
app.post("/register", async (c) => {
  const body = await c.req.json<any>().catch(() => ({}));
  const nama = String(body.nama || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!nama || !email || !password) return c.json({ message: "Data tidak lengkap" }, 400);
  if (nama.length > 120) return c.json({ message: "Nama terlalu panjang" }, 400);
  if (!isValidEmail(email)) return c.json({ message: "Email tidak valid" }, 400);
  if (password.length < 10) return c.json({ message: "Password minimal 10 karakter" }, 400);

  const activeAdmin = await c.env.DB.prepare(
    "SELECT id FROM users WHERE role = 'Admin' AND is_active = 1 LIMIT 1"
  ).first();
  if (!activeAdmin) {
    return c.json({ message: "Pendaftaran belum dibuka. Admin sistem harus login lebih dulu." }, 403);
  }

  // Periksa duplikat email sebelum mencatat percobaan: request dengan email
  // yang sudah terdaftar ditolak 409 tanpa menghabiskan kuota rate-limit IP
  // ini, sehingga percobaan duplikat tidak dapat mengunci pendaftaran
  // pengguna sah lain dari IP yang sama. Rate-limit hanya menghitung
  // percobaan pendaftaran yang lolos validasi duplikat.
  const exists = await c.env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
  if (exists) return c.json({ message: "Email sudah terdaftar" }, 409);

  const ip = c.req.header("CF-Connecting-IP")
    || c.req.header("X-Forwarded-For")?.split(",")[0].trim()
    || "unknown";
  const now = new Date();
  const nowIso = now.toISOString();
  const windowMs = 15 * 60 * 1000;
  const bucket = Math.floor(now.getTime() / windowMs);
  const lockKey = `register-lock|${ip}`;
  const countKey = `register|${ip}|${bucket}`;
  const regLock = await c.env.DB.prepare(
    "SELECT locked_until FROM login_attempts_v2 WHERE key = ?"
  ).bind(lockKey).first<{ locked_until: string | null }>();
  if (regLock?.locked_until && regLock.locked_until > nowIso) {
    const minutes = Math.ceil((new Date(regLock.locked_until).getTime() - now.getTime()) / 60000);
    return c.json({ message: `Terlalu banyak percobaan pendaftaran. Coba lagi dalam ${minutes} menit.` }, 429);
  }
  const regAttempt = await c.env.DB.prepare(
    "SELECT failed_count FROM login_attempts_v2 WHERE key = ?"
  ).bind(countKey).first<{ failed_count: number }>();
  const nextReg = (regAttempt?.failed_count ?? 0) + 1;
  await c.env.DB.prepare(
    `INSERT INTO login_attempts_v2 (key, failed_count, locked_until) VALUES (?, ?, NULL)
     ON CONFLICT(key) DO UPDATE SET failed_count = excluded.failed_count`
  ).bind(countKey, nextReg).run();
  if (nextReg >= 10) {
    const lockedUntil = new Date(now.getTime() + 10 * 60000).toISOString();
    await c.env.DB.prepare(
      `INSERT INTO login_attempts_v2 (key, failed_count, locked_until) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET failed_count = excluded.failed_count, locked_until = excluded.locked_until`
    ).bind(lockKey, nextReg, lockedUntil).run();
    return c.json({ message: "Terlalu banyak percobaan pendaftaran. Coba lagi dalam 10 menit." }, 429);
  }

  const id = crypto.randomUUID();
  const hash = await hashPassword(password);
  try {
    await c.env.DB.prepare(
      "INSERT INTO users (id, nama, email, password_hash, role, is_active, created_at) VALUES (?, ?, ?, ?, 'PIC', 0, ?)"
    ).bind(id, nama, email, hash, nowIso).run();
    await notifyRoles(c.env.DB, ["Admin"], {
      type: "REGISTRATION",
      title: "PIC baru menunggu persetujuan",
      message: `${nama} (${email}) mendaftar sebagai PIC dan menunggu persetujuan Admin.`,
    });
  } catch (error) {
    if (String((error as Error)?.message || "").includes("UNIQUE")) {
      return c.json({ message: "Email sudah terdaftar" }, 409);
    }
    throw error;
  }
  return c.json({ message: "Pendaftaran berhasil. Akun Anda menunggu persetujuan Admin sebelum dapat login." }, 201);
});

app.get("/me", auth, async (c) => c.json({ data: c.get("user") }));

// Edit profil sendiri (nama & departemen). Email/role tidak dapat diubah
// dari sini — perubahan itu khusus Admin di Pengaturan Admin.
app.patch("/me", auth, async (c) => {
  const user = c.get("user");
  const body = await c.req.json<any>().catch(() => ({}));
  const updates: string[] = [];
  const binds: unknown[] = [];
  if (body.nama !== undefined) {
    const nama = String(body.nama || "").trim();
    if (!nama || nama.length > 100) return c.json({ message: "Nama wajib diisi (maksimal 100 karakter)" }, 400);
    updates.push("nama = ?"); binds.push(nama);
  }
  if (body.departemen !== undefined) {
    const departemen = String(body.departemen || "").trim().slice(0, 100);
    updates.push("departemen = ?"); binds.push(departemen || null);
  }
  if (!updates.length) return c.json({ message: "Tidak ada perubahan untuk disimpan" }, 400);
  await c.env.DB.prepare(`UPDATE users SET ${updates.join(", ")} WHERE id = ?`).bind(...binds, user.id).run();
  await writeLog(c.env.DB, user, "PROFILE_UPDATED", "Memperbarui profil sendiri (nama/departemen)");
  const fresh = await c.env.DB.prepare(
    "SELECT id, nama, email, role, departemen FROM users WHERE id = ?"
  ).bind(user.id).first<Env["Variables"]["user"]>();
  return c.json({ data: fresh, message: "Profil berhasil diperbarui" });
});

// Denyut kehadiran: dipanggil aplikasi berkala selama pengguna login.
app.post("/presence", auth, async (c) => {
  const user = c.get("user");
  await c.env.DB.prepare(
    `INSERT INTO user_presence (user_id, last_seen_at) VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at`
  ).bind(user.id, new Date().toISOString()).run();
  return c.json({ ok: true });
});

// Status online PIC yang aktif (untuk pemilih PIC & daftar pengguna).
// Online = denyut terakhir kurang dari 90 detik yang lalu.
app.get("/presence", auth, async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT u.id, u.nama, u.departemen, u.email, p.last_seen_at
     FROM users u LEFT JOIN user_presence p ON p.user_id = u.id
     WHERE u.role = 'PIC' AND u.is_active = 1
     ORDER BY u.nama ASC`
  ).all<{ id: string; nama: string; departemen: string | null; email: string; last_seen_at: string | null }>();
  const now = Date.now();
  return c.json({
    data: (rows.results ?? []).map((r) => ({
      id: r.id,
      nama: r.nama,
      departemen: r.departemen,
      email: r.email,
      last_seen_at: r.last_seen_at,
      online: Boolean(r.last_seen_at && now - Date.parse(r.last_seen_at) < 90_000),
    })),
  });
});

app.patch("/password", auth, async (c) => {
  const user = c.get("user");
  const body = await c.req.json<any>().catch(() => ({}));
  const current = String(body.current_password || "");
  const next = String(body.new_password || "");
  if (!current || !next) return c.json({ message: "Password saat ini dan password baru wajib diisi" }, 400);
  if (next.length < 10) return c.json({ message: "Password baru minimal 10 karakter" }, 400);
  const row = await c.env.DB.prepare("SELECT password_hash FROM users WHERE id = ? AND is_active = 1")
    .bind(user.id).first<{ password_hash: string }>();
  if (!row) return c.json({ message: "Akun tidak ditemukan" }, 404);
  if (!(await verifyPassword(current, row.password_hash))) {
    return c.json({ message: "Password saat ini salah" }, 400);
  }
  if (await verifyPassword(next, row.password_hash)) {
    return c.json({ message: "Password baru tidak boleh sama dengan password lama" }, 400);
  }
  await c.env.DB.prepare("UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?")
    .bind(await hashPassword(next), user.id).run();
  await writeLog(c.env.DB, user, "CHANGE_PASSWORD", "Mengubah password akun sendiri");
  return c.json({ message: "Password berhasil diubah. Silakan login kembali." });
});

app.post("/reset-password", async (c) => {
  const body = await c.req.json<any>().catch(() => ({}));
  const token = String(body.token || "").trim();
  const next = String(body.new_password || "");
  if (!token) return c.json({ message: "Token reset wajib diisi" }, 400);
  if (next.length < 10) return c.json({ message: "Password baru minimal 10 karakter" }, 400);
  const nowIso = new Date().toISOString();
  const row = await c.env.DB.prepare(
    `SELECT prt.user_id, prt.expires_at, prt.used_at, u.is_active
     FROM password_reset_tokens prt JOIN users u ON u.id = prt.user_id WHERE prt.token_hash = ?`
  ).bind(await hashResetToken(token)).first<{ user_id: string; expires_at: string; used_at: string | null; is_active: number }>();
  if (!row || row.used_at || row.expires_at <= nowIso || row.is_active !== 1) {
    return c.json({ message: "Tautan reset tidak valid atau sudah kedaluwarsa. Minta tautan baru kepada Admin TI." }, 400);
  }
  const userRow = await c.env.DB.prepare("SELECT id, nama, role FROM users WHERE id = ?").bind(row.user_id).first<{ id: string; nama: string; role: string }>();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?")
      .bind(await hashPassword(next), row.user_id),
    c.env.DB.prepare("UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL").bind(nowIso, row.user_id),
  ]);
  if (userRow) {
    await writeLog(c.env.DB, userRow, "RESET_PASSWORD", "Mengatur ulang password melalui tautan reset");
  }
  return c.json({ message: "Password berhasil diatur ulang. Silakan login dengan password baru." });
});

export default app;
