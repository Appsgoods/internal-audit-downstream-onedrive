export const UNASSIGNED_PIC_EMAIL = "belum-ditentukan@ia-ds.internal";

import { isValidDate } from "./validation.ts";

// Helper murni untuk import massal temuan (Langkah 2): deteksi baris header,
// pemetaan kolom, parsing tanggal/nilai/resiko, dan kunci dedup.
// Dipisah dari route agar bisa diuji tanpa D1/Worker (lihat findings-import.test.ts).

export type RawCell = string | number | Date | boolean | null | undefined;

export const HEADER_MARKER = "No. dan Judul Temuan Audit";

// Urutan prioritas pencocokan kolom penting: kolom spesifik (tanggal done,
// due date) harus diklaim sebelum kolom generik (tanggal) memakai indeksnya.
export const IMPORT_FIELDS = [
  "report_number",
  "order",
  "entity",
  "title",
  "cause",
  "impact",
  "risk_level",
  "amount",
  "recommendation",
  "due_date",
  "follow_up_status",
  "department",
  "pic",
  "management_response",
  "done_date",
  "audit_date",
  "tipe_risiko",
  "today",
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number];
export type ColumnMap = Partial<Record<ImportField, number>>;

// "IA Follow Up" -> "iafollowup"; "No. dan Judul Temuan Audit" -> "nodanjudultemuanaudit"
export function normalizeHeaderKey(value: RawCell): string {
  if (value == null || value instanceof Date) return "";
  return String(value).toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Versi longgar untuk teks marker: huruf kecil, tanda baca -> spasi, spasi direkatkan tunggal.
export function normalizeLooseText(value: RawCell): string {
  if (value == null || value instanceof Date) return "";
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function cellText(value: RawCell): string {
  if (value == null) return "";
  if (value instanceof Date) return formatDateUtc(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "";
    return Number.isInteger(value) ? String(value) : String(value);
  }
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return String(value).trim();
}

export function formatDateUtc(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// Indeks baris (0-based) pertama yang salah satu selnya mengandung marker header.
export function findHeaderRow(rows: RawCell[][]): number {
  for (let i = 0; i < rows.length; i++) {
    for (const cell of rows[i] ?? []) {
      if (normalizeLooseText(cell).includes("judul temuan audit")) return i;
    }
  }
  return -1;
}

const MARKER_KEY = normalizeHeaderKey(HEADER_MARKER); // "nodanjudultemuanaudit"

function fieldMatches(field: ImportField, key: string, loose: string): boolean {
  switch (field) {
    case "report_number":
      return key.includes("nolaporan") || key.includes("nomorlaporan");
    case "order":
      return key.includes("urutan") || key.includes("nourut");
    case "entity":
      return key.includes("namapt") || key === "pt" || loose === "pt" || key.includes("entitas") || key.includes("perusahaan");
    case "title":
      // Kolom marker ("No. dan Judul Temuan Audit") adalah cadangan terakhir untuk judul.
      return key !== MARKER_KEY && key.includes("judul");
    case "cause":
      return key.includes("penyebab");
    case "impact":
      return key.includes("dampak");
    case "risk_level":
      // "Dampak Resiko" adalah kolom dampak (teks), bukan level resiko H/M/L.
      return !key.startsWith("dampak") && (key.includes("resiko") || key.includes("risiko"));
    case "tipe_risiko":
      return key.includes("tiperisiko");
    case "today":
      return key === "today";
    case "amount":
      return key.includes("nilai");
    case "recommendation":
      return key.includes("rekomendasi");
    case "due_date":
      return key.includes("duedate") || key.includes("jatuhtempo");
    case "follow_up_status":
      return key.includes("followup");
    case "department":
      return key.includes("departemen") || key.includes("department");
    case "pic":
      return key === "pic" || loose.split(" ").includes("pic") || key.includes("namapic") || key.includes("picname");
    case "management_response":
      return (
        key.includes("respondupdate") ||
        key.includes("responupdate") ||
        key.includes("managementresponse") ||
        key.includes("tanggapan") ||
        key.includes("respond") ||
        key === "respon" ||
        key.includes("response")
      );
    case "done_date":
      return (
        key.includes("tanggaldone") ||
        key.includes("tgldone") ||
        key.includes("donedate") ||
        (key.includes("done") && (key.includes("tanggal") || key.includes("tgl")))
      );
    case "audit_date":
      return key.includes("tanggal") || key.includes("tgl");
  }
}

// Urutan klaim kolom: yang paling spesifik lebih dulu agar "Tanggal Done"
// tidak tertukar dengan "Tanggal" generik, dsb.
const CLAIM_ORDER: ImportField[] = [
  "done_date",
  "due_date",
  "today",
  "report_number",
  "management_response",
  "follow_up_status",
  // "Dampak Resiko" harus diklaim sebagai dampak sebelum level resiko
  // mencari kolom Resiko Temuan (H/M/L); "Tipe Risiko" juga diklaim duluan.
  "impact",
  "tipe_risiko",
  "risk_level",
  "amount",
  "recommendation",
  "cause",
  "department",
  "pic",
  "entity",
  "order",
  "audit_date",
  "title",
];

/**
 * Bangun pemetaan field -> indeks kolom dari satu atau lebih baris header
 * (baris prioritas pertama menang per field). Setiap kolom hanya dipakai satu field.
 */
export function buildColumnMap(headerRows: RawCell[][]): ColumnMap {
  const keyed = headerRows.map((row) =>
    (row ?? []).map((cell, index) => ({ index, key: normalizeHeaderKey(cell), loose: normalizeLooseText(cell) }))
  );
  const map: ColumnMap = {};
  const used = new Set<number>();

  for (const field of CLAIM_ORDER) {
    for (const row of keyed) {
      const hit = row.find((c) => !used.has(c.index) && c.key && fieldMatches(field, c.key, c.loose));
      if (hit) {
        map[field] = hit.index;
        used.add(hit.index);
        break;
      }
    }
  }

  // Cadangan judul: bila tidak ada kolom "judul" lain, kolom marker itu sendiri dipakai.
  if (map.title === undefined) {
    for (const row of keyed) {
      const hit = row.find((c) => !used.has(c.index) && c.key === MARKER_KEY);
      if (hit) {
        map.title = hit.index;
        used.add(hit.index);
        break;
      }
    }
  }
  return map;
}

export function countMappedFields(map: ColumnMap): number {
  return Object.keys(map).length;
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, januari: 1,
  feb: 2, february: 2, februari: 2,
  mar: 3, march: 3, maret: 3,
  apr: 4, april: 4,
  mei: 5, may: 5,
  jun: 6, june: 6, juni: 6,
  jul: 7, july: 7, juli: 7,
  agu: 8, ags: 8, august: 8, agustus: 8,
  sep: 9, september: 9,
  okt: 10, oct: 10, october: 10, oktober: 10,
  nov: 11, november: 11,
  des: 12, dec: 12, december: 12, desember: 12,
};

export interface ParsedDate {
  /** YYYY-MM-DD, atau null bila sel kosong / tidak valid. */
  value: string | null;
  /** true bila sel terisi tetapi tidak bisa diurai sebagai tanggal valid. */
  invalid: boolean;
}

function excelSerialToIsoDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial <= 0) return null;
  // Basis Excel 1899-12-30 (menghindari bug 1900-02-29 bila serial > 60).
  const ms = Math.round((serial - 25569) * 86400000);
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  const iso = formatDateUtc(date);
  return isValidDate(iso) ? iso : null;
}

export function parseImportDate(value: RawCell): ParsedDate {
  if (value == null) return { value: null, invalid: false };
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return { value: null, invalid: true };
    const iso = formatDateUtc(value);
    return isValidDate(iso) ? { value: iso, invalid: false } : { value: null, invalid: true };
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return { value: null, invalid: true };
    if (value === 0) return { value: null, invalid: false };
    const iso = excelSerialToIsoDate(value);
    return iso ? { value: iso, invalid: false } : { value: null, invalid: true };
  }

  const text = String(value).trim();
  if (!text) return { value: null, invalid: false };

  // 2026-08-31 / 2026-08-31T00:00:00 / 2026/08/31
  let m = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ].*)?$/);
  if (m) {
    const iso = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
    return isValidDate(iso) ? { value: iso, invalid: false } : { value: null, invalid: true };
  }

  // 31/08/2026, 31-08-2026, 31.08.2026 (selalu hari dulu, format Indonesia)
  m = text.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/);
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    const iso = `${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return isValidDate(iso) ? { value: iso, invalid: false } : { value: null, invalid: true };
  }

  // 31 Agu 2026 / 31 Agustus 2026 / Aug 31, 2026
  m = text.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (m && MONTHS[m[2].toLowerCase()]) {
    const iso = `${m[3]}-${String(MONTHS[m[2].toLowerCase()]).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return isValidDate(iso) ? { value: iso, invalid: false } : { value: null, invalid: true };
  }
  m = text.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m && MONTHS[m[1].toLowerCase()]) {
    const iso = `${m[3]}-${String(MONTHS[m[1].toLowerCase()]).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
    return isValidDate(iso) ? { value: iso, invalid: false } : { value: null, invalid: true };
  }

  return { value: null, invalid: true };
}

export interface ParsedAmount {
  value: number;
  invalid: boolean;
}

export function parseAmount(value: RawCell): ParsedAmount {
  if (value == null) return { value: 0, invalid: false };
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0
      ? { value, invalid: false }
      : { value: 0, invalid: true };
  }

  let text = String(value).trim().replace(/\u00a0/g, " ");
  if (!text) return { value: 0, invalid: false };

  const negativeByParens = /^\(.*\)$/.test(text);
  text = text.replace(/^rp\.?\s*/i, "").replace(/\s*rp\.?$/i, "").replace(/[\s_']/g, "");
  if (!text) return { value: 0, invalid: false };

  let normalized: string;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(text)) {
    // Format Indonesia: 1.500.000 atau 1.500.000,50
    normalized = text.replace(/\./g, "").replace(",", ".");
  } else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) {
    // Format ribuan koma: 1,500,000 atau 1,500,000.50
    normalized = text.replace(/,/g, "");
  } else if (/^-?\d+,\d+$/.test(text) && !text.includes(".")) {
    // Desimal koma tunggal: 1500000,50
    normalized = text.replace(",", ".");
  } else {
    normalized = text;
  }

  const amount = Number(normalized);
  if (!Number.isFinite(amount) || amount < 0 || negativeByParens) {
    return { value: 0, invalid: true };
  }
  return { value: amount, invalid: false };
}

export type RiskLevel = "High" | "Medium" | "Low";

// H/M/L (atau High/Medium/Low, Tinggi/Sedang/Rendah) -> risk_level kanonik.
export function mapRiskLevel(value: RawCell): RiskLevel | null {
  const text = normalizeLooseText(value);
  if (!text) return null;
  const first = text.split(" ")[0];
  if (first === "h" || first === "high" || first === "tinggi") return "High";
  if (first === "m" || first === "medium" || first === "sedang") return "Medium";
  if (first === "l" || first === "low" || first === "rendah") return "Low";
  return null;
}

export type RiskType = "Risiko Kepatuhan" | "Risiko Keuangan" | "Risiko Legal" | "Risiko Operasional" | "Operasional";

// Nilai kolom "Tipe Risiko" file asli (mis. "Risiko Operasional") dipetakan ke
// nilai CHECK yang dikenal form manual. Teks tak dikenal -> Operasional + recognized=false
// (pemanggil memberi peringatan, bukan menggagalkan file).
export function mapRiskType(value: RawCell): { value: RiskType; recognized: boolean } {
  const text = normalizeLooseText(value);
  if (!text) return { value: "Operasional", recognized: true };
  if (text.includes("kepatuhan")) return { value: "Risiko Kepatuhan", recognized: true };
  if (text.includes("keuangan")) return { value: "Risiko Keuangan", recognized: true };
  if (text.includes("legal")) return { value: "Risiko Legal", recognized: true };
  if (text.includes("operasional")) return { value: "Risiko Operasional", recognized: true };
  return { value: "Operasional", recognized: false };
}

export function priorityFromRisk(risk: RiskLevel): "Tinggi" | "Sedang" | "Rendah" {
  if (risk === "High") return "Tinggi";
  if (risk === "Low") return "Rendah";
  return "Sedang";
}

export function isDoneFollowUp(value: RawCell): boolean {
  const text = normalizeLooseText(value);
  if (!text) return false;
  return ["done", "selesai", "closed", "tutup", "terverifikasi", "verified"].some((word) => text.includes(word));
}

// Kunci dedup sesuai spesifikasi: No.Laporan + Urutan + Judul, trim + lowercase.
export function normalizeDedupPart(value: RawCell): string {
  return cellText(value).trim().toLowerCase();
}

export function dedupKey(reportNumber: RawCell, order: RawCell, title: RawCell): string {
  return [
    normalizeDedupPart(reportNumber),
    normalizeDedupPart(order),
    normalizeDedupPart(title),
  ].join("\u0001");
}

export function isEmptyRow(row: RawCell[]): boolean {
  return (row ?? []).every((cell) => cellText(cell) === "");
}
