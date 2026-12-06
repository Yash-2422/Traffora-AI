/** @type {import('tailwindcss').Config} */

// Every colour is a CSS variable (src/styles/tokens.css + palette.css), so both themes
// are produced from one place and `dark:` variants are rarely needed.
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;
const scale = (name) =>
  Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900].map((s) => [s, v(`${name}-${s}`)]));

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: ["selector", '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        // semantic tokens (preferred in new code)
        app: v("app"),
        sidebar: v("sidebar"),
        surface: { DEFAULT: v("surface"), 2: v("surface-2"), 3: v("surface-3") },
        ink: v("ink"),
        muted: v("muted"),
        faint: v("faint"),
        line: { DEFAULT: v("line"), strong: v("line-strong") },
        brand: { DEFAULT: v("brand"), strong: v("brand-strong"), soft: v("brand-soft"), dark: v("brand-strong") },
        ok: { DEFAULT: v("ok"), soft: v("ok-soft") },
        warn: { DEFAULT: v("warn"), soft: v("warn-soft") },
        bad: { DEFAULT: v("bad"), soft: v("bad-soft") },
        info: { DEFAULT: v("info"), soft: v("info-soft") },
        violet: v("violet"),
        neutral: v("faint"),
        accent: { DEFAULT: v("brand"), soft: v("brand"), deep: v("brand-strong") },
        // legacy scales, now theme aware (see palette.css)
        slate: scale("slate"),
        green: scale("green"),
        red: scale("red"),
        amber: scale("amber"),
        blue: scale("blue"),
        emerald: scale("emerald"),
        rose: scale("rose"),
        sky: scale("sky"),
        cyan: scale("cyan"),
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
      },
      boxShadow: {
        card: "var(--shadow-card)",
        panel: "var(--shadow-card)",
        pop: "var(--shadow-pop)",
      },
      borderRadius: { card: "14px" },
      keyframes: {
        "fade-up": { from: { opacity: "0", transform: "translateY(6px)" }, to: { opacity: "1", transform: "none" } },
        shimmer: { "100%": { transform: "translateX(100%)" } },
        flow: { to: { strokeDashoffset: "-24" } },
        travel: { "0%": { transform: "translateY(0)", opacity: "0" }, "20%": { opacity: "1" }, "100%": { transform: "translateY(20px)", opacity: "0" } },
        ping2: { "75%, 100%": { transform: "scale(2.2)", opacity: "0" } },
      },
      animation: {
        "fade-up": "fade-up 280ms ease-out both",
        flow: "flow 900ms linear infinite",
        travel: "travel 1.2s ease-in infinite",
        ping2: "ping2 1.6s cubic-bezier(0,0,.2,1) infinite",
      },
    },
  },
  plugins: [],
};