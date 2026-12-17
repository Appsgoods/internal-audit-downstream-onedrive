import { Hono } from "hono";
import type { Env } from "../middleware/auth";

const app = new Hono<Env>();

type SavedViewRow = { id: string; name: string; params: string; created_at: string };

function parseParams(raw: string): Record<string, string> {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed ?? {})) {
      if (typeof v === "string") out[k] = v;
      else if (typeof v === "number" || typeof v === "boolean") out[k] = String(v);
    }
    return out;
  } catch {
    return {};
  }
}

function sanitizeParams(input: unknown): Record<string, string> | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length > 30) return null;
  const out: Record<string, string> = {};
  for (const [rawKey, rawValue] of entries) {
    const key = String(rawKey).trim();
    if (!/^[a-z_]+$/.test(key)) return null;
    const value = typeof rawValue === "string" ? rawValue : String(rawValue ?? "");
    if (value.length > 200) return null;
    if (value) out[key] = value;
  }
  return out;
}

// Daftar tampilan tersimpan milik pengguna yang sedang login.
app.get("/", async (c) => {
  const user = c.get("user");
  const rows = await c.env.DB.prepare(
    "SELECT id, name, params, created_at FROM saved_views WHERE user_id = ? ORDER BY created_at DESC LIMIT 50"
  ).bind(user.id).all<SavedViewRow>();
  return c.json({
    data: (rows.results ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      params: parseParams(r.params),
      created_at: r.created_at,
    })),
  });
});

// Simpan preset filter saat ini sebagai tampilan baru milik pengguna.
app.post("/", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<any>().catch(() => ({}));
  const name = String(body?.name || "").trim().slice(0, 60);
  if (!name) return c.json({ message: "Nama tampilan wajib diisi (maksimal 60 karakter)" }, 400);
  const params = sanitizeParams(body?.params);
  if (!params) return c.json({ message: "Parameter filter tidak valid" }, 400);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    "INSERT INTO saved_views (id, user_id, name, params, created_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(id, user.id, name, JSON.stringify(params), now).run();
  return c.json({ data: { id, name, params, created_at: now }, message: "Tampilan tersimpan" }, 201);
});

// Hapus tampilan tersimpan milik sendiri.
app.delete("/:id", async (c) => {
  const user = c.get("user");
  const result = await c.env.DB.prepare(
    "DELETE FROM saved_views WHERE id = ? AND user_id = ?"
  ).bind(c.req.param("id"), user.id).run();
  if ((result.meta?.changes ?? 0) < 1) return c.json({ message: "Tampilan tersimpan tidak ditemukan" }, 404);
  return c.json({ message: "Tampilan tersimpan dihapus" });
});

export default app;
