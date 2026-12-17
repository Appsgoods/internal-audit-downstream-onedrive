import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { fmtDateTime, waktuRelatif } from "../lib/format";
import { emitNotificationsChanged, notify } from "../lib/toast";
import AppIcon, { Spinner, type IconName } from "../components/icons";
import EmptyState from "../components/EmptyState";

type NotificationItem = {
  id: string;
  finding_id: string | null;
  action_plan_id?: string | null;
  type: string;
  title: string;
  message: string;
  is_read: number;
  created_at: string;
};

const TYPE_LABELS: Record<string, string> = {
  OVERDUE: "Overdue",
  DUE_SOON: "Jatuh tempo",
  SUBMISSION: "Menunggu verifikasi",
  VERIFIED: "Terverifikasi",
  RETURNED: "Perlu perbaikan",
  PLAN_ASSIGNED: "Penugasan",
  ASSIGNMENT: "Penugasan",
  FINDING_CLOSED: "Temuan ditutup",
  FINDING_REVISION: "Revisi temuan",
  FINDING_REOPENED: "Dibuka kembali",
  COMMENT: "Komentar",
  REGISTRATION: "Registrasi PIC",
  EVIDENCE_UPLOADED: "Bukti baru",
};

// Ikon + warna per jenis notifikasi agar deretan daftar terbaca sekilas,
// bukan baris teks polos yang kaku.
const TYPE_STYLE: Record<string, { icon: IconName; cls: string }> = {
  OVERDUE: { icon: "alert", cls: "border-red-200 bg-red-50 text-red-700" },
  DUE_SOON: { icon: "clock", cls: "border-amber-200 bg-amber-50 text-amber-700" },
  SUBMISSION: { icon: "eye", cls: "border-violet-200 bg-violet-50 text-violet-700" },
  VERIFIED: { icon: "check", cls: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  RETURNED: { icon: "chat", cls: "border-amber-200 bg-amber-50 text-amber-700" },
  PLAN_ASSIGNED: { icon: "list", cls: "border-teal-200 bg-teal-50 text-teal-700" },
  ASSIGNMENT: { icon: "list", cls: "border-teal-200 bg-teal-50 text-teal-700" },
  FINDING_CLOSED: { icon: "shieldCheck", cls: "border-teal-200 bg-teal-50 text-teal-700" },
  FINDING_REVISION: { icon: "fileText", cls: "border-blue-200 bg-blue-50 text-blue-700" },
  FINDING_REOPENED: { icon: "history", cls: "border-violet-200 bg-violet-50 text-violet-700" },
  COMMENT: { icon: "chat", cls: "border-teal-200 bg-teal-50 text-teal-700" },
  REGISTRATION: { icon: "user", cls: "border-violet-200 bg-violet-50 text-violet-700" },
  EVIDENCE_UPLOADED: { icon: "paperclip", cls: "border-emerald-200 bg-emerald-50 text-emerald-700" },
};
const TYPE_DEFAULT = { icon: "bell" as IconName, cls: "border-slate-900/10 bg-slate-900/[0.05] text-slate-600" };

export default function Notifications() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const navigate = useNavigate();

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    api<{ data: NotificationItem[]; unread: number }>("/api/notifications")
      .then((res) => {
        setItems(res.data || []);
        setUnread(res.unread || 0);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Gagal memuat notifikasi"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  // Klik harus langsung terasa: request tandai-baca dikirim tanpa menunggu
  // (dulu di-await dulu — bila jaringan lambat/gantung, navigasi tidak jalan
  // dan baris terasa "tidak bisa diklik").
  function openItem(item: NotificationItem) {
    if (!item.is_read) {
      setItems((prev) => prev.map((n) => n.id === item.id ? { ...n, is_read: 1 } : n));
      setUnread((u) => Math.max(0, u - 1));
      api(`/api/notifications/${item.id}/read`, { method: "PATCH" }).then(() => emitNotificationsChanged(), () => emitNotificationsChanged());
    }
    if (item.finding_id) {
      navigate(`/findings?open=${encodeURIComponent(item.finding_id)}`);
    } else {
      notify.info("Notifikasi ditandai telah dibaca");
    }
  }

  async function markAll() {
    try {
      await api("/api/notifications/read-all", { method: "PATCH" });
      emitNotificationsChanged();
      setItems((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
      setUnread(0);
      notify.success("Semua notifikasi ditandai telah dibaca");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Gagal menandai semua notifikasi");
    }
  }

  const shown = unreadOnly ? items.filter((n) => !n.is_read) : items;

  return (
    <div className="space-y-5 animate-fadeIn">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="sr-only">Pusat Notifikasi</h2>
          <p className="mt-1 text-sm text-slate-500">{unread} belum dibaca · menampilkan {shown.length} dari {items.length} notifikasi terakhir</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-slate-900/10 bg-slate-900/[0.04] px-3 text-sm font-semibold text-slate-700">
            <input type="checkbox" className="h-4 w-4 accent-teal-700" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />
            Hanya yang belum dibaca
          </label>
          <button type="button" onClick={markAll} disabled={unread === 0} className="btn-secondary px-4 disabled:opacity-50">
            Tandai semua dibaca
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="glass-panel flex items-center justify-between gap-3 rounded-xl border-red-200 bg-red-50 p-4 text-red-800">
          <span className="text-sm font-semibold">{error}</span>
          <button type="button" onClick={load} className="btn-secondary px-4">Coba Lagi</button>
        </div>
      )}

      <div className="glass-panel overflow-hidden rounded-xl">
        {loading ? (
          <div className="flex items-center justify-center gap-2 p-10 text-slate-600"><Spinner className="h-5 w-5 text-teal-700" />Memuat notifikasi…</div>
        ) : shown.length === 0 ? (
          <EmptyState
            icon="bell"
            title={unreadOnly ? "Tidak ada notifikasi yang belum dibaca." : "Belum ada notifikasi."}
            desc={unreadOnly ? "Semua notifikasi sudah Anda baca. Hilangkan centang filter untuk melihat semuanya." : "Notifikasi tugas, pengingat jatuh tempo, dan hasil verifikasi akan muncul di sini."}
          />
        ) : (
          <div className="divide-y divide-slate-900/[0.08]">
            {shown.map((n) => {
              const s = TYPE_STYLE[n.type] ?? TYPE_DEFAULT;
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => openItem(n)}
                  className={`flex w-full cursor-pointer gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-slate-900/[0.05] ${
                    n.is_read ? "" : "bg-teal-50 shadow-unread"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${s.cls}`}
                  >
                    <AppIcon name={s.icon} className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-sm font-bold leading-snug text-slate-900">{n.title}</span>
                      <span className={`rounded-full border px-2 py-0.5 text-2xs font-bold ${s.cls}`}>
                        {TYPE_LABELS[n.type] ?? n.type.replace(/_/g, " ")}
                      </span>
                      {!n.is_read && (
                        <span className="rounded-full bg-teal-700 px-2 py-0.5 text-2xs font-bold text-white">Baru</span>
                      )}
                      <span
                        className="ml-auto flex shrink-0 items-center gap-1 text-xs text-slate-500"
                        title={fmtDateTime(n.created_at)}
                      >
                        <AppIcon name="clock" className="h-3.5 w-3.5" />
                        {waktuRelatif(n.created_at)}
                      </span>
                    </span>
                    <span className="mt-0.5 block break-words text-sm leading-snug text-slate-600">{n.message}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
