// URL Worker produksi sebagai fallback bila env VITE_API_URL tidak terisi
// pada build (mis. Pages Git build tanpa environment variable dashboard).
// Mode dev tetap memakai proxy Vite (/api -> localhost:8787) dengan base kosong.
const PRODUCTION_API_URL = "https://internal-audit-downstream-onedrive-backend.yudatriutomo6.workers.dev";
const RAW_API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? "";
const API_BASE = (RAW_API_URL.trim() || (import.meta.env.DEV ? "" : PRODUCTION_API_URL)).replace(/\/+$/, "");
export const isApiConfigured = import.meta.env.DEV || API_BASE.length > 0;
const TOKEN_KEY = "ia_ds_token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

function buildApiUrl(path: string): string {
  if (!isApiConfigured) {
    throw new Error(
      "Konfigurasi VITE_API_URL belum diisi. Atur URL backend Workers pada environment Cloudflare Pages."
    );
  }
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${API_BASE}${normalizedPath}`;
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  const contentType = res.headers.get("content-type") || "";
  const isJson = contentType.toLowerCase().includes("application/json");

  let data: Record<string, unknown> | null = null;
  if (text) {
    if (!isJson) {
      if (!res.ok) {
        throw new Error(`Gagal memproses (${res.status}): respons server bukan JSON`);
      }
      throw new Error(
        "Respons server bukan JSON (kemungkinan mengarah ke domain frontend). Periksa konfigurasi VITE_API_URL."
      );
    }
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(
        res.ok
          ? "Respons JSON dari server tidak valid"
          : `Gagal memproses (${res.status}): respons server tidak valid`
      );
    }
  }

  if (!res.ok) {
    const message =
      (data && typeof data.message === "string" && data.message) ||
      `Gagal memproses (${res.status})`;
    throw new Error(message);
  }

  if (data === null) {
    throw new Error("Respons server kosong");
  }

  return data as T;
}

export async function api<T = unknown>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const url = buildApiUrl(path);
  const token = getToken();
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);

  // Timeout 30 detik agar koneksi yang menggantung tidak membuat layar memuat selamanya.
  // Hanya untuk helper JSON ini — unggah/unduh berkas besar tidak dibatasi di sini.
  const controller = new AbortController();
  let timedOut = false;
  const timer = window.setTimeout(() => { timedOut = true; controller.abort(); }, 30000);
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers, signal: init.signal ?? controller.signal });
  } catch (err) {
    if (timedOut) throw new Error("Permintaan ke server terlalu lama (timeout 30 detik). Periksa koneksi lalu coba lagi.");
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
  return parseJsonResponse<T>(res);
}

/** Mengunggah FormData terautentikasi dengan validasi respons JSON/HTML yang sama dengan `api()`. */
export async function apiUpload<T = unknown>(
  path: string,
  formData: FormData
): Promise<T> {
  const url = buildApiUrl(path);
  const token = getToken();
  if (!token) {
    throw new Error("Sesi login tidak ditemukan. Silakan login kembali.");
  }
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });
  return parseJsonResponse<T>(res);
}

/**
 * Upload FormData yang TIDAK melempar error pada respons non-2xx, agar pemanggil
 * dapat membaca body terstruktur (mis. daftar baris gagal import massal).
 */
export async function apiUploadWithBody<T = unknown>(
  path: string,
  formData: FormData
): Promise<{ ok: boolean; status: number; body: T | null }> {
  const url = buildApiUrl(path);
  const token = getToken();
  if (!token) {
    throw new Error("Sesi login tidak ditemukan. Silakan login kembali.");
  }
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });
  const text = await res.text();
  let body: T | null = null;
  if (text) {
    try {
      body = JSON.parse(text) as T;
    } catch {
      body = null;
    }
  }
  return { ok: res.ok, status: res.status, body };
}

/** Mengunduh file/ekspor terautentikasi sambil menolak halaman fallback HTML. */
export async function apiDownload(
  path: string,
  fallbackFileName: string,
  expectedContentTypes?: string[]
): Promise<void> {
  const url = buildApiUrl(path);
  const token = getToken();
  if (!token) {
    throw new Error("Sesi login tidak ditemukan. Silakan login kembali.");
  }
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("application/json")) {
      const payload = await res.json().catch(() => null) as { message?: unknown } | null;
      if (payload && typeof payload.message === "string" && payload.message) {
        throw new Error(payload.message);
      }
    }
    throw new Error(`Gagal mengunduh file (${res.status})`);
  }

  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  if (contentType.includes("text/html")) {
    throw new Error(
      "Respons server berupa halaman HTML (kemungkinan mengarah ke domain frontend). Periksa konfigurasi VITE_API_URL."
    );
  }
  if (expectedContentTypes?.length && !expectedContentTypes.some((prefix) => contentType.includes(prefix))) {
    throw new Error("Format respons unduhan dari server tidak sesuai");
  }

  const blob = await res.blob();
  const objectUrl = window.URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = fallbackFileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(objectUrl), 30000);
}

/** Mengambil respons JSON ter-autentikasi (untuk manifest/dll). */
export async function apiResponse(path: string): Promise<Response> {
  const url = buildApiUrl(path);
  const token = getToken();
  if (!token) {
    throw new Error("Sesi login tidak ditemukan. Silakan login kembali.");
  }
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("application/json")) {
      const payload = await res.json().catch(() => null) as { message?: unknown } | null;
      if (payload && typeof payload.message === "string" && payload.message) {
        throw new Error(payload.message);
      }
    }
    throw new Error(`Gagal mengambil data (${res.status})`);
  }
  return res;
}

/** Mengambil respons ter-autentikasi sebagai Blob (untuk diproses lokal, mis. dibungkus ZIP). */
export async function apiFetchBlob(path: string): Promise<Blob> {
  const url = buildApiUrl(path);
  const token = getToken();
  if (!token) {
    throw new Error("Sesi login tidak ditemukan. Silakan login kembali.");
  }
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("application/json")) {
      const payload = await res.json().catch(() => null) as { message?: unknown } | null;
      if (payload && typeof payload.message === "string" && payload.message) {
        throw new Error(payload.message);
      }
    }
    throw new Error(`Gagal mengambil data (${res.status})`);
  }
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  if (contentType.includes("text/html")) {
    throw new Error(
      "Respons server berupa halaman HTML (kemungkinan mengarah ke domain frontend). Periksa konfigurasi VITE_API_URL."
    );
  }
  return res.blob();
}

/** Mengunduh Blob yang sudah tersedia di browser sebagai file. */
export function saveBlob(blob: Blob, fileName: string): void {
  const objectUrl = window.URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(objectUrl), 30000);
}
