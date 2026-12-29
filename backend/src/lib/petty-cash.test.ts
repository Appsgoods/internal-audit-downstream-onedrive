import assert from "node:assert/strict";
import test from "node:test";
import {
  PLAFOND_KAS,
  hitungRingkasan,
  periodeBulan,
  validNominal,
  validTanggal,
} from "./petty-cash.ts";

test("validTanggal menerima tanggal valid & menolak yang cacat", () => {
  assert.equal(validTanggal("2026-09-19"), true);
  assert.equal(validTanggal("2024-02-29"), true); // tahun kabisat
  assert.equal(validTanggal("2026-02-29"), false); // bukan kabisat
  assert.equal(validTanggal("2026-13-01"), false);
  assert.equal(validTanggal("2026-09-31"), false);
  assert.equal(validTanggal("19-09-2026"), false);
  assert.equal(validTanggal(""), false);
});

test("periodeBulan menghitung awal & sampai bulan", () => {
  assert.deepEqual(periodeBulan("2026-09"), { awal: "2026-09-01", sampai: "2026-09-30" });
  assert.deepEqual(periodeBulan("2026-02"), { awal: "2026-02-01", sampai: "2026-02-28" });
  assert.deepEqual(periodeBulan("2024-02"), { awal: "2024-02-01", sampai: "2024-02-29" });
  assert.deepEqual(periodeBulan("2026-12"), { awal: "2026-12-01", sampai: "2026-12-31" });
  assert.equal(periodeBulan("2026-13"), null);
  assert.equal(periodeBulan("09-2026"), null);
});

test("hitungRingkasan memisahkan saldo awal, periode, dan saldo total", () => {
  const rows = [
    { tanggal: "2026-08-20", jenis: "MASUK", nominal: 500_000 }, // sebelum bulan
    { tanggal: "2026-09-05", jenis: "MASUK", nominal: 200_000 },
    { tanggal: "2026-09-10", jenis: "KELUAR", nominal: 50_000 },
    { tanggal: "2026-09-30", jenis: "KELUAR", nominal: 25_000 },
    { tanggal: "2026-10-01", jenis: "KELUAR", nominal: 100_000 }, // setelah bulan
  ];
  const r = hitungRingkasan(rows, "2026-09");
  assert.ok(r);
  assert.equal(r.saldo_awal_bulan, 500_000);
  assert.equal(r.total_masuk, 200_000);
  assert.equal(r.total_keluar, 75_000);
  assert.equal(r.saldo_akhir_bulan, 625_000);
  assert.equal(r.saldo, 525_000); // 500k + 200k - 50k - 25k - 100k
  assert.equal(r.jumlah_transaksi, 3); // hanya transaksi di dalam bulan
});

test("hitungRingkasan bulan kosong = nol semua, saldo total tetap benar", () => {
  const rows = [{ tanggal: "2026-01-15", jenis: "KELUAR", nominal: 10_000 }];
  const r = hitungRingkasan(rows, "2026-09");
  assert.ok(r);
  assert.equal(r.saldo_awal_bulan, -10_000);
  assert.equal(r.total_masuk, 0);
  assert.equal(r.total_keluar, 0);
  assert.equal(r.saldo_akhir_bulan, -10_000);
  assert.equal(r.saldo, -10_000);
  assert.equal(r.jumlah_transaksi, 0);
});

test("hitungRingkasan mengembalikan null untuk bulan tidak valid", () => {
  assert.equal(hitungRingkasan([], "2026-9"), null);
  assert.equal(hitungRingkasan([], ""), null);
});

test("validNominal hanya bilangan bulat positif", () => {
  assert.equal(validNominal(1), true);
  assert.equal(validNominal(2_000_000), true);
  assert.equal(validNominal(0), false);
  assert.equal(validNominal(-5000), false);
  assert.equal(validNominal(1500.5), false);
  assert.equal(validNominal("1000"), false);
  assert.equal(validNominal(NaN), false);
});

test("plafond kas sesuai format Berita Acara (Rp2.000.000)", () => {
  assert.equal(PLAFOND_KAS, 2_000_000);
});
