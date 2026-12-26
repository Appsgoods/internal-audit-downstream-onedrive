#!/usr/bin/env node
// Guardrail deploy: pastikan artefak yang akan di-upload adalah hasil
// `vite build` (dist/index.html -> /assets/index-<hash>.js), bukan
// index.html sumber (/src/main.tsx) yang di production disajikan
// sebagai application/octet-stream dan gagal dimuat sebagai modul.
// Dijalankan otomatis oleh `npm run build` — build gagal bila artefak salah.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const frontendDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const distDir = join(frontendDir, "dist");
const indexPath = join(distDir, "index.html");

function fail(message) {
  console.error(`[verify-dist] GAGAL: ${message}`);
  console.error("[verify-dist] Deploy dibatalkan. Jalankan `npm run build` lalu deploy HANYA folder dist/:");
  console.error("[verify-dist]   npx wrangler pages deploy dist --project-name=ia-downstream --branch=main");
  process.exit(1);
}

if (!existsSync(indexPath)) {
  fail(`tidak ditemukan: ${indexPath} — build frontend dulu.`);
}

const html = readFileSync(indexPath, "utf8");

if (html.includes("/src/main.tsx")) {
  fail("dist/index.html masih menunjuk /src/main.tsx (artefak sumber/dev).");
}

const scriptMatch = html.match(/<script[^>]+src="([^"]+)"/);
if (!scriptMatch) {
  fail("dist/index.html tidak memuat <script src=...> hasil build.");
}
if (!/^\/assets\/index-[^/]+\.js$/.test(scriptMatch[1])) {
  fail(`script entry bukan /assets/index-<hash>.js, melainkan: ${scriptMatch[1]}`);
}
if (!existsSync(join(distDir, scriptMatch[1]))) {
  fail(`berkas entry hasil build tidak ada di dist: ${scriptMatch[1]}`);
}
if (!existsSync(join(distDir, "_headers"))) {
  fail("dist/_headers tidak ada — file frontend/public/_headers harus ikut ter-build ke dist.");
}

console.log(`[verify-dist] OK: entry produksi ${scriptMatch[1]}`);
