import { FormEvent, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import AppIcon, { Spinner } from "../components/icons";

// Halaman atur ulang password dari tautan reset yang dibuatkan Super Admin
// (Pengaturan Admin → Tautan Reset). Tidak ada jalur lupa-password via email.
export default function ResetPassword() {
  const [searchParams] = useSearchParams();
  const [token, setToken] = useState(() => searchParams.get("token") || "");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function submitReset(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (newPassword.length < 10) { setError("Password baru minimal 10 karakter."); return; }
    if (newPassword !== confirmPassword) { setError("Konfirmasi password tidak sama dengan password baru."); return; }
    setLoading(true);
    try {
      const res = await api<{ message?: string }>("/api/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ token: token.trim(), new_password: newPassword }),
      });
      setSuccess(res.message || "Password berhasil diatur ulang. Silakan login dengan password baru.");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Terjadi kesalahan");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="bg-app flex min-h-screen items-center justify-center p-4">
      <div className="glass-panel w-full max-w-md rounded-xl p-7 sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <img src="/assets/logo.png" alt="" className="h-11 w-11 shrink-0 object-contain" onError={(e) => { e.currentTarget.style.display = "none"; }} />
          <div>
            <div className="text-lg font-bold leading-tight text-slate-900">IA-DS</div>
            <div className="text-xs font-bold uppercase tracking-[0.22em] text-teal-700">Internal Audit</div>
          </div>
        </div>

        <h1 className="text-2xl font-bold text-slate-900">Atur Ulang Password</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-500">
          Masukkan password baru Anda. Tautan ini hanya berlaku satu kali dan berakhir dalam 1 jam.
          Bila tautan sudah kedaluwarsa, minta tautan baru kepada Admin TI.
        </p>

        {error && <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm leading-relaxed text-red-900">{error}</div>}
        {success && (
          <div role="status" className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm leading-relaxed text-emerald-900">
            {success}
            <div className="mt-3">
              <Link to="/login" className="inline-flex min-h-[44px] items-center font-bold text-teal-800 hover:underline">Kembali ke halaman masuk</Link>
            </div>
          </div>
        )}

        {!success && (
          <form onSubmit={submitReset} className="mt-5 space-y-4">
            <div>
              <label htmlFor="reset-token" className="field-label">Token Reset</label>
              <input id="reset-token" required value={token} onChange={(e) => setToken(e.target.value)} className="field font-mono text-xs" autoComplete="off" placeholder="Token dari tautan reset" />
            </div>
            <div>
              <label htmlFor="reset-new" className="field-label">Password Baru (minimal 10 karakter)</label>
              <input id="reset-new" required type="password" minLength={10} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="field" autoComplete="new-password" placeholder="Minimal 10 karakter" />
            </div>
            <div>
              <label htmlFor="reset-confirm" className="field-label">Konfirmasi Password Baru</label>
              <input id="reset-confirm" required type="password" minLength={10} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="field" autoComplete="new-password" placeholder="Ulangi password baru" />
            </div>
            <button type="submit" disabled={loading} className="btn-primary min-h-[44px] w-full text-base">
              {loading && <Spinner className="h-5 w-5" />}
              {loading ? "Memproses…" : "Simpan Password Baru"}
            </button>
          </form>
        )}

        <p className="mt-6 flex items-center justify-between border-t border-slate-900/[0.08] pt-4 text-xs text-slate-500">
          <Link to="/login" className="inline-flex min-h-[44px] items-center gap-1 font-bold text-teal-700 hover:underline">
            <AppIcon name="arrowRight" className="h-4 w-4 rotate-180" /> Kembali masuk
          </Link>
          <span className="tabular-nums">IA-DS v1.0.0 · Dibuat oleh Y7U</span>
        </p>
      </div>
    </div>
  );
}
