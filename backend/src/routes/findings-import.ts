import { Hono } from "hono";
import * as XLSX from "xlsx";
import type { Env } from "../middleware/auth";
import { writeLog } from "../lib/audit";
import { createNotification } from "../lib/notifications";
import { hashPassword } from "../lib/password";
import { MAX_UPLOAD_BYTES } from "../lib/validation";
import {
  buildColumnMap,
  cellText,
  countMappedFields,
  dedupKey,
  findHeaderRow,
  isDoneFollowUp,
  mapRiskLevel,
  mapRiskType,
  normalizeDedupPart,
  normalizeLooseText,
  parseAmount,
  parseImportDate,
  priorityFromRisk,
  UNASSIGNED_PIC_EMAIL,
  type ColumnMap,
  type ImportField,
  type RawCell,
  type RiskLevel,
} from "../lib/findings-import";

const app = new Hono<Env>();

/** Isi sel kosong di dalam rentang merged dari nilai pojok kiri atasnya,
 *  sehingga judul/no. laporan yang tergabung terbaca di setiap baris kelompoknya. */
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

/** Akun penampung plan tanpa PIC dikenal: nonaktif (tidak bisa login), tidak tampil
 *  di pilihan PIC (semua pemilih mensyaratkan is_active = 1). Dibuat sekali saat
 *  pertama kali dibutuhkan; passwordnya acak dan tidak pernah dipakai login. */
export async function getUnassignedPicId(db: D1Database): Promise<string> {
  const existing = await db.prepare("SELECT id FROM users WHERE email = ?").bind(UNASSIGNED_PIC_EMAIL).first<{ id: string }>();
  if (existing) return existing.id;
  const id = crypto.randomUUID();
  const hash = await hashPassword(crypto.randomUUID());
  await db.prepare(
    `INSERT INTO users (id, nama, email, password_hash, role, departemen, is_active, created_at)
     VALUES (?, 'PIC Belum Ditentukan', ?, ?, 'PIC', 'Belum ditentukan', 0, ?)`
  ).bind(id, UNASSIGNED_PIC_EMAIL, hash, new Date().toISOString()).run();
  return id;
}

// POST /api/findings/import — import massal temuan dari .xlsx/.csv (Langkah 2, backend).
// Hanya Auditor dan Super Admin. Di sistem yang ada Super Admin adalah role "Admin"
// (CHECK users.role: Admin/Auditor/PIC); allow() di index.ts + cek di handler ini
// sama-sama menolak PIC dengan 403.
//
// Kontrak file: multipart/form-data field "file", maks 10 MB, ekstensi .xlsx/.csv.
// Semua baris divalidasi dulu; bila ada satu pun error, file ditolak utuh (400,
// tanpa satu pun tulisan). Bila bersih, seluruh perubahan ditulis dalam SATU
// db.batch() D1 (transaksional per file: gagal di tengah = rollback semua).
// Dedup per No.Laporan + Urutan + Judul (trim + lowercase): yang sudah ada hanya
// diperbarui field follow-up-nya; yang baru dibuat + 1 action plan.
// Aturan status: IA Follow Up "Done" -> temuan Closed (action plan Terverifikasi);
// selain itu temuan baru Open dengan plan Belum Jalan (menunggu verifikasi normal).
// Pada jalur update, Done menutup temuan existing; Progress tidak mengubah status.
// Format file asli memakai 27 kolom (No, Team Leader, ..., Tipe Risiko, Kategori
// Risiko); kolom di luar mapping diabaikan. Due Date pada file asli sering kosong:
// target tanggal action plan jatuh ke kolom "Today", lalu Tanggal audit, lalu
// tanggal import — selalu disertai peringatan per baris (bukan error fatal).

const REQUIRED_FIELDS: ImportField[] = ["report_number", "title", "risk_level"];
const FIELD_LABELS: Record<ImportField, string> = {
  report_number: "No. Laporan",
  order: "Urutan",
  entity: "Nama PT",
  title: "Judul",
  cause: "Penyebab",
  impact: "Dampak",
  risk_level: "Resiko (H/M/L)",
  amount: "Nilai",
  recommendation: "Rekomendasi",
  due_date: "Due Date",
  follow_up_status: "IA Follow Up",
  department: "Departemen",
  pic: "PIC",
  management_response: "Respond Update",
  done_date: "Tanggal Done",
  audit_date: "Tanggal",
  tipe_risiko: "Tipe Risiko",
  today: "Today",
};

interface RowError {
  row: number;
  field: string;
  reason: string;
}

interface RowWarning {
  row: number;
  reason: string;
}

interface ParsedRow {
  rowNumber: number;
  reportNumber: string;
  order: string;
  entity: string;
  title: string;
  cause: string;
  impact: string;
  riskLevel: RiskLevel;
  riskType: string;
  amount: number;
  recommendation: string;
  dueDate: string;
  // Teks follow-up/PIC apa adanya dari sheet (kosong = tidak menimpa data existing saat update).
  followUpStatusRaw: string;
  followUpStatus: string;
  department: string;
  picName: string;
  picId: string;
  managementResponse: string;
  doneDate: string | null;
  auditDate: string | null;
  isDone: boolean;
}

function cellAt(row: RawCell[], map: ColumnMap, field: ImportField): RawCell {
  const index = map[field];
  return index === undefined ? undefined : row[index];
}

function exceed(errors: RowError[], row: number, field: ImportField, value: string, max: number) {
  if (value.length > max) {
    errors.push({ row, field, reason: `${FIELD_LABELS[field]} melebihi batas ${max} karakter` });
  }
}

app.post("/", async (c) => {
  const user = c.get("user");
  if (user.role !== "Auditor" && user.role !== "Admin") {
    return c.json({ message: "Hanya Auditor dan Super Admin yang dapat mengimpor temuan" }, 403);
  }

  const body = await c.req.parseBody().catch(() => null);
  let file: File | undefined;
  const candidate = body?.file;
  if (candidate instanceof File) file = candidate;
  if (!file && body) {
    file = Object.values(body).find((v): v is File => v instanceof File);
  }
  if (!file) return c.json({ message: "Field file wajib diisi (multipart/form-data)" }, 400);

  const fileName = file.name.replace(/[\r\n"]/g, "_").slice(0, 200) || "file";
  const lowerName = fileName.toLowerCase();
  const isXlsx = lowerName.endsWith(".xlsx");
  const isCsv = lowerName.endsWith(".csv");
  if (!isXlsx && !isCsv) {
    return c.json({ message: "Hanya file .xlsx atau .csv yang diizinkan" }, 400);
  }
  if (file.size <= 0) return c.json({ message: "File kosong" }, 400);
  if (file.size > MAX_UPLOAD_BYTES) {
    return c.json({ message: "Ukuran file maksimal 10MB" }, 413);
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength !== file.size || bytes.byteLength > MAX_UPLOAD_BYTES) {
    return c.json({ message: "Ukuran file tidak valid" }, 400);
  }
  if (isXlsx && !(bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    return c.json({ message: "File .xlsx tidak valid" }, 400);
  }
  if (isCsv) {
    try {
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
    } catch {
      return c.json({ message: "File .csv harus berupa teks UTF-8 yang valid" }, 400);
    }
  }

  // Baca workbook dan pilih sheet yang memuat baris header penanda.
  let sheetName = "";
  let headerRowIndex = -1;
  let effectiveHeaderIndex = -1;
  let columnMap: ColumnMap = {};
  let dataRows: RawCell[][] = [];
  try {
    const workbook = XLSX.read(bytes, { type: "array", cellDates: true });
    let bestScore = -1;
    for (const name of workbook.SheetNames) {
      const sheet = workbook.Sheets[name];
      if (!sheet) continue;
      const aoa = applyMergedCells(XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true }) as RawCell[][], sheet["!merges"]);
      const markerIndex = findHeaderRow(aoa);
      if (markerIndex < 0) continue;

      // Baris penanda bisa saja baris grup dan baris header asli tepat di bawahnya:
      // pakai baris dengan kolom terpetakan terbanyak sebagai header efektif,
      // baris lainnya tetap jadi cadangan pemetaan.
      const markerMap = buildColumnMap([aoa[markerIndex] ?? []]);
      const nextMap = aoa[markerIndex + 1] ? buildColumnMap([aoa[markerIndex + 1]]) : {};
      const nextWins = countMappedFields(nextMap) > countMappedFields(markerMap);
      const effectiveIndex = nextWins ? markerIndex + 1 : markerIndex;
      const merged = nextWins
        ? buildColumnMap([aoa[effectiveIndex] ?? [], aoa[markerIndex] ?? []])
        : buildColumnMap([aoa[markerIndex] ?? [], aoa[markerIndex + 1] ?? []]);
      const score = countMappedFields(merged);
      if (score > bestScore) {
        bestScore = score;
        sheetName = name;
        headerRowIndex = markerIndex;
        effectiveHeaderIndex = effectiveIndex;
        columnMap = merged;
        dataRows = aoa.slice(effectiveIndex + 1);
      }
    }
  } catch (error) {
    console.error("Import parse failed:", error);
    return c.json({ message: "File tidak dapat dibaca. Pastikan file .xlsx/.csv tidak rusak." }, 400);
  }

  if (headerRowIndex < 0) {
    return c.json(
      { message: 'Baris header tidak ditemukan. File harus memuat kolom "No. dan Judul Temuan Audit" pada baris header.' },
      400
    );
  }

  const headerRowNumber = headerRowIndex + 1;
  const errors: RowError[] = [];
  const warnings: RowWarning[] = [];
  for (const field of REQUIRED_FIELDS) {
    if (columnMap[field] === undefined) {
      errors.push({
        row: headerRowNumber,
        field,
        reason: `Kolom wajib "${FIELD_LABELS[field]}" tidak ditemukan di baris header`,
      });
    }
  }
  if (errors.length) {
    return c.json({ message: "Kolom wajib pada header tidak lengkap; tidak ada data yang disimpan", errors, warnings }, 400);
  }

  // Resolusi PIC: nama di sheet dicocokkan ke pengguna PIC aktif (abaikan kapital/spasi).
  const picRows = await c.env.DB.prepare(
    "SELECT id, nama FROM users WHERE role = 'PIC' AND is_active = 1"
  ).all<{ id: string; nama: string }>();
  const picByName = new Map<string, string>();
  const ambiguousPicNames = new Set<string>();
  for (const pic of picRows.results ?? []) {
    const key = normalizeLooseText(pic.nama);
    if (!key) continue;
    if (picByName.has(key)) ambiguousPicNames.add(key);
    else picByName.set(key, pic.id);
  }
  for (const key of ambiguousPicNames) picByName.delete(key);

  const parsedRows: ParsedRow[] = [];
  let placeholderPicId: string | null = null;
  const resolveUnassignedPicId = async (): Promise<string> => {
    if (!placeholderPicId) placeholderPicId = await getUnassignedPicId(c.env.DB);
    return placeholderPicId;
  };
  let totalRows = 0;

  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i] ?? [];
    const rowNumber = effectiveHeaderIndex + 2 + i; // nomor baris sheet (1-based)
    const reportNumber = cellText(cellAt(row, columnMap, "report_number"));
    const title = cellText(cellAt(row, columnMap, "title"));

    // Baris tanpa No. Laporan dan tanpa Judul bukan baris temuan (catatan/footer/kosong): lewati.
    if (!reportNumber && !title) continue;
    totalRows++;

    const rowErrors: RowError[] = [];
    const order = cellText(cellAt(row, columnMap, "order"));
    const entity = cellText(cellAt(row, columnMap, "entity"));
    const cause = cellText(cellAt(row, columnMap, "cause"));
    const impact = cellText(cellAt(row, columnMap, "impact"));
    const recommendation = cellText(cellAt(row, columnMap, "recommendation"));
    const followUpStatusRaw = cellText(cellAt(row, columnMap, "follow_up_status"));
    const department = cellText(cellAt(row, columnMap, "department"));
    const picName = cellText(cellAt(row, columnMap, "pic"));
    const managementResponse = cellText(cellAt(row, columnMap, "management_response"));

    exceed(rowErrors, rowNumber, "report_number", reportNumber, 100);
    exceed(rowErrors, rowNumber, "order", order, 50);
    exceed(rowErrors, rowNumber, "entity", entity, 150);
    exceed(rowErrors, rowNumber, "title", title, 250);
    exceed(rowErrors, rowNumber, "cause", cause, 10000);
    exceed(rowErrors, rowNumber, "impact", impact, 10000);
    exceed(rowErrors, rowNumber, "recommendation", recommendation, 10000);
    exceed(rowErrors, rowNumber, "follow_up_status", followUpStatusRaw, 100);
    exceed(rowErrors, rowNumber, "department", department, 150);
    exceed(rowErrors, rowNumber, "pic", picName, 150);
    exceed(rowErrors, rowNumber, "management_response", managementResponse, 10000);

    if (!reportNumber) rowErrors.push({ row: rowNumber, field: "report_number", reason: "No. Laporan wajib diisi" });
    if (!title) rowErrors.push({ row: rowNumber, field: "title", reason: "Judul wajib diisi" });
    if (!entity) rowErrors.push({ row: rowNumber, field: "entity", reason: "Nama PT wajib diisi" });

    const riskRaw = cellAt(row, columnMap, "risk_level");
    const riskLevel = mapRiskLevel(riskRaw);
    if (!riskLevel) {
      rowErrors.push({
        row: rowNumber,
        field: "risk_level",
        reason: cellText(riskRaw)
          ? `Resiko "${cellText(riskRaw)}" tidak dikenal (isi H, M, atau L)`
          : "Resiko wajib diisi (H, M, atau L)",
      });
    }

    const amount = parseAmount(cellAt(row, columnMap, "amount"));
    if (amount.invalid) {
      rowErrors.push({ row: rowNumber, field: "amount", reason: "Nilai temuan tidak valid (harus angka >= 0)" });
    }

    const due = parseImportDate(cellAt(row, columnMap, "due_date"));
    if (due.invalid) {
      rowErrors.push({ row: rowNumber, field: "due_date", reason: "Due Date tidak valid (format tanggal tidak dikenali)" });
    }

    const done = parseImportDate(cellAt(row, columnMap, "done_date"));
    if (done.invalid) {
      rowErrors.push({ row: rowNumber, field: "done_date", reason: "Tanggal Done tidak valid (format tanggal tidak dikenali)" });
    }

    const audit = parseImportDate(cellAt(row, columnMap, "audit_date"));
    if (audit.invalid) {
      rowErrors.push({ row: rowNumber, field: "audit_date", reason: "Tanggal audit tidak valid (format tanggal tidak dikenali)" });
    }

    // Due Date kosong bukan error untuk format file asli: target tanggal action
    // plan jatuh ke kolom Today, lalu Tanggal audit, lalu tanggal import.
    // Selalu disertai peringatan agar terlihat di hasil import.
    const todayParsed = parseImportDate(cellAt(row, columnMap, "today"));
    if (todayParsed.invalid) {
      rowErrors.push({ row: rowNumber, field: "today", reason: "Kolom Today tidak valid (format tanggal tidak dikenali)" });
    }
    let dueDateValue: string | null = due.value;
    let dueFallbackSource: string | null = null;
    if (!due.invalid && !dueDateValue && !todayParsed.invalid) {
      if (todayParsed.value) {
        dueDateValue = todayParsed.value;
        dueFallbackSource = "kolom Today";
      } else if (audit.value) {
        dueDateValue = audit.value;
        dueFallbackSource = "Tanggal audit";
      } else {
        dueDateValue = new Date().toISOString().slice(0, 10);
        dueFallbackSource = "tanggal import";
      }
    }

    const riskTypeRaw = cellText(cellAt(row, columnMap, "tipe_risiko"));
    const riskType = mapRiskType(riskTypeRaw);

    // Baris berkunci dedup sama (judul tergabung/merged dalam satu kelompok)
    // TIDAK ditolak: mereka dikelompokkan menjadi satu temuan dengan banyak
    // action plan pada tahap penulisan batch di bawah.

    errors.push(...rowErrors);

    if (rowErrors.length) continue;

    if (dueFallbackSource) {
      warnings.push({ row: rowNumber, reason: `Due Date kosong; target tanggal diisi dari ${dueFallbackSource}.` });
    }
    if (riskTypeRaw && !riskType.recognized) {
      warnings.push({ row: rowNumber, reason: `Tipe Risiko "${riskTypeRaw}" tidak dikenal; dipakai "Operasional".` });
    }

    // PIC yang tidak ditemukan/ambigu/kosong tidak menggagalkan file: action plan
    // ditugaskan ke akun "PIC Belum Ditentukan" (dikosongkan dari PIC aktif),
    // nama PIC sheet tetap tersimpan di pic_name untuk ditetapkan massal nanti.
    let picId: string;
    if (!picName) {
      picId = await resolveUnassignedPicId();
      warnings.push({ row: rowNumber, reason: "PIC kosong; Action Plan ditugaskan ke 'PIC Belum Ditentukan' — tetapkan PIC sebenarnya kemudian secara massal di Admin" });
    } else {
      const matched = picByName.get(normalizeLooseText(picName));
      if (matched) {
        picId = matched;
      } else if (ambiguousPicNames.has(normalizeLooseText(picName))) {
        picId = await resolveUnassignedPicId();
        warnings.push({ row: rowNumber, reason: `Nama PIC "${picName}" ambigu (lebih dari satu pengguna PIC); Action Plan ditugaskan ke 'PIC Belum Ditentukan' — tetapkan PIC sebenarnya kemudian secara massal di Admin` });
      } else {
        picId = await resolveUnassignedPicId();
        warnings.push({ row: rowNumber, reason: `PIC "${picName}" tidak ditemukan di daftar PIC aktif; Action Plan ditugaskan ke 'PIC Belum Ditentukan' — tetapkan PIC sebenarnya kemudian secara massal di Admin` });
      }
    }

    parsedRows.push({
      rowNumber,
      reportNumber,
      order,
      entity,
      title,
      cause,
      impact,
      riskLevel: riskLevel as RiskLevel,
      riskType: riskType.value,
      amount: amount.value,
      recommendation,
      dueDate: dueDateValue as string,
      followUpStatusRaw,
      followUpStatus: followUpStatusRaw || "Progress",
      department,
      picName,
      picId,
      managementResponse,
      doneDate: done.value,
      auditDate: audit.value,
      isDone: isDoneFollowUp(followUpStatusRaw),
    });
  }

  if (!totalRows) {
    return c.json({ message: "Tidak ada baris data temuan pada file" }, 400);
  }
  if (errors.length) {
    return c.json(
      { message: `Validasi gagal pada ${errors.length} masalah; tidak ada data yang disimpan`, errors, warnings, total_rows: totalRows },
      400
    );
  }

  // Bangun semua statement untuk satu transaksi batch.
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  const db = c.env.DB;
  const logStatement = (action: string, details: string, findingId: string | null) =>
    db.prepare(
      "INSERT INTO audit_logs (id, user_id, user_nama, user_role, action, details, finding_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), user.id, user.nama, user.role, action, details, findingId, now);

  let created = 0;
  let updated = 0;
  let plansCreated = 0;
  type PendingNotification = { picId: string; findingId: string; planId: string; title: string; message: string };
  const pendingNotifications: PendingNotification[] = [];
  const planSignature = (tindakan: string, picId: string, dueDate: string) =>
    `${tindakan.trim().toLowerCase()}|${picId}|${dueDate}`;

  // Kelompokkan baris berdasarkan kunci dedup: baris-baris dengan judul sama
  // (termasuk dari sel tergabung/merged yang sudah di-fill-down) menjadi SATU
  // temuan dengan BANYAK action plan — satu plan per baris, PIC & target
  // mengikuti barisnya masing-masing.
  const groups = new Map<string, ParsedRow[]>();
  for (const r of parsedRows) {
    const key = dedupKey(r.reportNumber, r.order, r.title);
    const arr = groups.get(key) ?? [];
    arr.push(r);
    groups.set(key, arr);
  }

  for (const group of groups.values()) {
    const first = group[0];
    const last = group[group.length - 1];
    const anyDone = group.some((r) => r.isDone);
    const rowNumbers = group.map((r) => r.rowNumber).join(", ");
    const existing = await db.prepare(
      `SELECT id FROM findings
       WHERE archived_at IS NULL
         AND lower(trim(coalesce(no_laporan, ''))) = ?
         AND lower(trim(urutan)) = ?
         AND lower(trim(judul)) = ?
       LIMIT 1`
    ).bind(
      normalizeDedupPart(first.reportNumber),
      normalizeDedupPart(first.order),
      normalizeDedupPart(first.title)
    ).first<{ id: string }>();

    if (existing) {
      // Sudah ada: perbarui field follow-up dari baris terakhir kelompok,
      // jangan timpa data inti. Baris kelompok yang belum memiliki action plan
      // setara (tindakan+PIC+target) dibuatkan plan baru masing-masing.
      const updateSets = [
        "follow_up_status = COALESCE(NULLIF(?, ''), follow_up_status)",
        "management_response = COALESCE(NULLIF(?, ''), management_response)",
        "done_date = COALESCE(NULLIF(?, ''), done_date)",
        "department = COALESCE(NULLIF(?, ''), department)",
        "pic_name = COALESCE(NULLIF(?, ''), pic_name)",
      ];
      const updateBinds: unknown[] = [
        last.followUpStatusRaw,
        last.managementResponse,
        last.doneDate ?? "",
        last.department,
        last.picName,
      ];
      if (anyDone) {
        updateSets.push(
          "status = 'Closed'",
          "closed_by = ?",
          "closed_at = COALESCE(closed_at, ?)",
          "verified_by = COALESCE(verified_by, ?)",
          "verified_at = COALESCE(verified_at, ?)"
        );
        updateBinds.push(user.id, now, user.id, now);
      }
      updateSets.push("updated_at = ?");
      updateBinds.push(now, existing.id);
      statements.push(db.prepare(
        `UPDATE findings SET ${updateSets.join(", ")} WHERE id = ? AND archived_at IS NULL`
      ).bind(...updateBinds));

      const existingPlans = await db.prepare(
        "SELECT id, tindakan, pic_id, target_tanggal FROM action_plans WHERE finding_id = ? AND archived_at IS NULL"
      ).bind(existing.id).all<{ id: string; tindakan: string; pic_id: string; target_tanggal: string }>();
      const sigs = new Set((existingPlans.results ?? []).map((pl) => planSignature(pl.tindakan, pl.pic_id, pl.target_tanggal)));
      // Plan lama hasil import sebelum ada akun placeholder (terlanjur ke pengimpor)
      // dapat dikonversi ke placeholder pada import ulang, bukan diduplikasi.
      const reusableBySig = new Map<string, { id: string; pic_id: string }>();
      const actionDueKeys = new Set<string>();
      for (const pl of existingPlans.results ?? []) {
        const actionDueKey = `${pl.tindakan.trim().toLowerCase()}|${pl.target_tanggal}`;
        actionDueKeys.add(actionDueKey);
        if (pl.pic_id === placeholderPicId || pl.pic_id === user.id) {
          reusableBySig.set(actionDueKey, pl);
        }
      }
      for (const r of group) {
        const sig = planSignature(r.recommendation || r.title, r.picId, r.dueDate);
        if (sigs.has(sig)) continue;
        if (placeholderPicId && r.picId === placeholderPicId) {
          const actionDueKey = `${(r.recommendation || r.title).trim().toLowerCase()}|${r.dueDate}`;
          const reusable = reusableBySig.get(actionDueKey);
          if (reusable) {
            sigs.add(sig);
            if (reusable.pic_id !== placeholderPicId) {
              statements.push(db.prepare("UPDATE action_plans SET pic_id = ?, updated_at = ? WHERE id = ?")
                .bind(placeholderPicId, now, reusable.id));
              reusable.pic_id = placeholderPicId;
            }
            continue;
          }
          // Plan dengan tindakan+target sama sudah ada dan sudah ber-PIC nyata
          // (mis. hasil penetapan massal): jangan buat duplikat ber-placeholder.
          if (actionDueKeys.has(actionDueKey)) {
            sigs.add(sig);
            continue;
          }
        }
        sigs.add(sig);
        const newPlanId = crypto.randomUUID();
        statements.push(db.prepare(
          `INSERT INTO action_plans (id, finding_id, tindakan, jenis, pic_id, target_tanggal, status, created_at, updated_at)
           VALUES (?, ?, ?, 'Korektif', ?, ?, 'Belum Jalan', ?, ?)`
        ).bind(newPlanId, existing.id, r.recommendation || r.title, r.picId, r.dueDate, now, now));
        statements.push(db.prepare(
          `INSERT INTO action_plan_activities (id, action_plan_id, actor_user_id, actor_role, activity_type, detail, status_after, created_at)
           VALUES (?, ?, ?, ?, 'PLAN_CREATED', ?, 'Belum Jalan', ?)`
        ).bind(crypto.randomUUID(), newPlanId, user.id, user.role, `Action Plan dibuat melalui import massal (${fileName}, baris ${r.rowNumber})`, now));
        plansCreated++;
        pendingNotifications.push({ picId: r.picId, findingId: existing.id, planId: newPlanId, title: "Action Plan baru", message: `${r.title} (${r.reportNumber}) — target ${r.dueDate}.` });
      }
      if (anyDone) {
        statements.push(db.prepare(
          `UPDATE action_plans
           SET status = 'Terverifikasi', verified_by = COALESCE(verified_by, ?),
               verified_at = COALESCE(verified_at, ?), updated_at = ?
           WHERE finding_id = ? AND archived_at IS NULL AND status != 'Terverifikasi'`
        ).bind(user.id, now, now, existing.id));
      }
      statements.push(db.prepare(
        `INSERT INTO finding_activities (id, finding_id, actor_user_id, actor_role, activity_type, detail, status_after, created_at)
         VALUES (?, ?, ?, ?, 'FINDING_IMPORT_UPDATE', ?, ?, ?)`
      ).bind(crypto.randomUUID(), existing.id, user.id, user.role, `Follow-up diperbarui melalui import massal (${fileName}, baris ${rowNumbers})${anyDone ? "; status ditutup (Done)" : ""}`, anyDone ? "Closed" : null, now));
      statements.push(logStatement(
        "IMPORT_FINDING_UPDATED",
        `Import massal memperbarui follow-up temuan: ${last.reportNumber} — ${last.title} (file ${fileName}, baris ${rowNumbers})`,
        existing.id
      ));
      updated++;
      continue;
    }

    const findingId = crypto.randomUUID();
    const nomor = `IA-IMP-${now.slice(0, 10).replace(/-/g, "")}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    // Done pada salah satu baris kelompok menutup temuan (semua plan Terverifikasi);
    // selain itu temuan Open dengan plan Belum Jalan, menunggu verifikasi normal.
    const findingStatus = anyDone ? "Closed" : "Open";
    const periode = first.auditDate ? first.auditDate.slice(0, 7) : now.slice(0, 7);

    statements.push(db.prepare(
      `INSERT INTO findings
         (id, nomor, no_laporan, urutan, periode, nama_pt, judul, deskripsi, faktor_penyebab,
          indikasi_risiko, rekomendasi, action_plan, prioritas, risk_level, tipe_risiko, nilai_temuan,
          status, follow_up_status, management_response, department, pic_name, done_date, tanggal_audit,
          created_by, created_at, updated_at, verified_by, verified_at, closed_by, closed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      findingId,
      nomor,
      first.reportNumber,
      first.order,
      periode,
      first.entity,
      first.title,
      first.cause || first.title,
      first.cause || null,
      first.impact || null,
      first.recommendation || null,
      first.recommendation || null,
      priorityFromRisk(first.riskLevel),
      first.riskLevel,
      first.riskType,
      first.amount,
      findingStatus,
      last.followUpStatus,
      last.managementResponse || null,
      last.department || null,
      last.picName || user.nama,
      last.doneDate,
      first.auditDate,
      user.id,
      now,
      now,
      anyDone ? user.id : null,
      anyDone ? now : null,
      anyDone ? user.id : null,
      anyDone ? now : null
    ));
    const sigs = new Set<string>();
    const notifiedPics = new Set<string>();
    for (const r of group) {
      const sig = planSignature(r.recommendation || r.title, r.picId, r.dueDate);
      if (sigs.has(sig)) continue;
      sigs.add(sig);
      const planId = crypto.randomUUID();
      const planStatus = anyDone ? "Terverifikasi" : "Belum Jalan";
      statements.push(db.prepare(
        `INSERT INTO action_plans (id, finding_id, tindakan, jenis, pic_id, target_tanggal, status, verified_by, verified_at, created_at, updated_at)
         VALUES (?, ?, ?, 'Korektif', ?, ?, ?, ?, ?, ?, ?)`
      ).bind(planId, findingId, r.recommendation || r.title, r.picId, r.dueDate, planStatus, anyDone ? user.id : null, anyDone ? now : null, now, now));
      plansCreated++;
      if (!notifiedPics.has(r.picId)) {
        notifiedPics.add(r.picId);
        pendingNotifications.push({ picId: r.picId, findingId, planId, title: "Temuan baru ditugaskan", message: `${first.title} (${nomor})` });
      }
    }
    statements.push(db.prepare(
      `INSERT INTO finding_activities (id, finding_id, actor_user_id, actor_role, activity_type, detail, status_after, created_at)
       VALUES (?, ?, ?, ?, 'FINDING_CREATE', ?, ?, ?)`
    ).bind(crypto.randomUUID(), findingId, user.id, user.role, `Temuan dibuat melalui import massal (${fileName}, baris ${rowNumbers})`, findingStatus, now));
    statements.push(logStatement(
      "IMPORT_FINDING_CREATED",
      `Import massal membuat temuan baru: ${first.reportNumber} — ${first.title} (file ${fileName}, baris ${rowNumbers})`,
      findingId
    ));
    created++;
  }

  statements.push(logStatement(
    "IMPORT_FINDINGS",
    `Import massal temuan ${fileName}: ${created} dibuat, ${updated} diperbarui, ${plansCreated} action plan dibuat dari ${totalRows} baris data (sheet "${sheetName}", baris header ${headerRowNumber})`,
    null
  ));

  try {
    const results = await db.batch(statements);
    if (results.some((result) => !result.success)) {
      throw new Error("Sebagian statement batch import gagal");
    }
  } catch (error) {
    console.error("Import batch failed (rolled back):", error);
    try {
      await writeLog(
        db,
        user,
        "IMPORT_FINDINGS_FAILED",
        `Import massal gagal dan di-rollback: ${fileName} — ${error instanceof Error ? error.message : "error tidak diketahui"}`.slice(0, 1000)
      );
    } catch {
      // Log kegagalan bersifat best-effort; respons error tetap dikembalikan.
    }
    return c.json({ message: "Import gagal; tidak ada data yang disimpan (transaksi di-rollback). Periksa kembali file lalu coba lagi." }, 500);
  }

  for (const n of pendingNotifications) {
    if (placeholderPicId && n.picId === placeholderPicId) continue;
    await createNotification(db, {
      userId: n.picId, findingId: n.findingId, actionPlanId: n.planId,
      type: "ASSIGNMENT", title: n.title, message: n.message,
    });
  }

  return c.json({
    message: "Import massal selesai",
    created,
    updated,
    plans_created: plansCreated,
    total_rows: totalRows,
    header_row: headerRowNumber,
    sheet: sheetName,
    errors: [] as RowError[],
    warnings,
  });
});

export default app;
