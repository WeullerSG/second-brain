/** @type {import('tailwindcss').Config} */
const token = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;

export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  // O tema escuro segue o botão do app (classe "dark"), não o tema do celular
  darkMode: "class",
  theme: {
    extend: {
      // Tokens do tema (valores em src/index.css, um conjunto para claro e outro para escuro)
      colors: {
        "acc": token("acc"),
        "acc-ink": token("acc-ink"),
        "on-acc": token("on-acc"),
        "ok": token("ok"),
        "ok-ink": token("ok-ink"),
        "warn": token("warn"),
        "warn-ink": token("warn-ink"),
        "danger": token("danger"),
        "danger-ink": token("danger-ink"),
        "info": token("info"),
        "info-ink": token("info-ink"),
        "rosy": token("rosy"),
        "surface": token("surface"),
        "surface3": token("surface3"),
        "field": token("field"),
        "canvas": token("canvas"),
        "label": token("label"),
        violet: token("violet"),
        // Neutros sem o tom azulado do slate padrão
        slate: {
          50: "#f7f7fa",
          100: "#f2f2f7",
          200: "#e3e3e8",
          300: "#c7c7cc",
          400: "#8e8e93",
          500: "#6c6c70",
          600: "#545458",
          700: "#3a3a3c",
          800: "#2c2c2e",
          900: "#1c1c1e",
          950: "#0e0e10",
        },
      },
      fontFamily: {
        sans: ["-apple-system", "BlinkMacSystemFont", "SF Pro Text", "Segoe UI", "Roboto", "system-ui", "sans-serif"],
      },
      // Tipografia mais leve: títulos em 600/700, nada em 800
      fontWeight: { bold: "600", extrabold: "700" },
      borderRadius: { lg: "10px", xl: "14px", "2xl": "18px" },
    },
  },
  plugins: [],
};
