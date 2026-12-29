import { useEffect, useRef, useState, type ReactNode, type FormEvent } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { api, setToken } from "../lib/api";
import { fmtDateTime, waktuRelatif } from "../lib/format";
import { useFocusTrap } from "../lib/focusTrap";
import { emitNotificationsChanged, NOTIF_CHANGED_EVENT, notify } from "../lib/toast";
import AppIcon, { type IconName } from "./icons";
import ErrorBoundary from "./ErrorBoundary";
import type { User } from "../types";

type NotificationItem = {
  id: string;
  finding_id: string | null;
  type: string;
  title: string;
  message: string;
  is_read: number;
  created_at: string;
};

const NAV_GROUPS = ["Ringkasan", "Sistem"] as const;
type NavGroup = (typeof NAV_GROUPS)[number];

const NAV_ITEMS: { to: string; label: string; icon: IconName; end: boolean; group: NavGroup; roles: string[] }[] = [
  { to: "/", label: "Dashboard", icon: "grid", end: true, group: "Ringkasan", roles: ["Admin", "Auditor", "PIC"] },
  { to: "/findings", label: "Temuan", icon: "list", end: true, group: "Ringkasan", roles: ["Admin", "Auditor", "PIC"] },
  { to: "/findings/import", label: "Import Temuan", icon: "upload", end: false, group: "Sistem", roles: ["Admin", "Auditor"] },
  { to: "/stock-atk", label: "Stock ATK", icon: "package", end: false, group: "Sistem", roles: ["Admin", "Auditor", "PIC"] },
  { to: "/petty-cash", label: "Petty Cash", icon: "wallet", end: false, group: "Sistem", roles: ["Admin", "Auditor"] },
  { to: "/cash-opname", label: "Cash Opname", icon: "calculator", end: false, group: "Sistem", roles: ["Admin", "Auditor"] },
  { to: "/audit-logs", label: "Jejak Audit", icon: "fileText", end: false, group: "Sistem", roles: ["Admin", "Auditor"] },
  { to: "/admin", label: "Admin", icon: "sliders", end: false, group: "Sistem", roles: ["Admin"] },
];

// Judul header memakai bahasa yang sama dengan label menu di sidebar.
const PAGE_SUBTITLES: Record<string, string> = {
  "/": "Ringkasan tindak lanjut audit",
  "/findings": "Kelola temuan & action plan",
  "/findings/import": "Import massal dari Excel/CSV",
  "/audit-logs": "Semua aktivitas tercatat",
  "/notifications": "Pusat notifikasi Anda",
  "/admin": "Pengguna, backup & penetapan PIC",
};

const PAGE_META: Record<string, string> = {
  "/": "Dashboard",
  "/findings": "Daftar Temuan",
  "/findings/import": "Import Temuan",
  "/audit-logs": "Jejak Audit",
  "/notifications": "Pusat Notifikasi",
  "/stock-atk": "Stock ATK",
  "/petty-cash": "Buku Petty Cash",
  "/cash-opname": "Cash Opname",
  "/admin": "Pengaturan Admin",
};

export default function Layout({ user, onLogout, onUserUpdated, children }: { user: User; onLogout: () => void; onUserUpdated?: (u: User) => void; children: ReactNode; }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [pendingPicCount, setPendingPicCount] = useState(0);
  const [waitingPlanCount, setWaitingPlanCount] = useState(0);
  const [showPassword, setShowPassword] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const location = useLocation();
  const meta = PAGE_META[location.pathname] ?? "IA-DS";

  useEffect(() => {
    if (!sidebarOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setSidebarOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sidebarOpen]);

  // Lencana antrean: PIC menunggu persetujuan (Admin) & plan menunggu verifikasi.
  useEffect(() => {
    if (user.role !== "Admin" && user.role !== "Auditor") return;
    let active = true;
    async function loadBadges() {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await api<{ plans_waiting?: number }>("/api/dashboard");
        if (active) setWaitingPlanCount(r.plans_waiting || 0);
      } catch { /* abaikan */ }
      if (user.role === "Admin") {
        try {
          const r = await api<{ data: { is_active: number; email?: string }[] }>("/api/admin/users");
          // Akun sistem placeholder "PIC Belum Ditentukan" selalu nonaktif dan
          // bukan pendaftar — jangan dihitung sebagai antrean persetujuan.
          if (active) setPendingPicCount((r.data || []).filter((u) => u.is_active !== 1 && u.email !== "belum-ditentukan@ia-ds.internal").length);
        } catch { /* abaikan */ }
      }
    }
    void loadBadges();
    const timer = window.setInterval(() => { void loadBadges(); }, 60000);
    const onVisible = () => { if (document.visibilityState === "visible") void loadBadges(); };
    function onChanged() { void loadBadges(); }
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener(NOTIF_CHANGED_EVENT, onChanged);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener(NOTIF_CHANGED_EVENT, onChanged);
    };
  }, [user.role, location.pathname]);
  

  return (
    <div className="app-shell">
      <a href="#konten-utama" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[130] focus:inline-flex focus:min-h-[44px] focus:items-center focus:rounded-lg focus:bg-teal-700 focus:px-4 focus:text-sm focus:font-semibold focus:text-white">
        Lewati ke konten utama
      </a>

      {/* Sidebar */}
      <aside className={`fixed lg:relative inset-y-0 left-0 z-50 w-[240px] overflow-hidden border-r border-white/10 bg-gradient-to-b from-deep via-slate-900 to-slate-950 text-slate-200 shadow-pop flex flex-col transition-transform duration-300 print:hidden ${sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}`}>
        <div aria-hidden="true" className="pointer-events-none absolute -left-20 -top-20 h-48 w-48 rounded-full bg-teal-400/20 blur-3xl animate-aurora" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 -right-16 h-52 w-52 rounded-full bg-indigo-500/20 blur-3xl animate-floaty" />
        <div className="relative z-10 flex items-center gap-2.5 border-b border-white/10 px-4 py-3.5">
          {logoError ? (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 border border-white/20 text-sm font-bold text-teal-300">
              IA
            </div>
          ) : (
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 p-1">
              <img
                src="/assets/logo.png"
                alt="Logo"
                className="h-full w-full object-contain"
                onError={() => setLogoError(true)}
              />
            </span>
          )}
          <div className={`min-w-0`}>
            <div className="text-base font-bold leading-tight tracking-wide text-white">IA-DS</div>
            <div className="text-2xs uppercase tracking-[0.18em] font-bold leading-tight text-teal-300">Downstream</div>
          </div>
        </div>

        <nav className="relative z-10 flex-1 overflow-y-auto px-2.5 py-3" aria-label="Navigasi utama">
          {NAV_GROUPS.map((group) => {
            const items = NAV_ITEMS.filter((i) => i.group === group && i.roles.includes(user.role));
            if (items.length === 0) return null;
            return (
              <div key={group} className="mb-5 last:mb-0">
                <div className={`px-2.5 pb-1.5 text-2xs font-bold uppercase tracking-[0.14em] text-slate-400`}>
                  {group}
                </div>
                <div className="space-y-1">
                  {items.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      onClick={() => setSidebarOpen(false)}
                      className={({ isActive }) =>
                        `flex min-h-[44px] items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-semibold transition-all duration-200 ${
                          isActive
                            ? "bg-gradient-to-r from-teal-500 to-emerald-500 text-white shadow-glow"
                            : "text-slate-300 hover:bg-white/10 hover:text-white hover:translate-x-0.5"
                        }`
                      }
                    >
                      <AppIcon name={item.icon} className="h-[18px] w-[18px] shrink-0" />
                      <span>{item.label}</span>
                      {item.to === "/admin" && pendingPicCount > 0 && (
                        <span className="ml-auto rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold text-white shadow-sm" aria-label={`${pendingPicCount} akun menunggu persetujuan`}>{pendingPicCount > 99 ? "99+" : pendingPicCount}</span>
                      )}
                      {item.to === "/findings" && waitingPlanCount > 0 && (
                        <span className="ml-auto rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-amber-950 shadow-sm" aria-label={`${waitingPlanCount} action plan menunggu verifikasi`}>{waitingPlanCount > 99 ? "99+" : waitingPlanCount}</span>
                      )}
                    </NavLink>
                  ))}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="relative z-10 border-t border-white/10 px-4 py-3 text-[10px] leading-relaxed text-slate-400">
          <span className="font-bold tracking-wide text-slate-300">IA-DS v1.0.0</span> · Edisi 2026
          <span className="block text-slate-500">Internal Audit — Downstream</span>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="app-main-col flex-1 flex flex-col min-w-0 relative z-10">
        <header className="sticky top-0 z-30 flex min-h-[60px] items-center justify-between gap-3 border-b border-slate-900/[0.08] bg-surface/80 px-4 py-2 backdrop-blur-xl print:hidden sm:px-5 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button onClick={() => setSidebarOpen(true)} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-900/10 bg-slate-900/[0.04] text-slate-900 transition-all duration-150 hover:bg-slate-900/[0.09] active:scale-[0.98] lg:hidden" aria-label="Buka menu"><AppIcon name="menu" className="h-5 w-5" /></button>
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold leading-tight text-slate-900 lg:text-lg">{meta}</h1>
              <p className="hidden truncate text-[11px] leading-tight text-slate-500 md:block">{PAGE_SUBTITLES[location.pathname] ?? "Internal Audit — Downstream"}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <CommandPalette user={user} />
            <NotificationsBell />
            <ProfileMenu
              user={user}
              onEditProfile={() => setShowProfile(true)}
              onChangePassword={() => setShowPassword(true)}
              onLogout={onLogout}
            />
          </div>
        </header>

        <main id="konten-utama" tabIndex={-1} className="flex-1 overflow-y-auto outline-none">
          <div key={location.pathname} className="animate-fadeIn mx-auto w-full max-w-[1440px] p-4 sm:p-5 lg:p-6">
            <ErrorBoundary resetKeys={[location.pathname]}>
              {children}
            </ErrorBoundary>
          </div>
        </main>
      </div>
      
      {/* Mobile Backdrop */}
      {sidebarOpen && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-40 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {showPassword && <PasswordModal onClose={() => setShowPassword(false)} onChanged={onLogout} />}
      {showProfile && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onUpdated={(u) => { onUserUpdated?.(u); setShowProfile(false); }}
        />
      )}
    </div>
  );
}

// Menu profil di kepala halaman (kanan lonceng notifikasi): satu tempat
// bernama Pengaturan berisi Edit Profil, Ganti Password, dan Keluar.
// Menggantikan tumpukan tombol akun di bawah sidebar.
function ProfileMenu({ user, onEditProfile, onChangePassword, onLogout }: {
  user: User;
  onEditProfile: () => void;
  onChangePassword: () => void;
  onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const location = useLocation();

  useEffect(() => { setOpen(false); }, [location.pathname]);
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const initials = user.nama.split(/\s+/).filter(Boolean).map((s) => s[0]).slice(0, 2).join("").toUpperCase();
  const roleLabel = user.role === "Admin" ? "Super Admin" : user.role;
  const itemClass = "flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-900/[0.06] hover:text-slate-900";

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Profil dan pengaturan akun"
        className="flex min-h-[44px] items-center gap-2 rounded-full border border-slate-900/10 bg-slate-900/[0.04] py-1 pl-1 pr-2 text-slate-800 transition-colors hover:bg-slate-900/[0.09]"
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-teal-200 bg-teal-50 text-xs font-bold text-teal-800">{initials}</span>
        <span className="hidden max-w-[150px] text-left leading-tight sm:block">
          <span className="block truncate text-xs font-bold text-slate-900">{user.nama}</span>
          <span className="block truncate text-[10px] font-semibold uppercase tracking-wide text-teal-700">{roleLabel}{user.departemen ? ` \u00b7 ${user.departemen}` : ""}</span>
        </span>
        <span className={`shrink-0 text-slate-500 transition-transform duration-200 ${open ? "rotate-180" : ""}`}><AppIcon name="chevronDown" className="h-4 w-4" /></span>
      </button>

      {open && (
        <div role="menu" aria-label="Pengaturan akun" className="animate-fadeIn absolute right-0 top-full z-50 mt-2 w-72 rounded-xl border border-slate-900/10 bg-surface p-2 shadow-pop">
          <div className="flex items-center gap-2.5 border-b border-slate-900/[0.08] px-3 pb-2.5 pt-2">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-teal-200 bg-teal-50 text-sm font-bold text-teal-800">{initials}</span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-bold text-slate-900">{user.nama}</span>
              <span className="block truncate text-xs text-slate-500">{user.email}</span>
              <span className="block truncate text-[11px] font-semibold uppercase tracking-wide text-teal-700">{roleLabel}{user.departemen ? ` \u00b7 ${user.departemen}` : " \u00b7 Departemen belum diatur"}</span>
            </span>
          </div>
          <div className="pt-1">
            <span className="block px-3 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">Pengaturan</span>
            <button type="button" role="menuitem" className={itemClass} onClick={() => { setOpen(false); onEditProfile(); }}>
              <AppIcon name="user" className="h-4 w-4 shrink-0" /> Edit Profil
            </button>
            <button type="button" role="menuitem" className={itemClass} onClick={() => { setOpen(false); onChangePassword(); }}>
              <AppIcon name="keyRound" className="h-4 w-4 shrink-0" /> Ganti Password
            </button>
            <div className="mx-2 my-1.5 border-t border-slate-900/[0.08]" />
            <button type="button" role="menuitem" className={`${itemClass} !text-red-600 hover:!bg-red-50 hover:!text-red-700`} onClick={onLogout}>
              <AppIcon name="logOut" className="h-4 w-4 shrink-0" /> Keluar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

type PaletteFinding = { id: string; nomor?: string; judul: string; nama_pt?: string; status?: string };
type PaletteItem = { id: string; group: string; label: string; hint: string; icon: IconName; run: () => void };

/**
 * Palet perintah (Ctrl+K): cari temuan berdasarkan kata kunci dan lompat ke
 * halaman/aksi umum. Menggantikan kotak pencarian header lama yang
 * menduplikasi pencarian di halaman Temuan.
 */
function CommandPalette({ user }: { user: User }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [findingItems, setFindingItems] = useState<PaletteFinding[]>([]);
  const navigate = useNavigate();
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(open, panelRef);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (open) { setQuery(""); setActive(0); setFindingItems([]); }
  }, [open]);

  // Escape menutup palet pada fase tangkap dan berhenti merambat, supaya
  // handler Escape di belakang (detail/modal) tidak ikut terpicu.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  useEffect(() => { setActive(0); }, [query]);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < 2) { setFindingItems([]); return; }
    let alive = true;
    const timer = window.setTimeout(() => {
      api<{ data: PaletteFinding[] }>(`/api/findings?q=${encodeURIComponent(q)}&page=1`)
        .then((r) => { if (alive) setFindingItems((r.data || []).slice(0, 8)); })
        .catch(() => { if (alive) setFindingItems([]); });
    }, 250);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [open, query]);

  const staticItems: PaletteItem[] = [
    ...NAV_ITEMS.filter((i) => i.roles.includes(user.role)).map((i) => ({
      id: `nav-${i.to}`, group: "Navigasi", label: i.label, hint: i.to === "/" ? "Dashboard" : i.to, icon: i.icon,
      run: () => navigate(i.to),
    })),
    ...(user.role !== "PIC" ? [{
      id: "action-new", group: "Aksi", label: "Temuan Baru", hint: "Buat temuan manual", icon: "plus" as IconName,
      run: () => navigate("/findings?new=1"),
    }] : []),
    { id: "nav-notifications", group: "Navigasi", label: "Pusat Notifikasi", hint: "/notifications", icon: "bell" as IconName, run: () => navigate("/notifications") },
  ];

  const q = query.trim().toLowerCase();
  const navMatches = staticItems.filter((i) => !q || i.label.toLowerCase().includes(q) || i.hint.toLowerCase().includes(q));
  const findingMatches: PaletteItem[] = q.length >= 2
    ? findingItems.map((f) => ({
        id: `finding-${f.id}`, group: "Temuan", label: f.judul,
        hint: [f.nomor, f.nama_pt, f.status].filter(Boolean).join(" \u00b7 ") || "Temuan",
        icon: "fileText" as IconName,
        run: () => navigate(`/findings?open=${encodeURIComponent(f.id)}`),
      }))
    : [];
  const items = [...findingMatches, ...navMatches];
  const groups: { label: string; items: PaletteItem[]; offset: number }[] = [];
  if (findingMatches.length) groups.push({ label: "Temuan", items: findingMatches, offset: 0 });
  if (navMatches.length) groups.push({ label: "Perintah", items: navMatches, offset: findingMatches.length });

  function choose(item: PaletteItem) { setOpen(false); item.run(); }
  function onInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (items.length ? Math.min(a + 1, items.length - 1) : 0)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); const it = items[active]; if (it) choose(it); }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Telusuri temuan dan perintah (Ctrl+K)"
        className="flex min-h-[44px] items-center gap-2 rounded-full border border-slate-900/10 bg-slate-900/[0.04] px-3 text-slate-500 transition-colors hover:bg-slate-900/[0.08] hover:text-slate-800"
      >
        <AppIcon name="search" className="h-4 w-4 shrink-0" />
        <span className="hidden text-sm md:inline">Telusuri…</span>
        <kbd className="hidden rounded-md border border-slate-900/10 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-500 shadow-sm lg:inline-block">Ctrl K</kbd>
      </button>

      {open && (
        <div className="fixed inset-0 z-[130] flex items-start justify-center px-4 pt-[12vh] print:hidden" role="dialog" aria-modal="true" aria-label="Telusuri temuan dan perintah">
          <div className="absolute inset-0 bg-slate-900/45 backdrop-blur-sm" onClick={() => setOpen(false)} />
          <div ref={panelRef} className="animate-dropIn relative w-full max-w-xl overflow-hidden rounded-3xl border border-slate-900/10 bg-surface shadow-pop">
            <div className="flex items-center gap-2 border-b border-slate-900/[0.08] px-4">
              <AppIcon name="search" className="h-5 w-5 shrink-0 text-slate-400" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onInputKeyDown}
                placeholder="Cari nomor laporan, judul, PT, atau ketik perintah…"
                aria-label="Cari temuan atau perintah"
                className="min-h-[54px] flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <kbd className="rounded-md border border-slate-900/10 bg-slate-900/[0.04] px-1.5 py-0.5 text-[10px] font-bold text-slate-500">ESC</kbd>
            </div>
            <div className="max-h-[52vh] overflow-y-auto p-2">
              {items.length === 0 ? (
                <p className="px-3 py-6 text-center text-sm text-slate-500">
                  {q.length >= 2 ? "Tidak ada temuan atau perintah yang cocok." : "Ketik untuk mencari temuan, atau pilih perintah di bawah."}
                </p>
              ) : groups.map((g) => (
                <div key={g.label} className="mb-1 last:mb-0">
                  <p className="px-3 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">{g.label}</p>
                  {g.items.map((item, i) => {
                    const idx = g.offset + i;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onMouseEnter={() => setActive(idx)}
                        onClick={() => choose(item)}
                        className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors ${idx === active ? "bg-teal-50 text-teal-900" : "text-slate-700 hover:bg-slate-900/[0.04]"}`}
                      >
                        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${idx === active ? "bg-gradient-to-br from-teal-500 to-emerald-500 text-white" : "bg-slate-900/[0.06] text-slate-500"}`}>
                          <AppIcon name={item.icon} className="h-4 w-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">{item.label}</span>
                          <span className="block truncate text-xs text-slate-500">{item.hint}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="border-t border-slate-900/[0.08] px-4 py-2 text-[11px] text-slate-400">↑↓ navigasi · Enter pilih · Esc tutup</div>
          </div>
        </div>
      )}
    </>
  );
}

// Lonceng membuka panel ringkas (bukan halaman layar penuh) yang bisa ditutup
// dengan cara apa pun: klik lonceng lagi, klik area luar, tombol X, atau Esc.
// Daftar lengkap tetap tersedia di halaman Pusat Notifikasi.
function NotificationsBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [marking, setMarking] = useState(false);
  const navigate = useNavigate();

  async function loadList() {
    try {
      const res = await api<{ data: NotificationItem[]; unread: number }>("/api/notifications");
      setItems(res.data || []);
      setUnread(res.unread || 0);
    } catch { /* abaikan */ }
  }

  // Polling hemat kuota gratis: hanya hitung unread (1 query COUNT kecil),
  // tiap 60 detik, dan hanya saat tab terlihat. Daftar lengkap diambil
  // saat lonceng dibuka.
  async function loadCount() {
    if (document.visibilityState !== "visible") return;
    try {
      const res = await api<{ unread: number }>("/api/notifications/unread-count");
      setUnread(res.unread || 0);
    } catch { /* abaikan */ }
  }

  // Badge langsung sinkron setelah tandai-baca dari halaman notifikasi.
  useEffect(() => {
    function onChanged() { void loadCount(); }
    window.addEventListener(NOTIF_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(NOTIF_CHANGED_EVENT, onChanged);
  }, []);

  useEffect(() => {
    loadCount();
    const timer = window.setInterval(loadCount, 60000);
    function onVisible() {
      if (document.visibilityState === "visible") loadCount();
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    function onChanged() { void loadList(); }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(NOTIF_CHANGED_EVENT, onChanged);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(NOTIF_CHANGED_EVENT, onChanged);
    };
  }, [open]);

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next) loadList();
  }

  // Tandai-baca tanpa menunggu request agar klik selalu terasa langsung.
  function openItem(n: NotificationItem) {
    if (!n.is_read) {
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: 1 } : x)));
      setUnread((u) => Math.max(0, u - 1));
      api(`/api/notifications/${n.id}/read`, { method: "PATCH" }).then(() => emitNotificationsChanged(), () => emitNotificationsChanged());
    }
    setOpen(false);
    if (n.finding_id) navigate(`/findings?open=${encodeURIComponent(n.finding_id)}`);
    else notify.info("Notifikasi ditandai telah dibaca");
  }

  async function markAll() {
    if (unread === 0 || marking) return;
    setMarking(true);
    try {
      await api("/api/notifications/read-all", { method: "PATCH" });
      emitNotificationsChanged();
      setItems((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
      setUnread(0);
    } catch { /* abaikan */ } finally {
      setMarking(false);
    }
  }

  return (
    <div className="relative">
      <button
        onClick={toggle}
        className="relative flex h-10 w-10 items-center justify-center rounded-lg border border-slate-900/10 bg-slate-900/[0.04] text-slate-700 transition-all duration-150 hover:bg-slate-900/[0.09] hover:text-slate-900 active:scale-[0.98]"
        aria-label={unread > 0 ? `Notifikasi, ${unread} belum dibaca` : "Notifikasi"}
        aria-expanded={open}
        aria-haspopup="true"
        aria-controls="lonceng-notifikasi-panel"
      >
        <AppIcon name="bell" className={`h-5 w-5 transition-transform duration-200 ${open ? "rotate-12" : ""}`} />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-surface bg-red-500 px-0.5 text-2xs font-bold leading-none text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open && (
        <>
          {/* Klik area luar menutup panel */}
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            id="lonceng-notifikasi-panel"
            role="dialog"
            aria-label="Notifikasi terbaru"
            className="absolute right-0 z-50 mt-2 w-[min(92vw,21rem)] overflow-hidden rounded-xl border border-slate-900/10 bg-surface shadow-pop animate-dropIn"
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-900/[0.08] bg-slate-900/[0.03] px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="text-sm font-bold text-slate-900">Notifikasi</span>
                {unread > 0 && (
                  <span className="rounded-full bg-teal-100 px-2 py-0.5 text-2xs font-bold text-teal-700">
                    {unread} baru
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  onClick={markAll}
                  disabled={unread === 0 || marking}
                  className="rounded-lg px-2 py-1.5 text-xs font-semibold text-teal-700 transition-colors hover:bg-teal-50 hover:text-teal-800 disabled:pointer-events-none disabled:text-slate-500"
                >
                  {marking ? "Menandai…" : "Tandai semua"}
                </button>
                <button
                  onClick={() => setOpen(false)}
                  aria-label="Tutup notifikasi"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-900/[0.07] hover:text-slate-900"
                >
                  <AppIcon name="x" className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="max-h-[46vh] overflow-y-auto">
              {items.length === 0 ? (
                <div className="flex flex-col items-center gap-1.5 px-5 py-7 text-center">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-900/10 bg-slate-900/[0.04] text-slate-500">
                    <AppIcon name="bell" className="h-5 w-5" />
                  </span>
                  <p className="text-sm font-semibold text-slate-600">Belum ada notifikasi</p>
                  <p className="text-xs leading-relaxed text-slate-500">Pemberitahuan temuan dan action plan akan muncul di sini.</p>
                </div>
              ) : (
                <div className="divide-y divide-slate-900/[0.08]">
                  {items.slice(0, 12).map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => openItem(n)}
                      className={`flex w-full cursor-pointer px-3 py-2 text-left transition-colors hover:bg-slate-900/[0.05] ${
                        n.is_read ? "" : "bg-teal-50 shadow-unread"
                      }`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start gap-2">
                          <span className="flex-1 text-sm font-bold leading-snug text-slate-800">{n.title}</span>
                          {!n.is_read && <span aria-label="Belum dibaca" className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-teal-500" />}
                        </span>
                        <span className="mt-0.5 block break-words text-sm leading-snug text-slate-500 line-clamp-2">{n.message}</span>
                        <span className="mt-1 flex items-center gap-1 text-2xs text-slate-500" title={fmtDateTime(n.created_at)}>
                          <AppIcon name="clock" className="h-3 w-3" />
                          {waktuRelatif(n.created_at)}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="border-t border-slate-900/[0.08] p-2">
              <Link
                to="/notifications"
                onClick={() => setOpen(false)}
                className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-sm font-bold text-teal-700 transition-colors hover:bg-slate-900/[0.05] hover:text-teal-800"
              >
                Lihat semua notifikasi
                <AppIcon name="arrowRight" className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function ProfileModal({ user, onClose, onUpdated }: { user: User; onClose: () => void; onUpdated: (u: User) => void }) {
  const [nama, setNama] = useState(user.nama);
  const [departemen, setDepartemen] = useState(user.departemen || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const modalRef = useRef<HTMLFormElement>(null);

  useFocusTrap(true, modalRef);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !saving) onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saving, onClose]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmedNama = nama.trim();
    if (!trimmedNama) { setError("Nama lengkap wajib diisi"); return; }
    setSaving(true);
    try {
      const res = await api<{ data: User }>("/api/auth/me", {
        method: "PATCH",
        body: JSON.stringify({ nama: trimmedNama, departemen: departemen.trim() }),
      });
      notify.success("Profil berhasil diperbarui");
      if (res.data) onUpdated(res.data); else onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memperbarui profil");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[120] overflow-y-auto print:hidden" role="dialog" aria-modal="true" aria-label="Edit Profil">
      <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-sm" onClick={() => { if (!saving) onClose(); }} />
      <div className="flex min-h-full items-center justify-center p-4">
        <form ref={modalRef} onSubmit={submit} className="relative w-full max-w-md rounded-xl border border-slate-900/10 bg-surface p-5 shadow-pop space-y-4">
          <h3 className="text-base font-bold text-slate-900">Edit Profil</h3>
          <p className="text-xs text-slate-500">Email dan role Anda ditetapkan oleh Admin. Nama yang tampil di seluruh aplikasi mengikuti isian ini.</p>
          {error && <div role="alert" className="bg-red-50 border border-red-200 text-red-900 p-3 rounded-xl text-sm">{error}</div>}
          <div>
            <label htmlFor="profile-nama" className="field-label">Nama Lengkap</label>
            <input id="profile-nama" required value={nama} onChange={(e) => setNama(e.target.value)} className="field" autoComplete="name" placeholder="Nama lengkap Anda" />
          </div>
          <div>
            <label htmlFor="profile-dept" className="field-label">Departemen (opsional)</label>
            <input id="profile-dept" value={departemen} onChange={(e) => setDepartemen(e.target.value)} className="field" autoComplete="organization" placeholder="Contoh: Produksi, Keuangan" />
          </div>
          <div className="flex gap-3 pt-2">
            <button type="submit" disabled={saving} className="btn-primary flex-1">
              {saving ? "Menyimpan…" : "Simpan Profil"}
            </button>
            <button type="button" disabled={saving} onClick={onClose} className="btn-secondary px-6">Tutup</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function PasswordModal({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const modalRef = useRef<HTMLFormElement>(null);

  useFocusTrap(true, modalRef);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !saving) onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saving, onClose]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (next.length < 10) { setError("Password baru minimal 10 karakter"); return; }
    setSaving(true);
    try {
      await api("/api/auth/password", {
        method: "PATCH",
        body: JSON.stringify({ current_password: current, new_password: next }),
      });
      setToken(null);
      notify.success("Password berhasil diubah. Silakan login kembali.");
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengubah password");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[120] overflow-y-auto print:hidden" role="dialog" aria-modal="true" aria-label="Ganti Password">
      <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-sm" onClick={() => { if (!saving) onClose(); }} />
      <div className="flex min-h-full items-center justify-center p-4">
      <form ref={modalRef} onSubmit={submit} className="relative w-full max-w-md rounded-xl border border-slate-900/10 bg-surface p-5 shadow-pop space-y-4">
        <h3 className="text-base font-bold text-slate-900">Ganti Password</h3>
        {error && <div role="alert" className="bg-red-50 border border-red-200 text-red-900 p-3 rounded-xl text-sm">{error}</div>}
        <div>
          <label htmlFor="pw-current" className="field-label">Password Saat Ini</label>
          <input id="pw-current" required type="password" value={current} onChange={(e) => setCurrent(e.target.value)} className="field" autoComplete="current-password" />
        </div>
        <div>
          <label htmlFor="pw-next" className="field-label">Password Baru (min. 10 karakter)</label>
          <input id="pw-next" required type="password" minLength={10} value={next} onChange={(e) => setNext(e.target.value)} className="field" autoComplete="new-password" />
        </div>
        <div className="flex gap-3 pt-2">
          <button type="submit" disabled={saving} className="btn-primary flex-1">
            {saving ? "Menyimpan…" : "Simpan"}
          </button>
          <button type="button" disabled={saving} onClick={onClose} className="btn-secondary px-6">Tutup</button>
        </div>
      </form>
      </div>
    </div>
  );
}
