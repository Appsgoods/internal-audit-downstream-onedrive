import { Component, type ReactNode } from "react";
import AppIcon from "./icons";

/**
 * Penahan error render: satu komponen yang jatuh tidak lagi membuat seluruh
 * aplikasi layar putih. Fallback menampilkan pesan + jalan keluar yang aman
 * (muat ulang / kembali ke dashboard). `resetKeys` (mis. pathname) yang
 * berubah membersihkan error agar navigasi berikutnya tidak terkunci.
 */
export default class ErrorBoundary extends Component<
  { children: ReactNode; resetKeys?: unknown[] },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    console.error(
      JSON.stringify({
        msg: "frontend_render_error",
        error: error.message,
        stack: (info.componentStack || "").slice(0, 800),
        at: new Date().toISOString(),
      })
    );
  }

  componentDidUpdate(prevProps: { resetKeys?: unknown[] }) {
    const prev = prevProps.resetKeys ?? [];
    const next = this.props.resetKeys ?? [];
    const changed = prev.length !== next.length || prev.some((v, i) => !Object.is(v, next[i]));
    if (changed && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex min-h-[52vh] w-full items-center justify-center p-6" role="alert">
        <div className="w-full max-w-md rounded-3xl border border-red-200 bg-surface p-6 text-center shadow-pop">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-red-500 to-rose-600 text-white shadow-card">
            <AppIcon name="alert" className="h-6 w-6" />
          </span>
          <h2 className="mt-4 text-lg font-extrabold tracking-tight text-slate-900">Terjadi kesalahan tampilan</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
            Bagian halaman ini gagal dimuat. Data Anda aman — muat ulang halaman atau kembali ke dashboard.
          </p>
          <p className="mt-3 break-words rounded-lg bg-slate-900/[0.04] px-3 py-2 font-mono text-[11px] text-slate-500">
            {this.state.error.message}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button type="button" onClick={() => window.location.reload()} className="btn-primary px-5">
              Muat Ulang
            </button>
            <a href="/" className="btn-secondary px-5">Ke Dashboard</a>
          </div>
        </div>
      </div>
    );
  }
}
