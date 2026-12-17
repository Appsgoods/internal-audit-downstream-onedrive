// Satu komponen pill status/prioritas untuk semua halaman tema terang.
// Palet disiplin: tiap status satu keluarga warna — latar -50, tepi -200, teks -800, titik -500.

type PillStyle = { pill: string; dot: string };

const STYLES: Record<string, PillStyle> = {
  red: { pill: "border-red-200 bg-red-50 text-red-800", dot: "bg-red-500" },
  amber: { pill: "border-amber-200 bg-amber-50 text-amber-800", dot: "bg-amber-500" },
  emerald: { pill: "border-emerald-200 bg-emerald-50 text-emerald-800", dot: "bg-emerald-500" },
  blue: { pill: "border-blue-200 bg-blue-50 text-blue-800", dot: "bg-blue-500" },
  cyan: { pill: "border-cyan-200 bg-cyan-50 text-cyan-800", dot: "bg-cyan-500" },
  violet: { pill: "border-violet-200 bg-violet-50 text-violet-800", dot: "bg-violet-500" },
  teal: { pill: "border-teal-200 bg-teal-50 text-teal-800", dot: "bg-teal-600" },
  slate: { pill: "border-slate-200 bg-slate-100 text-slate-700", dot: "bg-slate-400" },
};

const PRIORITY_COLOR: Record<string, string> = {
  Tinggi: "red",
  Sedang: "amber",
  Rendah: "emerald",
};

const STATUS_COLOR: Record<string, string> = {
  Open: "blue",
  "In Progress": "cyan",
  "Menunggu Verifikasi": "violet",
  "Perlu Perbaikan": "amber",
  Closed: "emerald",
  "Belum Jalan": "slate",
  Jalan: "cyan",
  Selesai: "teal",
  Terverifikasi: "emerald",
};

const ROLE_COLOR: Record<string, string> = {
  Admin: "teal",
  Auditor: "violet",
  PIC: "slate",
};

export default function StatusPill({
  text,
  kind = "status",
  title,
}: {
  text: string;
  kind?: "prioritas" | "status" | "role";
  title?: string;
}) {
  const table = kind === "prioritas" ? PRIORITY_COLOR : kind === "role" ? ROLE_COLOR : STATUS_COLOR;
  const s = STYLES[table[text] ?? "slate"] ?? STYLES.slate;
  return (
    <span title={title} className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${s.pill}`}>
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
      {text}
    </span>
  );
}
