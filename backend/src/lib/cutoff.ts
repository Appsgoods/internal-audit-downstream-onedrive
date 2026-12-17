export function toIsoDateUTC(year: number, month1: number, day: number) {
  return `${year}-${String(month1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function previousPeriod(year: number, month1: number) {
  const d = new Date(Date.UTC(year, month1 - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function getCutoffWindow(period: string) {
  const [year, month] = period.split("-").map(Number);
  if (!year || !month || month < 1 || month > 12) throw new Error("Periode cut-off tidak valid");
  const periodStart = toIsoDateUTC(year, month, 1);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const periodEnd = toIsoDateUTC(year, month, lastDay);
  // Akhir hari periode pada zona Asia/Jakarta (UTC+7) = 23:59:59.999 WIB.
  const cutoffEnd = new Date(Date.parse(`${periodEnd}T23:59:59.999+07:00`)).toISOString();
  return { periodStart, periodEnd, cutoffEnd };
}

export function getJakartaDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value || "";
  return { year: Number(part("year")), month: Number(part("month")), day: part("day") };
}

function isValidPeriod(period: string) {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) return false;
  const month = Number(match[2]);
  return month >= 1 && month <= 12;
}

function nextPeriod(period: string) {
  const [year, month] = period.split("-").map(Number);
  const d = new Date(Date.UTC(year, month, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

// Semua periode yang harus dibuat/di-backfill sampai targetPeriod (inklusif),
// secara kronologis: periode yang belum ada barisnya atau statusnya bukan
// "Selesai", mulai dari periode tertua yang sudah tercatat. Periode setelah
// targetPeriod diabaikan. Bila belum ada catatan sama sekali (instalasi
// baru), hanya targetPeriod yang dibuat.
export function periodsToBackfill(
  existing: { period: string; generation_status: string }[],
  targetPeriod: string,
): string[] {
  if (!isValidPeriod(targetPeriod)) throw new Error("Periode cut-off tidak valid");
  const known = new Map<string, string>();
  for (const row of existing) {
    if (isValidPeriod(row.period) && row.period <= targetPeriod) {
      known.set(row.period, row.generation_status);
    }
  }
  if (known.size === 0) return [targetPeriod];
  const start = [...known.keys()].sort()[0] as string;
  const periods: string[] = [];
  for (let period = start; period <= targetPeriod; period = nextPeriod(period)) {
    if (known.get(period) !== "Selesai") periods.push(period);
  }
  return periods;
}
