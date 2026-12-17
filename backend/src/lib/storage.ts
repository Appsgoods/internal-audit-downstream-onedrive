// Lapisan penyimpanan berkas bukti varian OneDrive.
//
// Produksi: OneDrive dengan DELEGATED permission (OAuth authorization code,
// scope offline_access openid profile Files.ReadWrite User.Read). Token
// disimpan di tabel D1 `onedrive_auth` di backend dan TIDAK PERNAH dikirim ke
// frontend; refresh_token diperbarui bila Microsoft mengembalikan yang baru.
// R2 tetap tersedia sebagai fallback lokal/uji. Aplikasi IA-DS utama terpisah.

export type StorageEnv = {
  DB?: D1Database;
  STORAGE_PROVIDER?: string;
  EVIDENCE_BUCKET?: R2Bucket;
  ONEDRIVE_TENANT_ID?: string;
  ONEDRIVE_CLIENT_ID?: string;
  ONEDRIVE_CLIENT_SECRET?: string;
  ONEDRIVE_FOLDER?: string;
  ONEDRIVE_REDIRECT_URI?: string;
};

export interface EvidenceStorage {
  put(key: string, body: ReadableStream | ArrayBuffer, contentType: string): Promise<void>;
  get(key: string): Promise<{ body: ReadableStream; contentType?: string } | null>;
  delete(key: string): Promise<void>;
}

export const ONEDRIVE_SCOPES =
  "offline_access openid profile https://graph.microsoft.com/Files.ReadWrite https://graph.microsoft.com/User.Read";

export const ONEDRIVE_REVOKED_MESSAGE =
  "Koneksi OneDrive kedaluwarsa atau dicabut. Super Admin harus menghubungkan ulang di Pengaturan Admin → OneDrive.";

class R2Storage implements EvidenceStorage {
  private bucket: R2Bucket;
  constructor(bucket: R2Bucket) { this.bucket = bucket; }
  async put(key: string, body: ReadableStream | ArrayBuffer, contentType: string) {
    await this.bucket.put(key, body as any, { httpMetadata: { contentType } });
  }
  async get(key: string) {
    const object = await this.bucket.get(key);
    if (!object) return null;
    return { body: object.body, contentType: object.httpMetadata?.contentType };
  }
  async delete(key: string) {
    await this.bucket.delete(key);
  }
}

type OneDriveConfig = {
  db: D1Database;
  tenantId: string;
  clientId: string;
  clientSecret?: string;
  folder: string;
};

type AuthRow = {
  access_token: string | null;
  refresh_token: string | null;
  expires_at: string | null;
  last_error: string | null;
  account_name: string | null;
};

async function readAuthRow(db: D1Database): Promise<AuthRow | null> {
  return db.prepare("SELECT access_token, refresh_token, expires_at, last_error, account_name FROM onedrive_auth WHERE id = 'primary'")
    .first<AuthRow>();
}

async function saveAuthError(db: D1Database, message: string) {
  await db.prepare(
    "UPDATE onedrive_auth SET access_token = NULL, refresh_token = NULL, last_error = ?, updated_at = ? WHERE id = 'primary'"
  ).bind(message, new Date().toISOString()).run();
}

/**
 * Access token yang valid untuk delegated flow, me-refresh bila kedaluwarsa.
 * Bila refresh gagal (dicabut/kedaluwarsa), token dihapus dari D1 dan error
 * jelas dilempar agar UI menampilkan pesan, bukan gagal diam-diam.
 */
export async function getOneDriveAccessToken(cfg: OneDriveConfig, force = false): Promise<string> {
  const row = await readAuthRow(cfg.db);
  if (!row?.refresh_token) {
    throw new Error(row?.last_error ? `${ONEDRIVE_REVOKED_MESSAGE} (${row.last_error})` : ONEDRIVE_REVOKED_MESSAGE);
  }
  if (!force && row.access_token && row.expires_at && Date.parse(row.expires_at) > Date.now() + 60_000) {
    return row.access_token;
  }
  const body = new URLSearchParams({
    client_id: cfg.clientId,
    grant_type: "refresh_token",
    refresh_token: row.refresh_token,
    scope: ONEDRIVE_SCOPES,
  });
  if (cfg.clientSecret) body.set("client_secret", cfg.clientSecret);
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(cfg.tenantId)}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string;
  };
  if (!res.ok || !data.access_token) {
    const reason = `${data.error || res.status}${data.error_description ? `: ${data.error_description.split("\n")[0].slice(0, 160)}` : ""}`;
    await saveAuthError(cfg.db, reason);
    throw new Error(`${ONEDRIVE_REVOKED_MESSAGE} (${reason})`);
  }
  const expiresAt = new Date(Date.now() + (data.expires_in ?? 3600) * 1000).toISOString();
  // Microsoft dapat mengembalikan refresh_token baru (rotasi) — simpan bila ada.
  await cfg.db.prepare(
    `UPDATE onedrive_auth SET access_token = ?, refresh_token = COALESCE(?, refresh_token),
       expires_at = ?, last_error = NULL, updated_at = ? WHERE id = 'primary'`
  ).bind(data.access_token, data.refresh_token ?? null, expiresAt, new Date().toISOString()).run();
  return data.access_token;
}

async function uploadInChunks(uploadUrl: string, bytes: Uint8Array, contentType: string) {
  const CHUNK = 10 * 1024 * 1024; // kelipatan 320 KiB yang diwajibkan Graph
  let offset = 0;
  let last: Response | null = null;
  while (offset < bytes.length) {
    const end = Math.min(offset + CHUNK, bytes.length);
    const slice = bytes.subarray(offset, end);
    last = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Range": `bytes ${offset}-${end - 1}/${bytes.length}`,
        "Content-Type": contentType,
      },
      body: slice,
    });
    if (!last.ok && last.status !== 202) {
      const detail = await last.text().catch(() => "");
      throw new Error(`Unggah OneDrive gagal (${last.status}): ${detail.slice(0, 200)}`);
    }
    offset = end;
  }
  if (!last) throw new Error("Tidak ada data untuk diunggah");
}

class OneDriveStorage implements EvidenceStorage {
  private cfg: OneDriveConfig;
  constructor(cfg: OneDriveConfig) { this.cfg = cfg; }

  private itemPath(key: string) {
    const folder = this.cfg.folder.replace(/^\/+|\/+$/g, "");
    // Nama unik berkas (uuid.ext) agar tidak bentrok; nama asli tersimpan di DB.
    const fileName = key.split("/").filter(Boolean).pop() || key;
    return folder ? `${folder}/${fileName}` : fileName;
  }

  private encodedPath(key: string) {
    return this.itemPath(key).split("/").filter(Boolean).map((s) => encodeURIComponent(s)).join("/");
  }

  private rootUrl(key: string) {
    return `https://graph.microsoft.com/v1.0/me/drive/root:/${this.encodedPath(key)}`;
  }

  async put(key: string, body: ReadableStream | ArrayBuffer, contentType: string) {
    const token = await getOneDriveAccessToken(this.cfg);
    const bytes = body instanceof ArrayBuffer ? new Uint8Array(body) : new Uint8Array(await new Response(body).arrayBuffer());
    if (bytes.length <= 4 * 1024 * 1024) {
      const res = await fetch(`${this.rootUrl(key)}:/content`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": contentType },
        body: bytes,
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        throw new Error(`Unggah OneDrive gagal (${res.status}): ${detail.slice(0, 200)}`);
      }
      return;
    }
    const session = await fetch(`${this.rootUrl(key)}:/createUploadSession`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ item: { "@microsoft.graph.conflictBehavior": "replace" } }),
    });
    if (!session.ok) {
      const detail = await session.text().catch(() => "");
      throw new Error(`Sesi unggah OneDrive gagal (${session.status}): ${detail.slice(0, 200)}`);
    }
    const { uploadUrl } = (await session.json()) as { uploadUrl: string };
    await uploadInChunks(uploadUrl, bytes, contentType);
  }

  async get(key: string) {
    const token = await getOneDriveAccessToken(this.cfg);
    let res = await fetch(`${this.rootUrl(key)}:/content`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 401) {
      const fresh = await getOneDriveAccessToken(this.cfg, true);
      res = await fetch(`${this.rootUrl(key)}:/content`, { headers: { Authorization: `Bearer ${fresh}` } });
    }
    if (res.status === 404) return null;
    if (!res.ok || !res.body) throw new Error(`Unduh OneDrive gagal (${res.status})`);
    return { body: res.body, contentType: res.headers.get("content-type") ?? undefined };
  }

  async delete(key: string) {
    const token = await getOneDriveAccessToken(this.cfg);
    const meta = await fetch(this.rootUrl(key), { headers: { Authorization: `Bearer ${token}` } });
    if (meta.status === 404) return;
    if (!meta.ok) throw new Error(`OneDrive tidak dapat membaca item (${meta.status})`);
    const item = (await meta.json()) as { id: string };
    const del = await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(item.id)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!del.ok && del.status !== 404) throw new Error(`Hapus OneDrive gagal (${del.status})`);
  }
}

/**
 * Penyimpanan bukti sesuai konfigurasi. `onedrive` memakai delegated token
 * yang dihubungkan Super Admin; R2 adalah fallback lokal/uji.
 */
export function getEvidenceStorage(env: StorageEnv): EvidenceStorage {
  const provider = (env.STORAGE_PROVIDER || "r2").trim().toLowerCase();
  if (provider === "onedrive") {
    if (!env.DB) throw new Error("DB tidak tersedia untuk token OneDrive");
    const missing = (["ONEDRIVE_TENANT_ID", "ONEDRIVE_CLIENT_ID"] as const).filter((k) => !env[k]?.trim());
    if (missing.length) throw new Error(`Konfigurasi OneDrive belum lengkap: ${missing.join(", ")}`);
    return new OneDriveStorage({
      db: env.DB,
      tenantId: env.ONEDRIVE_TENANT_ID!.trim(),
      clientId: env.ONEDRIVE_CLIENT_ID!.trim(),
      clientSecret: env.ONEDRIVE_CLIENT_SECRET?.trim() || undefined,
      folder: (env.ONEDRIVE_FOLDER || "IA-DS/evidence").trim(),
    });
  }
  if (!env.EVIDENCE_BUCKET) throw new Error("Penyimpanan bukti belum dikonfigurasi (EVIDENCE_BUCKET atau OneDrive)");
  return new R2Storage(env.EVIDENCE_BUCKET);
}
