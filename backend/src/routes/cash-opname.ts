import { Hono } from "hono";
import type { Env } from "../middleware/auth";
import { allow } from "../middleware/auth";
import { writeLog } from "../lib/audit";
import { validTanggal } from "../lib/petty-cash";
import {
  DENOM_BA,
  DENOM_BULANAN,
  hitungOpname,
  validDenominasi,
  validKasbon,
  validPenjelasan,
  validTtd,
  type OpnameInput,
} from "../lib/cash-opname";

// Sesi Cash Opname: Laporan Cash Opname (BA) & Berita Acara Bulanan.
// Saldo buku kas selalu dihitung live dari petty_cash_transactions;
// fisik, SAP, penjelasan, dan tanda tangan disimpan sebagai snapshot dokumen.

const app = new Hono<Env>();

type OpnameRow = {
  id: string;
  jenis: "BA" | "BULANAN";
  tanggal: string;
  periode_awal: string | null;
  plafond: number;
  denominasi: string;
  saldo_awal_sap: number;
  masuk_sap: number;
  keluar_sap: number;
  materai: number;
  kasbon: string;
  belum_dibukukan: string;
  nota_outstanding: number;
  dana_reimburse: number;
  saldo_sap: number;
  jelas_buku: string;
  jelas_sap: string;
  penyebab_buku: string | null;
  penyebab_sap: string | null;
  tempat: string | null;
  catatan: string | null;
  ttd: string;
  created_at: string;
  updated_at: string;
};

function parseJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

/** Semua transaksi petty cash aktif (untuk hitung saldo buku live). */
async function ambilKas(env: Env["Bindings"]): Promise<Array<{ tanggal: string; jenis: string; nominal: number }>> {
  const rs = await env.DB.prepare(
    `SELECT tanggal, jenis, nominal FROM petty_cash_transactions
      WHERE deleted_at IS NULL ORDER BY tanggal ASC, created_at ASC`,
  ).all<{ tanggal: string; jenis: string; nominal: number }>();
  return rs.results ?? [];
}

/** Ubah row mentah jadi objek dokumen (JSON di-parse) + angka perhitungan. */
async function enrich(env: Env["Bindings"], row: OpnameRow, kas: Array<{ tanggal: string; jenis: string; nominal: number }>) {
  const input: OpnameInput = {
    jenis: row.jenis,
    tanggal: row.tanggal,
    periode_awal: row.periode_awal,
    plafond: row.plafond,
    denominasi: parseJson(row.denominasi, {}),
    saldo_awal_sap: row.saldo_awal_sap,
    masuk_sap: row.masuk_sap,
    keluar_sap: row.keluar_sap,
    dana_reimburse: row.dana_reimburse,
    saldo_sap: row.saldo_sap,
    jelas_buku: parseJson(row.jelas_buku, []),
    jelas_sap: parseJson(row.jelas_sap, []),
  };
  return {
    id: row.id,
    jenis: row.jenis,
    tanggal: row.tanggal,
    periode_awal: row.periode_awal,
    plafond: row.plafond,
    denominasi: input.denominasi,
    saldo_awal_sap: row.saldo_awal_sap,
    masuk_sap: row.masuk_sap,
    keluar_sap: row.keluar_sap,
    materai: row.materai,
    kasbon: parseJson(row.kasbon, []),
    belum_dibukukan: parseJson(row.belum_dibukukan, []),
    nota_outstanding: row.nota_outstanding,
    dana_reimburse: row.dana_reimburse,
    saldo_sap: row.saldo_sap,
    jelas_buku: input.jelas_buku,
    jelas_sap: input.jelas_sap,
    penyebab_buku: row.penyebab_buku,
    penyebab_sap: row.penyebab_sap,
    tempat: row.tempat,
    catatan: row.catatan,
    ttd: parseJson(row.ttd, []),
    created_at: row.created_at,
    updated_at: row.updated_at,
    hitung: hitungOpname(input, kas),
    baris_denom: row.jenis === "BA" ? DENOM_BA : DENOM_BULANAN,
  };
}

async function fetchRow(env: Env["Bindings"], id: string): Promise<OpnameRow | null> {
  const row = await env.DB.prepare(
    "SELECT * FROM cash_opnames WHERE id = ? AND deleted_at IS NULL",
  )
    .bind(id)
    .first<OpnameRow>();
  return row ?? null;
}

/** Daftar sesi (ringkas, terbaru dulu) + angka perhitungan. */
app.get("/opnames", async (c) => {
  const kas = await ambilKas(c.env);
  const rs = await c.env.DB.prepare(
    "SELECT * FROM cash_opnames WHERE deleted_at IS NULL ORDER BY tanggal DESC, created_at DESC",
  ).all<OpnameRow>();
  const data = await Promise.all((rs.results ?? []).map((r) => enrich(c.env, r, kas)));
  return c.json({ data });
});

/** Detail sesi + seluruh angka perhitungan. */
app.get("/opnames/:id", async (c) => {
  const row = await fetchRow(c.env, c.req.param("id"));
  if (!row) return c.json({ message: "Sesi cash opname tidak ditemukan" }, 404);
  const kas = await ambilKas(c.env);
  return c.json({ data: await enrich(c.env, row, kas) });
});

/** Validasi body create/update; mengembalikan pesan error bila gagal. */
function validasi(body: unknown): string | null {
  if (!body || typeof body !== "object") return "Body tidak valid";
  const b = body as Record<string, unknown>;
  if (b.jenis !== "BA" && b.jenis !== "BULANAN") return "Jenis harus BA atau BULANAN";
  if (typeof b.tanggal !== "string" || !validTanggal(b.tanggal)) return "Tanggal harus YYYY-MM-DD yang valid";
  if (b.periode_awal != null && b.periode_awal !== "") {
    if (typeof b.periode_awal !== "string" || !validTanggal(b.periode_awal)) return "Periode awal harus YYYY-MM-DD yang valid";
    if ((b.periode_awal as string) > (b.tanggal as string)) return "Periode awal tidak boleh setelah tanggal opname";
  }
  const ints: Array<[string, number]> = [
    ["plafond", 2_000_000], ["saldo_awal_sap", 0], ["masuk_sap", 0], ["keluar_sap", 0],
    ["materai", 0], ["nota_outstanding", 0], ["dana_reimburse", 0], ["saldo_sap", 0],
  ];
  for (const [key, fallback] of ints) {
    const v = b[key] === undefined ? fallback : b[key];
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0) return `${key} harus bilangan bulat >= 0`;
  }
  if (!validDenominasi(b.denominasi ?? {})) return "Denominasi tidak valid (kunci K/L+nominal, qty bilangan bulat >= 0)";
  if (!validKasbon(b.kasbon ?? [])) return "Baris kasbon tidak valid";
  if (!validKasbon(b.belum_dibukukan ?? [])) return "Baris belum dibukukan tidak valid";
  if (!validPenjelasan(b.jelas_buku ?? [])) return "Penjelasan perbedaan buku tidak valid";
  if (!validPenjelasan(b.jelas_sap ?? [])) return "Penjelasan perbedaan SAP tidak valid";
  if (!validTtd(b.ttd ?? [])) return "Tanda tangan harus 4 slot (disetujui, diketahui, penghitung, pemegang)";
  for (const key of ["penyebab_buku", "penyebab_sap", "tempat", "catatan"]) {
    const v = b[key];
    if (v != null && typeof v !== "string") return `${key} tidak valid`;
  }
  return null;
}

/** Buat sesi opname baru. */
app.post("/opnames", allow("Admin", "Auditor"), async (c) => {
  const body = await c.req.json().catch(() => null);
  const err = validasi(body);
  if (err) return c.json({ message: err }, 400);
  const b = body as Record<string, any>;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO cash_opnames
       (id, jenis, tanggal, periode_awal, plafond, denominasi,
        saldo_awal_sap, masuk_sap, keluar_sap, materai, kasbon, belum_dibukukan,
        nota_outstanding, dana_reimburse, saldo_sap, jelas_buku, jelas_sap,
        penyebab_buku, penyebab_sap, tempat, catatan, ttd,
        created_at, updated_at, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id, b.jenis, b.tanggal, b.periode_awal || null,
      b.plafond ?? 2_000_000, JSON.stringify(b.denominasi ?? {}),
      b.saldo_awal_sap ?? 0, b.masuk_sap ?? 0, b.keluar_sap ?? 0,
      b.materai ?? 0, JSON.stringify(b.kasbon ?? []), JSON.stringify(b.belum_dibukukan ?? []),
      b.nota_outstanding ?? 0, b.dana_reimburse ?? 0, b.saldo_sap ?? 0,
      JSON.stringify(b.jelas_buku ?? []), JSON.stringify(b.jelas_sap ?? []),
      b.penyebab_buku ?? null, b.penyebab_sap ?? null, b.tempat ?? null, b.catatan ?? null,
      JSON.stringify(b.ttd ?? []),
      now, now, c.get("user")?.id ?? null, c.get("user")?.id ?? null,
    )
    .run();
  const user = c.get("user");
  await writeLog(c.env.DB, user, "CASH_OPNAME_CREATE", `Sesi cash opname ${b.jenis} tanggal ${b.tanggal}`);
  return c.json({ data: { id } }, 201);
});

/** Ubah sesi opname. */
app.put("/opnames/:id", allow("Admin", "Auditor"), async (c) => {
  const id = c.req.param("id") ?? "";
  const existing = await fetchRow(c.env, id);
  if (!existing) return c.json({ message: "Sesi cash opname tidak ditemukan" }, 404);
  const body = await c.req.json().catch(() => null);
  const err = validasi(body);
  if (err) return c.json({ message: err }, 400);
  const b = body as Record<string, any>;
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `UPDATE cash_opnames SET
       jenis = ?, tanggal = ?, periode_awal = ?, plafond = ?, denominasi = ?,
       saldo_awal_sap = ?, masuk_sap = ?, keluar_sap = ?, materai = ?, kasbon = ?, belum_dibukukan = ?,
       nota_outstanding = ?, dana_reimburse = ?, saldo_sap = ?, jelas_buku = ?, jelas_sap = ?,
       penyebab_buku = ?, penyebab_sap = ?, tempat = ?, catatan = ?, ttd = ?,
       updated_at = ?, updated_by = ?
     WHERE id = ? AND deleted_at IS NULL`,
  )
    .bind(
      b.jenis, b.tanggal, b.periode_awal || null,
      b.plafond ?? 2_000_000, JSON.stringify(b.denominasi ?? {}),
      b.saldo_awal_sap ?? 0, b.masuk_sap ?? 0, b.keluar_sap ?? 0,
      b.materai ?? 0, JSON.stringify(b.kasbon ?? []), JSON.stringify(b.belum_dibukukan ?? []),
      b.nota_outstanding ?? 0, b.dana_reimburse ?? 0, b.saldo_sap ?? 0,
      JSON.stringify(b.jelas_buku ?? []), JSON.stringify(b.jelas_sap ?? []),
      b.penyebab_buku ?? null, b.penyebab_sap ?? null, b.tempat ?? null, b.catatan ?? null,
      JSON.stringify(b.ttd ?? []),
      now, c.get("user")?.id ?? null, id,
    )
    .run();
  const user = c.get("user");
  await writeLog(c.env.DB, user, "CASH_OPNAME_UPDATE", `Ubah sesi cash opname ${b.jenis} tanggal ${b.tanggal}`);
  return c.json({ data: { id } });
});

/** Hapus sesi (soft delete). */
app.delete("/opnames/:id", allow("Admin", "Auditor"), async (c) => {
  const id = c.req.param("id");
  const now = new Date().toISOString();
  const user = c.get("user");
  const rs = await c.env.DB.prepare(
    "UPDATE cash_opnames SET deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
  )
    .bind(now, user?.id ?? null, now, id)
    .run();
  if (!rs.meta?.changes) return c.json({ message: "Sesi cash opname tidak ditemukan" }, 404);
  await writeLog(c.env.DB, user, "CASH_OPNAME_DELETE", "Sesi cash opname dihapus");
  return c.json({ data: { id } });
});

export default app;
