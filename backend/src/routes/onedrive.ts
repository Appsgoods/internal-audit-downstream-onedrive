import { Hono } from "hono";
import type { Env } from "../middleware/auth";
import { writeLog } from "../lib/audit";
import { resolveAppBaseUrl } from "../lib/appUrl";
import { ONEDRIVE_SCOPES } from "../lib/storage";

const app = new Hono<Env>();
const STATE_TTL_MS = 15 * 60 * 1000;

function redirectUri(c: any): string {
  const configured = c.env.ONEDRIVE_REDIRECT_URI?.trim();
  if (configured) return configured;
  return `${new URL(c.req.url).origin}/api/onedrive/callback`;
}

function tokenEndpoint(tenantId: string) {
  return `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
}

// Mulai alur OAuth: Super Admin mendapat URL otorisasi Microsoft + state acak
// sekali pakai yang disimpan di D1 untuk memvalidasi callback.
app.get("/connect", async (c) => {
  const user = c.get("user");
  if (user.role !== "Admin") return c.json({ message: "Hanya Super Admin yang dapat menghubungkan OneDrive" }, 403);
  const tenantId = c.env.ONEDRIVE_TENANT_ID?.trim();
  const clientId = c.env.ONEDRIVE_CLIENT_ID?.trim();
  if (!tenantId || !clientId) return c.json({ message: "Konfigurasi ONEDRIVE_TENANT_ID/ONEDRIVE_CLIENT_ID belum diisi" }, 503);

  const state = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
  const nowIso = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM onedrive_oauth_states WHERE created_at < ?")
      .bind(new Date(Date.now() - STATE_TTL_MS).toISOString()),
    c.env.DB.prepare("INSERT INTO onedrive_oauth_states (state, created_at) VALUES (?, ?)").bind(state, nowIso),
  ]);
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: redirectUri(c),
    response_mode: "query",
    scope: ONEDRIVE_SCOPES,
    state,
    prompt: "select_account",
  });
  return c.json({
    url: `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/authorize?${params.toString()}`,
    redirect_uri: redirectUri(c),
  });
});

// Callback dari Microsoft (tanpa header Authorization) — keamanan bertumpu
// pada state acak sekali pakai yang hanya dibuat Super Admin lewat /connect.
app.get("/callback", async (c) => {
  const base = resolveAppBaseUrl(c.env, c.req.header("Origin"), new URL(c.req.url).origin);
  const fail = (reason: string) =>
    c.redirect(`${base}/admin?onedrive=error&reason=${encodeURIComponent(reason.slice(0, 300))}`);

  const err = c.req.query("error");
  if (err) {
    const desc = c.req.query("error_description") || err;
    return fail(desc);
  }
  const code = c.req.query("code") || "";
  const state = c.req.query("state") || "";
  if (!code || !state) return c.json({ message: "Parameter code dan state wajib ada pada callback OAuth" }, 400);

  const row = await c.env.DB.prepare(
    "SELECT state, created_at FROM onedrive_oauth_states WHERE state = ?"
  ).bind(state).first<{ state: string; created_at: string }>();
  // Sekali pakai: state dihapus apa pun hasil validasinya.
  await c.env.DB.prepare("DELETE FROM onedrive_oauth_states WHERE state = ?").bind(state).run();
  if (!row) return fail("State tidak dikenal atau sudah dipakai");
  if (Date.parse(row.created_at) < Date.now() - STATE_TTL_MS) return fail("State kedaluwarsa, ulangi proses hubungkan");

  const tenantId = c.env.ONEDRIVE_TENANT_ID?.trim();
  const clientId = c.env.ONEDRIVE_CLIENT_ID?.trim();
  const clientSecret = c.env.ONEDRIVE_CLIENT_SECRET?.trim();
  if (!tenantId || !clientId) return fail("Konfigurasi OneDrive di server belum lengkap");

  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri(c),
    scope: ONEDRIVE_SCOPES,
  });
  if (clientSecret) body.set("client_secret", clientSecret);
  const res = await fetch(tokenEndpoint(tenantId), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string; refresh_token?: string; expires_in?: number; scope?: string;
    error?: string; error_description?: string;
  };
  if (!res.ok || !data.access_token || !data.refresh_token) {
    return fail(`Pertukaran kode gagal: ${data.error || res.status}${data.error_description ? `: ${data.error_description.split("\n")[0]}` : ""}`);
  }

  const account = await fetch("https://graph.microsoft.com/v1.0/me?$select=displayName,userPrincipalName,mail", {
    headers: { Authorization: `Bearer ${data.access_token}` },
  }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as
    { displayName?: string; userPrincipalName?: string; mail?: string } | null;
  const accountName = account?.userPrincipalName || account?.mail || account?.displayName || null;
  const expiresAt = new Date(Date.now() + (data.expires_in ?? 3600) * 1000).toISOString();
  const nowIso = new Date().toISOString();

  await c.env.DB.prepare(
    `INSERT INTO onedrive_auth (id, account_name, scope, access_token, refresh_token, expires_at, last_error, updated_at)
     VALUES ('primary', ?, ?, ?, ?, ?, NULL, ?)
     ON CONFLICT(id) DO UPDATE SET account_name = excluded.account_name, scope = excluded.scope,
       access_token = excluded.access_token, refresh_token = excluded.refresh_token,
       expires_at = excluded.expires_at, last_error = NULL, updated_at = excluded.updated_at`
  ).bind(accountName, data.scope ?? ONEDRIVE_SCOPES, data.access_token, data.refresh_token, expiresAt, nowIso).run();

  await writeLog(
    c.env.DB,
    { id: "system", nama: "OAuth OneDrive", role: "Admin" },
    "ONEDRIVE_CONNECTED",
    `Akun OneDrive terhubung: ${accountName || "akun Microsoft"}`
  ).catch(() => undefined);
  return c.redirect(`${base}/admin?onedrive=connected&account=${encodeURIComponent(accountName || "")}`);
});

// Status koneksi untuk UI Admin. Token tidak pernah dikirim ke frontend.
app.get("/status", async (c) => {
  const user = c.get("user");
  if (user.role !== "Admin") return c.json({ message: "Akses ditolak" }, 403);
  const row = await c.env.DB.prepare(
    "SELECT account_name, scope, expires_at, refresh_token, last_error FROM onedrive_auth WHERE id = 'primary'"
  ).first<{ account_name: string | null; scope: string | null; expires_at: string | null; refresh_token: string | null; last_error: string | null }>();
  return c.json({
    connected: Boolean(row?.refresh_token),
    account_name: row?.account_name ?? null,
    scope: row?.scope ?? null,
    expires_at: row?.expires_at ?? null,
    last_error: row?.last_error ?? null,
    folder: c.env.ONEDRIVE_FOLDER || "IA-DS/evidence",
    redirect_uri: redirectUri(c),
  });
});

// Putuskan koneksi (token dihapus dari D1).
app.post("/disconnect", async (c) => {
  const user = c.get("user");
  if (user.role !== "Admin") return c.json({ message: "Akses ditolak" }, 403);
  await c.env.DB.prepare("DELETE FROM onedrive_auth WHERE id = 'primary'").run();
  return c.json({ message: "Koneksi OneDrive diputuskan" });
});

export default app;
