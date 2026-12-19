/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        canvas: "var(--hig-bg)",
        surface: "var(--hig-surface)",
        "surface-alt": "var(--hig-surface-alt)",
        sidebar: "var(--hig-sidebar)",
        line: "var(--hig-border)",
        "control-line": "var(--hig-control-border)",
        separator: "var(--hig-separator)",
        ink: "var(--hig-text)",
        muted: "var(--hig-text-secondary)",
        subtle: "var(--hig-text-tertiary)",
        accent: {
          DEFAULT: "var(--hig-accent)",
          hover: "var(--hig-accent-hover)",
          solid: "var(--hig-accent-solid)",
          "solid-hover": "var(--hig-accent-solid-hover)",
          tint: "var(--hig-accent-tint)",
        },
        success: {
          DEFAULT: "var(--hig-green)",
          solid: "var(--hig-green-solid)",
          tint: "var(--hig-green-tint)",
        },
        warning: {
          DEFAULT: "var(--hig-orange)",
          tint: "var(--hig-orange-tint)",
        },
        danger: {
          DEFAULT: "var(--hig-red)",
          solid: "var(--hig-red-solid)",
          tint: "var(--hig-red-tint)",
        },
        pill: "var(--hig-pill)",
      },
      fontFamily: {
        sans: [
          "-apple-system",
          "BlinkMacSystemFont",
          "SF Pro Text",
          "SF Pro Display",
          "Segoe UI Variable",
          "Segoe UI",
          "Roboto",
          "sans-serif",
        ],
        mono: [
          "SF Mono",
          "ui-monospace",
          "SFMono-Regular",
          "Menlo",
          "Monaco",
          "Consolas",
          "monospace",
        ],
      },
    },
  },
  plugins: [],
};
