// Logika murni buku petty cash — dipisah dari route supaya bisa diuji
// tanpa D1. Ringkasan diturunkan dari daftar transaksi aktif, bukan angka
// tersimpan, agar selalu konsisten dengan buku kas.

/** Plafond kas petty cash sesuai format Berita Acara Cash Opname Bulanan. */
export const PLAFOND_KAS = 2_000_000;

export type PettyCashRow = {
  tanggal: string;
  jenis: "MASUK" | "KELUAR" | string;
  nominal: number;
};

export type PettyCashRingkasan = {
  saldo_awal_bulan: number;
  total_masuk: number;
  total_keluar: number;
  saldo_akhir_bulan: number;
  saldo: number;
  jumlah_transaksi: number;
};

/** Validasi tanggal YYYY-MM-DD termasuk koreksi tanggal kalender (29 Feb dsb). */
export function validTanggal(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** "YYYY-MM" valid + batas awal/sampai periode dalam YYYY-MM-DD. */
export function periodeBulan(bulan: string): { awal: string; sampai: string } | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(bulan)) return null;
  const [y, m] = bulan.split("-").map(Number);
  const akhir = new Date(Date.UTC(y, m, 0)); // hari ke-0 bulan berikutnya
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    awal: `${bulan}-01`,
    sampai: `${y}-${pad(akhir.getUTCMonth() + 1)}-${pad(akhir.getUTCDate())}`,
  };
}

/**
 * Hitung ringkasan buku kas:
 * - saldo_awal_bulan: net semua transaksi SEBELUM awal bulan
 * - total_masuk/total_keluar: di dalam periode bulan
 * - saldo: net seluruh waktu (semua transaksi aktif)
 */
export function hitungRingkasan(rows: PettyCashRow[], bulan: string): PettyCashRingkasan | null {
  const p = periodeBulan(bulan);
  if (!p) return null;
  let saldoAwal = 0;
  let masuk = 0;
  let keluar = 0;
  let saldo = 0;
  let jumlah = 0;
  for (const r of rows) {
    const net = r.jenis === "MASUK" ? r.nominal : -r.nominal;
    saldo += net;
    if (r.tanggal < p.awal) {
      saldoAwal += net;
    } else if (r.tanggal <= p.sampai) {
      if (r.jenis === "MASUK") masuk += r.nominal;
      else keluar += r.nominal;
      jumlah += 1;
    }
  }
  return {
    saldo_awal_bulan: saldoAwal,
    total_masuk: masuk,
    total_keluar: keluar,
    saldo_akhir_bulan: saldoAwal + masuk - keluar,
    saldo,
    jumlah_transaksi: jumlah,
  };
}

/** Validasi nominal rupiah: bilangan bulat positif. */
export function validNominal(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v > 0;
}
