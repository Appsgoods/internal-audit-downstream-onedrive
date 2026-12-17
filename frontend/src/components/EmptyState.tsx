import type { ReactNode } from "react";
import AppIcon, { type IconName } from "./icons";

/** Keadaan kosong standar aplikasi: ikon konteks, judul, deskripsi opsional, dan aksi opsional. */
export default function EmptyState({
  icon,
  title,
  desc,
  children,
  className = "",
}: {
  icon: IconName;
  title: string;
  desc?: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-col items-center gap-2 py-8 text-center ${className}`}>
      <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-teal-200/70 bg-gradient-to-br from-teal-500/15 to-indigo-500/10 text-teal-700 shadow-sm">
        <AppIcon name={icon} className="h-5 w-5" />
      </span>
      <p className="text-sm font-semibold text-slate-700">{title}</p>
      {desc && <p className="max-w-sm text-xs leading-relaxed text-slate-500">{desc}</p>}
      {children}
    </div>
  );
}

/** Skeleton baris pemuatan standar untuk area daftar/tabel. */
export function LoadingRows({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2 p-4" aria-busy="true" aria-label="Memuat data">
      {[...Array(rows)].map((_, i) => (
        <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-900/5" />
      ))}
    </div>
  );
}
