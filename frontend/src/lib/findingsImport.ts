import * as XLSX from "xlsx";
import { saveBlob } from "./api";

// Helper frontend untuk halaman Import Temuan (Langkah 2 frontend).
// Deteksi header & pemetaan kolom meniru logika backend
// (backend/src/lib/findings-import.ts) agar preview sesuai dengan yang
// akan diterima server; server tetap otoritatif saat import.

export type RawCell = string | number | Date | boolean | null | undefined;

export interface ImportFieldDef {
  field: string;
  excelLabel: string;
  dbColumn: string;
  required: boolean;
}

// Label mengikuti header file asli (27 kolom); kolom di luar mapping_db diabaikan server.
// Due Date tidak wajib: bila kosong, target tanggal jatuh ke Today/Tanggal (dengan peringatan).
export const IMPORT_FIELD_DEFS: ImportFieldDef[] = [
  { field: "report_number", excelLabel: "No.Laporan Audit", dbColumn: "findings.no_laporan", required: true },
  { field: "order", excelLabel: "Urutan", dbColumn: "findings.urutan", required: false },
  { field: "entity", excelLabel: "Nama PT/Entity", dbColumn: "findings.nama_pt", required: false },
  { field: "title", excelLabel: "No. dan Judul Temuan Audit", dbColumn: "findings.judul", required: true },
  { field: "cause", excelLabel: "Penyebab", dbColumn: "findings.faktor_penyebab", required: false },
  { field: "impact", excelLabel: "Dampak Resiko", dbColumn: "findings.indikasi_risiko", required: false },
  { field: "risk_level", excelLabel: "Resiko Temuan (H/M/L)", dbColumn: "findings.risk_level", required: true },
  { field: "amount", excelLabel: "Nilai Temuan (Rp)", dbColumn: "findings.nilai_temuan", required: false },
  { field: "recommendation", excelLabel: "Rekomendasi Audit dan Tindakan Perbaikan (Kesepakatan dengan Auditee saat Closing Audit)", dbColumn: "findings.rekomendasi", required: false },
  { field: "due_date", excelLabel: "Due Date", dbColumn: "action_plans.target_tanggal", required: false },
  { field: "follow_up_status", excelLabel: "IA Follow Up (on Progress/Done)", dbColumn: "findings.follow_up_status", required: false },
  { field: "department", excelLabel: "Departemen yang Bertanggung Jawab", dbColumn: "findings.department", required: false },
  { field: "pic", excelLabel: "PIC Yang Bertanggung Jawab", dbColumn: "findings.pic_name", required: false },
  { field: "management_response", excelLabel: "Respond Update dari Manajemen dan Estimasi Penyelesaian", dbColumn: "findings.management_response", required: false },
  { field: "done_date", excelLabel: "Tanggal Done", dbColumn: "findings.done_date", required: false },
  { field: "audit_date", excelLabel: "Tanggal", dbColumn: "findings.tanggal_audit", required: false },
  { field: "tipe_risiko", excelLabel: "Tipe Risiko", dbColumn: "findings.tipe_risiko", required: false },
  { field: "today", excelLabel: "Today", dbColumn: "action_plans.target_tanggal (fallback Due Date)", required: false },
];

export type ColumnMap = Record<string, number>;

function normalizeHeaderKey(value: RawCell): string {
  if (value == null || value instanceof Date) return "";
  return String(value).toLowerCase().replace(/[^a-z0-9]/g, "");
}

function normalizeLooseText(value: RawCell): string {
  if (value == null || value instanceof Date) return "";
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cellText(value: RawCell): string {
  if (value == null) return "";
  if (value instanceof Date) {
    const year = value.getUTCFullYear();
    const month = String(value.getUTCMonth() + 1).padStart(2, "0");
    const day = String(value.getUTCDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "";
    return String(value);
  }
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return String(value).trim();
}

function findHeaderRow(rows: RawCell[][]): number {
  for (let i = 0; i < rows.length; i++) {
    for (const cell of rows[i] ?? []) {
      if (normalizeLooseText(cell).includes("judul temuan audit")) return i;
    }
  }
  return -1;
}

const MARKER_KEY = normalizeHeaderKey("No. dan Judul Temuan Audit");

function fieldMatches(field: string, key: string, loose: string): boolean {
  switch (field) {
    case "report_number":
      return key.includes("nolaporan") || key.includes("nomorlaporan");
    case "order":
      return key.includes("urutan") || key.includes("nourut");
    case "entity":
      return key.includes("namapt") || key === "pt" || loose === "pt" || key.includes("entitas") || key.includes("perusahaan");
    case "title":
      return key !== MARKER_KEY && key.includes("judul");
    case "cause":
      return key.includes("penyebab");
    case "impact":
      return key.includes("dampak");
    case "risk_level":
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
    default:
      return false;
  }
}

const CLAIM_ORDER = [
  "done_date",
  "due_date",
  "today",
  "report_number",
  "management_response",
  "follow_up_status",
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

function buildColumnMap(headerRows: RawCell[][]): ColumnMap {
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

export interface PreviewRow {
  /** Nomor baris pada sheet Excel (1-based). */
  rowNumber: number;
  values: Record<string, string>;
}

export interface ParsedImport {
  sheetName: string;
  /** Nomor baris header penanda pada sheet (1-based). */
  headerRowNumber: number;
  columnMap: ColumnMap;
  /** Teks header Excel aktual per field (dari baris header efektif/marker). */
  headerTextByField: Record<string, string>;
  previewRows: PreviewRow[];
  dataRowCount: number;
  /** Semua baris sheet (0-based) untuk lookup nilai baris gagal. */
  rawRows: RawCell[][];
  /** Indeks baris header efektif (0-based). */
  effectiveHeaderIndex: number;
}

function headerTextAt(rows: RawCell[][], markerIndex: number, effectiveIndex: number, col: number): string {
  const effective = cellText((rows[effectiveIndex] ?? [])[col] ?? null);
  if (effective) return effective;
  return cellText((rows[markerIndex] ?? [])[col] ?? null);
}

/** Isi sel kosong di dalam rentang merged dari nilai pojok kiri atasnya,
 *  sama seperti parser backend, agar judul tergabung terbaca di semua baris kelompoknya. */
function applyMergedCells(aoa: RawCell[][], merges: XLSX.Range[] | undefined): RawCell[][] {
  if (!merges || merges.length === 0) return aoa;
  for (const range of merges) {
    const topLeft = aoa[range.s.r]?.[range.s.c];
    if (topLeft === null || topLeft === undefined || topLeft === "") continue;
    for (let r = range.s.r; r <= range.e.r; r++) {
      if (!aoa[r]) aoa[r] = [];
      for (let c = range.s.c; c <= range.e.c; c++) {
        if (aoa[r][c] === null || aoa[r][c] === undefined || aoa[r][c] === "") aoa[r][c] = topLeft;
      }
    }
  }
  return aoa;
}

/** Baca workbook dari byte file lalu deteksi sheet/header/mapping untuk preview. */
export function parseImportWorkbook(bytes: Uint8Array): ParsedImport {
  const workbook = XLSX.read(bytes, { type: "array", cellDates: true });
  let best: ParsedImport | null = null;
  let bestScore = -1;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const aoa = applyMergedCells(XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true }) as RawCell[][], sheet["!merges"]);
    const markerIndex = findHeaderRow(aoa);
    if (markerIndex < 0) continue;

    const markerMap = buildColumnMap([aoa[markerIndex] ?? []]);
    const nextRows = aoa[markerIndex + 1] ? [aoa[markerIndex + 1]] : [];
    const nextMap = nextRows.length ? buildColumnMap(nextRows) : {};
    const nextWins = Object.keys(nextMap).length > Object.keys(markerMap).length;
    const effectiveIndex = nextWins ? markerIndex + 1 : markerIndex;
    const columnMap = nextWins
      ? buildColumnMap([aoa[effectiveIndex] ?? [], aoa[markerIndex] ?? []])
      : buildColumnMap([aoa[markerIndex] ?? [], ...(nextRows.length ? nextRows : [])]);

    const score = Object.keys(columnMap).length;
    if (score <= bestScore) continue;
    bestScore = score;

    const headerTextByField: Record<string, string> = {};
    for (const def of IMPORT_FIELD_DEFS) {
      const col = columnMap[def.field];
      headerTextByField[def.field] = col === undefined ? "" : headerTextAt(aoa, markerIndex, effectiveIndex, col);
    }

    const previewRows: PreviewRow[] = [];
    let dataRowCount = 0;
    for (let i = effectiveIndex + 1; i < aoa.length; i++) {
      const row = aoa[i] ?? [];
      const values: Record<string, string> = {};
      for (const def of IMPORT_FIELD_DEFS) {
        const col = columnMap[def.field];
        values[def.field] = col === undefined ? "" : cellText(row[col]);
      }
      // Baris tanpa No. Laporan dan tanpa Judul dilewati backend (kosong/catatan/footer).
      if (!values.report_number && !values.title) continue;
      dataRowCount++;
      if (previewRows.length < 10) {
        previewRows.push({ rowNumber: i + 1, values });
      }
    }

    best = {
      sheetName,
      headerRowNumber: markerIndex + 1,
      columnMap,
      headerTextByField,
      previewRows,
      dataRowCount,
      rawRows: aoa,
      effectiveHeaderIndex: effectiveIndex,
    };
  }

  if (!best) {
    throw new Error(
      'Baris header tidak ditemukan. File harus memuat kolom "No. dan Judul Temuan Audit" pada baris header (tidak harus baris 1).'
    );
  }
  return best;
}

/** Nilai satu baris sheet (1-based) berdasarkan pemetaan kolom yang aktif. */
export function rowValuesAt(parsed: ParsedImport, sheetRowNumber: number): Record<string, string> {
  const row = parsed.rawRows[sheetRowNumber - 1] ?? [];
  const values: Record<string, string> = {};
  for (const def of IMPORT_FIELD_DEFS) {
    const col = parsed.columnMap[def.field];
    values[def.field] = col === undefined ? "" : cellText(row[col]);
  }
  return values;
}

// Header persis file asli (27 kolom). Kolom No, Team Leader, Pembuat Issue, Bulan,
// Tahun, Quartal, Urutan 2, Melebihi Due Date(hari), dan Kategori Risiko diabaikan
// server; Today dipakai sebagai fallback bila Due Date kosong.
const TEMPLATE_HEADERS = [
  "No",
  "Team Leader",
  "Pembuat Issue",
  "Tanggal",
  "Bulan",
  "Tahun",
  "No.Laporan Audit",
  "Urutan",
  "Nama PT/Entity",
  "Quartal",
  "No. dan Judul Temuan Audit",
  "Penyebab",
  "Dampak Resiko",
  "Urutan 2",
  "Resiko Temuan (H/M/L)",
  "Nilai Temuan (Rp)",
  "Rekomendasi Audit dan Tindakan Perbaikan (Kesepakatan dengan Auditee saat Closing Audit)",
  "Due Date",
  "IA Follow Up (on Progress/Done)",
  "Departemen yang Bertanggung Jawab",
  "PIC Yang Bertanggung Jawab",
  "Respond Update dari Manajemen dan Estimasi Penyelesaian",
  "Today",
  "Melebihi Due Date(hari)",
  "Tanggal Done",
  "Tipe Risiko",
  "Kategori Risiko",
];

// Baris contoh nyata (file asli) — hapus baris ini sebelum import data sesungguhnya.
const TEMPLATE_EXAMPLE: RawCell[] = [
  216,
  "Handrofo",
  "HAN",
  "27 Jul 2026",
  7,
  2026,
  "002/CBU/AR-IA/VII/2026",
  1,
  "CBU",
  "D3 2026",
  "Pembelian HE Masih Perlu Dilakukan Karena Performa Bottling Plant Belum Optimal dan Bottling Plant Perlu Memproduksi 2 Brand Minyak Goreng",
  "Performa dari Bottling Plant belum stabil dan optimal karena kekurangan biji plastik PET, downtime mesin yang cukup tinggi, kapasitas gudang terbatas dan kurang lancarnya transportasi Distributor 1. Bottling Plant masih memerlukan produksi 2 Brand Minyak Goreng (Minyakita dan Hanau). Waktu Distributor 2 melakukan konfirmasi penerimaan minyakita di SIMIRAH tidak bisa diatur waktunya.",
  "Tim Marketing tetap harus membeli HE dari Pihak ke-3 untuk kelancaran ekspor walaupun terkadang biaya untuk mendapatkan HE dari pembelian pihak ke-3 di atas biaya produksi Minyakita.",
  1,
  "High",
  "",
  "1. Tim Produksi melakukan perbaikan Bottling Plant sehingga bisa berjalan konsisten 200 TPD dan minimal utilisasi 83% per bulan. 2. Tim Marketing berkoordinasi dengan PPIC untuk memprioritaskan produksi Minyakita di bottling plant jika rencana ekspor bulan berikutnya dari Marketing >40.000 MT.",
  "",
  "Progress",
  "Bottling/Produksi",
  "Manager Produksi & Marketing",
  "",
  "15/12/2026",
  "",
  "",
  "Risiko Operasional",
  "Human (Ketidaktahuan)",
];

function writeWorkbook(workbook: XLSX.WorkBook, fileName: string) {
  const out = XLSX.write(workbook, { bookType: "xlsx", type: "array" }) as Uint8Array;
  const copy = new Uint8Array(out);
  saveBlob(new Blob([copy.buffer as ArrayBuffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), fileName);
}

/** Unduh template Excel: header penanda di baris 4 + 1 baris contoh + sheet petunjuk. */
export function downloadImportTemplate() {
  const aoa: RawCell[][] = [
    ["Template Import Temuan Audit — IA-DS"],
    ["Baris header terdeteksi otomatis dari kolom \"No. dan Judul Temuan Audit\" (boleh bukan baris 1). Isi data mulai baris setelah header."],
    ["Resiko: isi High/Medium/Low atau H/M/L. Tanggal: YYYY-MM-DD, DD/MM/YYYY, atau \"27 Jul 2026\". Nilai: angka, boleh format Rp 1.500.000. Kolom wajib: No.Laporan Audit, No. dan Judul Temuan Audit, Resiko Temuan. Due Date kosong -> target tanggal dari kolom Today (dengan peringatan)."],
    TEMPLATE_HEADERS,
    TEMPLATE_EXAMPLE,
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = TEMPLATE_HEADERS.map((h) => ({ wch: Math.max(14, h.length + 4) }));

  const guide = XLSX.utils.aoa_to_sheet([
    ["Petunjuk Import Temuan Massal IA-DS"],
    [],
    ["Kolom Excel", "Kolom Database", "Wajib?", "Keterangan"],
    ...IMPORT_FIELD_DEFS.map((d) => [d.excelLabel, d.dbColumn, d.required ? "Ya" : "Tidak", ""]),
    [],
    ["Kunci temuan: No. Laporan + Urutan + Judul (trim + lowercase). Baris berjudul sama dalam satu file (termasuk sel Excel yang tergabung/merged) menjadi 1 temuan dengan banyak action plan."],
    ["Setiap baris menjadi satu action plan dengan PIC dan targetnya sendiri; baris yang sudah ada plan setaranya dilewati agar import ulang tidak menduplikasi."],
    ["Satu file = satu transaksi: bila ada baris tidak valid, seluruh file ditolak dan daftar kesalahannya tampil di halaman import."],
    ["Maksimum ukuran file 10 MB. Format: .xlsx / .csv."],
    ["PIC diisi nama pengguna PIC aktif; nama yang tidak ditemukan tetap disimpan pada temuan dan action plan-nya ditugaskan ke akun 'PIC Belum Ditentukan' untuk ditetapkan kemudian secara massal di Admin (ada peringatan di hasil)."],
  ]);
  guide["!cols"] = [{ wch: 24 }, { wch: 34 }, { wch: 10 }, { wch: 60 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Database 31082026");
  XLSX.utils.book_append_sheet(wb, guide, "Petunjuk");
  writeWorkbook(wb, "template-import-temuan.xlsx");
}

export interface ImportErrorRow {
  row: number;
  field: string;
  reason: string;
}

/** Unduh daftar baris gagal (dari respons backend) sebagai Excel, nilai asli file disertakan bila tersedia. */
export function downloadFailedRows(errors: ImportErrorRow[], parsed: ParsedImport | null) {
  const header = [
    "Baris",
    "Field",
    "Alasan",
    ...IMPORT_FIELD_DEFS.map((d) => d.excelLabel),
  ];
  const rows: RawCell[][] = [header];
  for (const err of errors) {
    const original = parsed ? rowValuesAt(parsed, err.row) : null;
    rows.push([
      err.row,
      err.field,
      err.reason,
      ...IMPORT_FIELD_DEFS.map((d) => (original ? original[d.field] ?? "" : "")),
    ]);
  }
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = [{ wch: 8 }, { wch: 22 }, { wch: 60 }, ...IMPORT_FIELD_DEFS.map(() => ({ wch: 20 }))];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Baris Gagal");
  writeWorkbook(wb, "hasil-import-gagal.xlsx");
}
