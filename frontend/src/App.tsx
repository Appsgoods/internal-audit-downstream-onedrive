import { lazy, Suspense, useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import ToastHost from "./components/ToastHost";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import FindingsList from "./pages/FindingsList";
import AdminSettings from "./pages/AdminSettings";
import { api, getToken, setToken } from "./lib/api";
import type { User } from "./types";
import AuditLogs from "./pages/AuditLogs";
import Notifications from "./pages/Notifications";
import StockAtk from "./pages/StockAtk";
import PettyCash from "./pages/PettyCash";
import CashOpname from "./pages/CashOpname";
import CashOpnamePrint from "./pages/CashOpnamePrint";
import { DisplaySettingsProvider } from "./lib/displaySettings";
import { notify } from "./lib/toast";
import ResetPassword from "./pages/ResetPassword";

// Halaman import memuat SheetJS (xlsx) yang besar — dimuat terpisah hanya saat dibutuhkan.
const FindingsImport = lazy(() => import("./pages/FindingsImport"));

function ImportFallback() {
  return (
    <div className="space-y-6" aria-label="Memuat halaman import">
      <div className="h-32 animate-pulse rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.04]" />
      <div className="h-64 animate-pulse rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.04]" />
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [logoError, setLogoError] = useState(false);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    api<{ data: User }>("/api/auth/me")
      .then((res) => setUser(res.data))
      .catch(() => {
        setToken(null);
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, []);

  // Edit akun oleh Admin (nama/email/role/departemen, ganti password, atau
  // nonaktifkan akun) harus langsung tercermin di sesi PIC/Auditor yang sedang
  // login — tanpa menunggu login ulang. Profil dimuat ulang berkala (60 detik)
  // dan setiap tab kembali fokus; bila sesi ditolak server (password diganti /
  // akun dinonaktifkan Admin), pengguna diarahkan login kembali.
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    let active = true;
    async function refreshProfile() {
      try {
        const res = await api<{ data: User }>("/api/auth/me");
        if (active && res.data) {
          setUser((prev) =>
            prev && JSON.stringify(prev) === JSON.stringify(res.data) ? prev : res.data
          );
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : "";
        const sessionRejected =
          /401|Silakan login|Sesi|Token tidak valid|Akun tidak aktif/i.test(message);
        if (active && sessionRejected) {
          setToken(null);
          setUser(null);
          notify.info("Sesi Anda telah diperbarui. Silakan login kembali.");
        }
        // Galat jaringan/sementara diabaikan — sesi tetap berlaku.
      }
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshProfile();
    }, 60000);
    const onFocus = () => { void refreshProfile(); };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refreshProfile();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [userId]);

  // Denyut kehadiran (status online): kirim tiap 30 detik selama sesi login
  // agar PIC lain/Admin dapat melihat siapa yang sedang aktif. Berhenti ikut
  // sesi (logout/tab ditutup) — pengguna terdeteksi offline setelah 90 detik.
  useEffect(() => {
    if (!userId) return;
    let active = true;
    async function heartbeat() {
      if (document.visibilityState !== "visible") return;
      try {
        await api("/api/auth/presence", { method: "POST", body: JSON.stringify({}) });
      } catch {
        /* abaikan — penanda online bersifat informatif */
      }
    }
    if (active) void heartbeat();
    const timer = window.setInterval(() => { void heartbeat(); }, 30000);
    const onVisible = () => { if (document.visibilityState === "visible") void heartbeat(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [userId]);

  function handleLogout() {
    setToken(null);
    setUser(null);
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-app flex flex-col items-center justify-center gap-4 text-slate-800">
        {logoError ? (
          <div className="h-16 w-16 rounded-xl border border-teal-200 bg-teal-50 flex items-center justify-center text-xl font-bold text-teal-700 animate-pulse">
            IA
          </div>
        ) : (
          <img
            src="/assets/logo.png"
            alt="IA-DS"
            className="h-20 w-20 object-contain animate-pulse"
            onError={() => setLogoError(true)}
          />
        )}
        <div className="text-center">
          <div className="text-sm font-bold tracking-widest text-slate-900">IA-DS</div>
          <div className="mt-0.5 text-xs font-bold uppercase tracking-[0.25em] text-teal-700">Downstream</div>
          <span className="mt-3 block text-sm font-medium text-slate-700">Memuat aplikasi…</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <Routes>
          <Route path="/login" element={<Login onLogin={setUser} />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
        <ToastHost />
      </>
    );
  }

  return (
    <>
      <DisplaySettingsProvider>
      <Layout user={user} onLogout={handleLogout} onUserUpdated={setUser}>
        <Routes>
          <Route path="/" element={<Dashboard user={user} />} />
          <Route path="/findings" element={<FindingsList user={user} />} />
          {user.role !== "PIC" && (
            <Route
              path="/findings/import"
              element={
                <Suspense fallback={<ImportFallback />}>
                  <FindingsImport user={user} />
                </Suspense>
              }
            />
          )}
          {user.role === "Admin" && (
            <Route path="/admin" element={<AdminSettings user={user} />} />
          )}
          {user.role !== "PIC" && (
            <Route path="/audit-logs" element={<AuditLogs />} />
          )}
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/stock-atk" element={<StockAtk user={user} />} />
          <Route path="/petty-cash" element={<PettyCash user={user} />} />
          <Route path="/cash-opname" element={<CashOpname />} />
          <Route path="/cash-opname/:id/cetak" element={<CashOpnamePrint />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Layout>
      </DisplaySettingsProvider>
      <ToastHost />
    </>
  );
}
