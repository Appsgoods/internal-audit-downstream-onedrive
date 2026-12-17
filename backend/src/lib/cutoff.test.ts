import test from "node:test";
import assert from "node:assert/strict";
import { getCutoffWindow, getJakartaDateParts, periodsToBackfill, previousPeriod } from "./cutoff.ts";

test("cutoff window uses end-of-month 23:59:59.999 WIB", () => {
  const w = getCutoffWindow("2026-04");
  assert.equal(w.periodStart, "2026-04-01");
  assert.equal(w.periodEnd, "2026-04-30");
  assert.equal(w.cutoffEnd, "2026-04-30T16:59:59.999Z");
});

test("handles January to previous December", () => {
  assert.equal(previousPeriod(2026, 1), "2025-12");
});

test("handles leap-year February", () => {
  const w = getCutoffWindow("2028-02");
  assert.equal(w.periodEnd, "2028-02-29");
  assert.equal(w.cutoffEnd, "2028-02-29T16:59:59.999Z");
});

test("periodsToBackfill returns only the target period on a fresh install", () => {
  assert.deepEqual(periodsToBackfill([], "2026-05"), ["2026-05"]);
});

test("periodsToBackfill backfills every missed period chronologically", () => {
  assert.deepEqual(
    periodsToBackfill(
      [
        { period: "2026-01", generation_status: "Selesai" },
        { period: "2026-02", generation_status: "Berjalan" },
      ],
      "2026-05"
    ),
    ["2026-02", "2026-03", "2026-04", "2026-05"]
  );
});

test("periodsToBackfill is idempotent when every period is Selesai", () => {
  assert.deepEqual(
    periodsToBackfill(
      [
        { period: "2026-03", generation_status: "Selesai" },
        { period: "2026-04", generation_status: "Selesai" },
        { period: "2026-05", generation_status: "Selesai" },
      ],
      "2026-05"
    ),
    []
  );
});

test("periodsToBackfill ignores periods after the target and invalid rows", () => {
  assert.deepEqual(
    periodsToBackfill(
      [
        { period: "2026-06", generation_status: "Berjalan" },
        { period: "bukan-periode", generation_status: "Berjalan" },
        { period: "2026-04", generation_status: "Selesai" },
      ],
      "2026-05"
    ),
    ["2026-05"]
  );
});

test("Jakarta date parts map UTC cron time to WIB day", () => {
  // 2026-04-30 17:00:00 UTC == 2026-05-01 00:00:00 WIB
  const p = getJakartaDateParts(new Date("2026-04-30T17:00:00.000Z"));
  assert.deepEqual(p, { year: 2026, month: 5, day: "01" });
});
