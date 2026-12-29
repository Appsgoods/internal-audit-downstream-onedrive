// Logika murni cash opname — dipisah dari route supaya bisa diuji tanpa D1.
// Saldo buku kas selalu diturunkan dari transaksi petty cash (bukan angka
// tersimpan), fisik & SAP dihitung dari input, selisih diturunkan.

/** Baris denominasi Format BA (11 baris: 7 kertas + 4 logam — tanpa 50). */
export const DENOM_BA: Array<{ jenis: "K" | "L"; nominal: number; satuan: string }> = [
  { jenis: "K", nominal: 100000, satuan: "Lbr" },
  { jenis: "K", nominal: 50000, satuan: "Lbr" },
  { jenis: "K", nominal: 20000, satuan: "Lbr" },
  { jenis: "K", nominal: 10000, satuan: "Lbr" },
  { jenis: "K", nominal: 5000, satuan: "Lbr" },
  { jenis: "K", nominal: 2000, satuan: "Lbr" },
  { jenis: "K", nominal: 1000, satuan: "Lbr" },
  { jenis: "L", nominal: 1000, satuan: "Keping" },
  { jenis: "L", nominal: 500, satuan: "Keping" },
  { jenis: "L", nominal: 200, satuan: "Keping" },
  { jenis: "L", nominal: 100, satuan: "Keping" },
];

/** Baris denominasi Format Bulanan (12 baris: 7 kertas + 5 logam — ada 50). */
export const DENOM_BULANAN: Array<{ jenis: "K" | "L"; nominal: number; satuan: string }> = [
  ...DENOM_BA.slice(0, 7),
  { jenis: "L", nominal: 1000, satuan: "Keping" },
  { jenis: "L", nominal: 500, satuan: "Keping" },
  { jenis: "L", nominal: 200, satuan: "Keping" },
  { jenis: "L", nominal: 100, satuan: "Keping" },
  { jenis: "L", nominal: 50, satuan: "Keping" },
];

export type Denominasi = Record<string, number>;

/** Kunci JSON denominasi, mis. "K100000", "L500". */
export function kunciDenom(jenis: "K" | "L", nominal: number): string {
  return `${jenis}${nominal}`;
}

/** Total uang fisik: Σ qty × nominal (kunci tak dikenal atau qty <= 0 diabaikan). */
export function hitungFisik(denominasi: Denominasi): number {
  let total = 0;
  for (const [kunci, qty] of Object.entries(denominasi)) {
    const m = /^([KL])(\d+)$/.exec(kunci);
    if (!m || !Number.isInteger(qty) || qty <= 0) continue;
    total += Number(m[2]) * qty;
  }
  return total;
}

/** Validasi objek denominasi: kunci format K/L+nominal, qty bilangan bulat >= 0. */
export function validDenominasi(v: unknown): v is Denominasi {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  for (const [kunci, qty] of Object.entries(v as Record<string, unknown>)) {
    if (!/^[KL]\d+$/.test(kunci)) return false;
    if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 0) return false;
  }
  return true;
}

/** Transaksi buku kas yang dipakai hitung saldo (pola row petty-cash lib). */
export type KasRow = { tanggal: string; jenis: string; nominal: number };

/** Saldo buku kas s/d tanggal tertentu (inclusive) dari seluruh transaksi aktif. */
export function saldoBukuSampai(rows: KasRow[], tanggal: string): number {
  let saldo = 0;
  for (const r of rows) {
    if (r.tanggal > tanggal) continue;
    saldo += r.jenis === "MASUK" ? r.nominal : -r.nominal;
  }
  return saldo;
}

/** Saldo buku kas SEBELUM tanggal (exclusive) — saldo awal periode. */
export function saldoBukuSebelum(rows: KasRow[], tanggal: string): number {
  let saldo = 0;
  for (const r of rows) {
    if (r.tanggal >= tanggal) continue;
    saldo += r.jenis === "MASUK" ? r.nominal : -r.nominal;
  }
  return saldo;
}

/** Mutasi buku kas dalam periode [awal, sampai] inclusive. */
export function mutasiPeriode(rows: KasRow[], awal: string | null, sampai: string): { masuk: number; keluar: number } {
  let masuk = 0;
  let keluar = 0;
  for (const r of rows) {
    if (r.tanggal > sampai) continue;
    if (awal && r.tanggal < awal) continue;
    if (r.jenis === "MASUK") masuk += r.nominal;
    else keluar += r.nominal;
  }
  return { masuk, keluar };
}

/** Saldo SAP = saldo awal + masuk - keluar (bagian B Format BA). */
export function saldoSap(saldoAwal: number, masuk: number, keluar: number): number {
  return saldoAwal + masuk - keluar;
}

/** Selisih = fisik - patokan (positif lebih, negatif kurang). */
export function selisih(fisik: number, patokan: number): number {
  return fisik - patokan;
}

/** Σ nominal daftar penjelasan perbedaan (4 kategori a-d). */
export function totalPenjelasan(list: Array<{ nominal: number }>): number {
  return list.reduce((n, x) => n + (typeof x.nominal === "number" && Number.isFinite(x.nominal) ? x.nominal : 0), 0);
}

/** Total baris kasbon / belum dibukukan (JSON rows Format BA). */
export function totalBaris(list: Array<{ jumlah: number }>): number {
  return list.reduce((n, x) => n + (typeof x.jumlah === "number" && Number.isFinite(x.jumlah) ? x.jumlah : 0), 0);
}

/** Validasi kasbon: tgl opsional YYYY-MM-DD, nama/keperluan string, jumlah int >= 0. */
export function validKasbon(v: unknown): boolean {
  if (!Array.isArray(v)) return false;
  return v.every((r) => {
    if (!r || typeof r !== "object") return false;
    const x = r as Record<string, unknown>;
    const tglOk = x.tgl == null || x.tgl === "" || /^\d{4}-\d{2}-\d{2}$/.test(String(x.tgl));
    const jumlahOk = typeof x.jumlah === "number" && Number.isInteger(x.jumlah) && x.jumlah >= 0;
    const strOk = (x.nama == null || typeof x.nama === "string") && (x.keperluan == null || typeof x.keperluan === "string") && (x.keterangan == null || typeof x.keterangan === "string");
    return tglOk && jumlahOk && strOk;
  });
}

/** Validasi daftar penjelasan: label string, nominal int >= 0. */
export function validPenjelasan(v: unknown): boolean {
  if (!Array.isArray(v)) return false;
  return v.every((r) => {
    if (!r || typeof r !== "object") return false;
    const x = r as Record<string, unknown>;
    return typeof x.label === "string" && typeof x.nominal === "number" && Number.isInteger(x.nominal) && x.nominal >= 0;
  });
}

/** Validasi tanda tangan: 4 slot wajib ada, nama/jabatan string. */
export function validTtd(v: unknown): boolean {
  if (!Array.isArray(v) || v.length !== 4) return false;
  const slots = ["disetujui", "diketahui", "penghitung", "pemegang"];
  return v.every((r, i) => {
    if (!r || typeof r !== "object") return false;
    const x = r as Record<string, unknown>;
    return x.slot === slots[i] && typeof x.nama === "string" && typeof x.jabatan === "string";
  });
}

/** Format tanggal panjang Indonesia utk pembuka berita acara ("30 November 2026"). */
export function tanggalPanjang(tanggal: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tanggal);
  if (!m) return tanggal;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** Ringkasan perhitungan satu sesi opname (dipakai route & print). */
export type OpnameHitung = {
  fisik: number;
  saldo_buku: number;
  saldo_awal_buku: number;
  masuk_buku: number;
  keluar_buku: number;
  saldo_akhir_buku: number;
  saldo_sap: number;
  selisih_buku: number;
  selisih_sap: number;
  total_dana: number;
  total_jelas_buku: number;
  total_jelas_sap: number;
};

export type OpnameInput = {
  jenis: string;
  tanggal: string;
  periode_awal: string | null;
  plafond: number;
  denominasi: Denominasi;
  saldo_awal_sap: number;
  masuk_sap: number;
  keluar_sap: number;
  dana_reimburse: number;
  saldo_sap: number;
  jelas_buku: Array<{ nominal: number }>;
  jelas_sap: Array<{ nominal: number }>;
};

/**
 * Hitung seluruh angka sesi opname:
 * - saldo buku diturunkan dari transaksi petty cash live
 * - SAP: BA memakai awal+masuk-keluar; Bulanan memakai saldo_sap manual
 * - selisih = fisik - patokan; total dana (Bulanan) = fisik + reimburse
 */
export function hitungOpname(input: OpnameInput, kasRows: KasRow[]): OpnameHitung {
  const fisik = hitungFisik(input.denominasi);
  const saldoBuku = saldoBukuSampai(kasRows, input.tanggal);
  const mutasi = mutasiPeriode(kasRows, input.periode_awal, input.tanggal);
  // A1 = saldo sebelum periode_awal (0 bila periode_awal tidak diisi);
  // A4 = A1 + masuk - keluar = saldo buku s/d tanggal opname.
  const saldoAwalBuku = input.periode_awal ? saldoBukuSebelum(kasRows, input.periode_awal) : 0;
  const saldoAkhirBuku = saldoAwalBuku + mutasi.masuk - mutasi.keluar;
  const sap = input.jenis === "BA" ? saldoSap(input.saldo_awal_sap, input.masuk_sap, input.keluar_sap) : input.saldo_sap;
  return {
    fisik,
    saldo_buku: saldoBuku,
    saldo_awal_buku: saldoAwalBuku,
    masuk_buku: mutasi.masuk,
    keluar_buku: mutasi.keluar,
    saldo_akhir_buku: saldoAkhirBuku,
    saldo_sap: sap,
    selisih_buku: selisih(fisik, saldoBuku),
    selisih_sap: selisih(fisik, sap),
    total_dana: fisik + input.dana_reimburse,
    total_jelas_buku: totalPenjelasan(input.jelas_buku),
    total_jelas_sap: totalPenjelasan(input.jelas_sap),
  };
}
