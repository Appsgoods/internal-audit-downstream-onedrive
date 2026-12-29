import { useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { notify } from "../lib/toast";
import AppIcon, { Spinner } from "../components/icons";
import ConfirmDialog from "../components/ConfirmDialog";
import EmptyState from "../components/EmptyState";
import type { User } from "../types";

// Kontrol stok ATK (Admin/Auditor menulis, PIC melihat).
// Saldo/status/saran beli diturunkan server dari stok_awal + transaksi
// aktif — sama dengan formula Excel STOCK_ATK_Control.xlsx.

type AtkStatus = "AMAN" | "MENIPIS" | "HABIS";

type AtkItem = {
  id: string;
  no_barang: number;
  merk: string;
  nama_barang: string;
  uom: string;
  stok_awal: number;
  total_masuk: number;
  total_keluar: number;
  saldo: number;
  stok_minimum: number;
  status: AtkStatus;
  saran_beli: number;
  catatan: string | null;
};

type AtkSummary = { total_jenis: number; habis: number; menipis: number; aman: number };

type AtkTransaction = {
  id: string;
  item_id: string;
  no_barang: number;
  merk: string;
  nama_barang: string;
  uom: string;
  tanggal: string;
  jenis: string;
  qty: number;
  peminta_penerima: string | null;
  keterangan: string | null;
  created_at: string;
};

const STATUS_PILL: Record<AtkStatus, string> = {
  AMAN: "border-emerald-200 bg-emerald-50 text-emerald-800",
  MENIPIS: "border-amber-200 bg-amber-50 text-amber-800",
  HABIS: "border-red-200 bg-red-50 text-red-800",
};

function StatusBadge({ status }: { status: AtkStatus }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${STATUS_PILL[status]}`}>
      {status}
    </span>
  );
}

type ItemForm = {
  merk: string;
  nama_barang: string;
  uom: string;
  stok_awal: string;
  stok_minimum: string;
  catatan: string;
};

type TrxForm = {
  item_id: string;
  tanggal: string;
  jenis: string;
  qty: string;
  peminta_penerima: string;
  keterangan: string;
};

const EMPTY_ITEM_FORM: ItemForm = { merk: "", nama_barang: "", uom: "", stok_awal: "0", stok_minimum: "0", catatan: "" };

export default function StockAtk({ user }: { user: User }) {
  const canWrite = user.role === "Admin" || user.role === "Auditor";
  const [summary, setSummary] = useState<AtkSummary | null>(null);
  const [items, setItems] = useState<AtkItem[]>([]);
  const [transactions, setTransactions] = useState<AtkTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [modal, setModal] = useState<null | "item" | "transaction">(null);
  const [editingItem, setEditingItem] = useState<AtkItem | null>(null);
  const [itemForm, setItemForm] = useState<ItemForm>(EMPTY_ITEM_FORM);
  const [trxForm, setTrxForm] = useState<TrxForm>({
    item_id: "", tanggal: new Date().toISOString().slice(0, 10), jenis: "KELUAR", qty: "1", peminta_penerima: "", keterangan: "",
  });
  const [confirm, setConfirm] = useState<{ kind: "item" | "transaction"; id: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set("search", search.trim());
      if (statusFilter) params.set("status", statusFilter);
      const qs = params.toString();
      const [sumRes, itemRes, trxRes] = await Promise.all([
        api<{ data: AtkSummary }>("/api/stock-atk/summary"),
        api<{ data: AtkItem[] }>(`/api/stock-atk/items${qs ? `?${qs}` : ""}`),
        api<{ data: AtkTransaction[] }>("/api/stock-atk/transactions?limit=20"),
      ]);
      setSummary(sumRes.data);
      setItems(itemRes.data || []);
      setTransactions(trxRes.data || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat data Stock ATK");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadAll(); }, []);

  const perluDibeli = items.filter((i) => i.status !== "AMAN").sort((a, b) => a.saldo - b.saldo);

  function openAddItem() {
    setEditingItem(null);
    setItemForm(EMPTY_ITEM_FORM);
    setModal("item");
  }

  function openEditItem(item: AtkItem) {
    setEditingItem(item);
    setItemForm({
      merk: item.merk, nama_barang: item.nama_barang, uom: item.uom,
      stok_awal: String(item.stok_awal), stok_minimum: String(item.stok_minimum), catatan: item.catatan || "",
    });
    setModal("item");
  }

  function openAddTransaction(presetItemId = "") {
    setTrxForm({
      item_id: presetItemId, tanggal: new Date().toISOString().slice(0, 10),
      jenis: "KELUAR", qty: "1", peminta_penerima: "", keterangan: "",
    });
    setModal("transaction");
  }

  async function submitItem(e: FormEvent) {
    e.preventDefault();
    const stokAwal = Number(itemForm.stok_awal);
    const stokMinimum = Number(itemForm.stok_minimum);
    if (!itemForm.merk.trim() || !itemForm.nama_barang.trim() || !itemForm.uom.trim()
      || !Number.isInteger(stokAwal) || stokAwal < 0 || !Number.isInteger(stokMinimum) || stokMinimum < 0) {
      notify.error("Merk, nama barang, UoM wajib diisi; stok awal dan stok minimum harus bilangan bulat >= 0.");
      return;
    }
    setBusy(true);
    try {
      const payload = {
        merk: itemForm.merk.trim(), nama_barang: itemForm.nama_barang.trim(), uom: itemForm.uom.trim(),
        stok_awal: stokAwal, stok_minimum: stokMinimum, catatan: itemForm.catatan.trim() || null,
      };
      if (editingItem) {
        await api(`/api/stock-atk/items/${editingItem.id}`, { method: "PATCH", body: JSON.stringify(payload) });
        notify.success("Barang diperbarui");
      } else {
        await api("/api/stock-atk/items", { method: "POST", body: JSON.stringify(payload) });
        notify.success("Barang ditambahkan");
      }
      setModal(null);
      await loadAll();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Gagal menyimpan barang");
    } finally {
      setBusy(false);
    }
  }

  async function submitTransaction(e: FormEvent) {
    e.preventDefault();
    const qty = Number(trxForm.qty);
    if (!trxForm.item_id || !trxForm.tanggal || !Number.isInteger(qty) || qty <= 0) {
      notify.error("Pilih barang, tanggal, dan qty lebih dari 0.");
      return;
    }
    setBusy(true);
    try {
      await api("/api/stock-atk/transactions", {
        method: "POST",
        body: JSON.stringify({
          item_id: trxForm.item_id, tanggal: trxForm.tanggal, jenis: trxForm.jenis, qty,
          peminta_penerima: trxForm.peminta_penerima.trim() || null,
          keterangan: trxForm.keterangan.trim() || null,
        }),
      });
      notify.success("Transaksi dicatat");
      setModal(null);
      await loadAll();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Gagal mencatat transaksi");
    } finally {
      setBusy(false);
    }
  }

  async function runConfirm() {
    if (!confirm) return;
    setBusy(true);
    try {
      if (confirm.kind === "item") {
        await api(`/api/stock-atk/items/${confirm.id}`, { method: "DELETE" });
        notify.success("Barang dinonaktifkan");
      } else {
        await api(`/api/stock-atk/transactions/${confirm.id}`, { method: "DELETE" });
        notify.success("Transaksi dihapus");
      }
      setConfirm(null);
      await loadAll();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Gagal menjalankan aksi");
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

  const cards = [
    { label: "Total Jenis", value: summary?.total_jenis ?? 0, icon: "package" as const, cls: "border-slate-900/10 bg-slate-50 text-slate-700" },
    { label: "Habis", value: summary?.habis ?? 0, icon: "alert" as const, cls: "border-red-200 bg-red-50 text-red-700" },
    { label: "Menipis", value: summary?.menipis ?? 0, icon: "clock" as const, cls: "border-amber-200 bg-amber-50 text-amber-800" },
    { label: "Aman", value: summary?.aman ?? 0, icon: "check" as const, cls: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">Stock ATK</h1>
          <p className="mt-1 text-sm text-slate-600">Kontrol stok alat tulis kantor: master barang, transaksi masuk/keluar, dan saran beli.</p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary inline-flex items-center gap-2" onClick={openAddItem}>
              <AppIcon name="plus" /> Tambah Barang
            </button>
            <button type="button" className="btn-secondary inline-flex items-center gap-2" onClick={() => openAddTransaction()}>
              <AppIcon name="upload" /> Catat Transaksi
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="rounded-2xl border border-slate-900/10 bg-white p-4 shadow-card">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-600">{c.label}</span>
              <span className={`inline-flex rounded-lg border p-1.5 ${c.cls}`}><AppIcon name={c.icon} /></span>
            </div>
            <div className="mt-2 text-3xl font-extrabold text-slate-900">{c.value}</div>
          </div>
        ))}
      </div>

      <section className="rounded-2xl border border-slate-900/10 bg-white p-4 shadow-card md:p-5">
        <h2 className="text-lg font-bold text-slate-900">Perlu Dibeli</h2>
        {perluDibeli.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">Tidak ada barang yang habis atau menipis.</p>
        ) : (
          <div className="mt-3 overflow-x-auto lazy-render">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-900/10 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Barang</th>
                  <th className="py-2 pr-3 font-semibold">Saldo</th>
                  <th className="py-2 pr-3 font-semibold">Stok Minimum</th>
                  <th className="py-2 pr-3 font-semibold">UoM</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 font-semibold">Saran Beli</th>
                </tr>
              </thead>
              <tbody>
                {perluDibeli.map((i) => (
                  <tr key={i.id} className="border-b border-slate-900/[0.06]">
                    <td className="py-2 pr-3"><span className="font-medium text-slate-900">{i.merk}</span> — {i.nama_barang}</td>
                    <td className="py-2 pr-3">{i.saldo}</td>
                    <td className="py-2 pr-3">{i.stok_minimum}</td>
                    <td className="py-2 pr-3">{i.uom}</td>
                    <td className="py-2 pr-3"><StatusBadge status={i.status} /></td>
                    <td className="py-2 font-semibold">{i.saran_beli}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-900/10 bg-white p-4 shadow-card md:p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">Stok Barang</h2>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label htmlFor="atk-search" className="field-label">Cari barang</label>
              <input
                id="atk-search" className="field" value={search} placeholder="Merk / nama barang"
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void loadAll(); }}
              />
            </div>
            <div>
              <label htmlFor="atk-status" className="field-label">Status</label>
              <select id="atk-status" className="field" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">Semua</option>
                <option value="AMAN">AMAN</option>
                <option value="MENIPIS">MENIPIS</option>
                <option value="HABIS">HABIS</option>
              </select>
            </div>
            <button type="button" className="btn-secondary" onClick={() => void loadAll()}>Terapkan</button>
          </div>
        </div>

        {items.length === 0 ? (
          <div className="mt-4"><EmptyState icon="package" title="Tidak ada barang" desc="Tidak ada barang yang cocok dengan filter. Tambahkan barang baru atau ubah filter pencarian." /></div>
        ) : (
          <div className="mt-3 overflow-x-auto lazy-render">
            <table className="w-full min-w-[920px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-900/10 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">No</th>
                  <th className="py-2 pr-3 font-semibold">Merk</th>
                  <th className="py-2 pr-3 font-semibold">Nama Barang</th>
                  <th className="py-2 pr-3 font-semibold">UoM</th>
                  <th className="py-2 pr-3 font-semibold">Stok Awal</th>
                  <th className="py-2 pr-3 font-semibold">Masuk</th>
                  <th className="py-2 pr-3 font-semibold">Keluar</th>
                  <th className="py-2 pr-3 font-semibold">Saldo</th>
                  <th className="py-2 pr-3 font-semibold">Min</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 font-semibold">Saran</th>
                  {canWrite && <th className="py-2 font-semibold">Aksi</th>}
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id} className="border-b border-slate-900/[0.06] align-top">
                    <td className="py-2 pr-3">{i.no_barang}</td>
                    <td className="py-2 pr-3">{i.merk}</td>
                    <td className="py-2 pr-3">
                      <span className="font-medium text-slate-900">{i.nama_barang}</span>
                      {i.catatan && <span className="block text-xs text-slate-500">{i.catatan}</span>}
                    </td>
                    <td className="py-2 pr-3">{i.uom}</td>
                    <td className="py-2 pr-3">{i.stok_awal}</td>
                    <td className="py-2 pr-3">{i.total_masuk}</td>
                    <td className="py-2 pr-3">{i.total_keluar}</td>
                    <td className="py-2 pr-3 font-semibold">{i.saldo}</td>
                    <td className="py-2 pr-3">{i.stok_minimum}</td>
                    <td className="py-2 pr-3"><StatusBadge status={i.status} /></td>
                    <td className="py-2 pr-3">{i.saran_beli}</td>
                    {canWrite && (
                      <td className="py-2">
                        <div className="flex gap-1">
                          <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => openEditItem(i)}>Ubah</button>
                          <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => openAddTransaction(i.id)}>Catat</button>
                          <button
                            type="button" className="btn-danger px-2 py-1 text-xs"
                            onClick={() => setConfirm({ kind: "item", id: i.id, label: `${i.merk} — ${i.nama_barang}` })}
                          >Nonaktifkan</button>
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

      <section className="rounded-2xl border border-slate-900/10 bg-white p-4 shadow-card md:p-5">
        <h2 className="text-lg font-bold text-slate-900">Transaksi Terakhir</h2>
        {transactions.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">Belum ada transaksi.</p>
        ) : (
          <div className="mt-3 overflow-x-auto lazy-render">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-900/10 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Tanggal</th>
                  <th className="py-2 pr-3 font-semibold">Barang</th>
                  <th className="py-2 pr-3 font-semibold">Jenis</th>
                  <th className="py-2 pr-3 font-semibold">Qty</th>
                  <th className="py-2 pr-3 font-semibold">Peminta/Penerima</th>
                  <th className="py-2 pr-3 font-semibold">Keterangan</th>
                  {canWrite && <th className="py-2 font-semibold">Aksi</th>}
                </tr>
              </thead>
              <tbody>
                {transactions.map((t) => (
                  <tr key={t.id} className="border-b border-slate-900/[0.06]">
                    <td className="py-2 pr-3 whitespace-nowrap">{t.tanggal}</td>
                    <td className="py-2 pr-3">{t.merk} — {t.nama_barang}</td>
                    <td className="py-2 pr-3">
                      <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${t.jenis === "MASUK" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>{t.jenis}</span>
                    </td>
                    <td className="py-2 pr-3">{t.qty} {t.uom}</td>
                    <td className="py-2 pr-3">{t.peminta_penerima || "—"}</td>
                    <td className="py-2 pr-3">{t.keterangan || "—"}</td>
                    {canWrite && (
                      <td className="py-2">
                        <button
                          type="button" className="btn-danger px-2 py-1 text-xs"
                          onClick={() => setConfirm({ kind: "transaction", id: t.id, label: `${t.tanggal} — ${t.nama_barang} (${t.jenis} ${t.qty})` })}
                        >Hapus</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {modal === "item" && (
        <div className="fixed inset-0 z-[150] overflow-y-auto" role="dialog" aria-modal="true" aria-label={editingItem ? "Ubah barang" : "Tambah barang"}>
          <div className="fixed inset-0 bg-slate-900/45" onClick={() => setModal(null)} />
          <form onSubmit={submitItem} className="relative mx-auto my-8 w-[min(92vw,560px)] rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">{editingItem ? "Ubah Barang" : "Tambah Barang"}</h3>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="atk-merk" className="field-label">Merk</label>
                <input id="atk-merk" className="field" required value={itemForm.merk} onChange={(e) => setItemForm({ ...itemForm, merk: e.target.value })} />
              </div>
              <div>
                <label htmlFor="atk-nama" className="field-label">Nama Barang</label>
                <input id="atk-nama" className="field" required value={itemForm.nama_barang} onChange={(e) => setItemForm({ ...itemForm, nama_barang: e.target.value })} />
              </div>
              <div>
                <label htmlFor="atk-uom" className="field-label">UoM</label>
                <input id="atk-uom" className="field" required placeholder="Pcs / Box / Lbr" value={itemForm.uom} onChange={(e) => setItemForm({ ...itemForm, uom: e.target.value })} />
              </div>
              <div>
                <label htmlFor="atk-awal" className="field-label">Stok Awal</label>
                <input id="atk-awal" className="field" type="number" min="0" step="1" required value={itemForm.stok_awal} onChange={(e) => setItemForm({ ...itemForm, stok_awal: e.target.value })} />
              </div>
              <div>
                <label htmlFor="atk-min" className="field-label">Stok Minimum</label>
                <input id="atk-min" className="field" type="number" min="0" step="1" required value={itemForm.stok_minimum} onChange={(e) => setItemForm({ ...itemForm, stok_minimum: e.target.value })} />
              </div>
              <div>
                <label htmlFor="atk-catatan" className="field-label">Catatan</label>
                <input id="atk-catatan" className="field" value={itemForm.catatan} onChange={(e) => setItemForm({ ...itemForm, catatan: e.target.value })} />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setModal(null)}>Batal</button>
              <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Menyimpan…" : "Simpan"}</button>
            </div>
          </form>
        </div>
      )}

      {modal === "transaction" && (
        <div className="fixed inset-0 z-[150] overflow-y-auto" role="dialog" aria-modal="true" aria-label="Catat transaksi">
          <div className="fixed inset-0 bg-slate-900/45" onClick={() => setModal(null)} />
          <form onSubmit={submitTransaction} className="relative mx-auto my-8 w-[min(92vw,560px)] rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">Catat Transaksi</h3>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="trx-item" className="field-label">Barang</label>
                <select id="trx-item" className="field" required value={trxForm.item_id} onChange={(e) => setTrxForm({ ...trxForm, item_id: e.target.value })}>
                  <option value="">— Pilih barang —</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>No {i.no_barang} — {i.merk} | {i.nama_barang} (saldo {i.saldo} {i.uom})</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="trx-tanggal" className="field-label">Tanggal</label>
                <input id="trx-tanggal" className="field" type="date" required value={trxForm.tanggal} onChange={(e) => setTrxForm({ ...trxForm, tanggal: e.target.value })} />
              </div>
              <div>
                <label htmlFor="trx-jenis" className="field-label">Jenis</label>
                <select id="trx-jenis" className="field" value={trxForm.jenis} onChange={(e) => setTrxForm({ ...trxForm, jenis: e.target.value })}>
                  <option value="MASUK">MASUK</option>
                  <option value="KELUAR">KELUAR</option>
                </select>
              </div>
              <div>
                <label htmlFor="trx-qty" className="field-label">Qty</label>
                <input id="trx-qty" className="field" type="number" min="1" step="1" required value={trxForm.qty} onChange={(e) => setTrxForm({ ...trxForm, qty: e.target.value })} />
              </div>
              <div>
                <label htmlFor="trx-peminta" className="field-label">Peminta/Penerima</label>
                <input id="trx-peminta" className="field" value={trxForm.peminta_penerima} onChange={(e) => setTrxForm({ ...trxForm, peminta_penerima: e.target.value })} />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="trx-keterangan" className="field-label">Keterangan</label>
                <input id="trx-keterangan" className="field" value={trxForm.keterangan} onChange={(e) => setTrxForm({ ...trxForm, keterangan: e.target.value })} />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setModal(null)}>Batal</button>
              <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Menyimpan…" : "Simpan"}</button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.kind === "item" ? "Nonaktifkan barang" : "Hapus transaksi"}
        message={confirm?.kind === "item"
          ? `Nonaktifkan "${confirm?.label}"? Barang tidak tampil lagi di daftar stok; riwayat transaksinya tetap tersimpan.`
          : `Hapus transaksi "${confirm?.label}"? Saldo akan dihitung ulang tanpa transaksi ini.`}
        confirmLabel={confirm?.kind === "item" ? "Ya, Nonaktifkan" : "Ya, Hapus"}
        tone="danger"
        busy={busy}
        onConfirm={() => void runConfirm()}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
