import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { notify } from "../lib/toast";
import AppIcon, { Spinner } from "../components/icons";
import ConfirmDialog from "../components/ConfirmDialog";
import EmptyState from "../components/EmptyState";
import { fmtRupiah } from "../lib/format";
import type { User } from "../types";

// Buku Petty Cash: pencatatan keluar/masuk uang (Admin/Auditor menulis).
// Saldo diturunkan server — ringkasan bulan, plafond, dan saldo berjalan
// per transaksi ditampilkan mengikuti logika buku kas.

type PettyTransaction = {
  id: string;
  tanggal: string;
  jenis: "MASUK" | "KELUAR";
  nominal: number;
  keterangan: string | null;
  created_at: string;
  updated_at: string;
};

type PettySummary = {
  bulan: string;
  plafond: number;
  saldo_awal_bulan: number;
  total_masuk: number;
  total_keluar: number;
  saldo_akhir_bulan: number;
  saldo: number;
  jumlah_transaksi: number;
};

type TxnForm = {
  tanggal: string;
  jenis: "MASUK" | "KELUAR";
  nominal: string;
  keterangan: string;
};

const EMPTY_FORM: TxnForm = {
  tanggal: new Date().toISOString().slice(0, 10),
  jenis: "KELUAR",
  nominal: "",
  keterangan: "",
};

function bulanIni(): string {
  return new Date().toISOString().slice(0, 7);
}

function formatBulan(bulan: string): string {
  const [y, m] = bulan.split("-").map(Number);
  if (!y || !m) return bulan;
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
}

export default function PettyCash({ user }: { user: User }) {
  const canWrite = user.role === "Admin" || user.role === "Auditor";
  const [summary, setSummary] = useState<PettySummary | null>(null);
  const [transactions, setTransactions] = useState<PettyTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bulan, setBulan] = useState(bulanIni());
  const [jenisFilter, setJenisFilter] = useState("");
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState<PettyTransaction | null>(null);
  const [form, setForm] = useState<TxnForm>(EMPTY_FORM);
  const [confirm, setConfirm] = useState<PettyTransaction | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadAll(targetBulan = bulan) {
    setLoading(true);
    setError(null);
    try {
      const [sumRes, trxRes] = await Promise.all([
        api<PettySummary>(`/api/petty-cash/summary?bulan=${targetBulan}`),
        api<{ transactions: PettyTransaction[] }>(`/api/petty-cash/transactions?bulan=${targetBulan}`),
      ]);
      setSummary(sumRes);
      setTransactions(trxRes.transactions || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat buku petty cash");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadAll(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function changeBulan(value: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return;
    setBulan(value);
    void loadAll(value);
  }

  // Saldo berjalan per transaksi: urut kronologis naik, kumulatif.
  const denganSaldo = useMemo(() => {
    const asc = [...transactions].sort((a, b) =>
      a.tanggal === b.tanggal ? a.created_at.localeCompare(b.created_at) : a.tanggal.localeCompare(b.tanggal));
    let running = summary ? summary.saldo - (summary.total_masuk - summary.total_keluar) : 0; // saldo sebelum transaksi bulan ini
    const withBal = asc.map((t) => {
      running += t.jenis === "MASUK" ? t.nominal : -t.nominal;
      return { ...t, saldo_berjalan: running };
    });
    return withBal.reverse();
  }, [transactions, summary]);

  const terlihat = denganSaldo.filter((t) => !jenisFilter || t.jenis === jenisFilter);

  function openAdd() {
    setEditing(null);
    setForm({ ...EMPTY_FORM, tanggal: new Date().toISOString().slice(0, 10) });
    setModal(true);
  }

  function openEdit(t: PettyTransaction) {
    setEditing(t);
    setForm({ tanggal: t.tanggal, jenis: t.jenis, nominal: String(t.nominal), keterangan: t.keterangan || "" });
    setModal(true);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const nominal = Number(form.nominal);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.tanggal)) {
      notify.error("Tanggal tidak valid.");
      return;
    }
    if (!Number.isInteger(nominal) || nominal <= 0) {
      notify.error("Nominal harus bilangan bulat rupiah lebih dari 0.");
      return;
    }
    setBusy(true);
    try {
      const payload = {
        tanggal: form.tanggal,
        jenis: form.jenis,
        nominal,
        keterangan: form.keterangan.trim() || null,
      };
      if (editing) {
        await api(`/api/petty-cash/transactions/${editing.id}`, { method: "PUT", body: JSON.stringify(payload) });
        notify.success("Transaksi diperbarui");
      } else {
        await api("/api/petty-cash/transactions", { method: "POST", body: JSON.stringify(payload) });
        notify.success("Transaksi dicatat");
      }
      setModal(false);
      await loadAll();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Gagal menyimpan transaksi");
    } finally {
      setBusy(false);
    }
  }

  async function runDelete() {
    if (!confirm) return;
    setBusy(true);
    try {
      await api(`/api/petty-cash/transactions/${confirm.id}`, { method: "DELETE" });
      notify.success("Transaksi dihapus");
      setConfirm(null);
      await loadAll();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Gagal menghapus transaksi");
    } finally {
      setBusy(false);
    }
  }

  if (loading && !summary) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Spinner className="h-8 w-8 text-teal-600" />
      </div>
    );
  }

  if (error && !summary) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-red-200 bg-red-50 p-5 text-center">
        <p className="font-semibold text-red-800">{error}</p>
        <button type="button" className="btn-primary mt-4" onClick={() => void loadAll()}>Coba Lagi</button>
      </div>
    );
  }

  const plafond = summary?.plafond ?? 2_000_000;
  const saldoAkhir = summary?.saldo_akhir_bulan ?? 0;
  const persenPlafond = plafond > 0 ? Math.min(100, Math.max(0, (saldoAkhir / plafond) * 100)) : 0;
  const negatif = saldoAkhir < 0;

  const cards = [
    { label: "Saldo Awal Bulan", value: fmtRupiah(summary?.saldo_awal_bulan ?? 0), icon: "clock" as const, cls: "border-slate-900/10 bg-slate-50 text-slate-700" },
    { label: "Total Masuk", value: fmtRupiah(summary?.total_masuk ?? 0), icon: "plus" as const, cls: "border-emerald-200 bg-emerald-50 text-emerald-700" },
    { label: "Total Keluar", value: fmtRupiah(summary?.total_keluar ?? 0), icon: "upload" as const, cls: "border-red-200 bg-red-50 text-red-700" },
    { label: "Saldo Akhir Bulan", value: fmtRupiah(saldoAkhir), icon: "wallet" as const, cls: negatif ? "border-red-200 bg-red-50 text-red-700" : "border-teal-200 bg-teal-50 text-teal-700" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">Buku Petty Cash</h1>
          <p className="mt-1 text-sm text-slate-600">Pencatatan keluar/masuk uang dengan saldo berjalan — dasar cash opname.</p>
        </div>
        {canWrite && (
          <button type="button" className="btn-primary inline-flex items-center gap-2" onClick={openAdd}>
            <AppIcon name="plus" /> Catat Transaksi
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="pc-bulan" className="field-label">Periode bulan</label>
          <input id="pc-bulan" className="field" type="month" value={bulan} onChange={(e) => changeBulan(e.target.value)} />
        </div>
        <div>
          <label htmlFor="pc-jenis" className="field-label">Jenis</label>
          <select id="pc-jenis" className="field" value={jenisFilter} onChange={(e) => setJenisFilter(e.target.value)}>
            <option value="">Semua</option>
            <option value="MASUK">MASUK</option>
            <option value="KELUAR">KELUAR</option>
          </select>
        </div>
        <button type="button" className="btn-secondary" onClick={() => void loadAll()}>Muat Ulang</button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="rounded-2xl border border-slate-900/10 bg-white p-4 shadow-card">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-600">{c.label}</span>
              <span className={`inline-flex rounded-lg border p-1.5 ${c.cls}`}><AppIcon name={c.icon} /></span>
            </div>
            <div className="mt-2 text-2xl font-extrabold text-slate-900">{c.value}</div>
          </div>
        ))}
      </div>

      <section className="rounded-2xl border border-slate-900/10 bg-white p-4 shadow-card md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-slate-900">Kartu Kas — {formatBulan(bulan)}</h2>
          <span className="text-sm text-slate-600">
            Plafond {fmtRupiah(plafond)} · Saldo total seluruh waktu <strong className={summary && summary.saldo < 0 ? "text-red-700" : "text-slate-900"}>{fmtRupiah(summary?.saldo ?? 0)}</strong>
          </span>
        </div>
        <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`Pemakaian plafond ${Math.round(persenPlafond)} persen`}>
          <div
            className={`h-full rounded-full transition-all ${negatif ? "bg-red-500" : persenPlafond > 80 ? "bg-amber-500" : "bg-teal-600"}`}
            style={{ width: `${persenPlafond}%` }}
          />
        </div>
        <p className="mt-2 text-xs text-slate-500">
          Saldo akhir bulan {fmtRupiah(saldoAkhir)} = {Math.round(persenPlafond)}% dari plafond
          {negatif && <span className="ml-1 font-semibold text-red-700">— saldo sudah di bawah nol, periksa catatan!</span>}
        </p>
        <p className="mt-1 text-xs text-slate-500">
          {summary?.jumlah_transaksi ?? 0} transaksi pada bulan ini · saldo awal sebelum periode {fmtRupiah(summary?.saldo_awal_bulan ?? 0)}
        </p>
      </section>

      <section className="rounded-2xl border border-slate-900/10 bg-white p-4 shadow-card md:p-5">
        <h2 className="text-lg font-bold text-slate-900">Transaksi</h2>
        {terlihat.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              icon="wallet"
              title="Belum ada transaksi"
              desc={jenisFilter ? "Tidak ada transaksi yang cocok dengan filter jenis." : `Belum ada pencatatan pada ${formatBulan(bulan)}. Klik "Catat Transaksi" untuk mulai mencatat.`}
            />
          </div>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-900/10 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Tanggal</th>
                  <th className="py-2 pr-3 font-semibold">Jenis</th>
                  <th className="py-2 pr-3 font-semibold">Nominal</th>
                  <th className="py-2 pr-3 font-semibold">Keterangan</th>
                  <th className="py-2 pr-3 font-semibold">Saldo Berjalan</th>
                  {canWrite && <th className="py-2 font-semibold">Aksi</th>}
                </tr>
              </thead>
              <tbody>
                {terlihat.map((t) => (
                  <tr key={t.id} className="border-b border-slate-900/[0.06]">
                    <td className="py-2 pr-3 whitespace-nowrap">{new Date(`${t.tanggal}T00:00:00`).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" })}</td>
                    <td className="py-2 pr-3">
                      <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${t.jenis === "MASUK" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-700"}`}>
                        {t.jenis}
                      </span>
                    </td>
                    <td className={`py-2 pr-3 font-semibold whitespace-nowrap ${t.jenis === "MASUK" ? "text-emerald-700" : "text-red-700"}`}>
                      {t.jenis === "MASUK" ? "+" : "−"}{fmtRupiah(t.nominal)}
                    </td>
                    <td className="py-2 pr-3 text-slate-700">{t.keterangan || <span className="text-slate-400">—</span>}</td>
                    <td className="py-2 pr-3 font-medium whitespace-nowrap text-slate-900">{fmtRupiah(t.saldo_berjalan)}</td>
                    {canWrite && (
                      <td className="py-2">
                        <div className="flex gap-1">
                          <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => openEdit(t)}>Ubah</button>
                          <button type="button" className="btn-danger px-2 py-1 text-xs" onClick={() => setConfirm(t)}>Hapus</button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {modal && (
        <div className="fixed inset-0 z-[150] overflow-y-auto" role="dialog" aria-modal="true" aria-label={editing ? "Ubah transaksi" : "Catat transaksi"}>
          <div className="fixed inset-0 bg-slate-900/45" onClick={() => setModal(false)} />
          <form onSubmit={submit} className="relative mx-auto my-8 w-[min(92vw,560px)] rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">{editing ? "Ubah Transaksi" : "Catat Transaksi"}</h3>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="pc-tanggal" className="field-label">Tanggal</label>
                <input id="pc-tanggal" className="field" type="date" required value={form.tanggal} onChange={(e) => setForm({ ...form, tanggal: e.target.value })} />
              </div>
              <div>
                <label htmlFor="pc-jenis-input" className="field-label">Jenis</label>
                <select id="pc-jenis-input" className="field" value={form.jenis} onChange={(e) => setForm({ ...form, jenis: e.target.value as TxnForm["jenis"] })}>
                  <option value="KELUAR">KELUAR (pengeluaran)</option>
                  <option value="MASUK">MASUK (pemasukan)</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="pc-nominal" className="field-label">Nominal (Rp)</label>
                <input id="pc-nominal" className="field" type="number" min="1" step="1" inputMode="numeric" required placeholder="150000" value={form.nominal} onChange={(e) => setForm({ ...form, nominal: e.target.value })} />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="pc-keterangan" className="field-label">Keterangan</label>
                <input id="pc-keterangan" className="field" placeholder="Beli peralatan, honor, dll." value={form.keterangan} onChange={(e) => setForm({ ...form, keterangan: e.target.value })} />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setModal(false)}>Batal</button>
              <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Menyimpan…" : "Simpan"}</button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={confirm !== null}
        title="Hapus transaksi"
        message={`Hapus transaksi "${confirm?.jenis === "MASUK" ? "+" : "−"}${confirm ? fmtRupiah(confirm.nominal) : ""} — ${confirm?.keterangan || "tanpa keterangan"}"? Saldo akan dihitung ulang tanpa transaksi ini.`}
        confirmLabel="Ya, Hapus"
        tone="danger"
        busy={busy}
        onConfirm={() => void runDelete()}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
