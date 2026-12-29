import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import AppIcon, { Spinner } from "../components/icons";

// Halaman cetak dua format cash opname — meniru Excel:
// 1) "LAPORAN CASH OPNAME"  (Format BA Petty Cash.xlsx)
// 2) "BERITA ACARA CASH OPNAME PETTY CASH BULANAN"  (Format Cash Opname. Bulanan.xlsx)
// Cetak via window.print() — chrome aplikasi memakai print:hidden.

type Denom = Record<string, number>;
type BarisDenom = { jenis: "K" | "L"; nominal: number; satuan: string };
type KasbonRow = { tgl: string; nama: string; keperluan: string; jumlah: number };
type BelumRow = { keterangan: string; jumlah: number };
type JelasRow = { label: string; nominal: number };
type TtdRow = { slot: string; nama: string; jabatan: string };

type Hitung = {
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

type Opname = {
  id: string;
  jenis: "BA" | "BULANAN";
  tanggal: string;
  periode_awal: string | null;
  plafond: number;
  denominasi: Denom;
  saldo_awal_sap: number;
  masuk_sap: number;
  keluar_sap: number;
  materai: number;
  kasbon: KasbonRow[];
  belum_dibukukan: BelumRow[];
  nota_outstanding: number;
  dana_reimburse: number;
  saldo_sap: number;
  jelas_buku: JelasRow[];
  jelas_sap: JelasRow[];
  penyebab_buku: string | null;
  penyebab_sap: string | null;
  tempat: string | null;
  catatan: string | null;
  ttd: TtdRow[];
  hitung: Hitung;
  baris_denom: BarisDenom[];
};

/** "Rp 1.041.500" gaya Excel (spasi setelah Rp). */
function rp(n: number): string {
  const abs = Math.abs(Math.round(n)).toLocaleString("id-ID");
  return `${n < 0 ? "- " : ""}Rp ${abs}`;
}

function tanggalPanjang(tanggal: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tanggal);
  if (!m) return tanggal;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

function tglSlashed(tanggal: string | null): string {
  if (!tanggal) return "…… / …… /……";
  const [y, m, d] = tanggal.split("-");
  return `${d}/${m}/${y}`;
}

/** Angka jadi kata Indonesia utk pembuka berita acara ("Tiga Puluh", "Dua Ribu Dua Puluh Enam"). */
const SATUAN = ["", "Satu", "Dua", "Tiga", "Empat", "Lima", "Enam", "Tujuh", "Delapan", "Sembilan", "Sepuluh", "Sebelas"];
function terbilang(n: number): string {
  if (n < 0) return "";
  if (n < 12) return SATUAN[n] || "Nol";
  if (n < 20) return `${terbilang(n - 10)} Puluh`;
  if (n < 100) return `${terbilang(Math.floor(n / 10))} Puluh${n % 10 ? ` ${terbilang(n % 10)}` : ""}`;
  if (n < 200) return `Seratus${n % 100 ? ` ${terbilang(n % 100)}` : ""}`;
  if (n < 1000) return `${terbilang(Math.floor(n / 100))} Ratus${n % 100 ? ` ${terbilang(n % 100)}` : ""}`;
  if (n < 2000) return `Seribu${n % 1000 ? ` ${terbilang(n % 1000)}` : ""}`;
  return `${terbilang(Math.floor(n / 1000))} Ribu${n % 1000 ? ` ${terbilang(n % 1000)}` : ""}`;
}

function pembukaBulanan(tanggal: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tanggal);
  if (!m) return `Pada hari ini, ${tanggal} telah dilakukan cash opname petty cash bulanan Internal Audit PT CBU, dengan rincian sebagai berikut :`;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const hari = d.toLocaleDateString("id-ID", { weekday: "long", timeZone: "UTC" });
  const bulan = d.toLocaleDateString("id-ID", { month: "long", timeZone: "UTC" });
  return `Pada hari ini, ${hari} tanggal ${terbilang(d.getUTCDate())} Bulan ${bulan} Tahun ${terbilang(d.getUTCFullYear())} telah dilakukan cash opname petty cash bulanan Internal Audit PT CBU, dengan rincian sebagai berikut :`;
}

/** Blok tanda tangan 4 kolom (urutan slot menyesuaikan format). */
function TtdBlock({ pairs, ttd }: { pairs: Array<{ label: string; slot: string }>; ttd: TtdRow[] }) {
  return (
    <div className="mt-6 grid grid-cols-4 gap-3 text-center text-[12px]">
      {pairs.map((p) => {
        const t = ttd.find((x) => x.slot === p.slot);
        return (
          <div key={p.slot}>
            <p className="font-semibold">{p.label}</p>
            <div className="h-16" />
            <p className="border-t border-slate-900 pt-1 font-semibold">{t?.nama || "..............................."}</p>
            <p>{t?.jabatan || "..............................."}</p>
          </div>
        );
      })}
    </div>
  );
}

// ============================ FORMAT 1: BA ============================
function PrintBA({ o }: { o: Opname }) {
  const h = o.hitung;
  const periode = o.periode_awal ? `(periode : ${tglSlashed(o.periode_awal)} - ${tglSlashed(o.tanggal)})` : `(periode : s/d ${tglSlashed(o.tanggal)})`;
  const totalKasbon = o.kasbon.reduce((n, k) => n + (k.jumlah || 0), 0);
  const totalBelum = o.belum_dibukukan.reduce((n, b) => n + (b.jumlah || 0), 0);

  const barisA = [
    ["A1. Saldo Awal Buku Kas Per Tanggal", o.periode_awal ? tglSlashed(o.periode_awal) : "…… / …… /……", rp(h.saldo_awal_buku)],
    ["A2. Pemasukan berdasarkan Buku Kas", periode, rp(h.masuk_buku)],
    ["A3. Pengeluaran berdasarkan Buku Kas", periode, rp(h.keluar_buku)],
    ["A4. Saldo Akhir Buku Kas Per Tanggal", "(A1 + A2 - A3)", rp(h.saldo_akhir_buku)],
  ];
  const barisB = [
    ["B1. Saldo Awal System SAP Per Tanggal", "", rp(o.saldo_awal_sap)],
    ["B2. Pemasukan berdasarkan System SAP", "", rp(o.masuk_sap)],
    ["B3. Pengeluaran berdasarkan System SAP", "", rp(o.keluar_sap)],
    ["B4. Saldo Akhir System SAP Per Tanggal", "(B1 + B2 - B3)", rp(h.saldo_sap)],
  ];

  return (
    <div className="opname-print mx-auto max-w-[190mm] bg-white p-6 text-[12.5px] leading-relaxed text-slate-900">
      <h1 className="text-center text-base font-bold uppercase tracking-wide">Laporan Cash Opname</h1>
      <p className="mt-2">TANGGAL&nbsp;&nbsp;: {tanggalPanjang(o.tanggal)}</p>
      <p className="mt-2">
        Pada hari ini <u className="px-6">{tanggalPanjang(o.tanggal)}</u> telah dilakukan cash opname KAS PT CBU milik IA DOWNSTREAM Adapun laporan cash opname dibawah ini adalah :
      </p>

      {/* A. Buku Kas */}
      <table className="mt-3 w-full border-collapse">
        <tbody>
          {barisA.map(([label, ket, nilai], i) => (
            <tr key={label}>
              <td className="w-6 py-0.5 align-top">{i === 0 ? "A." : ""}</td>
              <td className="py-0.5 align-top">{label}</td>
              <td className="w-52 py-0.5 text-right align-top text-slate-700">{ket}</td>
              <td className="w-4 py-0.5 text-center align-top">:</td>
              <td className="w-40 py-0.5 text-right align-top font-semibold">{nilai}</td>
            </tr>
          ))}
          <tr>
            <td colSpan={2} />
            <td colSpan={3} className="h-3" />
          </tr>
          {barisB.map(([label, ket, nilai], i) => (
            <tr key={label}>
              <td className="py-0.5 align-top">{i === 0 ? "B." : ""}</td>
              <td className="py-0.5 align-top">{label}</td>
              <td className="py-0.5 text-right align-top text-slate-700">{ket}</td>
              <td className="py-0.5 text-center align-top">:</td>
              <td className="py-0.5 text-right align-top font-semibold">{nilai}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* C. Fisik */}
      <h2 className="mt-4 font-bold">C. &nbsp;SALDO MENURUT FISIK</h2>
      <table className="mt-1 w-full border-collapse text-center">
        <thead>
          <tr className="border border-slate-900/70 bg-slate-50 font-semibold">
            <td className="border border-slate-900/70 px-1 py-1">No.</td>
            <td colSpan={5} className="border border-slate-900/70 px-1 py-1">Nilai Nominal</td>
            <td className="border border-slate-900/70 px-1 py-1">Jumlah</td>
          </tr>
          <tr className="border border-slate-900/70 bg-slate-50 font-semibold">
            <td className="border border-slate-900/70 px-1 py-1" />
            <td className="border border-slate-900/70 px-1 py-1">Pecahan</td>
            <td className="border border-slate-900/70 px-1 py-1">Nominal</td>
            <td className="border border-slate-900/70 px-1 py-1">Jenis</td>
            <td className="border border-slate-900/70 px-1 py-1">Qty</td>
            <td className="border border-slate-900/70 px-1 py-1">Satuan</td>
            <td className="border border-slate-900/70 px-1 py-1" />
          </tr>
        </thead>
        <tbody>
          {o.baris_denom.map((d, i) => {
            const key = `${d.jenis}${d.nominal}`;
            const qty = o.denominasi[key] ?? 0;
            return (
              <tr key={key}>
                <td className="border border-slate-900/70 px-1 py-0.5">{i + 1}</td>
                <td className="border border-slate-900/70 px-1 py-0.5">Pecahan</td>
                <td className="border border-slate-900/70 px-1 py-0.5">{d.nominal.toLocaleString("id-ID")}</td>
                <td className="border border-slate-900/70 px-1 py-0.5">{d.jenis === "K" ? "Kertas" : "Logam"}</td>
                <td className="border border-slate-900/70 px-1 py-0.5">{qty || ""}</td>
                <td className="border border-slate-900/70 px-1 py-0.5">{d.satuan}</td>
                <td className="border border-slate-900/70 px-1 py-0.5 text-right">{qty ? rp(qty * d.nominal) : ""}</td>
              </tr>
            );
          })}
          <tr>
            <td colSpan={6} className="border border-slate-900/70 px-1 py-1 text-right font-bold">T o t a l</td>
            <td className="border border-slate-900/70 px-1 py-1 text-right font-bold">{rp(h.fisik)}</td>
          </tr>
        </tbody>
      </table>

      {/* D. Materai */}
      <table className="mt-3 w-full border-collapse">
        <tbody>
          <tr>
            <td className="w-6">D.</td>
            <td>Materai</td>
            <td className="w-4 text-center">:</td>
            <td className="w-40 text-right font-semibold">{rp(o.materai)}</td>
          </tr>
        </tbody>
      </table>

      {/* E. Kasbon */}
      <h2 className="mt-3 font-bold">E. &nbsp;Kasbon</h2>
      <table className="mt-1 w-full border-collapse text-left">
        <thead>
          <tr className="border border-slate-900/70 bg-slate-50 font-semibold">
            <td className="border border-slate-900/70 px-1 py-1 w-24">Tgl.</td>
            <td className="border border-slate-900/70 px-1 py-1 w-44">Nama</td>
            <td className="border border-slate-900/70 px-1 py-1">Keperluan Cash Bon</td>
            <td className="border border-slate-900/70 px-1 py-1 w-40 text-right">Jumlah (Rp)</td>
          </tr>
        </thead>
        <tbody>
          {o.kasbon.length === 0 && (
            <tr><td colSpan={4} className="border border-slate-900/70 px-1 py-1 text-center text-slate-500">—</td></tr>
          )}
          {o.kasbon.map((k, i) => (
            <tr key={i}>
              <td className="border border-slate-900/70 px-1 py-0.5">{tglSlashed(k.tgl || null)}</td>
              <td className="border border-slate-900/70 px-1 py-0.5">{k.nama}</td>
              <td className="border border-slate-900/70 px-1 py-0.5">{k.keperluan}</td>
              <td className="border border-slate-900/70 px-1 py-0.5 text-right">{k.jumlah ? rp(k.jumlah) : ""}</td>
            </tr>
          ))}
          <tr>
            <td colSpan={3} className="border border-slate-900/70 px-1 py-1 text-right font-bold">T o t a l</td>
            <td className="border border-slate-900/70 px-1 py-1 text-right font-bold">{rp(totalKasbon)}</td>
          </tr>
        </tbody>
      </table>

      {/* Yang Belum Dibukukan */}
      <h2 className="mt-3 font-bold">Yang Belum Dibukukan</h2>
      <table className="mt-1 w-full border-collapse text-left">
        <tbody>
          {o.belum_dibukukan.length === 0 && (
            <tr><td className="border border-slate-900/70 px-1 py-1 text-center text-slate-500" colSpan={2}>—</td></tr>
          )}
          {o.belum_dibukukan.map((b, i) => (
            <tr key={i}>
              <td className="border border-slate-900/70 px-1 py-0.5">{b.keterangan}</td>
              <td className="border border-slate-900/70 px-1 py-0.5 text-right w-40">{b.jumlah ? rp(b.jumlah) : ""}</td>
            </tr>
          ))}
          <tr>
            <td className="border border-slate-900/70 px-1 py-1 text-right font-bold">T o t a l</td>
            <td className="border border-slate-900/70 px-1 py-1 text-right font-bold">{rp(totalBelum)}</td>
          </tr>
        </tbody>
      </table>

      {/* Rekonsiliasi */}
      <table className="mt-4 w-full border-collapse">
        <tbody>
          {[
            ["TOTAL FISIK CASH OPNAME (C)", rp(h.fisik)],
            ["SALDO MENURUT BUKU KAS HARIAN (A4)", rp(h.saldo_akhir_buku)],
            ["SELISIH ( +/- ) ( C - A4)", rp(h.selisih_buku)],
          ].map(([l, v]) => (
            <tr key={l}>
              <td className="py-1 w-72">{l}</td>
              <td className="py-1 w-4 text-center">:</td>
              <td className="py-1 w-40 text-right font-semibold">{v}</td>
            </tr>
          ))}
          <tr>
            <td className="py-1 align-top">Penyebab Selisih :</td>
            <td colSpan={2} className="py-1 pl-2 align-top whitespace-pre-wrap">{o.penyebab_buku || ""}</td>
          </tr>
          <tr><td colSpan={3} className="h-3" /></tr>
          {[
            ["TOTAL FISIK CASH OPNAME (C)", rp(h.fisik)],
            ["SALDO MENURUT SYSTEM SAP (B4)", rp(h.saldo_sap)],
            ["SELISIH ( +/- )  (C - B4)", rp(h.selisih_sap)],
          ].map(([l, v]) => (
            <tr key={l}>
              <td className="py-1">{l}</td>
              <td className="py-1 text-center">:</td>
              <td className="py-1 text-right font-semibold">{v}</td>
            </tr>
          ))}
          <tr>
            <td className="py-1 align-top">Penyebab Selisih :</td>
            <td colSpan={2} className="py-1 pl-2 align-top whitespace-pre-wrap">{o.penyebab_sap || ""}</td>
          </tr>
        </tbody>
      </table>

      <p className="mt-5 text-right">{o.tempat || "........................"}, {tanggalPanjang(o.tanggal)}</p>

      <TtdBlock
        pairs={[
          { label: "Disetujui Oleh,", slot: "disetujui" },
          { label: "Disaksikan Oleh,", slot: "diketahui" },
          { label: "Penghitung Uang Kas,", slot: "penghitung" },
          { label: "Pemegang Uang Kas,", slot: "pemegang" },
        ]}
        ttd={o.ttd}
      />
    </div>
  );
}

// ============================ FORMAT 2: BULANAN ============================
function PrintBulanan({ o }: { o: Opname }) {
  const h = o.hitung;
  const kertas = o.baris_denom.filter((d) => d.jenis === "K");
  const logam = o.baris_denom.filter((d) => d.jenis === "L");
  const qty = (d: BarisDenom) => o.denominasi[`${d.jenis}${d.nominal}`] ?? 0;

  const barisUang = (list: BarisDenom[], satuan: string) =>
    list.map((d) => {
      const q = qty(d);
      return (
        <tr key={`${d.jenis}${d.nominal}`}>
          <td className="w-16 text-right pr-1">{q || ""}</td>
          <td className="w-16 pr-1">{satuan}</td>
          <td className="w-6 text-center pr-1">@</td>
          <td className="w-6 pr-1">Rp</td>
          <td className="w-24 text-right pr-1">{d.nominal.toLocaleString("id-ID")}</td>
          <td className="w-6 pr-1">,-</td>
          <td className="w-6 text-center pr-1">=</td>
          <td className="w-6 pr-1">Rp</td>
          <td className="w-32 text-right font-medium">{q ? rp(q * d.nominal) : "0"}</td>
        </tr>
      );
    });

  const barisPenjelasan = (rows: JelasRow[], total: number) => (
    <table className="mt-1 w-full border-collapse">
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            <td className="w-6 py-0.5">{String.fromCharCode(97 + i)}.</td>
            <td className="py-0.5">{r.label}</td>
            <td className="w-6 py-0.5 text-center">:</td>
            <td className="w-6 py-0.5 text-right">Rp</td>
            <td className="w-36 py-0.5 text-right font-medium">{rp(r.nominal)}</td>
          </tr>
        ))}
        <tr>
          <td />
          <td className="py-0.5 font-semibold">Jumlah perbedaan</td>
          <td className="py-0.5 text-center font-semibold">:</td>
          <td className="py-0.5 text-right font-semibold">Rp</td>
          <td className="py-0.5 text-right font-semibold">{rp(total)}</td>
        </tr>
      </tbody>
    </table>
  );

  const barisNominal = (label: string, nilai: number, sub?: string) => (
    <tr>
      <td className="py-1">{label}</td>
      <td className="py-1 text-center">:</td>
      <td className="py-1 text-right">{sub ? <span className="text-slate-600">{sub}</span> : null}</td>
      <td className="py-1 w-6 text-right">Rp</td>
      <td className="py-1 w-36 text-right font-semibold">{rp(nilai)}</td>
    </tr>
  );

  return (
    <div className="opname-print mx-auto max-w-[190mm] bg-white p-6 text-[12.5px] leading-relaxed text-slate-900">
      <h1 className="text-center text-base font-bold uppercase">PT CITRA BORNEO UTAMA</h1>
      <h2 className="mt-1 text-center text-sm font-bold uppercase">Berita Acara Cash Opname Petty Cash Bulanan Internal Audit PT CBU</h2>
      <p className="mt-2 text-center">Tanggal : {tanggalPanjang(o.tanggal)}</p>
      <p className="mt-2">{pembukaBulanan(o.tanggal)}</p>

      <p className="mt-3 flex items-center gap-2">
        <span className="font-semibold">Plafond Kas :</span>
        <span className="text-right w-40">Rp {o.plafond.toLocaleString("id-ID")}</span>
      </p>

      {/* 1. Uang tunai */}
      <p className="mt-2"><span className="font-semibold">1</span>&nbsp;&nbsp;Uang tunai yang dihitung</p>
      <p className="ml-8">a.&nbsp;&nbsp;Uang rupiah</p>
      <table className="ml-8 mt-1 w-[calc(100%-2rem)] border-collapse">
        <tbody>
          <tr><td colSpan={9} className="font-semibold">Uang kertas</td></tr>
          {barisUang(kertas, "lembar")}
          <tr><td colSpan={9} className="font-semibold">Uang logam</td></tr>
          {barisUang(logam, "keping")}
        </tbody>
      </table>
      <table className="ml-8 mt-1 w-[calc(100%-2rem)] border-collapse">
        <tbody>
          <tr>
            <td className="font-semibold">Jumlah uang dihitung</td>
            <td className="text-center">:</td>
            <td className="w-6 text-right">Rp</td>
            <td className="w-36 text-right font-bold">{rp(h.fisik)}</td>
          </tr>
        </tbody>
      </table>

      {/* 2-4 */}
      <table className="mt-2 w-full border-collapse">
        <tbody>
          {barisNominal("2\u00a0\u00a0Nota Oustanding/Belum Direimburse", o.nota_outstanding)}
          {barisNominal("3\u00a0\u00a0Dana Dalam Proses Reimburse", o.dana_reimburse)}
          {barisNominal("4\u00a0\u00a0Total Dana Petty Cash", h.total_dana, "= 1 + 3")}
        </tbody>
      </table>

      {/* 5-6 + penjelasan buku */}
      <table className="mt-2 w-full border-collapse">
        <tbody>
          {barisNominal(`5\u00a0\u00a0Saldo Buku Kas hari ini, tanggal ${tanggalPanjang(o.tanggal)}`, h.saldo_buku)}
          {barisNominal("6\u00a0\u00a0Perbedaan positif (negatif) antara saldo kas & saldo buku", h.selisih_buku)}
        </tbody>
      </table>
      <p className="mt-1 ml-8 font-semibold">Penjelasan perbedaan dengan Saldo Buku:</p>
      <div className="ml-8">{barisPenjelasan(o.jelas_buku, h.total_jelas_buku)}</div>

      {/* 7-8 + penjelasan SAP */}
      <table className="mt-3 w-full border-collapse">
        <tbody>
          {barisNominal(`7\u00a0\u00a0Saldo sistem SAP hari ini, tanggal ${tanggalPanjang(o.tanggal)}`, h.saldo_sap)}
          {barisNominal("8\u00a0\u00a0Perbedaan positif (negatif) antara saldo kas & saldo sistem SAP", h.selisih_sap)}
        </tbody>
      </table>
      <p className="mt-1 ml-8 font-semibold">Penjelasan perbedaan dengan Saldo Sistem SAP:</p>
      <div className="ml-8">{barisPenjelasan(o.jelas_sap, h.total_jelas_sap)}</div>

      {/* Note */}
      <p className="mt-3 font-semibold">Note:</p>
      <p className="mt-1 min-h-[2.5rem] whitespace-pre-wrap">{o.catatan || ""}</p>

      <TtdBlock
        pairs={[
          { label: "Disetujui Oleh,", slot: "disetujui" },
          { label: "Diketahui Oleh,", slot: "diketahui" },
          { label: "Pemegang Uang Petty Cash", slot: "pemegang" },
          { label: "Penghitung Uang Kas", slot: "penghitung" },
        ]}
        ttd={o.ttd}
      />
    </div>
  );
}

export default function CashOpnamePrint() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [o, setO] = useState<Opname | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ data: Opname }>(`/api/cash-opname/opnames/${id}`)
      .then((r) => setO(r.data))
      .catch((err) => setError(err instanceof Error ? err.message : "Gagal memuat sesi opname"));
  }, [id]);

  if (error) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-red-200 bg-red-50 p-5 text-center">
        <p className="font-semibold text-red-800">{error}</p>
        <button type="button" className="btn-primary mt-4" onClick={() => navigate("/cash-opname")}>Kembali</button>
      </div>
    );
  }

  if (!o) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Spinner className="h-8 w-8 text-teal-600" />
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <button type="button" className="btn-secondary inline-flex items-center gap-2" onClick={() => navigate("/cash-opname")}>
          ← Kembali
        </button>
        <div className="flex gap-2">
          <button type="button" className="btn-secondary inline-flex items-center gap-2" onClick={() => navigate(`/cash-opname`)}>
            <AppIcon name="sliders" /> Ubah Data
          </button>
          <button type="button" className="btn-primary inline-flex items-center gap-2" onClick={() => window.print()}>
            <AppIcon name="printer" /> Cetak / Simpan PDF
          </button>
        </div>
      </div>
      <p className="text-center text-xs text-slate-500 print:hidden">
        {o.jenis === "BA" ? "Laporan Cash Opname (Format BA Petty Cash)" : "Berita Acara Cash Opname Petty Cash Bulanan"} — gunakan Cetak → “Simpan sebagai PDF” untuk berkas PDF.
      </p>
      {o.jenis === "BA" ? <PrintBA o={o} /> : <PrintBulanan o={o} />}
    </div>
  );
}
