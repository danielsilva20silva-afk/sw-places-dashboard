import { useThemeMode, toggleThemeMode } from "../useTheme";

// Sun/moon theme toggle (brandon only). Two shapes: a floating glass pill for the
// header, and a full-width row for the mobile menu. Switches the data-theme value
// instantly (see useTheme.js) and persists per device.
export default function ThemeToggle({ variant = "pill", onToggle, collapsed = false }) {
  const theme = useThemeMode();
  const light = theme === "brandon-light";
  const handle = () => { toggleThemeMode(); if (onToggle) onToggle(); };
  const label = light ? "Dark mode" : "Light mode";
  const icon = light ? "🌙" : "☀️";

  // Sidebar row — matches the nav items (icon + label, or icon-only when collapsed).
  if (variant === "sidebar") {
    return (
      <button onClick={handle} title={label} aria-label={label} style={{
        display: "flex", alignItems: "center", gap: 11, width: "100%",
        justifyContent: collapsed ? "center" : "flex-start",
        padding: collapsed ? "10px 0" : "9px 11px", borderRadius: 10, border: "none",
        cursor: "pointer", font: "inherit", fontSize: 13.5, fontWeight: 500, textAlign: "left",
        background: "transparent", color: "var(--nav-chip-text, rgba(255,255,255,0.72))", transition: "background .13s",
      }}
        onMouseEnter={(e) => { e.currentTarget.style.background = "var(--nav-hover-bg, rgba(255,255,255,0.08))"; }}
        onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}>
        <span aria-hidden style={{ fontSize: 15, width: 18, textAlign: "center", flexShrink: 0 }}>{icon}</span>
        {!collapsed && <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>}
      </button>
    );
  }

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
