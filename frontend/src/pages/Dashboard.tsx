import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import AppIcon, { type IconName } from "../components/icons";
import StatusPill from "../components/StatusPill";
import EmptyState from "../components/EmptyState";
import { notify } from "../lib/toast";
import type { DashboardData, User } from "../types";
import { useDisplaySettings, type DashSection } from "../lib/displaySettings";

type ColorKey = "teal" | "blue" | "red" | "violet" | "emerald";
const SECTION_LABELS: Record<DashSection, string> = {
  banner: "Banner Overdue",
  kpi: "Kartu KPI",
  worklist: "Worklist",
  cutoff: "Laporan Cut-off",
  analysis: "Analisis & Distribusi",
};

const COLOR_MAP: Record<ColorKey, { icon: string; chip: string }> = {
  teal: { icon: "text-white", chip: "border-teal-400/40 bg-gradient-to-br from-teal-500 to-emerald-600 shadow-glow" },
  blue: { icon: "text-white", chip: "border-sky-400/40 bg-gradient-to-br from-sky-500 to-blue-700 shadow-card" },
  red: { icon: "text-white", chip: "border-rose-400/40 bg-gradient-to-br from-rose-500 to-red-600 shadow-card" },
  violet: { icon: "text-white", chip: "border-violet-400/40 bg-gradient-to-br from-violet-500 to-purple-700 shadow-card" },
  emerald: { icon: "text-white", chip: "border-emerald-400/40 bg-gradient-to-br from-emerald-500 to-teal-700 shadow-glow" },
};

const KPI_CARDS: {
  key: "total" | "open" | "overdue" | "waiting" | "closed";
  label: string;
  icon: IconName;
  color: ColorKey;
  hint: string;
  filter: string;
}[] = [
  { key: "total", label: "Total Temuan", icon: "layers", color: "teal", hint: "Semua temuan aktif", filter: "" },
  { key: "open", label: "Belum Closed", icon: "clock", color: "blue", hint: "Masih dalam proses", filter: "status=open" },
  { key: "overdue", label: "Overdue", icon: "alert", color: "red", hint: "Lewat target tanggal, belum terverifikasi", filter: "status=overdue" },
  { key: "waiting", label: "Menunggu Verifikasi", icon: "eye", color: "violet", hint: "Menunggu auditor", filter: "status=Menunggu%20Verifikasi" },
  { key: "closed", label: "Closed", icon: "check", color: "emerald", hint: "Selesai diverifikasi", filter: "status=Closed" },
];



export default function Dashboard({ user }: { user: User }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [cutoffLimit, setCutoffLimit] = useState(6);
  const navigate = useNavigate();

  // Kustomisasi tampilan Dashboard oleh Super Admin (Admin) disimpan di server
  // dan berlaku global untuk Auditor & PIC (lihat DisplaySettingsProvider).
  const isSuperAdmin = user.role === "Admin";
  // Dashboard PIC-first: PIC melihat tugasnya (KPI miliknya, worklist, snapshot
  // cut-off terakhir) — laporan komite lengkap & analisis hanya untuk Auditor/Admin.
  const isPIC = user.role === "PIC";
  const [showCustomize, setShowCustomize] = useState(false);
  const { settings: displaySettings, updateDashboardSections } = useDisplaySettings();
  const dashSections = displaySettings.dashboard_sections;
  function toggleSection(key: DashSection, value: boolean) {
    if (!value && Object.values(dashSections).filter(Boolean).length <= 1) {
      notify.info("Minimal satu seksi dashboard harus tetap tampil.");
      return;
    }
    void updateDashboardSections({ ...dashSections, [key]: value })
      .catch((err) => notify.error(err instanceof Error ? err.message : "Gagal menyimpan pengaturan tampilan"));
  }
  function resetSections() {
    void updateDashboardSections({ banner: true, kpi: true, worklist: true, cutoff: true, analysis: true })
      .catch((err) => notify.error(err instanceof Error ? err.message : "Gagal menyimpan pengaturan tampilan"));
  }

  const load = (limitOverride?: number) => {
    setLoading(true);
    setError(null);
    const lim = limitOverride ?? cutoffLimit;
    api<DashboardData>(lim > 6 ? `/api/dashboard?cutoff_limit=${lim}` : "/api/dashboard")
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Gagal memuat dashboard"))
      .finally(() => setLoading(false));
  };

  function changeCutoffLimit(n: number) {
    setCutoffLimit(n);
    load(n);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading) return <SkeletonDashboard />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;
  const monthlyCutoff = data.monthly_cutoff || [];
  const worklist = data.worklist || [];
  const sortedCutoff = [...monthlyCutoff].sort((a, b) => a.bulan.localeCompare(b.bulan));
  const lastCutoff = sortedCutoff[sortedCutoff.length - 1] ?? null;
  const lastCutoffPct = lastCutoff && lastCutoff.total > 0 ? Math.round((lastCutoff.verified / lastCutoff.total) * 100) : 0;

  function exportCutoffCsv() {
    const sorted = [...monthlyCutoff].sort((a, b) => a.bulan.localeCompare(b.bulan));
    saveCsv(
      `laporan-cutoff-${sorted[sorted.length - 1]?.bulan || "snapshot"}.csv`,
      ["Bulan", "Total Action Plan", "Sudah Follow-up", "Belum Follow-up", "Dalam Proses", "Terverifikasi", "Persentase Terverifikasi (%)"],
      sorted.map((m) => {
        const pct = m.total > 0 ? Math.round((m.verified / m.total) * 100) : 0;
        return [m.bulan, m.total, m.followed_up, m.not_followed_up, m.on_progress, m.verified, pct];
      }),
    );
  }

  function kpiLabel(key: string, label: string): string {
    if (!isPIC) return label;
    if (key === "total") return "Total Temuan Saya";
    if (key === "open") return "Belum Closed (Saya)";
    if (key === "overdue") return "Overdue Saya";
    return label;
  }

  function kpiValue(key: string): number {
    if (!data) return 0;
    if (key === "total") return data.total_findings;
    if (key === "open") return data.total_findings - data.closed_count;
    if (key === "overdue") return data.overdue_count;
    if (key === "waiting") return data.findings["Menunggu Verifikasi"] || 0;
    if (key === "closed") return data.closed_count;
    return 0;
  }

  return (
    <div className="dashboard-root space-y-5 animate-fadeIn">
      {/* Header halaman — ringkas, langsung ke data */}
      <section className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="text-2xl font-extrabold leading-tight tracking-tight text-slate-900 lg:text-3xl">
            Selamat datang, <span className="bg-gradient-to-r from-teal-600 via-emerald-500 to-indigo-500 bg-clip-text text-transparent">{user.nama.split(" ")[0]}</span>
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-500">
            Ringkasan kondisi tindak lanjut audit. Klik kartu atau baris untuk langsung membuka data terkait.
          </p>
          <div className="mt-3 flex flex-wrap gap-2 print:hidden">
            {user.role !== "PIC" && (
              <Link to="/findings?new=1" className="btn-primary px-4"><AppIcon name="plus" className="h-4 w-4" />Temuan Baru</Link>
            )}
            {user.role !== "PIC" && (
              <Link to="/findings/import" className="btn-secondary px-4"><AppIcon name="upload" className="h-4 w-4" />Import Temuan</Link>
            )}
            {user.role === "PIC" && (
              <Link to="/findings?due=overdue" className="btn-primary px-4"><AppIcon name="alert" className="h-4 w-4" />Tugas Overdue Saya</Link>
            )}
            <Link to="/notifications" className="btn-secondary px-4"><AppIcon name="bell" className="h-4 w-4" />Notifikasi</Link>
          </div>
        </div>
        {isSuperAdmin && (
          <div className="flex flex-wrap gap-2 print:hidden">
            <button type="button" onClick={() => setShowCustomize((v) => !v)} aria-expanded={showCustomize} className="btn-secondary px-4">
              <AppIcon name="sliders" className="h-4 w-4" /> Atur Tampilan
            </button>
          </div>
        )}
      </section>

      {isSuperAdmin && showCustomize && (
        <section className="glass-panel rounded-xl p-5 print:hidden" aria-label="Atur tampilan dashboard">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">Atur Tampilan Dashboard (Super Admin)</h3>
            <button
              type="button"
              onClick={resetSections}
              className="text-xs font-bold text-teal-700 transition-colors hover:text-teal-800 hover:underline"
            >
              Tampilkan Semua
            </button>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            Pilih seksi yang tampil di dashboard. Pilihan Super Admin tersimpan di server dan langsung diikuti semua pengguna (Auditor &amp; PIC). PIC selalu melihat versi ringkas: KPI &amp; worklist miliknya plus snapshot cut-off terakhir — Laporan Cut-off lengkap dan Analisis khusus Auditor/Admin.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {(Object.keys(SECTION_LABELS) as DashSection[]).map((key) => (
              <label key={key} className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-slate-900/10 bg-slate-900/[0.04] px-3 text-sm font-semibold text-slate-700">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-teal-700"
                  checked={dashSections[key]}
                  onChange={(e) => toggleSection(key, e.target.checked)}
                />
                {SECTION_LABELS[key]}
              </label>
            ))}
          </div>
        </section>
      )}

      {/* OVERDUE ALERT */}
      {dashSections.banner && data.overdue_count > 0 && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-5 py-4 flex items-center gap-3 text-sm">
          <AppIcon name="alert" className="h-6 w-6 shrink-0 text-amber-700" />
          <div className="flex-1 text-amber-900">
            <strong className="text-amber-800 font-bold">{data.overdue_count} tindakan</strong> melewati target tanggal dan belum terverifikasi.
          </div>
          <button
            onClick={() => navigate("/findings?due=overdue")}
            className="flex min-h-[44px] items-center gap-1 px-2 text-amber-800 font-bold hover:text-amber-900 hover:underline text-xs uppercase tracking-wider whitespace-nowrap transition-colors"
          >
            Lihat <AppIcon name="arrowRight" className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* KPI GRID */}
      {dashSections.kpi && (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5 lg:gap-4">
        {KPI_CARDS.map((kpi) => {
          const c = COLOR_MAP[kpi.color];
          return (
            <button
              key={kpi.key}
              onClick={() => navigate(`/findings${kpi.filter ? `?${kpi.filter}` : ""}`)}
              className="group relative overflow-hidden rounded-2xl border border-slate-900/[0.08] bg-gradient-to-b from-white to-slate-50/80 p-3.5 text-left shadow-card transition-all duration-300 hover:-translate-y-1 hover:border-teal-600/30 hover:shadow-pop sm:p-4"
            >
              <div className={`mb-3 flex h-9 w-9 items-center justify-center rounded-lg border ${c.chip} ${c.icon}`}>
                <AppIcon name={kpi.icon} className="h-5 w-5" />
              </div>
              <div className="text-2xs font-bold uppercase tracking-[0.12em] text-slate-500">
                {kpiLabel(kpi.key, kpi.label)}
              </div>
              <div className="mt-1.5 text-3xl font-bold leading-none tabular-nums text-slate-900">
                {kpiValue(kpi.key) || 0}
              </div>
              <div className="mt-2 text-xs leading-relaxed text-slate-500">{kpi.key === "waiting" && user.role !== "PIC" ? "Siap diperiksa Anda" : kpi.hint}</div>
              <span className="absolute right-4 top-4 text-slate-500 opacity-100 transition-opacity duration-200 group-hover:text-teal-700 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100">
                <AppIcon name="arrowRight" className="h-4 w-4" />
              </span>
            </button>
          );
        })}
      </div>
      )}

      {/* WORKLIST */}
      {dashSections.worklist && (
      <Panel
        title={user.role === "PIC" ? "Worklist Saya (Prioritas)" : "Worklist Prioritas"}
        action={
          <Link to="/findings" className="inline-flex min-h-[44px] items-center px-2 text-xs text-teal-700 hover:text-teal-700 hover:underline font-semibold transition-colors">
            Lihat semua
          </Link>
        }
      >
        {worklist.length === 0 ? (
          <EmptyState icon="list" title="Tidak ada action plan aktif." />
        ) : (
          <div className="divide-y divide-slate-900/10">
            {worklist.map((w) => (
              <Link
                key={w.id}
                to={`/findings?open=${encodeURIComponent(w.finding_id)}`}
                className="flex items-center justify-between gap-3 py-3 px-2 -mx-2 rounded-xl hover:bg-slate-900/5 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-slate-700 truncate">{w.judul}</div>
                  <div className="text-xs text-slate-600 truncate">{w.tindakan}</div>
                  <div className="text-xs text-slate-500 mt-0.5">Target: {w.target_tanggal}</div>
                  {user.role !== "PIC" && w.pic_nama && (
                    <div className="text-xs text-slate-500">PIC: {w.pic_nama}</div>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  {w.days_overdue > 0 && (
                    <span className="text-xs font-bold px-2 py-1 rounded-full bg-red-50 text-red-700 border border-red-200">
                      +{w.days_overdue} hari
                    </span>
                  )}
                  <StatusPill text={w.status} />
                </div>
              </Link>
            ))}
          </div>
        )}
      </Panel>
      )}

      {/* MENDEKATI JATUH TEMPO — plan belum terverifikasi dengan target <= 7 hari */}
      {dashSections.worklist && (
      <Panel
        title="Mendekati Jatuh Tempo (7 Hari)"
        action={
          <Link to="/findings?due=soon" className="inline-flex min-h-[44px] items-center px-2 text-xs text-teal-700 hover:text-teal-600 hover:underline font-semibold transition-colors">
            Lihat semua
          </Link>
        }
      >
        {(data.due_soon?.length ?? 0) === 0 ? (
          <EmptyState icon="clock" title="Tidak ada action plan yang mendekati jatuh tempo dalam 7 hari." desc="Semua tindak lanjut memiliki tenggat yang aman untuk minggu ini." />
        ) : (
          <div className="divide-y divide-slate-900/[0.06]">
            {(data.due_soon ?? []).map((w) => (
              <Link
                key={w.id}
                to={`/findings?open=${encodeURIComponent(w.finding_id)}`}
                className="flex items-center justify-between gap-3 rounded-xl px-2 py-3 -mx-2 transition-colors hover:bg-slate-900/[0.04]"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-slate-800">{w.judul}</div>
                  <div className="truncate text-xs text-slate-500">{w.tindakan}</div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    Target: {w.target_tanggal}
                    {user.role !== "PIC" && w.pic_nama ? ` \u00b7 PIC: ${w.pic_nama}` : ""}
                  </div>
                </div>
                <span className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-bold ${w.days_until <= 1 ? "border-red-200 bg-red-50 text-red-700" : "border-amber-200 bg-amber-50 text-amber-700"}`}>
                  {w.days_until <= 0 ? "Hari ini" : w.days_until === 1 ? "Besok" : `${w.days_until} hari lagi`}
                </span>
              </Link>
            ))}
          </div>
        )}
      </Panel>
      )}

      {/* LAPORAN SNAPSHOT CUT-OFF — PIC: snapshot terakhir saja; Auditor/Admin: laporan lengkap */}
      {dashSections.cutoff && (isPIC ? (
      <Panel
        title="Snapshot Cut-off Terakhir"
        action={lastCutoff ? (
          <Link to={`/findings?cutoff=${encodeURIComponent(lastCutoff.bulan)}`} className="inline-flex min-h-[44px] items-center px-2 text-xs text-teal-700 hover:text-teal-700 hover:underline font-semibold transition-colors">
            Lihat temuan saya
          </Link>
        ) : undefined}
      >
        {!lastCutoff ? (
          <EmptyState icon="history" title="Belum ada snapshot cut-off." desc="Data pertama akan terbentuk otomatis pada awal bulan berikutnya." />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-lg font-bold text-slate-900">{lastCutoff.bulan}</span>
              <span className="text-xs text-slate-500">Snapshot bulan terakhir untuk action plan Anda</span>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: "Total Action Plan", value: lastCutoff.total },
                { label: "Sudah Follow-up", value: lastCutoff.followed_up },
                { label: "Dalam Proses", value: lastCutoff.on_progress },
                { label: "Terverifikasi", value: lastCutoff.verified },
              ].map((s) => (
                <div key={s.label} className="rounded-xl border border-slate-900/10 bg-slate-900/[0.04] p-3">
                  <div className="text-2xs font-bold uppercase tracking-wider text-slate-500">{s.label}</div>
                  <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">{s.value}</div>
                </div>
              ))}
            </div>
            <div>
              <div className="mb-1.5 flex justify-between text-xs">
                <span className="text-slate-600">Terverifikasi</span>
                <span className="font-bold text-teal-700 tabular-nums">{lastCutoffPct}%</span>
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-slate-900/10">
                <div className="h-full rounded-full bg-teal-600" style={{ width: `${lastCutoffPct}%` }} />
              </div>
              <p className="mt-2 text-xs text-slate-500">{lastCutoff.not_followed_up} action plan belum follow-up pada snapshot ini.</p>
            </div>
          </div>
        )}
      </Panel>
      ) : (
      <div>
      <Panel
        title="Laporan Snapshot Cut-off"
        action={
          monthlyCutoff.length > 0 ? (
            <div className="flex flex-wrap gap-2 print:hidden">
              <div className="flex overflow-hidden rounded-lg border border-slate-900/10" role="group" aria-label="Jumlah periode cut-off">
                <button type="button" aria-pressed={cutoffLimit === 6} onClick={() => changeCutoffLimit(6)} className={`min-h-[44px] px-3.5 text-sm font-bold transition-colors ${cutoffLimit === 6 ? "bg-teal-700 text-white" : "text-slate-600 hover:bg-slate-900/10"}`}>6 Terakhir</button>
                <button type="button" aria-pressed={cutoffLimit === 60} onClick={() => changeCutoffLimit(60)} className={`min-h-[44px] px-3.5 text-sm font-bold transition-colors ${cutoffLimit === 60 ? "bg-teal-700 text-white" : "text-slate-600 hover:bg-slate-900/10"}`}>Semua</button>
              </div>
              <button type="button" onClick={exportCutoffCsv} className="btn-primary px-4">Unduh CSV</button>
            </div>
          ) : undefined
        }
      >
        {monthlyCutoff.length === 0 ? (
          <EmptyState icon="history" title="Belum ada snapshot cut-off." desc="Data pertama akan terbentuk otomatis pada awal bulan berikutnya." />
        ) : (
          <CutoffReport
            months={monthlyCutoff}
            onOpen={(bulan, group) =>
              navigate(`/findings?cutoff=${encodeURIComponent(bulan)}${group ? `&cutoff_group=${group}` : ""}`)
            }
          />
        )}
      </Panel>
      </div>
      ))}

      {/* ANALISIS & DISTRIBUSI — accordion agar monitoring harian tetap di atas; khusus Auditor/Admin */}
      {dashSections.analysis && !isPIC && (
      <section className="glass-panel rounded-xl" aria-label="Analisis dan distribusi">
        <button
          type="button"
          onClick={() => setShowAnalysis((v) => !v)}
          aria-expanded={showAnalysis}
          className="flex min-h-[44px] w-full items-center justify-between gap-3 px-5 py-4 text-left"
        >
          <span>
            <span className="block text-sm font-bold text-slate-900">Analisis &amp; Distribusi</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">Prioritas, status, area, kategori &amp; level risiko, tren penyelesaian, dan kinerja PIC</span>
          </span>
          <span className={`shrink-0 transition-transform duration-200 ${showAnalysis ? "rotate-180" : ""}`}><AppIcon name="chevronDown" className="h-5 w-5 text-teal-700" /></span>
        </button>
        {showAnalysis && (
          <div className="space-y-5 border-t border-slate-900/[0.08] p-5">
      {/* DISTRIBUTION SECTION */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Panel title="Distribusi Prioritas">
          <p className="mb-3 text-xs leading-relaxed text-slate-500">Tinggi = tindak lanjut segera · Sedang = sesuai target disepakati · Rendah = siklus perbaikan berikutnya.</p>
          <DistributionBars
            total={data.total_findings}
            onSelect={(label) => navigate(`/findings?prioritas=${encodeURIComponent(label)}`)}
            items={[
              { label: "Tinggi", value: data.prioritas.Tinggi || 0, color: "bg-red-500" },
              { label: "Sedang", value: data.prioritas.Sedang || 0, color: "bg-amber-500" },
              { label: "Rendah", value: data.prioritas.Rendah || 0, color: "bg-emerald-500" },
            ]}
          />
        </Panel>

        <Panel title="Distribusi Status Temuan">
          <DistributionBars
            total={data.total_findings}
            onSelect={(label) => navigate(`/findings?status=${encodeURIComponent(label)}`)}
            items={[
              { label: "Open", value: data.findings.Open || 0, color: "bg-blue-500" },
              { label: "In Progress", value: data.findings["In Progress"] || 0, color: "bg-cyan-500" },
              { label: "Menunggu Verifikasi", value: data.findings["Menunggu Verifikasi"] || 0, color: "bg-violet-500" },
              { label: "Perlu Perbaikan", value: data.findings["Perlu Perbaikan"] || 0, color: "bg-amber-500" },
              { label: "Closed", value: data.findings.Closed || 0, color: "bg-emerald-500" },
            ]}
          />
        </Panel>
      </div>

      {/* INTELIJEN TAMBAHAN — per area, kategori risiko, level risiko, tren closed */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Panel title="Temuan per Area (PT)" action={<CsvButton onClick={() => saveCsv(`per-area-${todayStamp()}.csv`, ["Area (PT)", "Jumlah Temuan"], (data.per_area ?? []).map((a) => [a.label, a.n]))} />}>
          {(data.per_area?.length ?? 0) === 0 ? (
            <EmptyState icon="folder" title="Belum ada data area." />
          ) : (
            <DistributionBars
              total={data.total_findings}
              onSelect={(label) => navigate(label.startsWith("(") ? "/findings" : `/findings?nama_pt=${encodeURIComponent(label)}`)}
              items={(data.per_area ?? []).map((a) => ({ label: a.label, value: a.n, color: "bg-teal-500" }))}
            />
          )}
        </Panel>

        <Panel title="Kategori Risiko" action={<CsvButton onClick={() => saveCsv(`per-kategori-risiko-${todayStamp()}.csv`, ["Kategori Risiko", "Jumlah Temuan"], (data.per_tipe_risiko ?? []).map((a) => [a.label, a.n]))} />}>
          {(data.per_tipe_risiko?.length ?? 0) === 0 ? (
            <EmptyState icon="layers" title="Belum ada data kategori risiko." />
          ) : (
            <DistributionBars
              total={data.total_findings}
              onSelect={(label) => navigate(label.startsWith("(") ? "/findings" : `/findings?tipe_risiko=${encodeURIComponent(label)}`)}
              items={(data.per_tipe_risiko ?? []).map((a) => ({ label: a.label, value: a.n, color: "bg-violet-500" }))}
            />
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Panel title="Level Risiko Hasil Audit" action={<CsvButton onClick={() => saveCsv(`per-level-risiko-${todayStamp()}.csv`, ["Level Risiko", "Jumlah Temuan"], (data.per_risk_level ?? []).map((a) => [a.label, a.n]))} />}>
          <p className="mb-3 text-xs leading-relaxed text-slate-500">Level risiko dari hasil pemeriksaan audit (High/Medium/Low) — berbeda dari prioritas tindak lanjut pada panel distribusi prioritas.</p>
          {(data.per_risk_level?.length ?? 0) === 0 ? (
            <EmptyState icon="shieldCheck" title="Belum ada data tingkat risiko." />
          ) : (
            <DistributionBars
              total={data.total_findings}
              onSelect={(label) => navigate(label === "Belum Dinilai" ? "/findings" : `/findings?risk_level=${encodeURIComponent(label)}`)}
              items={(data.per_risk_level ?? []).map((a) => ({
                label: a.label,
                value: a.n,
                color: a.label === "High" ? "bg-red-500" : a.label === "Medium" ? "bg-amber-500" : a.label === "Low" ? "bg-emerald-500" : "bg-slate-500",
              }))}
            />
          )}
        </Panel>

        <Panel title="Tren Penyelesaian (Temuan Closed)">
          {(data.tren_closed?.length ?? 0) === 0 ? (
            <EmptyState icon="check" title="Belum ada temuan yang ditutup (Closed)." />
          ) : (
            <div>
              <div className="relative">
                <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/3 border-t border-dashed border-slate-900/10" />
                <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-2/3 border-t border-dashed border-slate-900/10" />
              <div className="flex h-44 items-end gap-3 overflow-x-auto pb-1" role="img" aria-label="Jumlah temuan closed per bulan">
                {(data.tren_closed ?? []).map((t) => {
                  const maxN = Math.max(1, ...(data.tren_closed ?? []).map((x) => x.n));
                  return (
                    <button
                      key={t.bulan}
                      type="button"
                      onClick={() => navigate("/findings?status=Closed")}
                      title={`Lihat temuan Closed (${formatBulanSingkat(t.bulan)})`}
                      className="flex h-full min-w-[56px] flex-1 flex-col items-center justify-end gap-2 rounded-lg px-1 py-1 transition-colors hover:bg-slate-900/[0.04]"
                    >
                      <span className="text-sm font-bold tabular-nums text-slate-700">{t.n}</span>
                      <span className="block w-full max-w-[56px] rounded-t-md bg-emerald-400/80" style={{ height: `${Math.max(3, (t.n / maxN) * 100)}%` }} />
                      <span className="text-xs text-slate-500">{formatBulanSingkat(t.bulan)}</span>
                    </button>
                  );
                })}
              </div>
              </div>
              <p className="mt-2 text-xs text-slate-500">Klik batang untuk membuka daftar temuan Closed. Skala maks {Math.max(1, ...(data.tren_closed ?? []).map((t) => t.n))} closed/bulan.</p>
            </div>
          )}
        </Panel>
      </div>

      {/* KINERJA PIC & AKTIVITAS */}
      <Panel title={user.role === "PIC" ? "Kinerja Saya" : "Kinerja PIC Teratas"} action={<CsvButton onClick={() => saveCsv(`per-pic-${todayStamp()}.csv`, ["PIC", "Total Action Plan", "Terverifikasi", "Overdue", "Persentase Terverifikasi (%)"], (data.top_pic ?? []).map((pic) => [pic.nama, pic.total, pic.verified, pic.overdue, pic.total > 0 ? Math.round((pic.verified / pic.total) * 100) : 0]))} />}>
          {(data.top_pic?.length ?? 0) === 0 ? (
            <EmptyState icon="grid" title="Belum ada action plan." />
          ) : (
            <div className="space-y-1">
              {(data.top_pic ?? []).map((p, i) => {
                const pct = p.total > 0 ? Math.round((p.verified / p.total) * 100) : 0;
                return (
                  <button
                    key={p.pic_id}
                    type="button"
                    onClick={() => navigate(`/findings?pic_id=${encodeURIComponent(p.pic_id)}`)}
                    title={`Lihat temuan ${p.nama}`}
                    className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-slate-900/[0.04]"
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-teal-200 bg-teal-50 text-xs font-bold tabular-nums text-teal-800">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-slate-700">{p.nama}</span>
                      <span className="mt-1 block h-2 overflow-hidden rounded-full bg-slate-900/10">
                        <span className="block h-full rounded-full bg-teal-600 transition-all duration-500" style={{ width: `${pct}%` }} />
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-sm font-bold tabular-nums text-slate-900">{p.verified}<span className="text-slate-500">/{p.total}</span></span>
                      <span className="block text-xs text-slate-500">
                        terverifikasi{p.overdue > 0 && <span className="ml-1 font-bold text-red-700">· {p.overdue} overdue</span>}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </Panel>


          </div>
        )}
      </section>
      )}

    </div>
  );
}

/* ---- Sub Components ---- */

function csvCell(value: unknown): string {
  let text = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function saveCsv(fileName: string, headers: string[], rows: unknown[][]) {
  const lines = [headers.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))];
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  // Jangan revoke langsung: sebagian browser membatalkan unduhan bila URL objek dicabut sebelum klik diproses.
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function CsvButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} title="Unduh CSV panel ini" className="inline-flex min-h-[44px] items-center px-2 text-xs font-bold text-teal-700 transition-colors hover:text-teal-800 hover:underline">
      CSV
    </button>
  );
}

const todayStamp = () => new Date().toISOString().slice(0, 10);

function Panel({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="glass-panel flex flex-col overflow-hidden rounded-xl">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-slate-900/[0.08] px-4 py-3">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900"><span aria-hidden="true" className="h-4 w-1 shrink-0 rounded-full bg-gradient-to-b from-teal-500 to-indigo-500" />{title}</h3>
        {action}
      </div>
      <div className="flex-1 p-4">{children}</div>
    </div>
  );
}

function DistributionBars({
  items,
  total,
  onSelect,
}: {
  items: { label: string; value: number; color: string }[];
  total: number;
  onSelect?: (label: string) => void;
}) {
  return (
    <div className="space-y-1">
      {items.map((item) => {
        const pct = total > 0 ? Math.round((item.value / total) * 100) : 0;
        const bar = (
          <>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="text-slate-700 font-semibold">{item.label}</span>
              <span className="text-slate-600">
                <strong className="text-slate-900">{item.value}</strong>{" "}
                <span className="text-xs opacity-70">({pct}%)</span>
              </span>
            </div>
            <div className="h-2.5 bg-slate-900/[0.06] rounded-full overflow-hidden border border-slate-900/5">
              <div
                className={`h-full ${item.color} rounded-full transition-all duration-1000 ease-out`}
                style={{ width: `${pct}%` }}
              ></div>
            </div>
          </>
        );
        return onSelect ? (
          <button
            key={item.label}
            type="button"
            onClick={() => onSelect(item.label)}
            title={`Lihat temuan: ${item.label}`}
            className="-mx-2 w-[calc(100%+1rem)] rounded-lg px-2 py-2 text-left transition-colors hover:bg-slate-900/[0.04]"
          >
            {bar}
          </button>
        ) : (
          <div key={item.label} className="px-2 py-2">{bar}</div>
        );
      })}
    </div>
  );
}

const MONTHS_ID_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

/** "2026-11" -> "Nov" untuk label sumbu chart (fallback: teks asli). */
function formatBulanSingkat(period: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(period || "");
  if (!match) return period;
  return MONTHS_ID_SHORT[Number(match[2]) - 1] || period;
}

/**
 * Laporan snapshot cut-off: KPI bulan terakhir, tren % terverifikasi (chart garis SVG),
 * komposisi status per bulan (stacked bar), dan tabel data. Semua bulan/angka bisa
 * diklik untuk membuka daftar temuan sumber data cut-off tersebut (perilaku lama dipertahankan).
 * Chart digambar dari data monthly_cutoff yang sama — tanpa library chart tambahan.
 */
function CutoffReport({
  months,
  onOpen,
}: {
  months: DashboardData["monthly_cutoff"];
  onOpen: (bulan: string, group?: string) => void;
}) {
  const sorted = [...months].sort((a, b) => a.bulan.localeCompare(b.bulan));
  const pctOf = (m: DashboardData["monthly_cutoff"][number]) =>
    m.total > 0 ? Math.round((m.verified / m.total) * 100) : 0;
  const latest = sorted[sorted.length - 1];
  const prev = sorted.length > 1 ? sorted[sorted.length - 2] : null;
  const latestPct = pctOf(latest);
  const delta = prev ? latestPct - pctOf(prev) : null;
  const deltaLabel = !prev
    ? "Bulan pertama dalam snapshot"
    : `${delta !== null && delta > 0 ? "+" : ""}${delta} poin vs ${formatBulan(prev.bulan)}`;
  const maxTotal = Math.max(1, ...sorted.map((m) => m.total));

  // Geometri chart garis (viewBox 720x220)
  const W = 720, H = 220, LEFT = 46, RIGHT = 694, TOP = 20, BASE = 182;
  const xAt = (i: number) =>
    sorted.length === 1 ? (LEFT + RIGHT) / 2 : LEFT + (i * (RIGHT - LEFT)) / (sorted.length - 1);
  const yAt = (p: number) => BASE - (p / 100) * (BASE - TOP);
  const pts = sorted.map((m, i) => ({ m, p: pctOf(m), x: xAt(i), y: yAt(pctOf(m)) }));
  const labelStride = Math.max(1, Math.ceil(sorted.length / 12));
  const summary = `Tren persentase terverifikasi per bulan: ${sorted
    .map((m) => `${formatBulan(m.bulan)} ${pctOf(m)}%`)
    .join(", ")}`;

  const legend = [
    { label: "Terverifikasi", cls: "bg-emerald-400" },
    { label: "Dalam proses", cls: "bg-blue-400" },
    { label: "Sudah follow-up", cls: "bg-teal-400" },
    { label: "Belum follow-up", cls: "bg-amber-400" },
  ];

  return (
    <div className="space-y-6">
      {/* KPI bulan terakhir */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.03] p-3.5">
          <div className="text-2xs font-bold uppercase tracking-[0.12em] text-slate-500">Bulan Terakhir</div>
          <div className="mt-1 text-xl font-bold leading-tight text-slate-900 lg:text-2xl">{formatBulan(latest.bulan)}</div>
          <div className="mt-1 text-xs text-slate-500">dari {sorted.length} bulan snapshot</div>
        </div>
        <div className="rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.03] p-3.5">
          <div className="text-2xs font-bold uppercase tracking-[0.12em] text-slate-500">Terverifikasi</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-700">{latestPct}%</div>
          <div className="mt-1 text-xs text-slate-500">{deltaLabel}</div>
        </div>
        <div className="rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.03] p-3.5">
          <div className="text-2xs font-bold uppercase tracking-[0.12em] text-slate-500">Total Action Plan</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{latest.total}</div>
          <div className="mt-1 text-xs text-slate-500">pada bulan terakhir</div>
        </div>
      </div>

      {/* Chart tren */}
      <section aria-label="Tren persentase terverifikasi per bulan">
        <h4 className="text-sm font-bold text-slate-900">Tren % Terverifikasi per Bulan</h4>
        <p className="mt-0.5 text-xs text-slate-500">Semakin tinggi garis, semakin banyak action plan terverifikasi pada snapshot bulan tersebut.</p>
        {/* Mode mobile: batang horizontal sederhana, tanpa scroll menyamping */}
        <div className="mt-3 space-y-1.5 sm:hidden" role="img" aria-label={summary}>
          {pts.map((p) => (
            <div key={p.m.bulan} className="flex items-center gap-3 text-xs">
              <span className="w-10 shrink-0 font-semibold text-slate-600">{formatBulanSingkat(p.m.bulan)}</span>
              <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-900/10">
                <span className="block h-full rounded-full bg-teal-600" style={{ width: `${p.p}%` }} />
              </span>
              <span className="w-10 shrink-0 text-right tabular-nums text-teal-800">{p.p}%</span>
            </div>
          ))}
        </div>
        <div className="mt-3 hidden overflow-x-auto pb-1 sm:block">
          <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full min-w-[560px]" role="img" aria-label={summary}>
            <title>{summary}</title>
            {[0, 25, 50, 75, 100].map((g) => {
              const y = yAt(g);
              return (
                <g key={g}>
                  <line x1={LEFT} y1={y} x2={RIGHT} y2={y} stroke="rgba(15,23,42,0.08)" strokeWidth="1" />
                  <text x={LEFT - 8} y={y + 4} textAnchor="end" fontSize="11" fill="#64748B">{g}%</text>
                </g>
              );
            })}
            {pts.length > 1 && (
              <>
                <path
                  d={`M ${pts[0].x} ${BASE} ${pts.map((p) => `L ${p.x} ${p.y}`).join(" ")} L ${pts[pts.length - 1].x} ${BASE} Z`}
                  fill="rgba(13,148,136,0.10)"
                />
                <polyline
                  points={pts.map((p) => `${p.x},${p.y}`).join(" ")}
                  fill="none"
                  stroke="#0D9488"
                  strokeWidth="3"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </>
            )}
            <line x1={LEFT} y1={BASE} x2={RIGHT} y2={BASE} stroke="rgba(15,23,42,0.18)" strokeWidth="1.5" />
            {pts.map((p, i) => (
              <g key={p.m.bulan}>
                <circle cx={p.x} cy={p.y} r="5" fill="#FFFFFF" stroke="#0D9488" strokeWidth="2.5" />
                {sorted.length <= 12 && (
                  <text x={p.x} y={Math.max(14, p.y - 12)} textAnchor="middle" fontSize="12" fontWeight="700" fill="#0F766E">{p.p}%</text>
                )}
                {i % labelStride === 0 && (
                  <text x={p.x} y={BASE + 24} textAnchor="middle" fontSize="11" fill="#64748B">{formatBulanSingkat(p.m.bulan)}</text>
                )}
              </g>
            ))}
          </svg>
        </div>
      </section>

      {/* Stacked bar komposisi */}
      <section aria-label="Komposisi status action plan per bulan" className="hidden sm:block">
        <h4 className="text-sm font-bold text-slate-900">Komposisi Status per Bulan</h4>
        <p className="mt-0.5 text-xs text-slate-500">Tiap batang = total action plan bulan itu. Klik batang untuk membuka daftar sumber data bulan tersebut.</p>
        <div className="mt-3 overflow-x-auto pb-1">
          <div
            className="relative grid min-w-[560px] items-end gap-3"
            style={{ gridTemplateColumns: `repeat(${sorted.length}, minmax(0, 1fr))` }}
          >
            <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/3 border-t border-dashed border-slate-900/15" />
            <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-2/3 border-t border-dashed border-slate-900/15" />
            {sorted.map((m) => (
              <button
                key={m.bulan}
                type="button"
                onClick={() => onOpen(m.bulan)}
                title={`Lihat sumber data cut-off ${formatBulan(m.bulan)}`}
                aria-label={`Buka sumber data cut-off ${formatBulan(m.bulan)}`}
                className="group flex flex-col items-center justify-end gap-2 rounded-lg px-1 py-1.5 transition-colors hover:bg-slate-900/[0.04]"
              >
                <span className="text-sm font-bold tabular-nums text-slate-700">{m.total}</span>
                <span className="flex h-44 w-full max-w-[72px] flex-col justify-end overflow-hidden rounded-md bg-slate-900/[0.04]">
                  {[
                    { v: m.not_followed_up, c: "bg-amber-400" },
                    { v: m.followed_up, c: "bg-teal-400" },
                    { v: m.on_progress, c: "bg-blue-400" },
                    { v: m.verified, c: "bg-emerald-400" },
                  ]
                    .filter((s) => s.v > 0)
                    .map((s, idx) => (
                      <span
                        key={idx}
                        className={`${s.c} block w-full border-t-2 border-surface first:border-t-0`}
                        style={{ height: `${(s.v / maxTotal) * 100}%` }}
                      />
                    ))}
                </span>
                <span className="text-xs text-slate-500 transition-colors group-hover:text-slate-700">{formatBulanSingkat(m.bulan)}</span>
              </button>
            ))}
          </div>
        </div>
        <p className="mt-2 text-xs text-slate-500">Skala batang: maks {maxTotal} action plan per bulan.</p>
        <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5" aria-label="Legenda komposisi">
          {legend.map((l) => (
            <li key={l.label} className="flex items-center gap-1.5 text-xs text-slate-600">
              <span className={`h-2.5 w-2.5 rounded-full ${l.cls}`} aria-hidden="true" />
              {l.label}
            </li>
          ))}
        </ul>
      </section>

      {/* Tabel data */}
      <section aria-label="Tabel data cut-off">
        <h4 className="text-sm font-bold text-slate-900">Tabel Data Cut-off</h4>
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-900/[0.08]">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-slate-900/[0.08] bg-slate-900/[0.03]">
              <tr>
                <th scope="col" className="th">Bulan</th>
                <th scope="col" className="th text-right">Total</th>
                <th scope="col" className="th hidden text-right md:table-cell">Sudah Follow-up</th>
                <th scope="col" className="th hidden text-right md:table-cell">Belum Follow-up</th>
                <th scope="col" className="th hidden text-right md:table-cell">Dalam Proses</th>
                <th scope="col" className="th text-right">Terverifikasi</th>
                <th scope="col" className="th text-right">Terverifikasi %</th>
                <th scope="col" className="th hidden text-right md:table-cell" title="Perubahan poin persentase terverifikasi vs bulan sebelumnya secara kronologis">Δ Poin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-900/10">
              {sorted.map((m, idx) => ({ m, idx })).reverse().map(({ m, idx }) => {
                const pct = pctOf(m);
                const prevM = idx > 0 ? sorted[idx - 1] : null;
                const deltaPoin = prevM ? pct - pctOf(prevM) : null;
                const numButton = (group: string, value: number, cls: string, label: string) => (
                  <button
                    type="button"
                    onClick={() => onOpen(m.bulan, group || undefined)}
                    title={`Lihat temuan ${label.toLowerCase()} pada cut-off ${formatBulan(m.bulan)}`}
                    className={`inline-flex min-h-[44px] w-full items-center justify-end tabular-nums font-semibold transition-colors hover:text-slate-900 ${cls}`}
                  >
                    {value}
                  </button>
                );
                return (
                  <tr key={m.bulan} className="transition-colors hover:bg-slate-900/[0.03]">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => onOpen(m.bulan)}
                        title={`Lihat sumber data cut-off ${formatBulan(m.bulan)}`}
                        className="inline-flex min-h-[44px] items-center font-bold text-teal-700 transition-colors hover:text-teal-800 hover:underline"
                      >
                        {formatBulan(m.bulan)}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right">{numButton("", m.total, "text-slate-900", "Total action plan")}</td>
                    <td className="hidden px-4 py-3 text-right md:table-cell">{numButton("followed", m.followed_up, "text-teal-700", "Sudah follow-up")}</td>
                    <td className="hidden px-4 py-3 text-right md:table-cell">{numButton("not_followed", m.not_followed_up, "text-amber-700", "Belum follow-up")}</td>
                    <td className="hidden px-4 py-3 text-right md:table-cell">{numButton("on_progress", m.on_progress, "text-blue-700", "Dalam proses")}</td>
                    <td className="px-4 py-3 text-right">{numButton("verified", m.verified, "text-emerald-700", "Terverifikasi")}</td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-emerald-700">{pct}%</td>
                    <td className="hidden px-4 py-3 text-right tabular-nums md:table-cell">
                      {deltaPoin === null ? (
                        <span className="text-slate-500">—</span>
                      ) : (
                        <span className={deltaPoin > 0 ? "font-bold text-emerald-700" : deltaPoin < 0 ? "font-bold text-red-700" : "text-slate-500"}>
                          {deltaPoin > 0 ? `+${deltaPoin}` : deltaPoin}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Klik bulan, batang, atau angka untuk membuka daftar temuan sumber data snapshot cut-off tersebut.
          Filter mengikuti status action plan <em>saat cut-off</em>, bukan status temuan saat ini.
        </p>
      </section>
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

function SkeletonDashboard() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-32 rounded-xl bg-slate-900/5 border border-slate-900/10" />
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
        {[...Array(5)].map((_, i) => (
          <div key={i} className="h-32 rounded-xl bg-slate-900/5 border border-slate-900/10" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {[...Array(2)].map((_, i) => (
          <div key={i} className="h-64 rounded-xl bg-slate-900/5 border border-slate-900/10" />
        ))}
      </div>
    </div>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="glass-panel rounded-xl p-6 text-red-800 border-red-200 bg-red-50 flex items-center justify-between">
      <div className="flex items-center gap-3">
        <AppIcon name="alert" className="h-6 w-6 shrink-0 text-red-700" />
        <span className="font-semibold">{message}</span>
      </div>
      <button onClick={onRetry} className="btn-danger px-5">
        Coba Lagi
      </button>
    </div>
  );
}
