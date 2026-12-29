/** Format tanggal/waktu Indonesia bersama — satu sumber untuk audit log, notifikasi, dan diskusi. */

export function fmtDateTime(value?: string | null): string {
  if (!value) return "-";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "-" : d.toLocaleString("id-ID");
}

/** Format rupiah tanpa simbol ("Rp1.234.567" atau "-Rp1.234.567" untuk negatif). */
export function fmtRupiah(value: number): string {
  const abs = Math.abs(Math.round(value)).toLocaleString("id-ID");
  return `${value < 0 ? "-" : ""}Rp${abs}`;
}

/** Waktu relatif ringkas ("baru saja", "5 menit lalu", dst.); >30 hari jatuh ke tanggal absolut. */
export function waktuRelatif(value?: string | null): string {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "-";
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 45) return "baru saja";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} menit lalu`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} jam lalu`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay} hari lalu`;
  return d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}
