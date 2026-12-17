import { Hono } from "hono";
import type { Env } from "../middleware/auth";
import { writeLog } from "../lib/audit";

const app = new Hono<Env>();

const DASHBOARD_SECTION_KEYS = ["banner", "kpi", "worklist", "cutoff", "analysis"] as const;
const FINDINGS_COLUMN_KEYS = ["prioritas", "nilai", "diskusi"] as const;

type DisplaySettings = {
  dashboard_sections: Record<(typeof DASHBOARD_SECTION_KEYS)[number], boolean>;
  findings_columns: Record<(typeof FINDINGS_COLUMN_KEYS)[number], boolean>;
};

const DEFAULTS: DisplaySettings = {
  dashboard_sections: { banner: true, kpi: true, worklist: true, cutoff: true, analysis: true },
  findings_columns: { prioritas: true, nilai: true, diskusi: true },
};

function sanitizeGroup(input: unknown, keys: readonly string[]): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!input || typeof input !== "object") return out;
  for (const key of keys) {
    const value = (input as Record<string, unknown>)[key];
    if (typeof value === "boolean") out[key] = value;
  }
  return out;
}

async function getDisplaySettings(db: D1Database): Promise<DisplaySettings> {
  const row = await db.prepare("SELECT value FROM app_settings WHERE key = 'display'")
    .first<{ value: string }>();
  if (!row) return structuredClone(DEFAULTS);
  try {
    const parsed = JSON.parse(row.value) as Partial<DisplaySettings>;
    return {
      dashboard_sections: { ...DEFAULTS.dashboard_sections, ...sanitizeGroup(parsed.dashboard_sections, DASHBOARD_SECTION_KEYS) },
      findings_columns: { ...DEFAULTS.findings_columns, ...sanitizeGroup(parsed.findings_columns, FINDINGS_COLUMN_KEYS) },
    };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

// Semua pengguna login membaca pengaturan tampilan global yang ditetapkan Super Admin.
app.get("/display", async (c) => {
  return c.json({ data: await getDisplaySettings(c.env.DB) });
});

// Hanya Super Admin yang dapat mengubah tampilan global (Dashboard & kolom Temuan).
app.put("/display", async (c) => {
  const user = c.get("user");
  if (user.role !== "Admin") return c.json({ message: "Hanya Super Admin yang dapat mengubah tampilan aplikasi" }, 403);
  const body = await c.req.json<any>().catch(() => ({}));
  const sections = sanitizeGroup(body?.dashboard_sections, DASHBOARD_SECTION_KEYS);
  const columns = sanitizeGroup(body?.findings_columns, FINDINGS_COLUMN_KEYS);
  if (!Object.keys(sections).length && !Object.keys(columns).length) {
    return c.json({ message: "Tidak ada pengaturan valid untuk disimpan" }, 400);
  }
  const current = await getDisplaySettings(c.env.DB);
  const next: DisplaySettings = {
    dashboard_sections: { ...current.dashboard_sections, ...sections },
    findings_columns: { ...current.findings_columns, ...columns },
  };
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('display', ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  ).bind(JSON.stringify(next), user.id, now).run();
  const changed = [
    Object.keys(sections).length ? "seksi Dashboard" : "",
    Object.keys(columns).length ? "kolom Temuan" : "",
  ].filter(Boolean).join(" dan ");
  await writeLog(c.env.DB, user, "DISPLAY_SETTINGS_UPDATED", `Super Admin mengubah tampilan global (${changed}) untuk semua pengguna`);
  return c.json({ data: next, message: "Pengaturan tampilan berhasil disimpan untuk semua pengguna" });
});

export default app;
