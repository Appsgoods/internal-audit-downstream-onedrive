import assert from "node:assert/strict";
import test from "node:test";
import {
  DENOM_BA,
  DENOM_BULANAN,
  hitungFisik,
  hitungOpname,
  kunciDenom,
  mutasiPeriode,
  saldoBukuSebelum,
  saldoBukuSampai,
  saldoSap,
  selisih,
  tanggalPanjang,
  totalBaris,
  totalPenjelasan,
  validDenominasi,
  validKasbon,
  validPenjelasan,
  validTtd,
} from "./cash-opname.ts";

const KAS = [
  { tanggal: "2026-11-01", jenis: "MASUK", nominal: 2_000_000 },
  { tanggal: "2026-11-10", jenis: "KELUAR", nominal: 300_000 },
  { tanggal: "2026-11-25", jenis: "KELUAR", nominal: 50_000 },
  { tanggal: "2026-12-05", jenis: "MASUK", nominal: 100_000 },
  { tanggal: "2026-12-20", jenis: "KELUAR", nominal: 200_000 },
];

test("daftar denominasi: BA 11 baris tanpa 50, Bulanan 12 baris dengan 50", () => {
  assert.equal(DENOM_BA.length, 11);
  assert.equal(DENOM_BULANAN.length, 12);
  assert.ok(DENOM_BA.some((d) => d.jenis === "K" && d.nominal === 1000));
  assert.ok(DENOM_BA.some((d) => d.jenis === "L" && d.nominal === 1000));
  assert.ok(!DENOM_BA.some((d) => d.nominal === 50));
  assert.ok(DENOM_BULANAN.some((d) => d.jenis === "L" && d.nominal === 50));
  // kertas BA == kertas Bulanan
  assert.deepEqual(DENOM_BA.slice(0, 7), DENOM_BULANAN.slice(0, 7));
});

test("hitungFisik mengalikan qty x nominal, abaikan kunci asing & qty cacat", () => {
  assert.equal(hitungFisik({ K100000: 9, L200: 2, L100: 1 }), 900_000 + 400 + 100);
  assert.equal(hitungFisik({}), 0);
  assert.equal(hitungFisik({ K100000: -3, BANANA: 5, L200: 0 }), 0);
  assert.equal(hitungFisik({ K100000: 1.5 as unknown as number }), 0);
});

test("hitungFisik = contoh Excel Bulanan (900rb+60rb+60rb+15rb+6rb+400+100 = 1.041.500)", () => {
  const d = { K100000: 9, K20000: 3, K10000: 6, K5000: 3, K2000: 3, L200: 2, L100: 1 };
  assert.equal(hitungFisik(d), 1_041_500);
});

test("validDenominasi menerima format kunci K/L dan menolak yang cacat", () => {
  assert.equal(validDenominasi({ K100000: 9, L50: 0 }), true);
  assert.equal(validDenominasi({}), true);
  assert.equal(validDenominasi({ X100000: 1 }), false);
  assert.equal(validDenominasi({ K100000: -1 }), false);
  assert.equal(validDenominasi({ K100000: 1.5 }), false);
  assert.equal(validDenominasi({ K100000: "9" }), false);
  assert.equal(validDenominasi(null), false);
  assert.equal(validDenominasi([]), false);
});

test("saldo buku: sampai/exclusive/periode", () => {
  assert.equal(saldoBukuSampai(KAS, "2026-11-30"), 1_650_000); // 2jt - 300rb - 50rb
  assert.equal(saldoBukuSampai(KAS, "2026-10-31"), 0);
  assert.equal(saldoBukuSebelum(KAS, "2026-12-01"), 1_650_000);
  assert.equal(saldoBukuSebelum(KAS, "2026-11-11"), 1_700_000); // sebelum 10 Nov? = 2jt (10 Nov belum masuk)
  assert.equal(saldoBukuSebelum(KAS, "2026-11-10"), 2_000_000); // exclusive: keluar 10 Nov belum dihitung
  const m = mutasiPeriode(KAS, "2026-12-01", "2026-12-31");
  assert.deepEqual(m, { masuk: 100_000, keluar: 200_000 });
  const mAll = mutasiPeriode(KAS, null, "2026-12-31");
  assert.deepEqual(mAll, { masuk: 2_100_000, keluar: 550_000 });
});

test("saldoSap & selisih", () => {
  assert.equal(saldoSap(1_000_000, 500_000, 200_000), 1_300_000);
  assert.equal(selisih(1_041_500, 1_000_000), 41_500);
  assert.equal(selisih(900_000, 1_000_000), -100_000);
});

test("total penjelasan & baris kasbon", () => {
  assert.equal(totalPenjelasan([{ nominal: 1000 }, { nominal: 0 }, { nominal: 500 }]), 1_500);
  assert.equal(totalPenjelasan([]), 0);
  assert.equal(totalBaris([{ jumlah: 200_000 }, { jumlah: 50_000 }]), 250_000);
});

test("validator kasbon/penjelasan/ttd", () => {
  assert.equal(validKasbon([{ tgl: "2026-12-01", nama: "Budi", keperluan: "Transport", jumlah: 100_000 }]), true);
  assert.equal(validKasbon([{ tgl: "01-12-2026", nama: "Budi", keperluan: "x", jumlah: 100_000 }]), false);
  assert.equal(validKasbon([{ nama: "Budi", keperluan: "x", jumlah: -5 }]), false);
  assert.equal(validKasbon("bukan-array"), false);
  assert.equal(validPenjelasan([{ label: "Kesulitan uang kecil", nominal: 0 }]), true);
  assert.equal(validPenjelasan([{ label: "x", nominal: -1 }]), false);
  const ttd = [
    { slot: "disetujui", nama: "A", jabatan: "Manager" },
    { slot: "diketahui", nama: "B", jabatan: "Asmen" },
    { slot: "penghitung", nama: "C", jabatan: "Staf" },
    { slot: "pemegang", nama: "D", jabatan: "Staf" },
  ];
  assert.equal(validTtd(ttd), true);
  assert.equal(validTtd(ttd.slice(0, 3)), false);
  assert.equal(validTtd([{ ...ttd[0], slot: "salah" }, ...ttd.slice(1)]), false);
});

test("tanggalPanjang meniru pembuka berita acara", () => {
  assert.equal(tanggalPanjang("2026-11-30"), "30 November 2026");
  assert.equal(tanggalPanjang("2026-01-01"), "1 Januari 2026");
  assert.equal(tanggalPanjang("bukan-tanggal"), "bukan-tanggal");
});

test("hitungOpname BA: A1+A2-A3 = A4, selisih vs buku & SAP", () => {
  const h = hitungOpname(
    {
      jenis: "BA",
      tanggal: "2026-12-31",
      periode_awal: "2026-12-01",
      plafond: 2_000_000,
      denominasi: { K100000: 10, K50000: 3, L500: 1 }, // 1.150.500
      saldo_awal_sap: 1_650_000,
      masuk_sap: 100_000,
      keluar_sap: 200_000,
      dana_reimburse: 0,
      saldo_sap: 0,
      jelas_buku: [],
      jelas_sap: [],
    },
    KAS,
  );
  assert.equal(h.fisik, 1_150_500);
  assert.equal(h.saldo_awal_buku, 1_650_000); // s/d 30 Nov
  assert.equal(h.masuk_buku, 100_000);
  assert.equal(h.keluar_buku, 200_000);
  assert.equal(h.saldo_akhir_buku, 1_550_000);
  assert.equal(h.saldo_awal_buku + h.masuk_buku - h.keluar_buku, h.saldo_akhir_buku); // A4 = A1+A2-A3
  assert.equal(h.saldo_akhir_buku, h.saldo_buku); // konsisten dgn saldo buku s/d tanggal
  assert.equal(h.saldo_sap, 1_550_000); // 1.650.000 + 100rb - 200rb
  assert.equal(h.selisih_buku, 1_150_500 - 1_550_000);
  assert.equal(h.selisih_sap, 1_150_500 - 1_550_000);
});

test("hitungOpname Bulanan: saldo SAP manual, total dana = fisik + reimburse", () => {
  const h = hitungOpname(
    {
      jenis: "BULANAN",
      tanggal: "2026-12-31",
      periode_awal: null,
      plafond: 2_000_000,
      denominasi: { K100000: 9, K20000: 3, K10000: 6, K5000: 3, K2000: 3, L200: 2, L100: 1 },
      saldo_awal_sap: 0,
      masuk_sap: 0,
      keluar_sap: 0,
      dana_reimburse: 958_500,
      saldo_sap: 1_041_500,
      jelas_buku: [{ nominal: 0 }, { nominal: 0 }, { nominal: 0 }, { nominal: 0 }],
      jelas_sap: [{ nominal: 100 }, { nominal: 0 }, { nominal: 0 }, { nominal: 0 }],
    },
    KAS,
  );
  assert.equal(h.fisik, 1_041_500); // persis contoh Excel
  assert.equal(h.saldo_buku, 1_550_000); // 2jt - 300rb - 50rb + 100rb - 200rb (s/d 31 Des)
  assert.equal(h.saldo_sap, 1_041_500);
  assert.equal(h.total_dana, 1_041_500 + 958_500);
  assert.equal(h.total_jelas_buku, 0);
  assert.equal(h.total_jelas_sap, 100);
  assert.equal(h.selisih_buku, h.fisik - h.saldo_buku);
  assert.equal(h.selisih_sap, h.fisik - h.saldo_sap);
});

test("kunciDenom format benar", () => {
  assert.equal(kunciDenom("K", 100000), "K100000");
  assert.equal(kunciDenom("L", 50), "L50");
});
