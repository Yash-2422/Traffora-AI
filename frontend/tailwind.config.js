/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        app: "#F5F7FA",
        ink: "#202938",
        muted: "#64748B",
        line: "#E2E8F0",
        brand: { DEFAULT: "#2563EB", soft: "#EFF6FF", dark: "#1D4ED8" },
        ok: { DEFAULT: "#16A34A", soft: "#F0FDF4" },
        warn: { DEFAULT: "#D97706", soft: "#FFFBEB" },
        bad: { DEFAULT: "#DC2626", soft: "#FEF2F2" },
        neutral: "#94A3B8",
        accent: { DEFAULT: "#2563EB", soft: "#3B82F6", deep: "#1D4ED8" },
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
      },
      boxShadow: { panel: "0 1px 2px 0 rgba(15, 23, 42, 0.05)" },
    },
  },
  plugins: [],
};