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
VITE_API_URL=https://internal-audit-downstream-onedrive-backend.yudatriutomo6.workers.dev npm run build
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

## Penyimpanan bukti di OneDrive (Microsoft Graph, delegated)

`STORAGE_PROVIDER=onedrive` (default di `wrangler.toml` `[vars]`) menyimpan bukti
di OneDrive akun yang dihubungkan Super Admin lewat panel **Admin → Koneksi
OneDrive**. Izin bersifat *delegated* (bukan application permission), token
disimpan di tabel D1 `onedrive_auth` dan tidak pernah dikirim ke frontend.

1. Azure Portal → *Microsoft Entra ID* → *App registrations* → aplikasi Anda.
2. **Authentication → Add a platform → Web** dan daftarkan Redirect URI persis:
   `https://internal-audit-downstream-onedrive-backend.yudatriutomo6.workers.dev/api/onedrive/callback`
   (URL ini juga ditampilkan di panel Admin; `ONEDRIVE_REDIRECT_URI` dapat menimpanya).
3. **API permissions → Add a permission → Microsoft Graph → Delegated permissions**:
   `Files.ReadWrite`, `User.Read`, `offline_access`, `openid`, `profile`, lalu
   *Grant admin consent* bila diminta.
4. Secret Worker: `ONEDRIVE_TENANT_ID`, `ONEDRIVE_CLIENT_ID`,
   `ONEDRIVE_CLIENT_SECRET` (client secret app registration), opsional
   `ONEDRIVE_FOLDER` (default `IA-DS/evidence`). **Tidak ada `ONEDRIVE_DRIVE_ID`**.
5. Login sebagai Super Admin → **Admin → Koneksi OneDrive → Hubungkan OneDrive**
   → login Microsoft sebagai akun tujuan → kembali ke Admin dengan status
   "Terhubung · akun".

Perilaku penyimpanan: berkas ≤ 4 MB diunggah `PUT /me/drive/root:/IA-DS/evidence/{nama-file}:/content`;
berkas lebih besar memakai `createUploadSession` (chunk 10 MB). Bila refresh
token kedaluwarsa/dicabut, token dihapus dari D1 dan aplikasi menampilkan pesan
jelas agar Super Admin menghubungkan ulang. `refresh_token` baru hasil rotasi
Microsoft disimpan kembali ke D1.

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
VITE_API_URL=https://internal-audit-downstream-onedrive-backend.yudatriutomo6.workers.dev npm run build
npx wrangler pages deploy dist --project-name=ia-downstream --branch=main
curl https://<worker>/health
```

Frontend produksi adalah **Cloudflare Pages project `ia-downstream`**
(`https://ia-downstream.pages.dev`, sesuai `ALLOWED_ORIGINS` backend) — bukan
Worker, dan nama project-nya bukan `internal-audit-downstream-onedrive`
(itulah nama backend/D1). **Hanya folder `frontend/dist` hasil `vite build`
yang boleh di-deploy.** Jangan pernah deploy folder `frontend/` sumber:
`frontend/index.html` sumber menunjuk `/src/main.tsx` (entry dev server),
yang di Pages disajikan sebagai `application/octet-stream` sehingga modul
gagal dimuat ("Failed to load module script: ... MIME type of
'application/octet-stream'"). `npm run build` kini menjalankan
`scripts/verify-dist.mjs` dan gagal bila `dist/index.html` tidak menunjuk
`/assets/index-<hash>.js`; `npm run deploy:pages` menjalankan build +
verifikasi itu lalu `wrangler pages deploy dist`. frontend/wrangler.toml
Menetapkan `pages_build_output_dir = "./dist"` untuk project yang sama.
Bila deploy lewat integrasi Git di dashboard Pages, set build command
`npm run build` dengan root `frontend/` dan build output directory `dist`
(bukan `frontend/`).

Verifikasi tanpa token (GET saja) sebelum/sesudah deploy:

```bash
grep -o 'src="[^"]*"' frontend/dist/index.html   # wajib: /assets/index-<hash>.js
curl -s https://ia-downstream.pages.dev/ | grep -o 'src="[^"]*"'   # harus sama, bukan /src/main.tsx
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
