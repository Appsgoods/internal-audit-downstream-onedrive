import { FormEvent, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, apiDownload } from "../lib/api";
import { notify } from "../lib/toast";
import type { Finding, SavedView, User } from "../types";
import FindingDetail from "../components/FindingDetail";
import StatusPill from "../components/StatusPill";
import AppIcon, { Spinner } from "../components/icons";
import ConfirmDialog from "../components/ConfirmDialog";
import { useDisplaySettings, type FindingsColumnKey } from "../lib/displaySettings";
import { usePicPresence } from "../lib/presence";

type ListResponse = { data: Finding[]; page: number; total_pages: number; };

/** Bar kemajuan verifikasi plan per temuan (data sudah ada dari API daftar). */
function PlanProgress({ total, verified }: { total?: number; verified?: number }) {
  if (!total) return null;
  const pct = Math.round(((verified || 0) / total) * 100);
  return (
    <span className="mt-1.5 flex items-center gap-2" title={`${verified || 0}/${total} action plan terverifikasi`}>
      <span className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-900/10">
        <span className={`block h-full rounded-full ${pct === 100 ? "bg-emerald-500" : "bg-gradient-to-r from-teal-500 to-emerald-500"}`} style={{ width: `${pct}%` }} />
      </span>
      <span className="text-[10px] font-semibold text-slate-500">{verified || 0}/{total} plan</span>
    </span>
  );
}
type PIC = { id: string; nama: string; };
type PT = { id: string; nama: string; };

export default function FindingsList({ user }: { user: User }) {
  const canCreate = user.role === "Admin" || user.role === "Auditor";
  const canDelete = user.role === "Admin";
  const [searchParams, setSearchParams] = useSearchParams();
  const urlStatus = searchParams.get("status") || "";
  // Filter turunan dashboard (prioritas, status action plan, jatuh tempo, snapshot cut-off)
  const urlPrioritas = searchParams.get("prioritas") || "";
  const urlPlanStatus = searchParams.get("plan_status") || "";
  const urlDue = searchParams.get("due") || "";
  const urlCutoff = searchParams.get("cutoff") || "";
  const urlCutoffGroup = searchParams.get("cutoff_group") || "";
  const urlPicId = searchParams.get("pic_id") || "";
  const urlTipeRisiko = searchParams.get("tipe_risiko") || "";
  const urlNamaPt = searchParams.get("nama_pt") || "";
  const urlRiskLevel = searchParams.get("risk_level") || "";
  const urlSort = searchParams.get("sort") || "";
  const urlDir = searchParams.get("dir") || "";

  const [items, setItems] = useState<Finding[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  
  // State untuk Pencarian & Filter (kata kunci awal bisa datang dari pencarian global di topbar)
  const [q, setQ] = useState(() => searchParams.get("q") || "");
  const [appliedQ, setAppliedQ] = useState(() => searchParams.get("q") || "");
  const [status, setStatus] = useState(urlStatus);
  const [prioritas, setPrioritas] = useState(urlPrioritas);
  const [planStatus, setPlanStatus] = useState(urlPlanStatus);
  const [due, setDue] = useState(urlDue);
  const [cutoff, setCutoff] = useState(urlCutoff);
  const [cutoffGroup, setCutoffGroup] = useState(urlCutoffGroup);
  const [picId, setPicId] = useState(urlPicId);
  const [tipeRisiko, setTipeRisiko] = useState(urlTipeRisiko);
  const [namaPt, setNamaPt] = useState(urlNamaPt);
  const [riskLevel, setRiskLevel] = useState(urlRiskLevel);
  const [sort, setSort] = useState(urlSort);
  const [dir, setDir] = useState(urlDir);
  const [filterPics, setFilterPics] = useState<PIC[]>([]);
  const [filterPts, setFilterPts] = useState<PT[]>([]);
  const [showFilters, setShowFilters] = useState(() => Boolean(urlPrioritas || urlPlanStatus || urlDue || urlPicId || urlTipeRisiko || urlNamaPt || urlRiskLevel));

  // Kustomisasi kolom tabel oleh Super Admin (Admin) disimpan di server dan
  // berlaku global untuk Auditor & PIC (lihat DisplaySettingsProvider).
  const isSuperAdmin = user.role === "Admin";
  const [showColPanel, setShowColPanel] = useState(false);
  const { settings: displaySettings, updateFindingsColumns } = useDisplaySettings();
  const { onlineById, loaded: presenceLoaded } = usePicPresence();
  const visibleCols = displaySettings.findings_columns;
  function toggleCol(key: FindingsColumnKey, value: boolean) {
    void updateFindingsColumns({ ...visibleCols, [key]: value })
      .catch((err) => notify.error(err instanceof Error ? err.message : "Gagal menyimpan pengaturan kolom"));
  }
  function resetCols() {
    void updateFindingsColumns({ prioritas: true, nilai: true, diskusi: true })
      .catch((err) => notify.error(err instanceof Error ? err.message : "Gagal menyimpan pengaturan kolom"));
  }

  // Checklist massal khusus Super Admin (Admin): arsipkan/pulihkan terpilih per halaman.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const tableColSpan = (canDelete ? 5 : 4) + (visibleCols.prioritas ? 1 : 0) + (visibleCols.nilai ? 1 : 0);
  const allPageSelected = items.length > 0 && items.every((f) => selectedIds.has(f.id));
  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function toggleSelectAll() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) items.forEach((f) => next.delete(f.id));
      else items.forEach((f) => next.add(f.id));
      return next;
    });
  }
  async function confirmBulkAction() {
    if (bulkBusy || selectedIds.size === 0) return;
    setBulkBusy(true);
    let ok = 0;
    const failed: string[] = [];
    for (const id of selectedIds) {
      try {
        if (showArchived) await api(`/api/findings/${id}/restore`, { method: "PATCH" });
        else await api(`/api/findings/${id}`, { method: "DELETE" });
        ok += 1;
      } catch {
        failed.push(items.find((f) => f.id === id)?.no_laporan || id);
      }
    }
    setBulkBusy(false);
    setBulkConfirmOpen(false);
    if (ok) notify.success(showArchived ? `${ok} temuan berhasil dipulihkan` : `${ok} temuan berhasil diarsipkan (dihapus dari daftar aktif)`);
    if (failed.length) notify.error(`${failed.length} temuan gagal diproses: ${failed.join(", ")}`);
    setSelectedIds(new Set());
    load();
  }
  
  const [showArchived, setShowArchived] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [apExportBusy, setApExportBusy] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const loadSeqRef = useRef(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savedViews, setSavedViews] = useState<SavedView[]>([]);
  const [saveViewName, setSaveViewName] = useState("");
  const [saveViewBusy, setSaveViewBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get("open"));
  const [editData, setEditData] = useState<Finding | null>(null);
  const formSectionRef = useRef<HTMLDivElement>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    tone: "danger" | "warning" | "primary";
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  async function load() {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      if (appliedQ) params.set("q", appliedQ);
      if (status) params.set("status", status);
      if (prioritas) params.set("prioritas", prioritas);
      if (planStatus) params.set("plan_status", planStatus);
      if (due) params.set("due", due);
      if (cutoff) params.set("cutoff", cutoff);
      if (cutoff && cutoffGroup) params.set("cutoff_group", cutoffGroup);
      if (picId) params.set("pic_id", picId);
      if (tipeRisiko) params.set("tipe_risiko", tipeRisiko);
      if (namaPt) params.set("nama_pt", namaPt);
      if (riskLevel) params.set("risk_level", riskLevel);
      if (sort) params.set("sort", sort);
      if (dir) params.set("dir", dir);
      if (showArchived) params.set("archived", "1");
      
      const res = await api<ListResponse>(`/api/findings?${params.toString()}`);
      if (loadSeqRef.current !== seq) return;
      setItems(res.data);
      setTotalPages(Math.max(1, res.total_pages || 1));
      if (res.page > res.total_pages && res.total_pages > 0) setPage(res.total_pages);
    } catch (e) { 
      if (loadSeqRef.current !== seq) return;
      setLoadError(e instanceof Error ? e.message : "Gagal memuat daftar temuan"); 
    } finally { 
      if (loadSeqRef.current === seq) setLoading(false); 
    }
  }

  // Ref ke load terbaru agar handler popstate (terdaftar sekali) tidak memanggil closure basi saat Back/Forward.
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => { load(); }, [page, status, prioritas, planStatus, due, cutoff, cutoffGroup, picId, tipeRisiko, namaPt, riskLevel, sort, dir, appliedQ, showArchived]);

  // Pilihan checklist khusus per halaman: ganti halaman/filter = mulai pilihan dari kosong.
  useEffect(() => { setSelectedIds(new Set()); }, [page, status, prioritas, planStatus, due, cutoff, picId, tipeRisiko, namaPt, riskLevel, appliedQ, showArchived]);
  useEffect(() => {
    const open = searchParams.get("open");
    if (open) setSelectedId(open);
  }, [searchParams]);

  // Detail temuan terintegrasi dengan tombol Back/Forward browser:
  // membuka detail menambah entri riwayat, Back menutupnya.
  const navigate = useNavigate();
  const pushedOpenRef = useRef(false);
  function openFinding(id: string) {
    setSelectedId(id);
    const next = new URLSearchParams(searchParams);
    next.set("open", id);
    navigate({ search: `?${next.toString()}` });
    pushedOpenRef.current = true;
  }
  function closeFinding() {
    if (pushedOpenRef.current) {
      pushedOpenRef.current = false;
      window.history.back();
      return;
    }
    setSelectedId(null);
    if (searchParams.get("open")) {
      const next = new URLSearchParams(searchParams);
      next.delete("open");
      setSearchParams(next, { replace: true });
    }
    load();
  }
  useEffect(() => {
    function onPopState() {
      const open = new URLSearchParams(window.location.search).get("open");
      setSelectedId(open || null);
      if (!open) {
        pushedOpenRef.current = false;
        loadRef.current();
      }
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    setStatus(urlStatus);
    setPage(1);
  }, [urlStatus]);

  const urlQuery = searchParams.get("q") || "";
  useEffect(() => {
    setQ(urlQuery);
    setAppliedQ(urlQuery);
    setPage(1);
  }, [urlQuery]);

  useEffect(() => {
    setPrioritas(urlPrioritas);
    setPlanStatus(urlPlanStatus);
    setDue(urlDue);
    setCutoff(urlCutoff);
    setCutoffGroup(urlCutoffGroup);
    setPicId(urlPicId);
    setTipeRisiko(urlTipeRisiko);
    setNamaPt(urlNamaPt);
    setRiskLevel(urlRiskLevel);
    setSort(urlSort);
    setDir(urlDir);
    setPage(1);
  }, [urlPrioritas, urlPlanStatus, urlDue, urlCutoff, urlCutoffGroup, urlPicId, urlTipeRisiko, urlNamaPt, urlRiskLevel, urlSort, urlDir]);

  // Tampilan tersimpan milik pengguna yang sedang login.
  useEffect(() => {
    api<{ data: SavedView[] }>("/api/saved-views")
      .then((r) => setSavedViews(r.data || []))
      .catch(() => { /* abaikan — panel filter tetap berfungsi tanpa preset */ });
  }, []);

  // Opsi filter PIC/area untuk bilah filter (PT tidak tersedia untuk role PIC).
  useEffect(() => {
    api<{ data: PIC[] }>("/api/findings/pics").then((r) => setFilterPics(r.data || [])).catch(() => { /* abaikan */ });
    if (user.role !== "PIC") {
      api<{ data: PT[] }>("/api/master/pt").then((r) => setFilterPts(r.data || [])).catch(() => { /* abaikan */ });
    }
  }, [user.role]);

  // Aksi cepat (palet perintah/dashboard): ?new=1 membuka form tambah sekali pakai.
  useEffect(() => {
    if (searchParams.get("new") === "1" && canCreate) {
      setShowForm(true);
      setEditData(null);
      const next = new URLSearchParams(searchParams);
      next.delete("new");
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams.get("new")]);

  function scrollKeForm() {
    window.setTimeout(() => {
      formSectionRef.current?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "start",
      });
    }, 0);
  }

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    setPage(1); // Reset ke halaman 1 setiap kali mencari
    setAppliedQ(q.trim());
    // Selaraskan kata kunci ke URL agar tampilan bisa dibagikan/di-refresh tanpa kehilangan filter.
    const next = new URLSearchParams(searchParams);
    const keyword = q.trim();
    if (keyword) next.set("q", keyword); else next.delete("q");
    setSearchParams(next, { replace: true });
  }

  async function handleEdit(findingId: string) {
    try {
      const detail = await api<{ data: Finding }>(`/api/findings/${findingId}`);
      setEditData(detail.data);
      setShowForm(false);
      scrollKeForm();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Gagal memuat data temuan untuk diedit");
    }
  }

  function handleDelete(id: string) {
    setConfirmState({
      title: "Arsipkan Temuan",
      message: "Yakin ingin mengarsipkan temuan ini? Temuan dapat dipulihkan kembali dari halaman Arsip.",
      confirmLabel: "Arsipkan",
      tone: "danger",
      onConfirm: async () => {
        try {
          await api(`/api/findings/${id}`, { method: "DELETE" });
          notify.success("Temuan diarsipkan");
          load();
        } catch (e) { notify.error(e instanceof Error ? e.message : "Gagal menghapus"); }
      },
    });
  }

  function handleRestore(id: string) {
    setConfirmState({
      title: "Pulihkan Temuan",
      message: "Pulihkan temuan ini dari arsip agar kembali aktif?",
      confirmLabel: "Pulihkan",
      tone: "primary",
      onConfirm: async () => {
        try {
          await api(`/api/findings/${id}/restore`, { method: "PATCH" });
          notify.success("Temuan dipulihkan");
          load();
        } catch (e) { notify.error(e instanceof Error ? e.message : "Gagal memulihkan"); }
      },
    });
  }

  async function downloadApExport() {
    if (apExportBusy) return;
    setApExportBusy(true);
    try {
      const params = new URLSearchParams();
      if (picId) params.set("pic_id", picId);
      if (planStatus) params.set("status", planStatus);
      if (appliedQ) params.set("q", appliedQ);
      if (status === "open") params.set("finding_status", "open");
      else if (["Open", "In Progress", "Menunggu Verifikasi", "Perlu Perbaikan", "Closed"].includes(status)) params.set("finding_status", status);
      if (prioritas) params.set("prioritas", prioritas);
      const q = params.toString();
      await apiDownload(
        `/api/findings/export-action-plans${q ? `?${q}` : ""}`,
        `action-plan-${new Date().toISOString().slice(0, 10)}.csv`,
        ["text/csv"],
      );
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Gagal mengunduh laporan action plan");
    } finally {
      setApExportBusy(false);
    }
  }

  async function handleExport() {
    if (exporting) return;
    setExporting(true);
    try {
      const params = new URLSearchParams();
      if (appliedQ) params.set("q", appliedQ);
      if (status) params.set("status", status);
      if (prioritas) params.set("prioritas", prioritas);
      if (planStatus) params.set("plan_status", planStatus);
      if (due) params.set("due", due);
      if (cutoff) params.set("cutoff", cutoff);
      if (cutoff && cutoffGroup) params.set("cutoff_group", cutoffGroup);
      if (picId) params.set("pic_id", picId);
      if (tipeRisiko) params.set("tipe_risiko", tipeRisiko);
      if (namaPt) params.set("nama_pt", namaPt);
      if (riskLevel) params.set("risk_level", riskLevel);
      if (sort) params.set("sort", sort);
      if (dir) params.set("dir", dir);
      if (showArchived) params.set("archived", "1");
      const query = params.toString();
      await apiDownload(
        `/api/findings/export${query ? `?${query}` : ""}`,
        `temuan-${new Date().toISOString().slice(0, 10)}.csv`,
        ["text/csv"]
      );
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Gagal mengunduh data");
    } finally {
      setExporting(false);
    }
  }


  // Chip filter aktif (terutama dari drill-down dashboard) — klik × untuk menghapus satu filter.
  function clearParams(keys: string[]) {
    const next = new URLSearchParams(searchParams);
    keys.forEach((k) => next.delete(k));
    setSearchParams(next, { replace: true });
  }
  function updateParam(key: string, value: string) {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value); else next.delete(key);
    setSearchParams(next, { replace: true });
  }

  // Preset filter per pengguna (saved views): simpan parameter URL filter
  // saat ini dengan nama, terapkan dengan satu klik, hapus bila tidak perlu.
  function currentViewParams(): Record<string, string> {
    const out: Record<string, string> = {};
    if (appliedQ) out.q = appliedQ;
    if (status) out.status = status;
    if (prioritas) out.prioritas = prioritas;
    if (planStatus) out.plan_status = planStatus;
    if (due) out.due = due;
    if (cutoff) out.cutoff = cutoff;
    if (cutoff && cutoffGroup) out.cutoff_group = cutoffGroup;
    if (picId) out.pic_id = picId;
    if (tipeRisiko) out.tipe_risiko = tipeRisiko;
    if (namaPt) out.nama_pt = namaPt;
    if (riskLevel) out.risk_level = riskLevel;
    if (sort) out.sort = sort;
    if (dir) out.dir = dir;
    return out;
  }
  async function saveCurrentView() {
    const name = saveViewName.trim();
    if (!name || saveViewBusy) return;
    setSaveViewBusy(true);
    try {
      const res = await api<{ data: SavedView }>("/api/saved-views", {
        method: "POST",
        body: JSON.stringify({ name, params: currentViewParams() }),
      });
      setSavedViews((prev) => [res.data, ...prev]);
      setSaveViewName("");
      notify.success(`Tampilan "${name}" tersimpan`);
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Gagal menyimpan tampilan");
    } finally {
      setSaveViewBusy(false);
    }
  }
  function applySavedView(view: SavedView) {
    setSearchParams(new URLSearchParams(view.params), { replace: true });
    setPage(1);
  }
  async function deleteSavedView(view: SavedView) {
    try {
      await api(`/api/saved-views/${view.id}`, { method: "DELETE" });
      setSavedViews((prev) => prev.filter((v) => v.id !== view.id));
      notify.success(`Tampilan "${view.name}" dihapus`);
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Gagal menghapus tampilan");
    }
  }
  const activeChips: { key: string; label: string; keys: string[] }[] = [
    ...(appliedQ ? [{ key: "q", label: `Cari: ${appliedQ}`, keys: ["q"] }] : []),
    ...(status ? [{ key: "status", label: `Status: ${status === "open" ? "Belum Closed" : status === "overdue" ? "Overdue (Action Plan)" : status}`, keys: ["status"] }] : []),
    ...(prioritas ? [{ key: "prioritas", label: `Prioritas: ${prioritas}`, keys: ["prioritas"] }] : []),
    ...(planStatus ? [{ key: "plan_status", label: `Action Plan: ${planStatus}`, keys: ["plan_status"] }] : []),
    ...(due ? [{ key: "due", label: `Jatuh tempo: ${due === "overdue" ? "Overdue" : due === "soon" ? "≤ 7 hari" : "On track"}`, keys: ["due"] }] : []),
    ...(cutoff ? [{ key: "cutoff", label: `Sumber cut-off ${formatBulan(cutoff)}${cutoffGroupLabel(cutoffGroup)}`, keys: ["cutoff", "cutoff_group"] }] : []),
    ...(picId ? [{ key: "pic", label: `PIC: ${filterPics.find((p) => p.id === picId)?.nama ?? "PIC terpilih"}`, keys: ["pic_id"] }] : []),
    ...(tipeRisiko ? [{ key: "tipe_risiko", label: `Kategori: ${tipeRisiko}`, keys: ["tipe_risiko"] }] : []),
    ...(namaPt ? [{ key: "nama_pt", label: `Area: ${namaPt}`, keys: ["nama_pt"] }] : []),
    ...(riskLevel ? [{ key: "risk_level", label: `Level risiko: ${riskLevel}`, keys: ["risk_level"] }] : []),
  ];

  const activeFilterCount = [status, prioritas, planStatus, due, cutoff, picId, tipeRisiko, namaPt, riskLevel].filter(Boolean).length;

  return (
    <div className="space-y-5 animate-fadeIn">
      {/* Header */}
      <div className="flex flex-wrap justify-between items-center gap-2">
        <h2 className="sr-only">{showArchived ? "Arsip Temuan" : "Daftar Temuan"}</h2>
        <div className="flex flex-wrap gap-2">
          <div className="relative">
            {exportOpen && (
              <div className="fixed inset-0 z-40" onClick={() => setExportOpen(false)} aria-hidden="true" />
            )}
            <button
              type="button"
              onClick={() => setExportOpen((v) => !v)}
              aria-expanded={exportOpen}
              aria-haspopup="true"
              className="btn-secondary"
            >
              <AppIcon name="upload" className="h-4 w-4 rotate-180" />
              Ekspor
              <span className={`transition-transform duration-200 ${exportOpen ? "rotate-180" : ""}`}>
                <AppIcon name="chevronDown" className="h-4 w-4" />
              </span>
            </button>
            {exportOpen && (
              <div className="absolute left-0 z-50 mt-2 w-64 overflow-hidden rounded-xl border border-slate-900/10 bg-surface p-1.5 shadow-pop animate-dropIn">
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => { setExportOpen(false); handleExport(); }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-900/[0.05] disabled:opacity-50"
                >
                  <AppIcon name="fileText" className="h-4 w-4 text-teal-700" />
                  {exporting ? "Mengunduh…" : "Temuan (CSV)"}
                </button>
                <button
                  type="button"
                  disabled={apExportBusy}
                  onClick={() => { setExportOpen(false); void downloadApExport(); }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-900/[0.05] disabled:opacity-50"
                  title="Unduh seluruh action plan (mengikuti filter aktif; pakai filter Jatuh Tempo = Overdue untuk yang overdue saja)"
                >
                  <AppIcon name="list" className="h-4 w-4 text-teal-700" />
                  {apExportBusy ? "Mengunduh…" : "Action Plan (CSV)"}
                </button>
              </div>
            )}
          </div>
          {isSuperAdmin && (
            <button type="button" onClick={() => setShowColPanel((v) => !v)} aria-expanded={showColPanel} className="btn-secondary">
              <AppIcon name="sliders" className="h-4 w-4" /> Atur Kolom
            </button>
          )}
          {canDelete && (
            <button
              onClick={() => {
                const nextArchived = !showArchived;
                setShowArchived(nextArchived);
                setStatus("");
                setPage(1);
                setEditData(null);
                setShowForm(false);
                if (searchParams.get("status")) {
                  const next = new URLSearchParams(searchParams);
                  next.delete("status");
                  setSearchParams(next, { replace: true });
                }
              }}
              className="btn-secondary"
            >
              {showArchived ? "Lihat Aktif" : "Lihat Arsip"}
            </button>
          )}
          {canCreate && !showArchived && (
            <Link
              to="/findings/import"
              className="btn-secondary"
            >
              Import Temuan
            </Link>
          )}
          {canCreate && !showArchived && (
            <button
              onClick={() => { const opening = !showForm; setShowForm(opening); setEditData(null); if (opening) scrollKeForm(); }}
              className="btn-primary"
            >
              <AppIcon name="plus" className="h-4 w-4" />
              {showForm ? "Tutup Form" : "Tambah Temuan"}
            </button>
          )}
        </div>
      </div>

      {canDelete && selectedIds.size > 0 && (
        <div className="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-xl border-teal-200 p-4" role="region" aria-label="Aksi temuan terpilih">
          <p className="text-sm font-bold text-slate-900">
            {selectedIds.size} temuan terpilih <span className="font-normal text-slate-500">(halaman ini, Super Admin)</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setSelectedIds(new Set())} className="btn-secondary px-4">
              Batalkan Pilihan
            </button>
            {showArchived ? (
              <button type="button" onClick={() => setBulkConfirmOpen(true)} className="btn-success px-4">
                <AppIcon name="check" className="h-4 w-4" /> Pulihkan Terpilih
              </button>
            ) : (
              <button type="button" onClick={() => setBulkConfirmOpen(true)} className="btn-danger px-4">
                <AppIcon name="trash" className="h-4 w-4" /> Arsipkan Terpilih
              </button>
            )}
          </div>
        </div>
      )}

      {isSuperAdmin && showColPanel && (
        <section className="glass-panel rounded-xl p-4" aria-label="Atur kolom tabel temuan">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">Atur Kolom Tabel (Super Admin)</h3>
            <button
              type="button"
              onClick={resetCols}
              className="text-xs font-bold text-teal-700 transition-colors hover:text-teal-800 hover:underline"
            >
              Tampilkan Semua
            </button>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">Pilihan Super Admin tersimpan di server dan langsung diikuti semua pengguna (Auditor &amp; PIC). Berlaku untuk tampilan tabel desktop; kartu mobile tetap lengkap.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {([["prioritas", "Prioritas"], ["nilai", "Nilai Temuan"], ["diskusi", "Diskusi"]] as const).map(([key, label]) => (
              <label key={key} className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-slate-900/10 bg-slate-900/[0.04] px-3 text-sm font-semibold text-slate-700">
                <input type="checkbox" className="h-4 w-4 accent-teal-700" checked={visibleCols[key]} onChange={(e) => toggleCol(key, e.target.checked)} />
                {label}
              </label>
            ))}
          </div>
        </section>
      )}

      {/* Form Tambah/Edit */}
      {(showForm || editData) && canCreate && (
        <div ref={formSectionRef} className="scroll-mt-4">
          <FindingForm
            key={editData?.id ?? "new"}
            initialData={editData}
            onSaved={() => { setShowForm(false); setEditData(null); load(); }}
            onCancel={() => { setShowForm(false); setEditData(null); }}
          />
        </div>
      )}

      {/* Search & Filter Bar */}
      <form onSubmit={handleSearch} className="glass-panel flex flex-col gap-3 rounded-xl p-3.5" role="search">
       <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <div className="flex-1">
          <label htmlFor="findings-search" className="field-label">Cari Temuan</label>
          <input
            id="findings-search"
            type="search"
            placeholder="No. Laporan, judul, atau nama PT…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="field"
          />
        </div>
        <div className="md:w-[240px]">
          <label htmlFor="findings-status" className="field-label">Status</label>
          <select
            id="findings-status"
            value={status}
            onChange={(e) => {
              const nextStatus = e.target.value;
              setStatus(nextStatus);
              setPage(1);
              const next = new URLSearchParams(searchParams);
              if (nextStatus) next.set("status", nextStatus);
              else next.delete("status");
              setSearchParams(next, { replace: true });
            }}
            className="field select-chevron"
          >
          <option value="">Semua Status</option>
          <option value="open">Belum Closed (semua)</option>
          <option value="overdue">Overdue (Action Plan)</option>
          {status === "Open" && <option value="Open">Open</option>}
          <option value="In Progress">In Progress</option>
          <option value="Menunggu Verifikasi">Menunggu Verifikasi</option>
          <option value="Perlu Perbaikan">Perlu Perbaikan</option>
            <option value="Closed">Closed</option>
          </select>
        </div>
        <button type="submit" className="btn-primary px-8">
          Cari
        </button>
        <button type="button" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters} className="btn-secondary px-4">
          Filter
          {activeFilterCount > 0 && (
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-teal-700 px-1 text-xs font-bold text-white">{activeFilterCount}</span>
          )}
          <span className={`transition-transform duration-200 ${showFilters ? "rotate-180" : ""}`}><AppIcon name="chevronDown" className="h-4 w-4" /></span>
        </button>
       </div>
       {showFilters && (
       <div className="grid grid-cols-2 gap-3 border-t border-slate-900/[0.08] pt-3 lg:grid-cols-3 xl:grid-cols-6">
        <div>
          <label htmlFor="findings-prioritas" className="field-label">Prioritas</label>
          <select id="findings-prioritas" className="field select-chevron" value={prioritas} onChange={(e) => { setPrioritas(e.target.value); setPage(1); updateParam("prioritas", e.target.value); }}>
            <option value="">Semua</option>
            <option value="Tinggi">Tinggi</option>
            <option value="Sedang">Sedang</option>
            <option value="Rendah">Rendah</option>
          </select>
        </div>
        <div>
          <label htmlFor="findings-plan-status" className="field-label">Status Action Plan</label>
          <select id="findings-plan-status" className="field select-chevron" value={planStatus} onChange={(e) => { setPlanStatus(e.target.value); setPage(1); updateParam("plan_status", e.target.value); }}>
            <option value="">Semua Status AP</option>
            {["Belum Jalan", "Jalan", "Selesai", "Perlu Perbaikan", "Terverifikasi"].map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="findings-due" className="field-label">Jatuh Tempo</label>
          <select id="findings-due" className="field select-chevron" value={due} onChange={(e) => { setDue(e.target.value); setPage(1); updateParam("due", e.target.value); }}>
            <option value="">Semua Jatuh Tempo</option>
            <option value="overdue">Overdue saja</option>
            <option value="soon">≤ 7 hari lagi</option>
            <option value="track">Masih aman (&gt; 7 hari)</option>
          </select>
        </div>
        {user.role !== "PIC" && (
          <div>
            <label htmlFor="findings-pic" className="field-label">PIC</label>
            <select id="findings-pic" className="field select-chevron" value={picId} onChange={(e) => { setPicId(e.target.value); setPage(1); updateParam("pic_id", e.target.value); }}>
              <option value="">Semua PIC</option>
              {filterPics.map((p) => <option key={p.id} value={p.id}>{p.nama}{presenceLoaded ? (onlineById[p.id] ? " (Online)" : " (Offline)") : ""}</option>)}
            </select>
          </div>
        )}
        {user.role !== "PIC" && (
          <div>
            <label htmlFor="findings-area" className="field-label">Area (PT)</label>
            <select id="findings-area" className="field select-chevron" value={namaPt} onChange={(e) => { setNamaPt(e.target.value); setPage(1); updateParam("nama_pt", e.target.value); }}>
              <option value="">Semua Area</option>
              {filterPts.map((p) => <option key={p.id} value={p.nama}>{p.nama}</option>)}
            </select>
          </div>
        )}
        <div>
          <label htmlFor="findings-kategori" className="field-label">Kategori Risiko</label>
          <select id="findings-kategori" className="field select-chevron" value={tipeRisiko} onChange={(e) => { setTipeRisiko(e.target.value); setPage(1); updateParam("tipe_risiko", e.target.value); }}>
            <option value="">Semua Kategori</option>
            <option>Risiko Kepatuhan</option>
            <option>Risiko Keuangan</option>
            <option>Risiko Legal</option>
            <option>Risiko Operasional</option>
          </select>
        </div>
        <div>
          <label htmlFor="findings-level" className="field-label">Level Risiko</label>
          <select id="findings-level" className="field select-chevron" value={riskLevel} onChange={(e) => { setRiskLevel(e.target.value); setPage(1); updateParam("risk_level", e.target.value); }}>
            <option value="">Semua Level</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
          </select>
        </div>
        <div>
          <label htmlFor="findings-sort" className="field-label">Urutkan</label>
          <select
            id="findings-sort"
            className="field select-chevron"
            value={`${sort}:${dir}`}
            onChange={(e) => {
              const [s, d] = e.target.value.split(":");
              setSort(s); setDir(d); setPage(1);
              const next = new URLSearchParams(searchParams);
              if (s) next.set("sort", s); else next.delete("sort");
              if (d) next.set("dir", d); else next.delete("dir");
              setSearchParams(next, { replace: true });
            }}
          >
            <option value=":">Terbaru</option>
            <option value="created_at:asc">Terlama</option>
            <option value="nilai_temuan:desc">Nilai tertinggi</option>
            <option value="nilai_temuan:asc">Nilai terendah</option>
            <option value="judul:asc">Judul A–Z</option>
            <option value="no_laporan:asc">No. Laporan</option>
          </select>
        </div>
       </div>)}

        <div className="mt-4 border-t border-white/[0.06] pt-4">
          <span className="field-label">Tampilan tersimpan saya</span>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={saveViewName}
              onChange={(e) => setSaveViewName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void saveCurrentView(); } }}
              placeholder="Nama preset, mis. Tugas overdue saya"
              maxLength={60}
              aria-label="Nama tampilan tersimpan"
              className="field min-w-[220px] flex-1"
            />
            <button
              type="button"
              onClick={() => void saveCurrentView()}
              disabled={saveViewBusy || !saveViewName.trim()}
              className="btn-secondary px-4"
            >
              {saveViewBusy ? "Menyimpan…" : "Simpan tampilan ini"}
            </button>
          </div>
          {savedViews.length === 0 ? (
            <p className="mt-2 text-xs text-slate-400">Belum ada tampilan tersimpan. Atur filter (atau kata kunci), beri nama, lalu simpan untuk dipakai lagi dengan satu klik.</p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2" aria-label="Daftar tampilan tersimpan">
              {savedViews.map((view) => (
                <span key={view.id} className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-black/20 py-1 pl-3 pr-1">
                  <button type="button" onClick={() => applySavedView(view)} className="inline-flex min-h-[36px] items-center text-sm font-semibold text-slate-200 hover:text-teal-200">
                    {view.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteSavedView(view)}
                    aria-label={`Hapus tampilan tersimpan ${view.name}`}
                    title={`Hapus tampilan ${view.name}`}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-white/10 hover:text-red-300"
                  >
                    <AppIcon name="x" className="h-4 w-4" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </form>

      {activeChips.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" aria-label="Filter aktif">
          <span className="text-xs font-semibold text-slate-500">Filter aktif:</span>
          {activeChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={() => clearParams(chip.keys)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50 px-3.5 text-sm font-semibold text-teal-800 transition-colors hover:bg-teal-100"
              title={`Hapus filter ${chip.label}`}
            >
              {chip.label}
              <AppIcon name="x" className="h-3.5 w-3.5" />
            </button>
          ))}
          <button
            type="button"
            onClick={() => clearParams(["q", "status", "prioritas", "plan_status", "due", "cutoff", "cutoff_group", "pic_id", "tipe_risiko", "nama_pt", "risk_level"])}
            className="inline-flex min-h-[44px] items-center px-3 text-sm font-semibold text-slate-600 transition-colors hover:text-slate-900"
          >
            Hapus semua
          </button>
        </div>
      )}

      {/* Tabel Data */}
      {loadError && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{loadError} <button type="button" onClick={load} className="ml-2 underline font-bold">Coba lagi</button></div>}
      {/* Kartu temuan untuk smartphone — tabel penuh tetap dipakai mulai md */}
      <div className="space-y-3 md:hidden">
        {loading ? (
          <div className="glass-panel space-y-2 rounded-xl p-3.5" aria-busy="true" aria-label="Memuat temuan">
            <div className="h-4 animate-pulse rounded bg-slate-900/5" />
            <div className="h-4 w-2/3 animate-pulse rounded bg-slate-900/5" />
            <div className="h-4 w-1/3 animate-pulse rounded bg-slate-900/5" />
          </div>
        ) : items.length === 0 ? (
          <div className="glass-panel rounded-xl p-6 text-center text-sm text-slate-600">
            Tidak ada temuan yang ditemukan.
            {canCreate && !showArchived && (
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <button type="button" onClick={() => { setShowForm(true); setEditData(null); scrollKeForm(); }} className="btn-primary px-4">Tambah Temuan</button>
                <Link to="/findings/import" className="btn-secondary px-4">Import Temuan</Link>
              </div>
            )}
          </div>
        ) : (
          items.map((f) => (
            <article key={f.id} className="glass-panel rounded-xl p-3.5">
              <div className="flex items-start justify-between gap-3">
                {canDelete && (
                  <label className="-ml-1 flex min-h-[44px] shrink-0 items-center pr-1">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-teal-700"
                      checked={selectedIds.has(f.id)}
                      onChange={() => toggleSelect(f.id)}
                      aria-label={`Pilih temuan ${f.no_laporan}`}
                    />
                  </label>
                )}
                <div className="min-w-0">
                  <div className="font-mono text-xs font-semibold text-teal-700">{f.no_laporan}</div>
                  <h3 className="mt-0.5 line-clamp-2 text-sm font-semibold text-slate-800">{f.judul}</h3>
                  {(f.plan_waiting ?? 0) > 0 && (
                        <span className="mt-1 inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                          <AppIcon name="clock" className="h-3 w-3" /> Menunggu verifikasi ({f.plan_waiting})
                        </span>
                      )}
                  <PlanProgress total={f.plan_total} verified={f.plan_verified} />
                  <p className="mt-0.5 text-xs text-slate-500">{f.nama_pt || "—"}{f.periode ? ` · ${f.periode}` : ""}</p>
                  {typeof f.plan_total === "number" && f.plan_total > 0 && (
                    <p className="mt-0.5 text-xs text-teal-700">Action Plan: {f.plan_verified ?? 0}/{f.plan_total} terverifikasi</p>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <StatusPill text={f.prioritas} kind="prioritas" />
                  <StatusPill text={f.status} />
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-900/[0.08] pt-3">
                <span className="text-sm tabular-nums text-slate-600">
                  {Number(f.nilai_temuan || 0) > 0 ? `Rp ${Number(f.nilai_temuan).toLocaleString("id-ID")}` : "—"}
                  {(f.comment_count ?? 0) > 0 && <span className="ml-2 text-xs text-slate-500">Komentar {f.comment_count}</span>}
                </span>
                <span className="flex shrink-0 gap-1">
                  {showArchived ? (
                    canDelete && (
                      <button onClick={() => handleRestore(f.id)} className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-sm font-bold text-emerald-700 transition-colors hover:bg-emerald-50 lg:min-h-[32px]">Pulihkan</button>
                    )
                  ) : (
                    <>
                      {canCreate && (
                        <button onClick={() => handleEdit(f.id)} className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-sm font-bold text-slate-700 transition-colors hover:bg-slate-900/[0.05] lg:min-h-[32px]">Edit</button>
                      )}
                      <button onClick={() => openFinding(f.id)} className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-sm font-bold text-teal-700 transition-colors hover:bg-teal-50 lg:min-h-[32px]">Detail</button>
                    </>
                  )}
                </span>
              </div>
            </article>
          ))
        )}
      </div>

      <div className="glass-panel hidden overflow-hidden rounded-xl md:block">
        <div className="overflow-x-auto lazy-render">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-slate-900/[0.08] bg-slate-900/[0.03]">
              <tr>
                {canDelete && (
                  <th scope="col" className="th w-12">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-teal-700"
                      checked={allPageSelected}
                      ref={(el) => { if (el) el.indeterminate = !allPageSelected && selectedIds.size > 0; }}
                      onChange={toggleSelectAll}
                      aria-label="Pilih semua temuan di halaman ini"
                    />
                  </th>
                )}
                <th scope="col" className="th">No. Laporan</th>
                <th scope="col" className="th">{visibleCols.diskusi ? "Judul / PT / Diskusi" : "Judul / PT"}</th>
                {visibleCols.prioritas && <th scope="col" className="th">Prioritas</th>}
                {visibleCols.nilai && <th scope="col" className="th text-right">Nilai Temuan</th>}
                <th scope="col" className="th">Status</th>
                <th scope="col" className="th text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-900/10">
              {loading ? (
                <tr><td colSpan={tableColSpan} className="p-10">
                    <div className="flex flex-col items-center gap-4">
                      <span className="flex items-center gap-2 text-sm font-medium text-slate-700"><Spinner className="h-5 w-5 text-teal-700" />Memuat data…</span>
                      <div className="w-full max-w-2xl space-y-2" aria-hidden="true">
                        {[92, 68, 80].map((w) => (
                          <div key={w} className="h-4 animate-pulse rounded bg-slate-900/5" style={{ width: `${w}%` }} />
                        ))}
                      </div>
                    </div>
                  </td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={tableColSpan} className="p-10"><div className="flex flex-col items-center gap-3 text-center text-slate-600"><AppIcon name="list" className="h-8 w-8 text-slate-500" />Tidak ada temuan yang ditemukan.{canCreate && !showArchived && (<div className="flex flex-wrap justify-center gap-2"><button type="button" onClick={() => { setShowForm(true); setEditData(null); scrollKeForm(); }} className="btn-primary px-4">Tambah Temuan</button><Link to="/findings/import" className="btn-secondary px-4">Import Temuan</Link></div>)}</div></td></tr>
              ) : (
                items.map((f) => (
                  <tr key={f.id} className={`hover:bg-slate-900/5 transition-colors ${selectedIds.has(f.id) ? "bg-teal-50" : ""}`}>
                    {canDelete && (
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-teal-700"
                          checked={selectedIds.has(f.id)}
                          onChange={() => toggleSelect(f.id)}
                          aria-label={`Pilih temuan ${f.no_laporan}`}
                        />
                      </td>
                    )}
                    <td className="px-4 py-3 font-mono text-teal-700">
                      {f.no_laporan}<br/>
                      <span className="text-xs text-slate-600">{f.periode}</span>
                    </td>
                    <td className="max-w-[340px] px-4 py-3 font-medium text-slate-800">
                      <span className="line-clamp-2">{f.judul}</span>
                      {(f.plan_waiting ?? 0) > 0 && (
                        <span className="mt-1 inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                          <AppIcon name="clock" className="h-3 w-3" /> Menunggu verifikasi ({f.plan_waiting})
                        </span>
                      )}
                      <PlanProgress total={f.plan_total} verified={f.plan_verified} />
                      <span className="mt-0.5 block text-xs text-slate-500">{f.nama_pt}</span>
                      {typeof f.plan_total === "number" && f.plan_total > 0 && (
                        <span className="mt-0.5 block text-xs text-teal-700">Action Plan: {f.plan_verified ?? 0}/{f.plan_total} terverifikasi</span>
                      )}
                      {visibleCols.diskusi && (f.comment_count ?? 0) > 0 && (
                        <span className="mt-1 inline-flex items-center gap-1.5 text-xs text-slate-500" title={`${f.comment_count} komentar`}>
                          <AppIcon name="chat" className="h-3.5 w-3.5 text-teal-700" />
                          {f.comment_count} komentar
                        </span>
                      )}
                    </td>
                    {visibleCols.prioritas && (
                      <td className="px-4 py-3">
                        <StatusPill text={f.prioritas} kind="prioritas" />
                      </td>
                    )}
                    {visibleCols.nilai && (
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700">
                        {Number(f.nilai_temuan || 0) > 0 ? (
                          <>Rp {Number(f.nilai_temuan).toLocaleString("id-ID")}</>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <StatusPill text={f.status} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        {showArchived ? (
                          canDelete && (
                            <button
                              onClick={() => handleRestore(f.id)}
                              className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-sm font-bold text-emerald-700 transition-colors hover:bg-emerald-50 lg:min-h-[32px]"
                            >
                              Pulihkan
                            </button>
                          )
                        ) : (
                          <>
                            <button
                              onClick={() => openFinding(f.id)}
                              className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-sm font-bold text-teal-700 transition-colors hover:bg-teal-50 lg:min-h-[32px]"
                            >
                              Detail
                            </button>
                            {canCreate && (
                              <>
                                <button
                                  onClick={() => handleEdit(f.id)}
                                  className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-sm font-bold text-slate-700 transition-colors hover:bg-slate-900/[0.05] lg:min-h-[32px]"
                                >
                                  Edit
                                </button>
                                {canDelete && (
                                  <button
                                    onClick={() => handleDelete(f.id)}
                                    className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-sm font-bold text-red-700 transition-colors hover:bg-red-50 lg:min-h-[32px]"
                                  >
                                    Arsipkan
                                  </button>
                                )}
                              </>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        
        {/* Pagination */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-900/[0.08] bg-slate-900/[0.04] px-4 py-3">
          <button
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="btn-secondary px-4 text-sm font-bold"
          >
            Sebelumnya
          </button>
          <div className="text-sm tabular-nums text-slate-600">
            Halaman <strong className="text-slate-900">{page}</strong> dari {totalPages}
          </div>
          <button
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="btn-secondary px-4 text-sm font-bold"
          >
            Berikutnya
          </button>
        </div>
      </div>

      {/* Drawer Detail */}
      {selectedId && <FindingDetail key={selectedId} findingId={selectedId} user={user} onClose={closeFinding} />}

      <ConfirmDialog
        open={bulkConfirmOpen}
        title={showArchived ? "Pulihkan Temuan Terpilih" : "Arsipkan Temuan Terpilih"}
        message={showArchived
          ? `Pulihkan ${selectedIds.size} temuan terpilih dari arsip? Temuan akan kembali tampil di daftar aktif.`
          : `Arsipkan ${selectedIds.size} temuan terpilih? Temuan akan hilang dari daftar aktif dan dapat dipulihkan satu per satu dari tampilan Arsip.`}
        confirmLabel={showArchived ? "Pulihkan Terpilih" : "Arsipkan Terpilih"}
        tone={showArchived ? "primary" : "danger"}
        busy={bulkBusy}
        onCancel={() => { if (!bulkBusy) setBulkConfirmOpen(false); }}
        onConfirm={confirmBulkAction}
      />

      <ConfirmDialog
        open={confirmState !== null}
        title={confirmState?.title || ""}
        message={confirmState?.message || ""}
        confirmLabel={confirmState?.confirmLabel}
        tone={confirmState?.tone}
        busy={confirmBusy}
        onCancel={() => { if (!confirmBusy) setConfirmState(null); }}
        onConfirm={async () => {
          if (!confirmState) return;
          setConfirmBusy(true);
          try {
            await confirmState.onConfirm();
          } finally {
            setConfirmBusy(false);
            setConfirmState(null);
          }
        }}
      />
    </div>
  );
}

const MONTHS_ID = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

/** "2026-11" -> "November 2026" (fallback: teks asli bila format tak dikenal). */
function formatBulan(period: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(period || "");
  if (!match) return period;
  const month = MONTHS_ID[Number(match[2]) - 1];
  return month ? `${month} ${match[1]}` : period;
}

/** Label kelompok snapshot untuk chip filter, mis. " • Terverifikasi saat cut-off". */
function cutoffGroupLabel(group: string): string {
  switch (group) {
    case "followed": return " • Sudah follow-up saat cut-off";
    case "not_followed": return " • Belum follow-up saat cut-off";
    case "on_progress": return " • Dalam proses saat cut-off";
    case "verified": return " • Terverifikasi saat cut-off";
    default: return "";
  }
}

/* ---- KOMPONEN FORM LENGKAP ---- */
function FindingForm({ initialData, onSaved, onCancel }: { initialData: Finding | null, onSaved: () => void, onCancel: () => void }) {
  const [pics, setPics] = useState<PIC[]>([]);
  const [pts, setPts] = useState<PT[]>([]);
  
  const [form, setForm] = useState({
    no_laporan: initialData?.no_laporan || "",
    periode: initialData?.periode || "",
    nama_pt: initialData?.nama_pt || "",
    judul: initialData?.judul || "",
    deskripsi: initialData?.deskripsi || "",
    action_plan: initialData?.action_plan || "",
    tipe_risiko: !initialData || initialData.tipe_risiko === "Operasional"
      ? "Risiko Operasional"
      : initialData.tipe_risiko,
    nilai_temuan: initialData?.nilai_temuan || 0,
    prioritas: initialData?.prioritas || "Sedang",
    pic_id: initialData?.action_plans?.[0]?.pic_id || "",
    target_tanggal: initialData?.action_plans?.[0]?.target_tanggal || "",
  });
  
  const [newPt, setNewPt] = useState("");
  const [isAddingPt, setIsAddingPt] = useState(false);
  const [saving, setSaving] = useState(false);
  // Action plan tambahan saat membuat temuan baru: masing-masing PIC & target sendiri.
  const [extraPlans, setExtraPlans] = useState<{ tindakan: string; pic_id: string; target_tanggal: string }[]>([]);
  const [masterError, setMasterError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      api<{ data: PIC[] }>("/api/findings/pics"),
      api<{ data: PT[] }>("/api/master/pt"),
    ]).then(([picRes, ptRes]) => {
      if (!active) return;
      setPics(picRes.data || []);
      setPts(ptRes.data || []);
      setMasterError(null);
    }).catch((e) => {
      if (active) setMasterError(e instanceof Error ? e.message : "Gagal memuat data PIC dan PT");
    });
    return () => { active = false; };
  }, []);

  async function handleAddPt() {
    const trimmedPt = newPt.trim();
    if (!trimmedPt) {
      notify.info("Masukkan nama PT terlebih dahulu");
      return;
    }
    try {
      await api("/api/master/pt", { method: "POST", body: JSON.stringify({ nama: trimmedPt }) });
      const r = await api<{ data: PT[] }>("/api/master/pt");
      setPts(r.data);
      setForm({ ...form, nama_pt: trimmedPt });
      setNewPt("");
      setIsAddingPt(false);
    } catch (e) { notify.error(e instanceof Error ? e.message : "Gagal menambah PT"); }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const needsPlanFields = !initialData || (initialData.action_plans?.length ?? 0) > 0;
    if (!form.no_laporan.trim() || !form.periode.trim() || !form.nama_pt.trim() ||
        !form.judul.trim() || !form.deskripsi.trim() || !form.action_plan.trim() ||
        (needsPlanFields && (!form.pic_id || !form.target_tanggal))) {
      notify.error("Lengkapi seluruh field wajib sebelum menyimpan.");
      return;
    }
    if (!Number.isFinite(form.nilai_temuan) || form.nilai_temuan < 0) {
      notify.error("Nilai temuan harus berupa angka nol atau lebih.");
      return;
    }
    if (!initialData && extraPlans.some((p) => !p.tindakan.trim() || !p.pic_id || !p.target_tanggal)) {
      notify.error("Lengkapi tindakan, PIC, dan target untuk setiap action plan tambahan.");
      return;
    }
    const planPayload: Record<string, unknown> = { ...form };
    if (initialData) {
      const oldPlan = initialData.action_plans?.[0];
      if (!oldPlan || form.pic_id === oldPlan.pic_id) delete planPayload.pic_id;
      if (!oldPlan || form.target_tanggal === oldPlan.target_tanggal) delete planPayload.target_tanggal;
      if (form.action_plan === initialData.action_plan) delete planPayload.action_plan;
    }
    setSaving(true);
    try {
      if (initialData) {
        await api(`/api/findings/${initialData.id}`, { method: "PATCH", body: JSON.stringify(planPayload) });
      } else {
        const payload = extraPlans.length > 0
          ? {
              ...form,
              action_plans: [
                { tindakan: form.action_plan, pic_id: form.pic_id, target_tanggal: form.target_tanggal },
                ...extraPlans,
              ],
            }
          : form;
        await api("/api/findings", { method: "POST", body: JSON.stringify(payload) });
      }
      onSaved();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Gagal menyimpan");
    } finally {
      setSaving(false);
    }
  }

  const inputClass = "field";
  const labelClass = "field-label";

  return (
    <form onSubmit={submit} className="glass-panel p-5 rounded-xl grid md:grid-cols-2 gap-4 animate-fadeIn border-teal-200">
      <div className="md:col-span-2">
        <h3 className="text-slate-900 font-bold text-lg">{initialData ? "Edit Temuan" : "Tambah Temuan Baru"}</h3>
        {masterError && <p role="alert" className="mt-2 text-sm text-red-700">{masterError}. Periksa koneksi atau hak akses data master.</p>}
        {initialData?.action_plans && initialData.action_plans.length > 1 && <p className="mt-2 text-xs text-amber-700">Temuan ini memiliki beberapa Action Plan. Perubahan PIC, target, atau uraian Action Plan harus dilakukan pada pengelolaan masing-masing Action Plan.</p>}
      </div>
      
      <div>
        <label htmlFor="f-no-laporan" className={labelClass}>No. Laporan Audit</label>
        <input id="f-no-laporan" required value={form.no_laporan} maxLength={100} onChange={e => setForm({...form, no_laporan: e.target.value})} className={inputClass} placeholder="Contoh: 001/IA/2026" />
      </div>
      <div>
        <label htmlFor="f-periode" className={labelClass}>Audit Periode</label>
        <input id="f-periode" required value={form.periode} maxLength={50} onChange={e => setForm({...form, periode: e.target.value})} className={inputClass} placeholder="Contoh: Q1 2026" />
      </div>
      
      <div className="md:col-span-2">
        <label htmlFor="f-nama-pt" className={labelClass}>Nama PT</label>
        {!isAddingPt ? (
          <div className="flex gap-2">
            <select id="f-nama-pt" required value={form.nama_pt} onChange={e => setForm({...form, nama_pt: e.target.value})} className={`${inputClass} select-chevron`}>
              <option value="">Pilih PT...</option>
              {pts.map(p => <option key={p.id} value={p.nama}>{p.nama}</option>)}
            </select>
            <button type="button" onClick={() => setIsAddingPt(true)} className="btn-secondary whitespace-nowrap"><AppIcon name="plus" className="h-4 w-4" /> PT Baru</button>
          </div>
        ) : (
          <div className="flex gap-2">
            <input id="f-nama-pt" value={newPt} maxLength={150} onChange={e => setNewPt(e.target.value)} className={inputClass} placeholder="Ketik Nama PT Baru" />
            <button type="button" onClick={handleAddPt} className="btn-primary">Simpan</button>
            <button type="button" onClick={() => setIsAddingPt(false)} className="btn-secondary border-red-200 text-red-700 hover:bg-red-50">Batal</button>
          </div>
        )}
      </div>

      <div className="md:col-span-2">
        <label htmlFor="f-judul" className={labelClass}>Judul Temuan</label>
        <input id="f-judul" required value={form.judul} maxLength={250} onChange={e => setForm({...form, judul: e.target.value})} className={inputClass} placeholder="Judul singkat temuan" />
      </div>
      
      <div className="md:col-span-2">
        <label htmlFor="f-deskripsi" className={labelClass}>Deskripsi / Temuan</label>
        <textarea id="f-deskripsi" required rows={3} value={form.deskripsi} maxLength={10000} onChange={e => setForm({...form, deskripsi: e.target.value})} className={inputClass} placeholder="Jelaskan detail temuan..." />
      </div>
      

      <div>
        <label htmlFor="f-tipe-risiko" className={labelClass}>Tipe Risiko</label>
        <select id="f-tipe-risiko" value={form.tipe_risiko} onChange={e => setForm({...form, tipe_risiko: e.target.value})} className={`${inputClass} select-chevron`}>
          <option>Risiko Kepatuhan</option><option>Risiko Keuangan</option><option>Risiko Legal</option><option>Risiko Operasional</option>
        </select>
      </div>
      
      <div>
        <label htmlFor="f-nilai-temuan" className={labelClass}>Nilai Temuan (Rp) - Opsional</label>
        <input id="f-nilai-temuan" type="number" min="0" step="any" value={form.nilai_temuan} onChange={e => setForm({...form, nilai_temuan: Number(e.target.value)})} className={inputClass} placeholder="0" />
      </div>

      <div>
        <label htmlFor="f-prioritas" className={labelClass}>Prioritas</label>
        <select id="f-prioritas" value={form.prioritas} onChange={e => setForm({...form, prioritas: e.target.value as "Tinggi" | "Sedang" | "Rendah"})} className={`${inputClass} select-chevron`}>
          <option value="Tinggi">Tinggi</option>
          <option value="Sedang">Sedang</option>
          <option value="Rendah">Rendah</option>
        </select>
      </div>

      <div>
        <label htmlFor="f-pic" className={labelClass}>PIC (Penanggung Jawab)</label>
        <select id="f-pic" required value={form.pic_id} onChange={e => setForm({...form, pic_id: e.target.value})} className={`${inputClass} select-chevron`}>
          <option value="">Pilih PIC...</option>
          {pics.map(p => <option key={p.id} value={p.id}>{p.nama}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="f-target" className={labelClass}>Target Tanggal</label>
        <input id="f-target" type="date" required value={form.target_tanggal} onChange={e => setForm({...form, target_tanggal: e.target.value})} className={inputClass} style={{colorScheme: "light"}} />
      </div>

      {!initialData && (
        <div className="space-y-3 rounded-xl border border-slate-900/10 bg-slate-900/[0.03] p-4 md:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Action Plan</h3>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-500">Setiap action plan memiliki tindakan, PIC, target, dan bukti sendiri. PIC &amp; target action plan pertama mengikuti field di atas.</p>
            </div>
            <button
              type="button"
              onClick={() => setExtraPlans((ps) => [...ps, { tindakan: "", pic_id: "", target_tanggal: "" }])}
              className="btn-secondary px-3.5"
            >
              <AppIcon name="plus" className="h-4 w-4" /> Tambah Action Plan
            </button>
          </div>
          <div className="grid gap-3 rounded-xl border border-teal-200 bg-teal-50 p-3 md:grid-cols-2">
            <div className="md:col-span-2">
              <label htmlFor="f-action-plan" className={labelClass}>Tindakan #1 (utama)</label>
              <textarea id="f-action-plan" required rows={3} maxLength={10000} className={`${inputClass} resize-y`} value={form.action_plan} onChange={(e) => setForm({ ...form, action_plan: e.target.value })} placeholder="Rekomendasi tindakan perbaikan..." />
            </div>
            <p className="text-xs text-slate-500 md:col-span-2">PIC dan target untuk action plan ini mengikuti field PIC dan Target Tanggal di atas.</p>
          </div>
          {extraPlans.map((p, idx) => (
            <div key={idx} className="grid gap-3 rounded-xl border border-slate-900/10 bg-slate-900/[0.04] p-3 md:grid-cols-2">
              <div className="md:col-span-2">
                <label htmlFor={`extra-tindakan-${idx}`} className={labelClass}>Tindakan #{idx + 2}</label>
                <textarea
                  id={`extra-tindakan-${idx}`}
                  required
                  rows={2}
                  maxLength={10000}
                  className={`${inputClass} resize-y`}
                  value={p.tindakan}
                  onChange={(e) => setExtraPlans((ps) => ps.map((x, i) => (i === idx ? { ...x, tindakan: e.target.value } : x)))}
                  placeholder="Tindakan perbaikan untuk action plan ini…"
                />
              </div>
              <div>
                <label htmlFor={`extra-pic-${idx}`} className={labelClass}>PIC</label>
                <select
                  id={`extra-pic-${idx}`}
                  required
                  className={`${inputClass} select-chevron`}
                  value={p.pic_id}
                  onChange={(e) => setExtraPlans((ps) => ps.map((x, i) => (i === idx ? { ...x, pic_id: e.target.value } : x)))}
                >
                  <option value="">Pilih PIC...</option>
                  {pics.map((pic) => <option key={pic.id} value={pic.id}>{pic.nama}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor={`extra-target-${idx}`} className={labelClass}>Target Tanggal</label>
                <input
                  id={`extra-target-${idx}`}
                  type="date"
                  required
                  className={inputClass}
                  style={{ colorScheme: "light" }}
                  value={p.target_tanggal}
                  onChange={(e) => setExtraPlans((ps) => ps.map((x, i) => (i === idx ? { ...x, target_tanggal: e.target.value } : x)))}
                />
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => setExtraPlans((ps) => ps.filter((_, i) => i !== idx))}
                  className="btn-danger px-4"
                >
                  Hapus Baris
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      
      <div className="sticky bottom-4 z-10 flex gap-3 rounded-xl border border-slate-900/10 bg-surface p-3 shadow-pop md:col-span-2">
        <button type="submit" disabled={saving || !!masterError} className="btn-primary flex-1">
          {saving ? "Menyimpan…" : "Simpan Data"}
        </button>
        <button type="button" onClick={onCancel} className="btn-secondary px-8">
            Batal
        </button>
      </div>
    </form>
  );
}

