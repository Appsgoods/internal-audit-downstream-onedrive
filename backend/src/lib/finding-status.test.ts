import test from "node:test";
import assert from "node:assert/strict";
import {
  canDeleteEvidence,
  canViewEvidence,
  deriveFindingStatus,
  getActionPlanNotificationKind,
  isFindingLockedForPlanMutation,
} from "./finding-status.ts";

test("deriveFindingStatus keeps finding in Menunggu Verifikasi when all plans are Terverifikasi", () => {
  const status = deriveFindingStatus(
    { total: 2, verified: 2, returned: 0, waiting: 0, in_progress: 0 },
    "Menunggu Verifikasi"
  );
  assert.equal(status, "Menunggu Verifikasi");
});

test("deriveFindingStatus preserves Closed if finding was already Closed", () => {
  const status = deriveFindingStatus(
    { total: 1, verified: 1, returned: 0, waiting: 0, in_progress: 0 },
    "Closed"
  );
  assert.equal(status, "Closed");
});

test("deriveFindingStatus prioritizes returned, waiting, then progress/partial verification", () => {
  assert.equal(
    deriveFindingStatus({ total: 2, verified: 1, returned: 1, waiting: 0, in_progress: 0 }, "In Progress"),
    "Perlu Perbaikan"
  );
  assert.equal(
    deriveFindingStatus({ total: 2, verified: 1, returned: 0, waiting: 1, in_progress: 0 }, "In Progress"),
    "Menunggu Verifikasi"
  );
  assert.equal(
    deriveFindingStatus({ total: 2, verified: 1, returned: 0, waiting: 0, in_progress: 0 }, "Open"),
    "In Progress"
  );
  assert.equal(
    deriveFindingStatus({ total: 1, verified: 0, returned: 0, waiting: 0, in_progress: 0 }, "Open"),
    "Open"
  );
});

test("getActionPlanNotificationKind does not send RETURNED when PIC clicks Mulai / Proses", () => {
  assert.equal(getActionPlanNotificationKind(true, "Jalan"), null);
  assert.equal(getActionPlanNotificationKind(true, "Selesai"), "SUBMISSION");
  assert.equal(getActionPlanNotificationKind(false, "Terverifikasi"), "VERIFIED");
  assert.equal(getActionPlanNotificationKind(false, "Perlu Perbaikan"), "RETURNED");
});

test("isFindingLockedForPlanMutation locks Closed findings", () => {
  assert.equal(isFindingLockedForPlanMutation("Closed"), true);
  assert.equal(isFindingLockedForPlanMutation("Menunggu Verifikasi"), false);
});

test("canDeleteEvidence: Super Admin bypasses all locks; Auditor stays protected on active Selesai/Terverifikasi plans", () => {
  assert.deepEqual(
    canDeleteEvidence("Admin", { isArchived: true, findingStatus: "Open", planStatus: "Terverifikasi" }),
    { ok: true }
  );
  assert.equal(
    canDeleteEvidence("Auditor", { isArchived: true, findingStatus: "Open", planStatus: "Terverifikasi" }).ok,
    false
  );
  assert.equal(
    canDeleteEvidence("Admin", { isArchived: false, findingStatus: "In Progress", planStatus: "Selesai" }).ok,
    true
  );
  assert.equal(
    canDeleteEvidence("Auditor", { isArchived: false, findingStatus: "In Progress", planStatus: "Selesai" }).ok,
    false
  );
  assert.deepEqual(
    canDeleteEvidence("Admin", { isArchived: false, findingStatus: "Closed", planStatus: "Terverifikasi" }),
    { ok: true }
  );
});

test("canViewEvidence lets every role open Selesai/Terverifikasi evidence on active findings", () => {
  assert.deepEqual(
    canViewEvidence("Auditor", { isArchived: false, findingStatus: "Menunggu Verifikasi", planStatus: "Selesai" }),
    { ok: true }
  );
  assert.deepEqual(
    canViewEvidence("PIC", { isArchived: false, findingStatus: "In Progress", planStatus: "Terverifikasi" }),
    { ok: true }
  );
  assert.deepEqual(
    canViewEvidence("Admin", { isArchived: true, findingStatus: "Open", planStatus: "Terverifikasi" }),
    { ok: true }
  );
  assert.equal(
    canViewEvidence("Auditor", { isArchived: true, findingStatus: "Open", planStatus: "Terverifikasi" }).ok,
    false
  );
  assert.equal(
    canViewEvidence("PIC", { isArchived: true, findingStatus: "Open", planStatus: "Belum Jalan" }).ok,
    false
  );
});
