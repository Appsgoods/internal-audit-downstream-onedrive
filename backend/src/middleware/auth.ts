import type { Context, Next } from "hono";
import { verify } from "hono/jwt";

export type Env = {
  Bindings: {
    DB: D1Database;
    // Penyimpanan bukti: OneDrive (STORAGE_PROVIDER=onedrive) atau R2 (fallback lokal).
    EVIDENCE_BUCKET?: R2Bucket;
    STORAGE_PROVIDER?: string;
    ONEDRIVE_TENANT_ID?: string;
    ONEDRIVE_CLIENT_ID?: string;
    ONEDRIVE_CLIENT_SECRET?: string;
    ONEDRIVE_FOLDER?: string;
    ONEDRIVE_REDIRECT_URI?: string;
    JWT_SECRET: string;
    ALLOWED_ORIGINS?: string;
    // Opsional: URL frontend untuk tautan reset password (default origin Pages).
    APP_BASE_URL?: string;
    BOOTSTRAP_ADMIN_EMAIL?: string;
    BOOTSTRAP_ADMIN_PASSWORD?: string;
  };
  Variables: {
    user: {
      id: string;
      nama: string;
      email: string;
      role: "Admin" | "Auditor" | "PIC";
      departemen?: string | null;
    };
  };
};

// Middleware: wajib login, lalu re-fetch user dari DB agar akun nonaktif langsung ditolak
export async function auth(c: Context<Env>, next: Next) {
  if (!c.env.JWT_SECRET || c.env.JWT_SECRET.length < 32) {
    return c.json({ message: "Konfigurasi keamanan server belum lengkap" }, 503);
  }
  const header = c.req.header("Authorization");
  if (!header?.startsWith("Bearer ")) {
    return c.json({ message: "Silakan login" }, 401);
  }

  let payload: { id?: unknown; sv?: unknown };
  try {
    payload = (await verify(header.slice(7), c.env.JWT_SECRET, "HS256")) as { id?: unknown; sv?: unknown };
  } catch {
    return c.json({ message: "Sesi tidak valid atau sudah berakhir" }, 401);
  }

  if (typeof payload.id !== "string" || !payload.id) {
    return c.json({ message: "Token tidak valid" }, 401);
  }
  if (typeof payload.sv !== "number" || !Number.isInteger(payload.sv)) {
    return c.json({ message: "Sesi berakhir. Silakan login kembali." }, 401);
  }

  const row = await c.env.DB.prepare(
    "SELECT id, nama, email, role, departemen, session_version FROM users WHERE id = ? AND is_active = 1"
  ).bind(payload.id).first<Env["Variables"]["user"] & { session_version: number }>();

  if (!row) {
    return c.json({ message: "Akun tidak aktif atau tidak ditemukan" }, 401);
  }
  if (row.session_version !== payload.sv) {
    return c.json({ message: "Sesi berakhir. Silakan login kembali." }, 401);
  }

  c.set("user", {
    id: row.id,
    nama: row.nama,
    email: row.email,
    role: row.role,
    departemen: row.departemen,
  });
  await next();
}

// Middleware: batasi akses berdasarkan role
export const allow = (...roles: Array<"Admin" | "Auditor" | "PIC">) =>
  async (c: Context<Env>, next: Next) => {
    const user = c.get("user");
    if (!user || !roles.includes(user.role)) {
      return c.json({ message: "Akses ditolak" }, 403);
    }
    await next();
  };
