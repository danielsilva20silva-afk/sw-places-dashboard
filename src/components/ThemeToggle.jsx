import { useThemeMode, toggleThemeMode } from "../useTheme";

// Sun/moon theme toggle (brandon only). Two shapes: a floating glass pill for the
// header, and a full-width row for the mobile menu. Switches the data-theme value
// instantly (see useTheme.js) and persists per device.
export default function ThemeToggle({ variant = "pill", onToggle }) {
  const theme = useThemeMode();
  const light = theme === "brandon-light";
  const handle = () => { toggleThemeMode(); if (onToggle) onToggle(); };
  const label = light ? "Dark mode" : "Light mode";
  const icon = light ? "🌙" : "☀️";

  if (variant === "row") {
    return (
      <button onClick={handle} style={{
        display: "flex", width: "100%", alignItems: "center", gap: 10, textAlign: "left",
        padding: "12px 16px", border: "none", borderTop: "1px solid var(--border-soft, #F0F0F0)",
        background: "transparent", color: "var(--text-muted, #555)", fontSize: 14, fontWeight: 500, cursor: "pointer",
      }}>
        <span aria-hidden style={{ fontSize: 15, width: 18, textAlign: "center" }}>{icon}</span>
        {label}
      </button>
    );
  }

  return (
    <button onClick={handle} title={label} aria-label={label} style={{
      display: "flex", alignItems: "center", justifyContent: "center",
      width: 34, height: 34, flexShrink: 0, borderRadius: 999,
      background: "var(--nav-chip-bg, rgba(255,255,255,0.08))",
      border: "1px solid var(--header-border, transparent)",
      color: "var(--nav-text, white)", fontSize: 15, lineHeight: 1, cursor: "pointer",
      transition: "background .15s",
    }}
      onMouseEnter={(e) => { e.currentTarget.style.background = "var(--nav-hover-bg, rgba(255,255,255,0.14))"; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = "var(--nav-chip-bg, rgba(255,255,255,0.08))"; }}
    >
      <span aria-hidden>{icon}</span>
    </button>
  );
}
