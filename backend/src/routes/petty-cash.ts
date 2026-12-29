import { Hono } from "hono";
import type { Env } from "../middleware/auth";
import { allow } from "../middleware/auth";
import { writeLog } from "../lib/audit";
import {
  PLAFOND_KAS,
  hitungRingkasan,
  validNominal,
  validTanggal,
} from "../lib/petty-cash";

// Buku Petty Cash: pencatatan keluar/masuk uang (Admin/Auditor menulis).
// Saldo diturunkan server dari total MASUK - total KELUAR transaksi aktif,
// tidak pernah disimpan — konsisten dengan pola stock-atk.

const app = new Hono<Env>();

type TxnRow = {
  id: string;
  tanggal: string;
  jenis: "MASUK" | "KELUAR";
  nominal: number;
  keterangan: string | null;
  created_at: string;
  updated_at: string;
};

/** Ambil semua transaksi aktif, terbaru dulu (ringkasan & daftar). */
async function ambilTransaksi(env: Env["Bindings"]): Promise<TxnRow[]> {
  const rs = await env.DB.prepare(
    `SELECT id, tanggal, jenis, nominal, keterangan, created_at, updated_at
       FROM petty_cash_transactions
      WHERE deleted_at IS NULL
      ORDER BY tanggal DESC, created_at DESC`,
  ).all<TxnRow>();
  return rs.results ?? [];
}

/** Ringkasan kas bulan berjalan (default: bulan ini). */
app.get("/summary", async (c) => {
  const bulan = c.req.query("bulan") || new Date().toISOString().slice(0, 7);
  const rows = await ambilTransaksi(c.env);
  const ringkasan = hitungRingkasan(rows, bulan);
  if (!ringkasan) return c.json({ message: "Format bulan tidak valid" }, 400);
  return c.json({
    bulan,
    plafond: PLAFOND_KAS,
    ...ringkasan,
  });
});

/** Daftar transaksi; filter bulan & jenis opsional. */
app.get("/transactions", async (c) => {
  const bulan = c.req.query("bulan");
  const jenis = c.req.query("jenis");
  let rows = await ambilTransaksi(c.env);
  if (bulan) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(bulan)) {
      return c.json({ message: "Format bulan tidak valid" }, 400);
    }
    rows = rows.filter((r) => r.tanggal.startsWith(bulan));
  }
  if (jenis === "MASUK" || jenis === "KELUAR") {
    rows = rows.filter((r) => r.jenis === jenis);
  }
  return c.json({ transactions: rows });
});

/** Tambah transaksi. */
app.post("/transactions", allow("Admin", "Auditor"), async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return c.json({ message: "Body tidak valid" }, 400);
  }
  const { tanggal, jenis, nominal, keterangan } = body as Record<string, unknown>;
  if (typeof tanggal !== "string" || !validTanggal(tanggal)) {
    return c.json({ message: "Tanggal harus format YYYY-MM-DD yang valid" }, 400);
  }
  if (jenis !== "MASUK" && jenis !== "KELUAR") {
    return c.json({ message: "Jenis harus MASUK atau KELUAR" }, 400);
  }
  if (!validNominal(nominal)) {
    return c.json({ message: "Nominal harus bilangan bulat rupiah lebih dari 0" }, 400);
  }
  if (keterangan !== undefined && keterangan !== null && typeof keterangan !== "string") {
    return c.json({ message: "Keterangan tidak valid" }, 400);
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO petty_cash_transactions (id, tanggal, jenis, nominal, keterangan, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, tanggal, jenis, nominal, keterangan ?? null, now, now)
    .run();
  const user = c.get("user");
  await writeLog(c.env.DB, user, "PETTY_CASH_CREATE", `${jenis} Rp${nominal.toLocaleString("id-ID")} — ${keterangan ?? "-"}`);
  return c.json({ id }, 201);
});

/** Ubah transaksi. */
app.put("/transactions/:id", allow("Admin", "Auditor"), async (c) => {
  const id = c.req.param("id");
  const existing = await c.env.DB.prepare(
    "SELECT id FROM petty_cash_transactions WHERE id = ? AND deleted_at IS NULL",
  )
    .bind(id)
    .first();
  if (!existing) return c.json({ message: "Transaksi tidak ditemukan" }, 404);
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return c.json({ message: "Body tidak valid" }, 400);
  }
  const { tanggal, jenis, nominal, keterangan } = body as Record<string, unknown>;
  if (typeof tanggal !== "string" || !validTanggal(tanggal)) {
    return c.json({ message: "Tanggal harus format YYYY-MM-DD yang valid" }, 400);
  }
  if (jenis !== "MASUK" && jenis !== "KELUAR") {
    return c.json({ message: "Jenis harus MASUK atau KELUAR" }, 400);
  }
  if (!validNominal(nominal)) {
    return c.json({ message: "Nominal harus bilangan bulat rupiah lebih dari 0" }, 400);
  }
  if (keterangan !== undefined && keterangan !== null && typeof keterangan !== "string") {
    return c.json({ message: "Keterangan tidak valid" }, 400);
  }
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `UPDATE petty_cash_transactions
        SET tanggal = ?, jenis = ?, nominal = ?, keterangan = ?, updated_at = ?
      WHERE id = ? AND deleted_at IS NULL`,
  )
    .bind(tanggal, jenis, nominal, keterangan ?? null, now, id)
    .run();
  const user = c.get("user");
  await writeLog(c.env.DB, user, "PETTY_CASH_UPDATE", `${jenis} Rp${nominal.toLocaleString("id-ID")} — ${keterangan ?? "-"}`);
  return c.json({ id });
});

/** Hapus transaksi (soft delete). */
app.delete("/transactions/:id", allow("Admin", "Auditor"), async (c) => {
  const id = c.req.param("id");
  const now = new Date().toISOString();
  const user = c.get("user");
  const rs = await c.env.DB.prepare(
    `UPDATE petty_cash_transactions
        SET deleted_at = ?, deleted_by = ?, updated_at = ?
      WHERE id = ? AND deleted_at IS NULL`,
  )
    .bind(now, user?.id ?? null, now, id)
    .run();
  if (!rs.meta?.changes) return c.json({ message: "Transaksi tidak ditemukan" }, 404);
  await writeLog(c.env.DB, user, "PETTY_CASH_DELETE", "Transaksi petty cash dihapus");
  return c.json({ id });
});

export default app;
