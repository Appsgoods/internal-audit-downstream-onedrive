// Lapisan penyimpanan berkas bukti. Varian ini menyimpan bukti di OneDrive
// melalui Microsoft Graph API (STORAGE_PROVIDER=onedrive), dengan R2 tetap
// tersedia sebagai fallback untuk pengembangan lokal / uji tanpa kredensial
// Microsoft. Aplikasi utama (internal-audit-downstream) tidak tersentuh.

export type StorageEnv = {
  STORAGE_PROVIDER?: string;
  EVIDENCE_BUCKET?: R2Bucket;
  ONEDRIVE_TENANT_ID?: string;
  ONEDRIVE_CLIENT_ID?: string;
  ONEDRIVE_CLIENT_SECRET?: string;
  ONEDRIVE_DRIVE_ID?: string;
  ONEDRIVE_FOLDER?: string;
};

export interface EvidenceStorage {
  put(key: string, body: ReadableStream | ArrayBuffer, contentType: string): Promise<void>;
  get(key: string): Promise<{ body: ReadableStream; contentType?: string } | null>;
  delete(key: string): Promise<void>;
}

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
  tenantId: string;
  clientId: string;
  clientSecret: string;
  driveId: string;
  folder: string;
};

let cachedToken: { token: string; expiresAt: number; cacheKey: string } | null = null;

async function graphToken(cfg: OneDriveConfig): Promise<string> {
  const cacheKey = `${cfg.tenantId}|${cfg.clientId}`;
  if (cachedToken && cachedToken.cacheKey === cacheKey && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.token;
  }
  const res = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(cfg.tenantId)}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        scope: "https://graph.microsoft.com/.default",
        grant_type: "client_credentials",
      }),
    }
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Autentikasi Microsoft Graph gagal (${res.status}): ${detail.slice(0, 200)}`);
  }
  const data = (await res.json()) as { access_token: string; expires_in?: number };
  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    cacheKey,
  };
  return data.access_token;
}

class OneDriveStorage implements EvidenceStorage {
  private cfg: OneDriveConfig;
  constructor(cfg: OneDriveConfig) { this.cfg = cfg; }

  private itemPath(key: string) {
    const folder = this.cfg.folder.replace(/^\/+|\/+$/g, "");
    const clean = key.replace(/^\/+/, "");
    return folder ? `${folder}/${clean}` : clean;
  }

  private encodedPath(key: string) {
    return this.itemPath(key)
      .split("/")
      .filter(Boolean)
      .map((segment) => encodeURIComponent(segment))
      .join("/");
  }

  private rootUrl(key: string) {
    return `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(this.cfg.driveId)}/root:/${this.encodedPath(key)}`;
  }

  async put(key: string, body: ReadableStream | ArrayBuffer, contentType: string) {
    const token = await graphToken(this.cfg);
    const res = await fetch(`${this.rootUrl(key)}:/content`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": contentType },
      body,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`Unggah OneDrive gagal (${res.status}): ${detail.slice(0, 200)}`);
    }
  }

  async get(key: string) {
    const token = await graphToken(this.cfg);
    const res = await fetch(`${this.rootUrl(key)}:/content`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 404) return null;
    if (!res.ok || !res.body) {
      throw new Error(`Unduh OneDrive gagal (${res.status})`);
    }
    return { body: res.body, contentType: res.headers.get("content-type") ?? undefined };
  }

  async delete(key: string) {
    const token = await graphToken(this.cfg);
    const meta = await fetch(this.rootUrl(key), { headers: { Authorization: `Bearer ${token}` } });
    if (meta.status === 404) return;
    if (!meta.ok) throw new Error(`OneDrive tidak dapat membaca item (${meta.status})`);
    const item = (await meta.json()) as { id: string };
    const del = await fetch(
      `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(this.cfg.driveId)}/items/${encodeURIComponent(item.id)}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${token}` } }
    );
    if (!del.ok && del.status !== 404) throw new Error(`Hapus OneDrive gagal (${del.status})`);
  }
}

/**
 * Penyimpanan bukti sesuai konfigurasi. `onedrive` memerlukan
 * ONEDRIVE_TENANT_ID, ONEDRIVE_CLIENT_ID, ONEDRIVE_CLIENT_SECRET, dan
 * ONEDRIVE_DRIVE_ID (folder default "IA-DS/evidence" bila tidak diisi).
 */
export function getEvidenceStorage(env: StorageEnv): EvidenceStorage {
  const provider = (env.STORAGE_PROVIDER || "r2").trim().toLowerCase();
  if (provider === "onedrive") {
    const missing = (["ONEDRIVE_TENANT_ID", "ONEDRIVE_CLIENT_ID", "ONEDRIVE_CLIENT_SECRET", "ONEDRIVE_DRIVE_ID"] as const)
      .filter((key) => !env[key]?.trim());
    if (missing.length) {
      throw new Error(`Konfigurasi OneDrive belum lengkap: ${missing.join(", ")}`);
    }
    return new OneDriveStorage({
      tenantId: env.ONEDRIVE_TENANT_ID!.trim(),
      clientId: env.ONEDRIVE_CLIENT_ID!.trim(),
      clientSecret: env.ONEDRIVE_CLIENT_SECRET!.trim(),
      driveId: env.ONEDRIVE_DRIVE_ID!.trim(),
      folder: (env.ONEDRIVE_FOLDER || "IA-DS/evidence").trim(),
    });
  }
  if (!env.EVIDENCE_BUCKET) {
    throw new Error("Penyimpanan bukti belum dikonfigurasi (EVIDENCE_BUCKET atau OneDrive)");
  }
  return new R2Storage(env.EVIDENCE_BUCKET);
}
