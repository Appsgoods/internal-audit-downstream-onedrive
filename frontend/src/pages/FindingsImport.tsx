import { useMemo, useRef, useState, type DragEvent } from "react";
import { Link } from "react-router-dom";
import { apiUploadWithBody } from "../lib/api";
import { notify } from "../lib/toast";
import AppIcon from "../components/icons";
import {
  IMPORT_FIELD_DEFS,
  downloadFailedRows,
  downloadImportTemplate,
  parseImportWorkbook,
  rowValuesAt,
  type ImportErrorRow,
  type ParsedImport,
} from "../lib/findingsImport";
import type { User } from "../types";

const MAX_BYTES = 10 * 1024 * 1024;

interface ImportWarning {
  row: number;
  reason: string;
}

interface BackendImportBody {
  message?: string;
  created?: number;
  updated?: number;
  plans_created?: number;
  total_rows?: number;
  header_row?: number;
  sheet?: string;
  errors?: ImportErrorRow[];
  warnings?: ImportWarning[];
}

interface ImportResult {
  created: number;
  updated: number;
  plansCreated: number;
  failed: number;
  totalRows: number | null;
  errors: ImportErrorRow[];
  warnings: ImportWarning[];
  message: string;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function FindingsImport({ user }: { user: User }) {
  const canImport = user.role === "Admin" || user.role === "Auditor";
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<ParsedImport | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  const requiredMissing = useMemo(() => {
    if (!parsed) return [] as string[];
    return IMPORT_FIELD_DEFS.filter((d) => d.required && !parsed.headerTextByField[d.field]).map((d) => d.excelLabel);
  }, [parsed]);

  const groupedErrors = useMemo(() => {
    if (!result) return [] as { row: number; problems: string[]; identity: string }[];
    const byRow = new Map<number, { problems: string[]; identity: string }>();
    for (const err of result.errors) {
      const existing = byRow.get(err.row);
      const problem = `${err.field}: ${err.reason}`;
      if (existing) {
        existing.problems.push(problem);
      } else {
        let identity = "";
        if (parsed) {
          const values = rowValuesAt(parsed, err.row);
          identity = [values.report_number, values.title].filter(Boolean).join(" — ");
        }
        byRow.set(err.row, { problems: [problem], identity });
      }
    }
    return [...byRow.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([row, v]) => ({ row, problems: v.problems, identity: v.identity }));
  }, [result, parsed]);

  async function selectFile(candidate: File | null | undefined) {
    setFileError(null);
    setParseError(null);
    setResult(null);
    if (!candidate) return;

    const lower = candidate.name.toLowerCase();
    if (!lower.endsWith(".xlsx") && !lower.endsWith(".csv")) {
      setFile(null);
      setParsed(null);
      setFileError("Hanya file .xlsx atau .csv yang diizinkan.");
      return;
    }
    if (candidate.size <= 0) {
      setFile(null);
      setParsed(null);
      setFileError("File kosong.");
      return;
    }
    if (candidate.size > MAX_BYTES) {
      setFile(null);
      setParsed(null);
      setFileError("Ukuran file melebihi batas maksimal 10 MB.");
      return;
    }

    setFile(candidate);
    setParsed(null);
    setParsing(true);
    try {
      const bytes = new Uint8Array(await candidate.arrayBuffer());
      setParsed(parseImportWorkbook(bytes));
    } catch (e) {
      setParseError(e instanceof Error ? e.message : "File tidak dapat dibaca.");
    } finally {
      setParsing(false);
    }
  }

  function resetFile() {
    setFile(null);
    setParsed(null);
    setFileError(null);
    setParseError(null);
    setResult(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    if (uploading) return;
    void selectFile(e.dataTransfer.files?.[0] ?? null);
  }

  async function handleImport() {
    if (!file || uploading) return;
    setUploading(true);
    setResult(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await apiUploadWithBody<BackendImportBody>("/api/findings/import", formData);
      const body = res.body;
      const errors = body?.errors ?? [];
      const failedRows = new Set(errors.map((e) => e.row)).size;

      if (res.ok && body) {
        const created = body.created ?? 0;
        const updated = body.updated ?? 0;
        const plansCreated = body.plans_created ?? 0;
        setResult({
          created,
          updated,
          plansCreated,
          failed: failedRows,
          totalRows: body.total_rows ?? null,
          errors,
          warnings: body.warnings ?? [],
          message: body.message || "Import massal selesai",
        });
        notify.success(`Import selesai: ${created} temuan baru, ${updated} di-update, ${plansCreated} action plan dibuat.`);
        if ((body.warnings ?? []).length > 0) {
          notify.info(`${body.warnings?.length} peringatan (mis. PIC tidak ditemukan) — lihat detail di bawah hasil.`);
        }
      } else if (body?.errors?.length) {
        // Backend menolak seluruh file (1 transaksi): tidak ada yang tersimpan.
        setResult({
          created: 0,
          updated: 0,
          plansCreated: 0,
          failed: failedRows,
          totalRows: body.total_rows ?? null,
          errors,
          warnings: body.warnings ?? [],
          message: body.message || "Import gagal karena validasi",
        });
        notify.error(body.message || "Import gagal: periksa baris yang gagal lalu coba lagi.");
      } else {
        const message = body?.message || `Import gagal (${res.status}). Periksa kembali file lalu coba lagi.`;
        setParseError(message);
        notify.error(message);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "Import gagal";
      setParseError(message);
      notify.error(message);
    } finally {
      setUploading(false);
    }
  }

  if (!canImport) {
    return (
      <div className="glass-panel rounded-xl p-6 text-sm text-red-700" role="alert">
        Halaman Import Temuan hanya untuk Auditor dan Admin.
      </div>
    );
  }

  const previewFields = IMPORT_FIELD_DEFS.filter((d) => parsed?.headerTextByField[d.field]);

  return (
    <div className="space-y-5 animate-fadeIn">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <h2 className="sr-only">Import Temuan Massal</h2>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={downloadImportTemplate}
            className="btn-secondary px-4"
          >
            Unduh Template
          </button>
          <Link
            to="/findings"
            className="btn-secondary px-4"
          >
            Daftar Temuan / Tambah Manual
          </Link>
        </div>
      </div>
      <p className="max-w-4xl text-sm leading-relaxed text-slate-600">
        Cara utama menambah temuan: unggah Excel/CSV, periksa preview &amp; mapping, lalu Import. Temuan dengan
        No. Laporan + Urutan + Judul yang sama akan di-update follow-up-nya (tidak duplikat). Satu file = satu
        transaksi — bila ada baris tidak valid, seluruh file ditolak dan alasannya ditampilkan. Form tambah temuan
        manual tetap tersedia di halaman Daftar Temuan.
      </p>

      {/* Indikator langkah wizard: posisi pengguna selalu terlihat (NN/g #1 Visibility of System Status) */}
      <ol className="flex flex-wrap items-center gap-2 sm:gap-3" aria-label="Langkah import temuan">
        {["Unggah file", "Periksa & petakan kolom", "Hasil import"].map((label, idx) => {
          const step = idx + 1;
          const activeStep = result ? 3 : parsed ? 2 : 1;
          const done = step < activeStep;
          const current = step === activeStep;
          return (
            <li key={label} aria-current={current ? "step" : undefined} className="flex items-center gap-2 sm:gap-3">
              {idx > 0 && <span aria-hidden="true" className="hidden h-px w-6 bg-slate-900/10 sm:block" />}
              <span
                aria-hidden="true"
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-sm font-bold ${
                  done
                    ? "border-teal-700 bg-teal-700 text-white"
                    : current
                      ? "border-teal-600 bg-teal-50 text-teal-800"
                      : "border-slate-900/15 text-slate-500"
                }`}
              >
                {done ? <AppIcon name="check" className="h-4 w-4" /> : step}
              </span>
              <span className={`text-sm ${current ? "font-bold text-slate-900" : done ? "text-teal-800" : "text-slate-500"}`}>{label}</span>
            </li>
          );
        })}
      </ol>

      {/* Dropzone */}
      <div
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className={`glass-panel rounded-xl border-2 border-dashed p-6 text-center transition-colors print:hidden ${
          dragOver ? "border-teal-600 bg-teal-50" : "border-slate-900/15"
        }`}
      >
        <div className="flex justify-center text-teal-700 mb-2"><AppIcon name="upload" className="h-10 w-10" /></div>
        <p className="text-slate-900 font-bold">Tarik &amp; letakkan file di sini</p>
        <p className="text-xs text-slate-600 mt-1">atau pilih file secara manual — .xlsx / .csv, maks 10 MB</p>
        <div className="flex flex-wrap justify-center gap-2 mt-4">
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="btn-primary px-5"
          >
            Pilih File
          </button>
          {file && (
            <button
              type="button"
              disabled={uploading}
              onClick={resetFile}
              className="btn-secondary px-5"
            >
              Hapus File
            </button>
          )}
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.csv"
          className="hidden"
          onChange={(e) => {
            void selectFile(e.target.files?.[0] ?? null);
            e.target.value = "";
          }}
        />
        {file && (
          <p className="text-sm text-teal-800 mt-4 break-all">
            {file.name} <span className="text-slate-600">({formatSize(file.size)})</span>
          </p>
        )}
        {parsing && <p className="text-xs text-slate-600 mt-2">Membaca file untuk preview…</p>}
        {fileError && <p role="alert" className="text-sm text-red-700 mt-3">{fileError}</p>}
        {parseError && <p role="alert" className="text-sm text-red-700 mt-3">{parseError}</p>}
      </div>

      {/* Preview + mapping */}
      {parsed && (
        <div className="space-y-6">
          <div className="glass-panel rounded-xl p-5">
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <span className="text-slate-700">Sheet: <strong className="text-slate-900">{parsed.sheetName}</strong></span>
              <span className="text-slate-700">Baris header terdeteksi: <strong className="text-slate-900">{parsed.headerRowNumber}</strong></span>
              <span className="text-slate-700">Baris data terbaca: <strong className="text-slate-900">{parsed.dataRowCount}</strong></span>
            </div>
            {requiredMissing.length > 0 && (
              <p role="alert" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                Kolom wajib berikut tidak terdeteksi di file: {requiredMissing.join(", ")}. Server akan menolak file
                ini — gunakan Unduh Template agar formatnya persis.
              </p>
            )}
            <div className="overflow-x-auto mt-4">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-900/5 border-b border-slate-900/10">
                  <tr>
                    <th scope="col" className="th p-3">Kolom Excel</th>
                    <th scope="col" className="th p-3">Kolom Database</th>
                    <th scope="col" className="th p-3">Wajib</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900/10">
                  {IMPORT_FIELD_DEFS.map((def) => {
                    const excelHeader = parsed.headerTextByField[def.field];
                    return (
                      <tr key={def.field} className="hover:bg-slate-900/5">
                        <td className="p-3 text-slate-700">
                          {excelHeader || <span className="text-slate-500 italic">— tidak ditemukan —</span>}
                        </td>
                        <td className="p-3 font-mono text-teal-700 text-xs">{def.dbColumn}</td>
                        <td className="p-3">
                          {def.required ? (
                            <span className="px-2 py-0.5 rounded border text-xs font-bold bg-red-100 text-red-700 border-red-200">Wajib</span>
                          ) : (
                            <span className="text-slate-500 text-xs">Opsional</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="glass-panel rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-900/10 bg-slate-900/[0.04] flex flex-wrap justify-between items-center gap-2">
              <span className="text-sm font-bold text-slate-900">Preview 10 Baris Pertama</span>
              <span className="text-xs text-slate-600">Total {parsed.dataRowCount} baris data terbaca dari file</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-900/5 border-b border-slate-900/10">
                  <tr>
                    <th scope="col" className="th p-3 whitespace-nowrap">Baris</th>
                    {previewFields.map((def) => (
                      <th key={def.field} className="th p-3 whitespace-nowrap max-w-[220px]">
                        <span className="block truncate" title={parsed.headerTextByField[def.field]}>{parsed.headerTextByField[def.field]}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900/10">
                  {parsed.previewRows.length === 0 ? (
                    <tr><td colSpan={previewFields.length + 1} className="p-6 text-center text-slate-600">Tidak ada baris data pada file ini.</td></tr>
                  ) : parsed.previewRows.map((row) => (
                    <tr key={row.rowNumber} className="hover:bg-slate-900/5">
                      <td className="p-3 font-mono text-teal-700 whitespace-nowrap">{row.rowNumber}</td>
                      {previewFields.map((def) => (
                        <td key={def.field} className="p-3 text-slate-700 max-w-[220px]">
                          <span className="block truncate" title={row.values[def.field] || undefined}>{row.values[def.field] || ""}</span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex flex-wrap gap-3 items-center">
            <button
              type="button"
              onClick={() => void handleImport()}
              disabled={!file || uploading || parsing}
              className="btn-primary px-8 py-3 text-base"
            >
              {uploading ? "Mengimpor…" : "Import"}
            </button>
            <span className="text-xs text-slate-600">
              Import ulang file yang sama aman: yang sudah ada akan di-update, tidak menjadi dobel.
            </span>
          </div>
        </div>
      )}

      {/* Hasil import */}
      {result && (
        <div className="space-y-4 animate-fadeIn">
          <div className="glass-panel rounded-xl p-5">
            <h3 className="text-slate-900 font-bold">Hasil Import</h3>
            {result.message && <p className="text-xs text-slate-600 mt-1">{result.message}</p>}
            <div className="grid grid-cols-2 gap-3 mt-4 lg:grid-cols-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center">
                <div className="text-3xl font-bold text-emerald-700">{result.created}</div>
                <div className="text-xs font-bold uppercase tracking-wide text-emerald-800 mt-1">Baru</div>
              </div>
              <div className="rounded-xl border border-teal-200 bg-teal-50 p-4 text-center">
                <div className="text-3xl font-bold text-teal-700">{result.updated}</div>
                <div className="text-xs font-bold uppercase tracking-wide text-teal-800 mt-1">Di-update</div>
              </div>
              <div className="rounded-xl border border-violet-200 bg-violet-50 p-4 text-center">
                <div className="text-3xl font-bold text-violet-700">{result.plansCreated}</div>
                <div className="text-xs font-bold uppercase tracking-wide text-violet-800 mt-1">Action Plan Dibuat</div>
              </div>
              <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-center">
                <div className="text-3xl font-bold text-red-700">{result.failed}</div>
                <div className="text-xs font-bold uppercase tracking-wide text-red-800 mt-1">Gagal</div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 mt-4">
              <Link
                to="/findings"
                className="btn-secondary px-4"
              >
                Lihat Daftar Temuan
              </Link>
              {result.failed > 0 && (
                <button
                  type="button"
                  onClick={() => downloadFailedRows(result.errors, parsed)}
                  className="btn-danger px-4"
                >
                  Unduh Hasil Gagal (Excel)
                </button>
              )}
            </div>
          </div>

          {result.warnings.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
              <h4 className="text-sm font-bold text-amber-800">Peringatan ({result.warnings.length})</h4>
              <ul className="mt-2 space-y-1 text-xs text-amber-900 list-disc pl-5">
                {result.warnings.map((w, i) => (
                  <li key={`${w.row}-${i}`}>Baris {w.row}: {w.reason}</li>
                ))}
              </ul>
            </div>
          )}

          {result.failed > 0 && (
            <div className="glass-panel rounded-xl overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-900/10 bg-slate-900/[0.04]">
                <span className="text-sm font-bold text-slate-900">Baris Gagal ({result.failed})</span>
                <span className="text-xs text-slate-600 ml-2">Perbaiki baris berikut pada file, lalu import ulang.</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-900/5 border-b border-slate-900/10">
                    <tr>
                      <th scope="col" className="th p-3 whitespace-nowrap">Baris</th>
                      <th scope="col" className="th p-3">Isi Baris</th>
                      <th scope="col" className="th p-3">Alasan Gagal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-900/10">
                    {groupedErrors.map((g) => (
                      <tr key={g.row} className="hover:bg-slate-900/5 align-top">
                        <td className="p-3 font-mono text-red-700 whitespace-nowrap">{g.row}</td>
                        <td className="p-3 text-slate-700">{g.identity || <span className="text-slate-500">—</span>}</td>
                        <td className="p-3 text-red-800 text-xs">
                          <ul className="list-disc pl-4 space-y-0.5">
                            {g.problems.map((p, i) => <li key={i}>{p}</li>)}
                          </ul>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
