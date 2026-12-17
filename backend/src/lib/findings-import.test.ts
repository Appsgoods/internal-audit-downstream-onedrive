import test from "node:test";
import assert from "node:assert/strict";
import {
  buildColumnMap,
  dedupKey,
  findHeaderRow,
  isDoneFollowUp,
  mapRiskLevel,
  mapRiskType,
  parseAmount,
  parseImportDate,
  priorityFromRisk,
} from "./findings-import.ts";

test("header row is auto-detected at row 4, not assumed row 1", () => {
  const rows = [
    ["Database Temuan Internal Audit", null, null],
    ["Periode", "2026", null],
    [null, null, null],
    ["No. Laporan", "Urutan", "Nama PT", "No. dan Judul Temuan Audit", "Penyebab", "Tanggal"],
    ["LAP-001", 1, "CBU", "Judul satu", "Penyebab satu", "2026-08-31"],
  ];
  assert.equal(findHeaderRow(rows), 3);
});

test("column map covers the full spec mapping", () => {
  const header = [
    "No. Laporan", "Urutan", "Nama PT", "Judul", "Penyebab", "Dampak", "Resiko",
    "Nilai", "Rekomendasi", "Due Date", "IA Follow Up", "Departemen", "PIC",
    "Respond Update", "Tanggal Done", "Tanggal",
  ];
  const map = buildColumnMap([header]);
  assert.deepEqual(map, {
    report_number: 0,
    order: 1,
    entity: 2,
    title: 3,
    cause: 4,
    impact: 5,
    risk_level: 6,
    amount: 7,
    recommendation: 8,
    due_date: 9,
    follow_up_status: 10,
    department: 11,
    pic: 12,
    management_response: 13,
    done_date: 14,
    audit_date: 15,
  });
});

test("marker column is the title fallback when no other judul column exists", () => {
  const map = buildColumnMap([["No. Laporan", "No. dan Judul Temuan Audit", "Due Date", "Resiko"]]);
  assert.equal(map.title, 1);
  assert.equal(map.report_number, 0);
});

test("risk letters map to High/Medium/Low and priority", () => {
  assert.equal(mapRiskLevel("H"), "High");
  assert.equal(mapRiskLevel("m"), "Medium");
  assert.equal(mapRiskLevel("L"), "Low");
  assert.equal(mapRiskLevel("High"), "High");
  assert.equal(mapRiskLevel("Sedang"), "Medium");
  assert.equal(mapRiskLevel("x"), null);
  assert.equal(mapRiskLevel(""), null);
  assert.equal(priorityFromRisk("High"), "Tinggi");
  assert.equal(priorityFromRisk("Medium"), "Sedang");
  assert.equal(priorityFromRisk("Low"), "Rendah");
});

test("amounts parse Indonesian and plain formats", () => {
  assert.deepEqual(parseAmount("Rp 1.500.000"), { value: 1500000, invalid: false });
  assert.deepEqual(parseAmount("1,500,000.50"), { value: 1500000.5, invalid: false });
  assert.deepEqual(parseAmount(2500), { value: 2500, invalid: false });
  assert.deepEqual(parseAmount(""), { value: 0, invalid: false });
  assert.equal(parseAmount("-100").invalid, true);
  assert.equal(parseAmount("bukan angka").invalid, true);
});

test("dates parse ISO, DD/MM/YYYY, Indonesian month names, and empty", () => {
  assert.deepEqual(parseImportDate("2026-09-15"), { value: "2026-09-15", invalid: false });
  assert.deepEqual(parseImportDate("31/08/2026"), { value: "2026-08-31", invalid: false });
  assert.deepEqual(parseImportDate("31 Agu 2026"), { value: "2026-08-31", invalid: false });
  assert.deepEqual(parseImportDate(new Date(Date.UTC(2026, 7, 31))), { value: "2026-08-31", invalid: false });
  assert.deepEqual(parseImportDate(""), { value: null, invalid: false });
  assert.equal(parseImportDate("31/13/2026").invalid, true);
  assert.equal(parseImportDate("kemarin").invalid, true);
});

test("dedup key trims and lowercases report, order, and title", () => {
  assert.equal(
    dedupKey(" LAP-001 ", " 1 ", "Judul Satu"),
    dedupKey("lap-001", 1, "judul satu")
  );
  assert.notEqual(dedupKey("LAP-001", 1, "Judul Satu"), dedupKey("LAP-001", 2, "Judul Satu"));
});

test("real spreadsheet headers map Dampak Resiko and Resiko Temuan correctly", () => {
  const headers = [
    "No", "Team Leader", "Pembuat Issue", "Tanggal", "Bulan", "Tahun", "No.Laporan Audit",
    "Urutan", "Nama PT/Entity", "Quartal", "No. dan Judul Temuan Audit", "Penyebab",
    "Dampak Resiko", "Urutan 2", "Resiko Temuan (H/M/L)", "Nilai Temuan (Rp)",
    "Rekomendasi Audit dan Tindakan Perbaikan (Kesepakatan dengan Auditee saat Closing Audit)",
    "Due Date", "IA Follow Up (on Progress/Done)", "Departemen yang Bertanggung Jawab",
    "PIC Yang Bertanggung Jawab", "Respond Update dari Manajemen dan Estimasi Penyelesaian",
    "Today", "Melebihi Due Date(hari)", "Tanggal Done", "Tipe Risiko", "Kategori Risiko",
  ];
  const map = buildColumnMap([headers]);
  assert.equal(map.report_number, 6);
  assert.equal(map.order, 7);
  assert.equal(map.entity, 8);
  assert.equal(map.title, 10);
  assert.equal(map.cause, 11);
  assert.equal(map.impact, 12);
  assert.equal(map.risk_level, 14);
  assert.equal(map.amount, 15);
  assert.equal(map.recommendation, 16);
  assert.equal(map.due_date, 17);
  assert.equal(map.follow_up_status, 18);
  assert.equal(map.department, 19);
  assert.equal(map.pic, 20);
  assert.equal(map.management_response, 21);
  assert.equal(map.today, 22);
  assert.equal(map.done_date, 24);
  assert.equal(map.tipe_risiko, 25);
  assert.equal(map.audit_date, 3);
});

test("risk type maps real values and falls back safely", () => {
  assert.deepEqual(mapRiskType("Risiko Operasional"), { value: "Risiko Operasional", recognized: true });
  assert.deepEqual(mapRiskType("Risiko Keuangan"), { value: "Risiko Keuangan", recognized: true });
  assert.deepEqual(mapRiskType(""), { value: "Operasional", recognized: true });
  assert.deepEqual(mapRiskType("Risiko Aneh"), { value: "Operasional", recognized: false });
});

test("done follow-up detection", () => {
  assert.equal(isDoneFollowUp("Done"), true);
  assert.equal(isDoneFollowUp("Selesai"), true);
  assert.equal(isDoneFollowUp("Progress"), false);
  assert.equal(isDoneFollowUp(""), false);
});
