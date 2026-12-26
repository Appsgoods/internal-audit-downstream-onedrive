import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Proxy /api ke backend saat `npm run dev` agar tidak kena CORS lokal
export default defineConfig({
  plugins: [react()],
  // Kontrak deploy produksi: HANYA hasil `vite build` di dist/ yang boleh
  // di-upload ke Cloudflare Pages. dist/index.html hasil build menunjuk
  // /assets/index-<hash>.js — bukan /src/main.tsx (entry khusus dev server).
  // Meng-upload folder frontend/ sumber akan menyajikan /src/main.tsx
  // sebagai application/octet-stream dan modul gagal dimuat.
  build: {
    outDir: "dist",
    assetsDir: "assets",
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:8787",
        changeOrigin: true,
      },
    },
  },
});
