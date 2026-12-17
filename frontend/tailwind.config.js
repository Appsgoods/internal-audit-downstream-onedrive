/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Token permukaan aplikasi (tema terang profesional) — satu sumber warna,
        // hindari hex arbitrer baru. `deep` tetap navy gelap untuk overlay foto login.
        app: "#F2F6FA",
        surface: "#FFFFFF",
        raised: "#F8FAFC",
        deep: "#0B1B2E",
        ink: "#052e2b",
      },
      fontFamily: {
        sans: ["IBM Plex Sans", "ui-sans-serif", "system-ui", "-apple-system", "sans-serif"],
        mono: ["IBM Plex Mono", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      // Skala tipografi kompak untuk aplikasi data: 13px = UI utama, 11px = meta/badge.
      fontSize: {
        "2xs": ["0.6875rem", { lineHeight: "1rem" }],
        xs: ["0.75rem", { lineHeight: "1rem" }],
        sm: ["0.8125rem", { lineHeight: "1.125rem" }],
        base: ["0.875rem", { lineHeight: "1.25rem" }],
        lg: ["1rem", { lineHeight: "1.375rem" }],
        xl: ["1.125rem", { lineHeight: "1.5rem" }],
        "2xl": ["1.375rem", { lineHeight: "1.75rem" }],
        "3xl": ["1.625rem", { lineHeight: "2rem" }],
        "4xl": ["2rem", { lineHeight: "2.375rem" }],
        "5xl": ["2.25rem", { lineHeight: "2.625rem" }],
      },
      fontWeight: {
        // Label tebal dibuat 600 agar hierarki lebih tenang (profesional, tidak "berteriak").
        bold: "600",
        extrabold: "700",
        black: "800",
      },
      boxShadow: {
        panel: "0 1px 2px rgba(15, 23, 42, 0.06), 0 1px 3px rgba(15, 23, 42, 0.05)",
        pop: "0 20px 45px rgba(15, 23, 42, 0.18)",
        unread: "inset 2px 0 0 #0d9488",
        // Aksen menyala untuk CTA/nav aktif (glow teal lembut, bukan neon)
        glow: "0 8px 24px rgba(13, 148, 136, 0.38)",
        card: "0 2px 6px rgba(15, 23, 42, 0.06), 0 16px 32px -12px rgba(13, 148, 136, 0.14)",
      },
    },
  },
  plugins: [],
};
