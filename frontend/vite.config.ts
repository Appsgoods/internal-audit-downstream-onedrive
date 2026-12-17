import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Proxy /api ke backend saat `npm run dev` agar tidak kena CORS lokal
export default defineConfig({
  plugins: [react()],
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
