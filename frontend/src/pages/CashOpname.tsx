import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { notify } from "../lib/toast";
import AppIcon, { Spinner } from "../components/icons";
import ConfirmDialog from "../components/ConfirmDialog";
import EmptyState from "../components/EmptyState";
import { fmtRupiah, fmtDateTime } from "../lib/format";

// Sesi Cash Opname: Laporan Cash Opname (BA) & Berita Acara Bulanan.
// Saldo buku & mutasi dihitung server live dari buku petty cash;
// yang diedit hanya input fisik (denominasi), SAP, penjelasan, dan tanda tangan.

type Denom = Record<string, number>;
type BarisDenom = { jenis: "K" | "L"; nominal: number; satuan: string };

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

type KasbonRow = { tgl: string; nama: string; keperluan: string; jumlah: number };
type BelumRow = { keterangan: string; jumlah: number };
type JelasRow = { label: string; nominal: number };
type TtdRow = { slot: string; nama: string; jabatan: string };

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
  created_at: string;
  updated_at: string;
  hitung: Hitung;
  baris_denom: BarisDenom[];
};

const JELAS_DEFAULT: JelasRow[] = [
  { label: "Kesulitan uang kecil", nominal: 0 },
  { label: "Pengeluaran uang yang belum dibukukan", nominal: 0 },
  { label: "Penerimaan uang yang belum dibukukan", nominal: 0 },
  { label: "……..", nominal: 0 },
];

const TTD_SLOTS = ["disetujui", "diketahui", "penghitung", "pemegang"] as const;
const TTD_LABEL_BA = ["Disetujui Oleh,", "Disaksikan Oleh,", "Penghitung Uang Kas,", "Pemegang Uang Kas,"];
const TTD_LABEL_BULANAN = ["Disetujui Oleh,", "Diketahui Oleh,", "Pemegang Uang Petty Cash", "Penghitung Uang Kas"];

function ttdKosong(): TtdRow[] {
  return TTD_SLOTS.map((slot) => ({ slot, nama: "", jabatan: "" }));
}

const JENIS_BADGE = {
  BA: "border-indigo-200 bg-indigo-50 text-indigo-700",
  BULANAN: "border-teal-200 bg-teal-50 text-teal-700",
};

function rp(n: number): string {
  return fmtRupiah(n);
}

/** Input angka rupiah kecil. */
function Num({ value, onChange, label, id, min = 0 }: { value: number; onChange: (n: number) => void; label: string; id: string; min?: number }) {
  return (
    <div>
      <label htmlFor={id} className="field-label">{label}</label>
      <input
        id={id} className="field" type="number" min={min} step="1" inputMode="numeric"
        value={value === 0 ? "" : value} placeholder="0"
        onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))}
      />
    </div>
  );
}

export default function CashOpname() {
  const navigate = useNavigate();
  const [list, setList] = useState<Opname[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Opname | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({ jenis: "BULANAN" as "BA" | "BULANAN", tanggal: new Date().toISOString().slice(0, 10), periode_awal: "", plafond: "2000000" });
  const [confirm, setConfirm] = useState<Opname | null>(null);
  const [busy, setBusy] = useState(false);
  // Transaksi buku petty cash (tanpa filter) untuk hitung saldo live selama mengedit —
  // aturannya sama persis dengan server (lihat backend/src/lib/cash-opname.ts).
  const [kasRows, setKasRows] = useState<Array<{ tanggal: string; jenis: string; nominal: number }>>([]);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const r = await api<{ data: Opname[] }>("/api/cash-opname/opnames");
      setList(r.data || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat sesi cash opname");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    void api<{ transactions: Array<{ tanggal: string; jenis: string; nominal: number }> }>("/api/petty-cash/transactions")
      .then((r) => setKasRows(r.transactions || []))
      .catch(() => { /* tanpa data kas, saldo tampil dari snapshot server */ });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Hitung ulang di klien (mirror server) supaya total bergerak live saat mengetik. */
  function hitungLokal(d: Opname): Hitung {
    let fisik = 0;
    for (const [kunci, qty] of Object.entries(d.denominasi)) {
      const m = /^([KL])(\d+)$/.exec(kunci);
      if (!m || !Number.isInteger(qty) || qty <= 0) continue;
      fisik += Number(m[2]) * qty;
    }
    let saldoBuku = 0, saldoSebelum = 0, masuk = 0, keluar = 0;
    for (const r of kasRows) {
      const net = r.jenis === "MASUK" ? r.nominal : -r.nominal;
      if (r.tanggal <= d.tanggal) saldoBuku += net;
      if (d.periode_awal && r.tanggal < d.periode_awal) saldoSebelum += net;
      if (r.tanggal <= d.tanggal && (!d.periode_awal || r.tanggal >= d.periode_awal)) {
        if (r.jenis === "MASUK") masuk += r.nominal;
        else keluar += r.nominal;
      }
    }
    const saldoAwal = d.periode_awal ? saldoSebelum : 0;
    const saldoAkhir = saldoAwal + masuk - keluar;
    const sap = d.jenis === "BA" ? d.saldo_awal_sap + d.masuk_sap - d.keluar_sap : d.saldo_sap;
    const totalJelas = (rows: JelasRow[]) => rows.reduce((n, x) => n + (x.nominal || 0), 0);
    return {
      fisik,
      saldo_buku: saldoBuku,
      saldo_awal_buku: saldoAwal,
      masuk_buku: masuk,
      keluar_buku: keluar,
      saldo_akhir_buku: saldoAkhir,
      saldo_sap: sap,
      selisih_buku: fisik - saldoBuku,
      selisih_sap: fisik - sap,
      total_dana: fisik + d.dana_reimburse,
      total_jelas_buku: totalJelas(d.jelas_buku),
      total_jelas_sap: totalJelas(d.jelas_sap),
    };
  }

  function openCreate(e: FormEvent) {
    e.preventDefault();
    const plafond = Number(createForm.plafond);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(createForm.tanggal) || !Number.isInteger(plafond) || plafond < 0) {
      notify.error("Tanggal dan plafond tidak valid.");
      return;
    }
    setBusy(true);
    void (async () => {
      try {
        const r = await api<{ data: { id: string } }>("/api/cash-opname/opnames", {
          method: "POST",
          body: JSON.stringify({
            jenis: createForm.jenis,
            tanggal: createForm.tanggal,
            periode_awal: createForm.periode_awal || null,
            plafond,
            denominasi: {},
            ttd: ttdKosong(),
            jelas_buku: JELAS_DEFAULT.map((x) => ({ ...x })),
            jelas_sap: JELAS_DEFAULT.map((x) => ({ ...x })),
          }),
        });
        notify.success("Sesi opname dibuat — silakan isi hitung fisik.");
        setCreateOpen(false);
        await load();
        const baru = (await api<{ data: Opname }>(`/api/cash-opname/opnames/${r.data.id}`)).data;
        setDraft(baru);
      } catch (err) {
        notify.error(err instanceof Error ? err.message : "Gagal membuat sesi opname");
      } finally {
        setBusy(false);
      }
    })();
  }

  async function save() {
    if (!draft) return;
    setBusy(true);
    try {
      await api(`/api/cash-opname/opnames/${draft.id}`, {
        method: "PUT",
        body: JSON.stringify({
          jenis: draft.jenis,
          tanggal: draft.tanggal,
          periode_awal: draft.periode_awal || null,
          plafond: draft.plafond,
          denominasi: draft.denominasi,
          saldo_awal_sap: draft.saldo_awal_sap,
          masuk_sap: draft.masuk_sap,
          keluar_sap: draft.keluar_sap,
          materai: draft.materai,
          kasbon: draft.kasbon,
          belum_dibukukan: draft.belum_dibukukan,
          nota_outstanding: draft.nota_outstanding,
          dana_reimburse: draft.dana_reimburse,
          saldo_sap: draft.saldo_sap,
          jelas_buku: draft.jelas_buku,
          jelas_sap: draft.jelas_sap,
          penyebab_buku: draft.penyebab_buku,
          penyebab_sap: draft.penyebab_sap,
          tempat: draft.tempat,
          catatan: draft.catatan,
          ttd: draft.ttd,
        }),
      });
      notify.success("Sesi opname tersimpan");
      const ulang = await api<{ data: Opname }>(`/api/cash-opname/opnames/${draft.id}`);
      setDraft(ulang.data);
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Gagal menyimpan sesi opname");
    } finally {
      setBusy(false);
    }
  }

  async function runDelete() {
    if (!confirm) return;
    setBusy(true);
    try {
      await api(`/api/cash-opname/opnames/${confirm.id}`, { method: "DELETE" });
      notify.success("Sesi opname dihapus");
      setConfirm(null);
      if (draft?.id === confirm.id) setDraft(null);
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Gagal menghapus sesi opname");
    } finally {
      setBusy(false);
    }
  }

  const patch = (p: Partial<Opname>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const setQty = (key: string, qty: number) =>
    setDraft((d) => (d ? { ...d, denominasi: { ...d.denominasi, [key]: Math.max(0, Math.round(qty)) } } : d));

  if (loading && list.length === 0 && !draft) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Spinner className="h-8 w-8 text-teal-600" />
      </div>
    );
  }

  if (error && list.length === 0 && !draft) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-red-200 bg-red-50 p-5 text-center">
        <p className="font-semibold text-red-800">{error}</p>
        <button type="button" className="btn-primary mt-4" onClick={() => void load()}>Coba Lagi</button>
      </div>
    );
  }

  // ============================ EDITOR SESI ============================
  if (draft) {
    const h = hitungLokal(draft);
    const isBa = draft.jenis === "BA";
    const ttdLabels = isBa ? TTD_LABEL_BA : TTD_LABEL_BULANAN;
    // urutan tampil ttd per format: BA (penghitung lalu pemegang), Bulanan (pemegang lalu penghitung)
    const urutTtd = isBa ? ["disetujui", "diketahui", "penghitung", "pemegang"] : ["disetujui", "diketahui", "pemegang", "penghitung"];

    const updBaris = <T extends { jumlah: number }>(arr: T[], i: number, p: Partial<T>): T[] =>
      arr.map((x, idx) => (idx === i ? { ...x, ...p } : x));

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button type="button" className="btn-secondary px-3 py-1.5" onClick={() => setDraft(null)}>← Daftar</button>
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900">
                {isBa ? "Laporan Cash Opname" : "Berita Acara Cash Opname Bulanan"}
              </h1>
              <p className="mt-0.5 text-sm text-slate-600">
                Tanggal <strong>{draft.tanggal}</strong>
                {draft.periode_awal && <> · periode buku <strong>{draft.periode_awal}</strong> s/d {draft.tanggal}</>}
                {" "}· <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${JENIS_BADGE[draft.jenis]}`}>{isBa ? "BA" : "BULANAN"}</span>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary inline-flex items-center gap-2" disabled={busy} onClick={() => void save()}>
              <AppIcon name="check" /> Simpan
            </button>
            <button type="button" className="btn-secondary inline-flex items-center gap-2" onClick={() => navigate(`/cash-opname/${draft.id}/cetak`)}>
              <AppIcon name="printer" /> Cetak / PDF
            </button>
            <button type="button" className="btn-danger px-3 py-2 text-sm" onClick={() => setConfirm(draft)}>Hapus</button>
          </div>
        </div>

        {/* Info dasar */}
        <section className="rounded-2xl border border-slate-900/10 bg-white p-4 shadow-card md:p-5">
          <h2 className="text-lg font-bold text-slate-900">Info Sesi</h2>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="op-tanggal" className="field-label">Tanggal opname</label>
              <input id="op-tanggal" className="field" type="date" value={draft.tanggal} onChange={(e) => patch({ tanggal: e.target.value })} />
            </div>
            <div>
              <label htmlFor="op-periode" className="field-label">Awal periode buku kas</label>
              <input id="op-periode" className="field" type="date" value={draft.periode_awal ?? ""} onChange={(e) => patch({ periode_awal: e.target.value || null })} />
            </div>
            <Num id="op-plafond" label="Plafond kas (Rp)" value={draft.plafond} onChange={(n) => patch({ plafond: n })} />
          </div>
          {!isBa && (
            <div className="mt-3 rounded-xl border border-slate-900/10 bg-slate-50 p-3 text-sm text-slate-700">
              <strong>Plafond:</strong> {rp(draft.plafond)} · <strong>Total dana (fisik + reimburse):</strong> {rp(h.total_dana)}
            </div>
          )}
        </section>

        {/* HITUNG FISIK */}
        <section className="rounded-2xl border border-slate-900/10 bg-white p-4 shadow-card md:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-slate-900">{isBa ? "C. Saldo Menurut Fisik" : "1. Uang tunai yang dihitung"}</h2>
            <span className="text-sm font-semibold text-slate-600">Total fisik: <strong className="text-slate-900">{rp(h.fisik)}</strong></span>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-900/10 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">No</th>
                  <th className="py-2 pr-3 font-semibold">Pecahan</th>
                  <th className="py-2 pr-3 font-semibold">Nominal</th>
                  <th className="py-2 pr-3 font-semibold">Jenis</th>
                  <th className="py-2 pr-3 font-semibold">Qty</th>
                  <th className="py-2 pr-3 font-semibold">Satuan</th>
                  <th className="py-2 font-semibold">Jumlah</th>
                </tr>
              </thead>
              <tbody>
                {draft.baris_denom.map((d, i) => {
                  const key = `${d.jenis}${d.nominal}`;
                  const qty = draft.denominasi[key] ?? 0;
                  return (
                    <tr key={key} className="border-b border-slate-900/[0.06]">
                      <td className="py-1.5 pr-3">{i + 1}</td>
                      <td className="py-1.5 pr-3">Pecahan</td>
                      <td className="py-1.5 pr-3">{d.nominal.toLocaleString("id-ID")}</td>
                      <td className="py-1.5 pr-3">{d.jenis === "K" ? "Kertas" : "Logam"}</td>
                      <td className="py-1.5 pr-3">
                        <input
                          aria-label={`Jumlah pecahan ${d.nominal} ${d.jenis === "K" ? "kertas" : "logam"}`}
                          className="field w-24 px-2 py-1" type="number" min={0} step={1} inputMode="numeric"
                          value={qty === 0 ? "" : qty} placeholder="0"
                          onChange={(e) => setQty(key, e.target.value === "" ? 0 : Number(e.target.value))}
                        />
                      </td>
                      <td className="py-1.5 pr-3">{d.satuan}</td>
                      <td className="py-1.5 font-medium">{rp(qty * d.nominal)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-900/20">
                  <td colSpan={6} className="py-2 pr-3 text-right font-bold text-slate-900">Jumlah uang dihitung</td>
                  <td className="py-2 font-bold text-slate-900">{rp(h.fisik)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        {/* A. BUKU KAS (auto) */}
        <section className="rounded-2xl border border-slate-900/10 bg-white p-4 shadow-card md:p-5">
          <h2 className="text-lg font-bold text-slate-900">A. Buku Kas <span className="text-sm font-normal text-slate-500">(otomatis dari Buku Petty Cash)</span></h2>
          <dl className="mt-3 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            <div className="flex justify-between rounded-lg border border-slate-900/10 bg-slate-50 px-3 py-2"><dt>A1. Saldo Awal Buku Kas</dt><dd className="font-semibold">{rp(h.saldo_awal_buku)}</dd></div>
            <div className="flex justify-between rounded-lg border border-slate-900/10 bg-slate-50 px-3 py-2"><dt>A2. Pemasukan (Buku Kas)</dt><dd className="font-semibold text-emerald-700">{rp(h.masuk_buku)}</dd></div>
            <div className="flex justify-between rounded-lg border border-slate-900/10 bg-slate-50 px-3 py-2"><dt>A3. Pengeluaran (Buku Kas)</dt><dd className="font-semibold text-red-700">{rp(h.keluar_buku)}</dd></div>
            <div className="flex justify-between rounded-lg border border-teal-600/40 bg-teal-50 px-3 py-2 font-semibold"><dt>A4. Saldo Akhir Buku Kas</dt><dd>{rp(h.saldo_akhir_buku)}</dd></div>
          </dl>
        </section>

        {/* B. SAP */}
        <section className="rounded-2xl border border-slate-900/10 bg-white p-4 shadow-card md:p-5">
          <h2 className="text-lg font-bold text-slate-900">{isBa ? "B. System SAP" : "7. Saldo Sistem SAP"}</h2>
          {isBa ? (
            <>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Num id="op-sap-awal" label="B1. Saldo Awal SAP" value={draft.saldo_awal_sap} onChange={(n) => patch({ saldo_awal_sap: n })} />
                <Num id="op-sap-masuk" label="B2. Pemasukan SAP" value={draft.masuk_sap} onChange={(n) => patch({ masuk_sap: n })} />
                <Num id="op-sap-keluar" label="B3. Pengeluaran SAP" value={draft.keluar_sap} onChange={(n) => patch({ keluar_sap: n })} />
              </div>
              <p className="mt-3 rounded-lg border border-slate-900/10 bg-slate-50 px-3 py-2 text-sm font-semibold">
                B4. Saldo Akhir SAP (B1 + B2 − B3): {rp(h.saldo_sap)}
              </p>
            </>
          ) : (
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Num id="op-saldo-sap" label="Saldo sistem SAP pada tanggal opname" value={draft.saldo_sap} onChange={(n) => patch({ saldo_sap: n })} />
              <Num id="op-nota" label="2. Nota Outstanding / Belum Direimburse" value={draft.nota_outstanding} onChange={(n) => patch({ nota_outstanding: n })} />
            </div>
          )}
        </section>

        {/* BULANAN: reimburse + penjelasan */}
        {!isBa && (
          <section className="rounded-2xl border border-slate-900/10 bg-white p-4 shadow-card md:p-5">
            <h2 className="text-lg font-bold text-slate-900">3. Dana Dalam Proses Reimburse &amp; Penjelasan Perbedaan</h2>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <div className="w-full max-w-xs">
                <Num id="op-reimburse" label="Dana dalam proses reimburse" value={draft.dana_reimburse} onChange={(n) => patch({ dana_reimburse: n })} />
              </div>
              <button
                type="button" className="btn-secondary text-xs"
                onClick={() => patch({ dana_reimburse: Math.max(0, draft.plafond - h.fisik) })}
              >Isi = plafond − fisik ({rp(Math.max(0, draft.plafond - h.fisik))})</button>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-2">
              {([["buku", "Penjelasan dengan Saldo Buku", draft.jelas_buku, h.total_jelas_buku, h.selisih_buku],
                 ["sap", "Penjelasan dengan Saldo Sistem SAP", draft.jelas_sap, h.total_jelas_sap, h.selisih_sap]] as const).map(([key, title, rows, total, selisih]) => (
                <div key={key}>
                  <h3 className="text-sm font-bold text-slate-800">{title}</h3>
                  <p className="mt-1 text-xs text-slate-500">Perbedaan (fisik − patokan): <strong className={selisih < 0 ? "text-red-700" : "text-emerald-700"}>{rp(selisih)}</strong> · Jumlah penjelasan: <strong>{rp(total)}</strong></p>
                  <div className="mt-2 space-y-2">
                    {rows.map((r, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <span className="w-4 text-xs font-semibold text-slate-500">{String.fromCharCode(97 + i)}.</span>
                        <input
                          aria-label={`Label penjelasan ${String.fromCharCode(97 + i)}`}
                          className="field flex-1 px-2 py-1.5 text-sm" value={r.label}
                          onChange={(e) => {
                            const next = rows.map((x, idx) => (idx === i ? { ...x, label: e.target.value } : x));
                            patch(key === "buku" ? { jelas_buku: next } : { jelas_sap: next });
                          }}
                        />
                        <input
                          aria-label={`Nominal penjelasan ${String.fromCharCode(97 + i)}`}
                          className="field w-32 px-2 py-1.5 text-sm" type="number" min={0} step={1} inputMode="numeric"
                          value={r.nominal === 0 ? "" : r.nominal} placeholder="0"
                          onChange={(e) => {
                            const nominal = e.target.value === "" ? 0 : Number(e.target.value);
                            const next = rows.map((x, idx) => (idx === i ? { ...x, nominal } : x));
                            patch(key === "buku" ? { jelas_buku: next } : { jelas_sap: next });
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-4">
              <label htmlFor="op-catatan" className="field-label">Note</label>
              <textarea id="op-catatan" className="field min-h-[70px]" value={draft.catatan ?? ""} onChange={(e) => patch({ catatan: e.target.value })} />
            </div>
          </section>
        )}

        {/* BA: materai, kasbon, belum dibukukan, penyebab */}
        {isBa && (
          <>
            <section className="rounded-2xl border border-slate-900/10 bg-white p-4 shadow-card md:p-5">
              <h2 className="text-lg font-bold text-slate-900">D. Materai &amp; E. Kasbon</h2>
              <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-2">
                <Num id="op-materai" label="D. Materai (Rp)" value={draft.materai} onChange={(n) => patch({ materai: n })} />
                <div className="flex items-end">
                  <div className="text-xs text-slate-500">Materai dicatat sebagai informasi — tidak masuk hitungan selisih.</div>
                </div>
              </div>
              <div className="mt-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-800">E. Kasbon</h3>
                  <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => patch({ kasbon: [...draft.kasbon, { tgl: draft.tanggal, nama: "", keperluan: "", jumlah: 0 }] })}>+ Tambah Kasbon</button>
                </div>
                {draft.kasbon.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">Belum ada kasbon.</p>
                ) : (
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[560px] text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-900/10 text-slate-500">
                          <th className="py-1.5 pr-2 font-semibold">Tgl.</th>
                          <th className="py-1.5 pr-2 font-semibold">Nama</th>
                          <th className="py-1.5 pr-2 font-semibold">Keperluan Cash Bon</th>
                          <th className="py-1.5 pr-2 font-semibold">Jumlah (Rp)</th>
                          <th className="py-1.5 font-semibold"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {draft.kasbon.map((k, i) => (
                          <tr key={i} className="border-b border-slate-900/[0.06]">
                            <td className="py-1 pr-2"><input aria-label={`Tgl kasbon ${i + 1}`} type="date" className="field px-1.5 py-1 text-xs" value={k.tgl} onChange={(e) => patch({ kasbon: updBaris(draft.kasbon, i, { tgl: e.target.value }) })} /></td>
                            <td className="py-1 pr-2"><input aria-label={`Nama kasbon ${i + 1}`} className="field px-1.5 py-1 text-sm" value={k.nama} onChange={(e) => patch({ kasbon: updBaris(draft.kasbon, i, { nama: e.target.value }) })} /></td>
                            <td className="py-1 pr-2"><input aria-label={`Keperluan kasbon ${i + 1}`} className="field px-1.5 py-1 text-sm" value={k.keperluan} onChange={(e) => patch({ kasbon: updBaris(draft.kasbon, i, { keperluan: e.target.value }) })} /></td>
                            <td className="py-1 pr-2"><input aria-label={`Jumlah kasbon ${i + 1}`} type="number" min={0} step={1} className="field w-32 px-1.5 py-1 text-sm" value={k.jumlah === 0 ? "" : k.jumlah} placeholder="0" onChange={(e) => patch({ kasbon: updBaris(draft.kasbon, i, { jumlah: e.target.value === "" ? 0 : Number(e.target.value) }) })} /></td>
                            <td className="py-1"><button type="button" className="btn-danger px-2 py-1 text-xs" onClick={() => patch({ kasbon: draft.kasbon.filter((_, idx) => idx !== i) })}>Hapus</button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
              <div className="mt-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-800">Yang Belum Dibukukan</h3>
                  <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => patch({ belum_dibukukan: [...draft.belum_dibukukan, { keterangan: "", jumlah: 0 }] })}>+ Tambah</button>
                </div>
                {draft.belum_dibukukan.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">Kosong.</p>
                ) : (
                  <div className="mt-2 space-y-2">
                    {draft.belum_dibukukan.map((b, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <input aria-label={`Keterangan belum dibukukan ${i + 1}`} className="field flex-1 px-2 py-1.5 text-sm" value={b.keterangan} placeholder="Keterangan" onChange={(e) => patch({ belum_dibukukan: updBaris(draft.belum_dibukukan, i, { keterangan: e.target.value }) })} />
                        <input aria-label={`Jumlah belum dibukukan ${i + 1}`} type="number" min={0} step={1} className="field w-36 px-2 py-1.5 text-sm" value={b.jumlah === 0 ? "" : b.jumlah} placeholder="0" onChange={(e) => patch({ belum_dibukukan: updBaris(draft.belum_dibukukan, i, { jumlah: e.target.value === "" ? 0 : Number(e.target.value) }) })} />
                        <button type="button" className="btn-danger px-2 py-1 text-xs" onClick={() => patch({ belum_dibukukan: draft.belum_dibukukan.filter((_, idx) => idx !== i) })}>Hapus</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className="rounded-2xl border border-slate-900/10 bg-white p-4 shadow-card md:p-5">
              <h2 className="text-lg font-bold text-slate-900">Selisih &amp; Penyebab</h2>
              <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-900/10 bg-slate-50 p-3 text-sm">
                  <p className="font-semibold">C − A4 (vs Buku Kas)</p>
                  <p className={`mt-1 text-xl font-extrabold ${h.selisih_buku < 0 ? "text-red-700" : "text-emerald-700"}`}>{rp(h.selisih_buku)}</p>
                  <label htmlFor="op-penyebab-buku" className="field-label mt-2">Penyebab Selisih</label>
                  <textarea id="op-penyebab-buku" className="field min-h-[60px]" value={draft.penyebab_buku ?? ""} onChange={(e) => patch({ penyebab_buku: e.target.value })} />
                </div>
                <div className="rounded-xl border border-slate-900/10 bg-slate-50 p-3 text-sm">
                  <p className="font-semibold">C − B4 (vs System SAP)</p>
                  <p className={`mt-1 text-xl font-extrabold ${h.selisih_sap < 0 ? "text-red-700" : "text-emerald-700"}`}>{rp(h.selisih_sap)}</p>
                  <label htmlFor="op-penyebab-sap" className="field-label mt-2">Penyebab Selisih</label>
                  <textarea id="op-penyebab-sap" className="field min-h-[60px]" value={draft.penyebab_sap ?? ""} onChange={(e) => patch({ penyebab_sap: e.target.value })} />
                </div>
              </div>
              <div className="mt-4 max-w-xs">
                <label htmlFor="op-tempat" className="field-label">Tempat penandatanganan</label>
                <input id="op-tempat" className="field" placeholder="Pangkalan Bun" value={draft.tempat ?? ""} onChange={(e) => patch({ tempat: e.target.value })} />
              </div>
            </section>
          </>
        )}

        {/* TANDA TANGAN */}
        <section className="rounded-2xl border border-slate-900/10 bg-white p-4 shadow-card md:p-5">
          <h2 className="text-lg font-bold text-slate-900">Tanda Tangan</h2>
          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {urutTtd.map((slot, dispIdx) => {
              const idx = TTD_SLOTS.indexOf(slot as (typeof TTD_SLOTS)[number]);
              const t = draft.ttd[idx] ?? { slot, nama: "", jabatan: "" };
              return (
                <div key={slot} className="rounded-xl border border-slate-900/10 p-3">
                  <p className="text-sm font-bold text-slate-800">{ttdLabels[dispIdx]}</p>
                  <label className="field-label mt-2" htmlFor={`op-nama-${slot}`}>Nama</label>
                  <input id={`op-nama-${slot}`} className="field px-2 py-1.5 text-sm" value={t.nama} onChange={(e) => {
                    const next = draft.ttd.map((x, i) => (i === idx ? { ...x, nama: e.target.value } : x));
                    patch({ ttd: next });
                  }} />
                  <label className="field-label mt-2" htmlFor={`op-jab-${slot}`}>Jabatan</label>
                  <input id={`op-jab-${slot}`} className="field px-2 py-1.5 text-sm" value={t.jabatan} onChange={(e) => {
                    const next = draft.ttd.map((x, i) => (i === idx ? { ...x, jabatan: e.target.value } : x));
                    patch({ ttd: next });
                  }} />
                </div>
              );
            })}
          </div>
        </section>

        <div className="flex justify-end gap-2 pb-6">
          <button type="button" className="btn-secondary" onClick={() => setDraft(null)}>Kembali ke Daftar</button>
          <button type="button" className="btn-primary" disabled={busy} onClick={() => void save()}>{busy ? "Menyimpan…" : "Simpan"}</button>
        </div>

        <ConfirmDialog
          open={confirm !== null}
          title="Hapus sesi cash opname"
          message={`Hapus sesi opname tanggal ${confirm?.tanggal} (${confirm?.jenis === "BA" ? "Laporan Cash Opname" : "Berita Acara Bulanan"})?`}
          confirmLabel="Ya, Hapus"
          tone="danger"
          busy={busy}
          onConfirm={() => void runDelete()}
          onCancel={() => setConfirm(null)}
        />
      </div>
    );
  }

  // ============================ DAFTAR ============================
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">Cash Opname</h1>
          <p className="mt-1 text-sm text-slate-600">Sesi opname petty cash: hitung fisik, saldo buku otomatis, selisih vs buku &amp; SAP — lengkap dengan berita acara siap cetak.</p>
        </div>
        <button type="button" className="btn-primary inline-flex items-center gap-2" onClick={() => setCreateOpen(true)}>
          <AppIcon name="plus" /> Buat Sesi Opname
        </button>
      </div>

      {list.length === 0 ? (
        <EmptyState
          icon="calculator"
          title="Belum ada sesi cash opname"
          desc='Klik "Buat Sesi Opname" untuk memulai — pilih Laporan Cash Opname (BA) atau Berita Acara Bulanan.'
        />
      ) : (
        <section className="rounded-2xl border border-slate-900/10 bg-white p-4 shadow-card md:p-5">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-900/10 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Tanggal</th>
                  <th className="py-2 pr-3 font-semibold">Jenis</th>
                  <th className="py-2 pr-3 font-semibold">Total Fisik</th>
                  <th className="py-2 pr-3 font-semibold">Saldo Buku</th>
                  <th className="py-2 pr-3 font-semibold">Selisih vs Buku</th>
                  <th className="py-2 pr-3 font-semibold">Selisih vs SAP</th>
                  <th className="py-2 font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {list.map((o) => (
                  <tr key={o.id} className="border-b border-slate-900/[0.06]">
                    <td className="py-2 pr-3 whitespace-nowrap">{o.tanggal}</td>
                    <td className="py-2 pr-3">
                      <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${JENIS_BADGE[o.jenis]}`}>
                        {o.jenis === "BA" ? "Laporan (BA)" : "Bulanan"}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-medium">{rp(o.hitung.fisik)}</td>
                    <td className="py-2 pr-3">{rp(o.hitung.saldo_buku)}</td>
                    <td className={`py-2 pr-3 font-semibold ${o.hitung.selisih_buku < 0 ? "text-red-700" : o.hitung.selisih_buku > 0 ? "text-emerald-700" : "text-slate-700"}`}>{rp(o.hitung.selisih_buku)}</td>
                    <td className={`py-2 pr-3 font-semibold ${o.hitung.selisih_sap < 0 ? "text-red-700" : o.hitung.selisih_sap > 0 ? "text-emerald-700" : "text-slate-700"}`}>{rp(o.hitung.selisih_sap)}</td>
                    <td className="py-2">
                      <div className="flex flex-wrap gap-1">
                        <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => setDraft(o)}>Isi / Ubah</button>
                        <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => navigate(`/cash-opname/${o.id}/cetak`)}>Cetak</button>
                        <button type="button" className="btn-danger px-2 py-1 text-xs" onClick={() => setConfirm(o)}>Hapus</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-slate-500">Saldo buku &amp; mutasi dihitung live dari Buku Petty Cash — terakhir diperbarui {fmtDateTime(list[0]?.updated_at)}.</p>
        </section>
      )}

      {/* Modal buat sesi */}
      {createOpen && (
        <div className="fixed inset-0 z-[150] overflow-y-auto" role="dialog" aria-modal="true" aria-label="Buat sesi cash opname">
          <div className="fixed inset-0 bg-slate-900/45" onClick={() => setCreateOpen(false)} />
          <form onSubmit={openCreate} className="relative mx-auto my-8 w-[min(92vw,560px)] rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">Buat Sesi Opname</h3>
            <div className="mt-4 space-y-3">
              <div>
                <label htmlFor="op-jenis" className="field-label">Format</label>
                <select id="op-jenis" className="field" value={createForm.jenis} onChange={(e) => setCreateForm({ ...createForm, jenis: e.target.value as "BA" | "BULANAN" })}>
                  <option value="BULANAN">Berita Acara Cash Opname Petty Cash Bulanan</option>
                  <option value="BA">Laporan Cash Opname (BA, periode tanggal)</option>
                </select>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="op-c-tanggal" className="field-label">Tanggal opname</label>
                  <input id="op-c-tanggal" className="field" type="date" required value={createForm.tanggal} onChange={(e) => setCreateForm({ ...createForm, tanggal: e.target.value })} />
                </div>
                <div>
                  <label htmlFor="op-c-periode" className="field-label">Awal periode buku (opsional)</label>
                  <input id="op-c-periode" className="field" type="date" value={createForm.periode_awal} onChange={(e) => setCreateForm({ ...createForm, periode_awal: e.target.value })} />
                </div>
              </div>
              <div>
                <label htmlFor="op-c-plafond" className="field-label">Plafond kas (Rp)</label>
                <input id="op-c-plafond" className="field" type="number" min={0} step={1} value={createForm.plafond} onChange={(e) => setCreateForm({ ...createForm, plafond: e.target.value })} />
              </div>
              <p className="text-xs text-slate-500">Saldo buku kas akan dihitung otomatis dari Buku Petty Cash sesuai periode.</p>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setCreateOpen(false)}>Batal</button>
              <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Membuat…" : "Buat &amp; Isi"}</button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={confirm !== null}
        title="Hapus sesi cash opname"
        message={`Hapus sesi opname tanggal ${confirm?.tanggal}?`}
        confirmLabel="Ya, Hapus"
        tone="danger"
        busy={busy}
        onConfirm={() => void runDelete()}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
