// URL dasar frontend (SPA di Cloudflare Pages) untuk tautan yang dibuat
// backend, saat ini hanya tautan reset password dari Super Admin.

export type AppUrlEnv = {
  APP_BASE_URL?: string;
};

/** Origin frontend produksi bawaan bila APP_BASE_URL tidak dikonfigurasi. */
export const DEFAULT_APP_BASE_URL = "https://internal-audit-downstream.pages.dev";

/**
 * Urutan: APP_BASE_URL (konfigurasi) → header Origin pemanggil → origin
 * request → default Pages produksi. Origin Worker (workers.dev) tidak
 * dipakai bila ada Origin browser, karena SPA tinggal di origin frontend.
 */
export function resolveAppBaseUrl(
  env?: AppUrlEnv | null,
  originHeader?: string | null,
  requestOrigin?: string | null
): string {
  const configured = env?.APP_BASE_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  const origin = originHeader?.trim().replace(/\/+$/, "");
  if (origin && /^https?:\/\//.test(origin)) return origin;
  const fallback = requestOrigin?.trim().replace(/\/+$/, "");
  if (fallback && /^https?:\/\//.test(fallback)) return fallback;
  return DEFAULT_APP_BASE_URL;
}
