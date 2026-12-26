import { Hono } from "hono";
import type { Env } from "../middleware/auth";
import { allow } from "../middleware/auth";
import { writeLog } from "../lib/audit";

// Kontrol stok ATK: master barang + transaksi masuk/keluar.
// Saldo selalu diturunkan (stok_awal + total MASUK - total KELUAR dari
// transaksi aktif), tidak pernah disimpan — sama dengan formula Excel
// STOCK_ATK_Control.xlsx (Saldo Akhir, Status, Saran Beli).

const app = new Hono<Env>();

type AtkItemRow = {
  id: string;
  no_barang: number;
  merk: string;
  nama_barang: string;
  uom: string;
  stok_awal: number;
  stok_minimum: number;
  catatan: string | null;
  is_active: number;
  total_masuk: number;
  total_keluar: number;
};

type AtkStatus = "AMAN" | "MENIPIS" | "HABIS";

function enrich(row: AtkItemRow) {
  const saldo = row.stok_awal + row.total_masuk - row.total_keluar;
  const status: AtkStatus = saldo <= 0 ? "HABIS" : saldo <= row.stok_minimum ? "MENIPIS" : "AMAN";
  return {
    id: row.id,
    no_barang: row.no_barang,
    merk: row.merk,
    nama_barang: row.nama_barang,
    uom: row.uom,
    stok_awal: row.stok_awal,
    total_masuk: row.total_masuk,
    total_keluar: row.total_keluar,
    saldo,
    stok_minimum: row.stok_minimum,
    status,
    saran_beli: status === "AMAN" ? 0 : Math.max(row.stok_minimum * 2 - saldo, 1),
    catatan: row.catatan,
    is_active: row.is_active,
  };
}

const ITEM_SELECT = `
  SELECT i.id, i.no_barang, i.merk, i.nama_barang, i.uom, i.stok_awal, i.stok_minimum,
         i.catatan, i.is_active,
         COALESCE(SUM(CASE WHEN t.jenis = 'MASUK' THEN t.qty END), 0) AS total_masuk,
         COALESCE(SUM(CASE WHEN t.jenis = 'KELUAR' THEN t.qty END), 0) AS total_keluar
  FROM atk_items i
  LEFT JOIN atk_transactions t ON t.item_id = i.id AND t.deleted_at IS NULL
`;

async function fetchItems(db: D1Database, extraWhere = "", binds: unknown[] = []) {
  const rows = await db.prepare(
    `${ITEM_SELECT} WHERE i.is_active = 1${extraWhere} GROUP BY i.id ORDER BY i.no_barang ASC`
  ).bind(...binds).all<AtkItemRow>();
  return rows.results.map(enrich);
}

async function fetchItem(db: D1Database, id: string) {
  const row = await db.prepare(
    `${ITEM_SELECT} WHERE i.id = ? AND i.is_active = 1 GROUP BY i.id`
  ).bind(id).first<AtkItemRow>();
  return row ? enrich(row) : null;
}

function reqString(body: Record<string, unknown>, field: string, max = 200): string | null {
  const v = typeof body[field] === "string" ? body[field].trim() : "";
  return v && v.length <= max ? v : null;
}

function optString(body: Record<string, unknown>, field: string, max = 500): string | null | undefined {
  if (body[field] === undefined || body[field] === null) return null;
  if (typeof body[field] !== "string") return undefined;
  const v = body[field].trim();
  return v.length <= max ? v || null : undefined;
}

function intField(body: Record<string, unknown>, field: string, fallback?: number): number | null {
  const v = body[field];
  if (v === undefined || v === null || v === "") return fallback ?? null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function validTanggal(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// GET /api/stock-atk/summary — ringkasan untuk kartu dashboard
app.get("/summary", async (c) => {
  const items = await fetchItems(c.env.DB);
  return c.json({
    data: {
      total_jenis: items.length,
      habis: items.filter((i) => i.status === "HABIS").length,
      menipis: items.filter((i) => i.status === "MENIPIS").length,
      aman: items.filter((i) => i.status === "AMAN").length,
    },
  });
});

// GET /api/stock-atk/items?search=&status=
app.get("/items", async (c) => {
  const search = (c.req.query("search") || "").trim();
  const status = (c.req.query("status") || "").trim().toUpperCase();
  if (status && !["AMAN", "MENIPIS", "HABIS"].includes(status)) {
    return c.json({ message: "Filter status tidak valid" }, 400);
  }
  const where: string[] = [];
  const binds: unknown[] = [];
  if (search) {
    where.push("(i.merk LIKE ? OR i.nama_barang LIKE ?)");
    binds.push(`%${search}%`, `%${search}%`);
  }
  const items = await fetchItems(c.env.DB, where.length ? ` AND ${where.join(" AND ")}` : "", binds);
  return c.json({ data: status ? items.filter((i) => i.status === status) : items });
});

// GET /api/stock-atk/items/:id
app.get("/items/:id", async (c) => {
  const item = await fetchItem(c.env.DB, c.req.param("id") ?? "");
  if (!item) return c.json({ message: "Barang tidak ditemukan" }, 404);
  return c.json({ data: item });
});

// POST /api/stock-atk/items — tambah barang (Admin/Auditor)
app.post("/items", allow("Admin", "Auditor"), async (c) => {
  const user = c.get("user");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const merk = reqString(body, "merk");
  const namaBarang = reqString(body, "nama_barang");
  const uom = reqString(body, "uom", 50);
  const stokAwal = intField(body, "stok_awal", 0);
  const stokMinimum = intField(body, "stok_minimum", 0);
  const catatan = optString(body, "catatan");
  if (!merk || !namaBarang || !uom || stokAwal === null || stokMinimum === null || catatan === undefined) {
    return c.json({ message: "Data barang tidak lengkap atau tidak valid" }, 400);
  }
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  try {
    const next = await c.env.DB.prepare(
      "SELECT COALESCE(MAX(no_barang), 0) + 1 AS next_no FROM atk_items"
    ).first<{ next_no: number }>();
    await c.env.DB.prepare(
      `INSERT INTO atk_items (id, no_barang, merk, nama_barang, uom, stok_awal, stok_minimum, catatan, is_active, created_at, updated_at, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
    ).bind(id, next?.next_no ?? 1, merk, namaBarang, uom, stokAwal, stokMinimum, catatan, now, now, user.id, user.id).run();
  } catch {
    return c.json({ message: "Gagal menambah barang" }, 400);
  }
  await writeLog(c.env.DB, user, "ATK_ITEM_CREATE", `Menambah barang ATK: ${merk} | ${namaBarang}`);
  return c.json({ data: await fetchItem(c.env.DB, id) }, 201);
});

// PATCH /api/stock-atk/items/:id — ubah barang (Admin/Auditor)
app.patch("/items/:id", allow("Admin", "Auditor"), async (c) => {
  const user = c.get("user");
  const id = c.req.param("id") ?? "";
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const current = await fetchItem(c.env.DB, id);
  if (!current) return c.json({ message: "Barang tidak ditemukan" }, 404);

  const sets: string[] = [];
  const binds: unknown[] = [];
  const merged = { ...current };
  for (const field of ["merk", "nama_barang", "uom"] as const) {
    if (body[field] !== undefined) {
      const v = reqString(body, field, field === "uom" ? 50 : 200);
      if (!v) return c.json({ message: `Field ${field} tidak valid` }, 400);
      sets.push(`${field} = ?`); binds.push(v);
      merged[field] = v;
    }
  }
  for (const field of ["stok_awal", "stok_minimum"] as const) {
    if (body[field] !== undefined) {
      const v = intField(body, field);
      if (v === null) return c.json({ message: `Field ${field} harus bilangan bulat >= 0` }, 400);
      sets.push(`${field} = ?`); binds.push(v);
      merged[field] = v;
    }
  }
  if (body.catatan !== undefined) {
    const v = optString(body, "catatan");
    if (v === undefined) return c.json({ message: "Field catatan tidak valid" }, 400);
    sets.push("catatan = ?"); binds.push(v);
    merged.catatan = v;
  }
  if (!sets.length) return c.json({ message: "Tidak ada perubahan untuk disimpan" }, 400);

  const newSaldo = merged.stok_awal + current.total_masuk - current.total_keluar;
  if (newSaldo < 0) {
    return c.json({ message: "Stok akhir tidak boleh negatif. Turunkan stok awal hanya bila saldo sesudah transaksi tetap >= 0." }, 400);
  }

  const now = new Date().toISOString();
  sets.push("updated_at = ?", "updated_by = ?");
  binds.push(now, user.id, id);
  await c.env.DB.prepare(`UPDATE atk_items SET ${sets.join(", ")} WHERE id = ? AND is_active = 1`).bind(...binds).run();
  await writeLog(c.env.DB, user, "ATK_ITEM_UPDATE", `Mengubah barang ATK: ${merged.merk} | ${merged.nama_barang}`);
  return c.json({ data: await fetchItem(c.env.DB, id) });
});

// DELETE /api/stock-atk/items/:id — nonaktifkan barang (soft delete)
app.delete("/items/:id", allow("Admin", "Auditor"), async (c) => {
  const user = c.get("user");
  const item = await fetchItem(c.env.DB, c.req.param("id") ?? "");
  if (!item) return c.json({ message: "Barang tidak ditemukan" }, 404);
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    "UPDATE atk_items SET is_active = 0, updated_at = ?, updated_by = ? WHERE id = ?"
  ).bind(now, user.id, item.id).run();
  await writeLog(c.env.DB, user, "ATK_ITEM_DEACTIVATE", `Menonaktifkan barang ATK: ${item.merk} | ${item.nama_barang}`);
  return c.json({ data: { id: item.id }, message: "Barang dinonaktifkan" });
});

// GET /api/stock-atk/transactions?item_id=&jenis=&search=
app.get("/transactions", async (c) => {
  const itemId = (c.req.query("item_id") || "").trim();
  const jenis = (c.req.query("jenis") || "").trim().toUpperCase();
  const search = (c.req.query("search") || "").trim();
  if (jenis && !["MASUK", "KELUAR"].includes(jenis)) {
    return c.json({ message: "Filter jenis tidak valid" }, 400);
  }
  const limitRaw = Number(c.req.query("limit") || 100);
  const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 500) : 100;

  const where = ["t.deleted_at IS NULL"];
  const binds: unknown[] = [];
  if (itemId) { where.push("t.item_id = ?"); binds.push(itemId); }
  if (jenis) { where.push("t.jenis = ?"); binds.push(jenis); }
  if (search) {
    where.push("(i.nama_barang LIKE ? OR i.merk LIKE ?)");
    binds.push(`%${search}%`, `%${search}%`);
  }
  const rows = await c.env.DB.prepare(
    `SELECT t.id, t.item_id, i.no_barang, i.merk, i.nama_barang, i.uom, t.tanggal, t.jenis, t.qty,
            t.peminta_penerima, t.keterangan, t.created_at
     FROM atk_transactions t
     JOIN atk_items i ON i.id = t.item_id
     WHERE ${where.join(" AND ")}
     ORDER BY t.tanggal DESC, t.created_at DESC
     LIMIT ?`
  ).bind(...binds, limit).all();
  return c.json({ data: rows.results });
});

// POST /api/stock-atk/transactions — catat masuk/keluar (Admin/Auditor)
app.post("/transactions", allow("Admin", "Auditor"), async (c) => {
  const user = c.get("user");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const itemId = typeof body.item_id === "string" ? body.item_id.trim() : "";
  const tanggal = typeof body.tanggal === "string" ? body.tanggal.trim() : "";
  const jenis = typeof body.jenis === "string" ? body.jenis.trim().toUpperCase() : "";
  const qty = intField(body, "qty");
  const peminta = optString(body, "peminta_penerima", 120);
  const keterangan = optString(body, "keterangan");
  if (!itemId || !validTanggal(tanggal) || !["MASUK", "KELUAR"].includes(jenis) || qty === null || qty <= 0 || peminta === undefined || keterangan === undefined) {
    return c.json({ message: "Data transaksi tidak lengkap atau tidak valid" }, 400);
  }
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  if (tanggal > tomorrow) {
    return c.json({ message: "Tanggal transaksi tidak boleh di masa depan" }, 400);
  }

  const item = await fetchItem(c.env.DB, itemId);
  if (!item) return c.json({ message: "Barang tidak ditemukan atau sudah nonaktif" }, 404);
  if (jenis === "KELUAR" && qty > item.saldo) {
    return c.json({
      message: `Stok tidak cukup. Saldo saat ini ${item.saldo}, diminta keluar ${qty}.`,
      code: "STOK_TIDAK_CUKUP", saldo_saat_ini: item.saldo,
    }, 400);
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO atk_transactions (id, item_id, tanggal, jenis, qty, peminta_penerima, keterangan, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, itemId, tanggal, jenis, qty, peminta, keterangan, now, now).run();
  await writeLog(c.env.DB, user, "ATK_TRANSACTION_CREATE",
    `Transaksi ATK ${jenis} ${qty} ${item.uom} — ${item.merk} | ${item.nama_barang}${peminta ? ` (${peminta})` : ""}`);
  const rows = await c.env.DB.prepare(
    `SELECT t.id, t.item_id, i.no_barang, i.merk, i.nama_barang, i.uom, t.tanggal, t.jenis, t.qty,
            t.peminta_penerima, t.keterangan, t.created_at
     FROM atk_transactions t JOIN atk_items i ON i.id = t.item_id WHERE t.id = ?`
  ).bind(id).first();
  return c.json({ data: rows }, 201);
});

// DELETE /api/stock-atk/transactions/:id — hapus transaksi (soft delete)
app.delete("/transactions/:id", allow("Admin", "Auditor"), async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");
  const existing = await c.env.DB.prepare(
    "SELECT id FROM atk_transactions WHERE id = ? AND deleted_at IS NULL"
  ).bind(id).first<{ id: string }>();
  if (!existing) return c.json({ message: "Transaksi tidak ditemukan" }, 404);
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    "UPDATE atk_transactions SET deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?"
  ).bind(now, user.id, now, id).run();
  await writeLog(c.env.DB, user, "ATK_TRANSACTION_DELETE", `Menghapus transaksi ATK ${id}`);
  return c.json({ data: { id }, message: "Transaksi dihapus" });
});

export default app;
