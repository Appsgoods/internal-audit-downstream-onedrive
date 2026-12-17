# IA-DS OneDrive — Internal Audit Downstream (varian penyimpanan OneDrive)

Varian fitur-identik dengan `internal-audit-downstream`, tetapi **berkas bukti
disimpan di OneDrive** (Microsoft Graph API) alih-alih Cloudflare R2. Repo,
Worker, Pages, dan database ini **terpisah** dari aplikasi IA-DS yang sudah
berjalan di Cloudflare — jangan deploy varian ini ke project/DB yang sama.

Aplikasi web internal untuk mengelola tindak lanjut temuan audit: temuan dan
action plan multi-PIC, bukti pendukung (OneDrive), diskusi, verifikasi berjenjang
(PIC → Auditor → Super Admin), snapshot cut-off bulanan, import massal dari
Excel/CSV, saved views per pengguna, status online PIC, dan jejak audit.

## Stack

| Lapis | Teknologi |
|---|---|
| Frontend | React 18 + TypeScript + Vite + Tailwind CSS (tema terang, IBM Plex) |
| Backend | Cloudflare Worker (Hono) + D1 (SQLite) + OneDrive via Microsoft Graph (bukti; R2 hanya fallback lokal) |
| Deploy | Cloudflare Pages (frontend) + Worker (backend), cron cut-off harian |
| Auth | JWT HS256 (8 jam) + `session_version` untuk pencabutan sesi |

## Menjalankan lokal

Prasyarat: Node.js 22+, akun Cloudflare hanya untuk deploy (lokal tidak perlu).

### Backend (`backend/`)

```bash
npm ci
# buat backend/.dev.vars (gitignored) — nilai contoh untuk pengembangan lokal:
# JWT_SECRET=<minimal 32 karakter>
# BOOTSTRAP_ADMIN_EMAIL=admin@mock.local
# BOOTSTRAP_ADMIN_PASSWORD=AdminMock12345
# STORAGE_PROVIDER=r2   # untuk lokal tanpa kredensial Microsoft (R2 lokal)
npx wrangler d1 migrations apply internal-audit-downstream-onedrive --local
npm test            # unit test library
npm run typecheck
npm run dev         # http://localhost:8787 (GET /health)
```

Login pertama memakai akun bootstrap di atas (membuat Admin pertama).

### Frontend (`frontend/`)

```bash
npm ci
npm run dev         # http://localhost:5173 — /api ter-proxy ke localhost:8787
```

Untuk build produksi, `VITE_API_URL` wajib menunjuk URL Worker (tanpa
trailing slash), misalnya:

```bash
VITE_API_URL=https://internal-audit-downstream-onedrive-backend.<subdomain>.workers.dev npm run build
```

## Verifikasi sebelum rilis

```bash
cd backend && npm run typecheck && npm test && npx wrangler deploy --dry-run
cd frontend && npx tsc --noEmit --noUnusedLocals --noUnusedParameters && npm run build
python3 scripts/qa-mockup.py   # butuh Worker lokal berjalan; lihat header skrip
```

`scripts/qa-mockup.py` menjalankan ±50 pemeriksaan alur nyata terhadap D1
lokal bersih: login semua peran, CRUD temuan, workflow PIC→Auditor→tutup,
bukti, komentar, notifikasi, dashboard, display settings, saved views, diff
versi, revisi per plan, profil & presence, import CSV, dan backup JSON.

## Penyimpanan bukti di OneDrive (Microsoft Graph)

`STORAGE_PROVIDER=onedrive` (default di `wrangler.toml` `[vars]`) memakai
app-only token hasil client credentials dan menyimpan berkas di
`<ONEDRIVE_FOLDER>/evidence/<finding>/<plan>/<uuid>.<ext>` (folder default
`IA-DS/evidence`).

1. Azure Portal → *Microsoft Entra ID* → *App registrations* → **New registration**
   (single tenant). Catat **Application (client) ID** dan **Directory (tenant) ID**.
2. *Certificates & secrets* → **New client secret** → catat nilainya.
3. *API permissions* → tambah **Microsoft Graph → Application permissions →
   `Files.ReadWrite.All`** → **Grant admin consent**.
4. Tentukan drive tujuan (OneDrive pengguna atau Shared Library):
   `GET https://graph.microsoft.com/v1.0/users/<email>/drive` atau
   `/sites/<site>/drive` → salin `id` sebagai `ONEDRIVE_DRIVE_ID`.
5. Set secret Worker:
   ```bash
   cd backend
   npx wrangler secret put ONEDRIVE_TENANT_ID
   npx wrangler secret put ONEDRIVE_CLIENT_ID
   npx wrangler secret put ONEDRIVE_CLIENT_SECRET
   npx wrangler secret put ONEDRIVE_DRIVE_ID
   # opsional: ONEDRIVE_FOLDER (default IA-DS/evidence)
   ```

Tanpa kredensial lengkap, unggah bukti membalas error konfigurasi yang
menyebut kunci yang hilang; aplikasi lain tetap berjalan.

## Deploy produksi (manual) — resource BARU, terpisah dari IA-DS

Peringatan: `wrangler.toml` varian ini sengaja memakai nama Worker/D1 baru dan
`database_id` placeholder. Jangan pernah menyalin `database_id` milik aplikasi
IA-DS ke sini.

```bash
export CLOUDFLARE_API_TOKEN=...   # token scoped Worker/D1/Pages akun Anda
export CLOUDFLARE_ACCOUNT_ID=...
cd backend
npx wrangler d1 create internal-audit-downstream-onedrive   # salin database_id ke wrangler.toml
npx wrangler d1 migrations apply internal-audit-downstream-onedrive --remote
npm run deploy                                             # Worker varian OneDrive
cd ../frontend
VITE_API_URL=https://internal-audit-downstream-onedrive-backend.<subdomain>.workers.dev npm run build
../backend/node_modules/.bin/wrangler pages deploy dist --project-name=internal-audit-downstream-onedrive --branch=main
curl https://<worker>/health
```

Selain itu set `ALLOWED_ORIGINS` berisi origin Pages varian ini bila berbeda
dari bawaan. Binding R2 pada `wrangler.toml` hanya untuk uji lokal; bila bucket
lokal itu tidak dibuat, hapus blok `[[r2_buckets]]` sebelum deploy produksi.

**Rollback**: Worker — `npx wrangler rollback`; Pages — deploy ulang dist
sebelumnya; database — pulihkan dari ekspor D1 yang diambil sebelum rilis.

## Struktur

```
backend/src/routes/     auth, findings, findings-import, evidence, comments,
                        dashboard, admin, audit-logs, notifications,
                        settings (tampilan global), saved-views, master
backend/src/lib/        cutoff, finding-status, password(+reset), jwt, audit, appUrl,
                        storage (OneDrive/R2), backup
backend/migrations/     skema D1 berversi (0001–0013)
frontend/src/pages/     Dashboard, Daftar Temuan, Import, Detail (komponen),
                        Admin, Jejak Audit, Notifikasi, Login, Reset Password
frontend/src/components Layout (sidebar/header/menu profil), FindingDetail, dll.
scripts/qa-mockup.py    QA end-to-end lokal
.github/workflows/ci.yml  gate CI: typecheck+test+migrasi+dry-run+build
                          (job deploy IA-DS sengaja tidak disalin)
```

## Catatan operasional

- Repo ini adalah salinan varian dari IA-DS; riwayat penuh IA-DS ada di
  `Appsgoods/internal-audit-downstream`.
- Password reset hanya lewat tautan yang dibuat Super Admin (Admin Settings);
  tidak ada pengiriman email dan tidak ada endpoint lupa-password publik.
- Notifikasi bersifat in-app (lonceng + Pusat Notifikasi).
- Detail gate produksi ada di [`docs/PRODUCTION_READINESS.md`](docs/PRODUCTION_READINESS.md).
