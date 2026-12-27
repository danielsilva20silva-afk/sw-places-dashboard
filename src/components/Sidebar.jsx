import { GOLD } from "../constants";
import { branding } from "../config";
import { t } from "../labels";
import ThemeToggle from "./ThemeToggle";

// ── Brandon-only left sidebar (Resend-style) ──────────────────────────────────
// Replaces the top nav on wide viewports (≥768px). A fixed, glassy rail: workspace
// header, a grouped icon-nav, then a bottom block with the theme toggle,
// notifications and Log out. Collapsible to icon-only (state persisted per device
// by the parent). swplaces never renders this — it keeps its top nav exactly.
//
// Width is exported so the content area can offset itself in lockstep.
export const SIDEBAR_W = 236;
export const SIDEBAR_W_COLLAPSED = 68;

// Minimal line icons (stroke = currentColor) so a nav item's colour drives them.
const ICON = {
  dashboard: "M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z",
  leads: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75",
  ads: "M3 11l18-5v12L3 14v-3z M11.6 16.8a3 3 0 1 1-5.8-1.6",
  templates: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
  emails: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M22 6l-10 7L2 6",
  properties: "M3 10.5l9-7 9 7 M5 9v12h14V9 M10 21v-6h4v6",
  content: "M8 2v4 M16 2v4 M3 10h18 M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
  conversas: "M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z",
  recuperar: "M1 4v6h6 M3.51 15a9 9 0 1 0 2.13-9.36L1 10",
  newsletter: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M22 6l-10 7L2 6",
  ana: "M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8z",
};

function NavIcon({ name, size = 18 }) {
  const d = ICON[name] || ICON.dashboard;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ flexShrink: 0, display: "block" }}>
      {d.split(" M").map((seg, i) => <path key={i} d={(i === 0 ? seg : "M" + seg)} />)}
    </svg>
  );
}

function BellIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ flexShrink: 0, display: "block" }}>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

function LogoutIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ flexShrink: 0, display: "block" }}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5" />
      <path d="M21 12H9" />
    </svg>
  );
}

// One nav / action row. Collapsed → centered icon only (label becomes the title).
function Row({ icon, label, active, dim, collapsed, onClick, title, trailing }) {
  const base = {
    display: "flex", alignItems: "center", gap: 11, width: "100%",
    justifyContent: collapsed ? "center" : "flex-start",
    padding: collapsed ? "10px 0" : "9px 11px", borderRadius: 10, border: "none",
    cursor: "pointer", font: "inherit", fontSize: 13.5, fontWeight: active ? 650 : 500,
    textAlign: "left", background: active ? "var(--nav-active-bg, rgba(255,255,255,0.13))" : "transparent",
    color: active ? "var(--nav-text, #fff)" : (dim ? "var(--nav-text-dim, rgba(255,255,255,0.46))" : "var(--nav-chip-text, rgba(255,255,255,0.72))"),
    transition: "background .13s, color .13s",
  };
  return (
    <button onClick={onClick} title={title || label} aria-label={title || label} style={base}
      onMouseEnter={(e) => { if (!active) e.currentTarget.style.background = "var(--nav-hover-bg, rgba(255,255,255,0.08))"; }}
      onMouseLeave={(e) => { if (!active) e.currentTarget.style.background = "transparent"; }}>
      <span style={{ display: "inline-flex", color: "inherit" }}>{icon}</span>
      {!collapsed && <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>}
      {!collapsed && trailing}
    </button>
  );
}

export default function Sidebar({
  tabs, shownTab, onSelectTab,
  collapsed = false, onToggleCollapse,
  unseenCount = 0, notifOpen = false, onToggleNotif, notifRef, notifPanelInner,
  onLogout,
}) {
  const W = collapsed ? SIDEBAR_W_COLLAPSED : SIDEBAR_W;
  const badge = unseenCount > 0 ? (
    <span style={{ background: GOLD, color: "#000", borderRadius: 20, fontSize: 11, fontWeight: 700, padding: "1px 7px", lineHeight: "18px", flexShrink: 0 }}>{unseenCount}</span>
  ) : null;

  return (
    <aside className="b-glass" style={{
      position: "fixed", top: 0, left: 0, bottom: 0, width: W, zIndex: 50,
      display: "flex", flexDirection: "column",
      background: "var(--header-bg, #111)", borderRight: "1px solid var(--header-border, transparent)",
      backdropFilter: "var(--header-blur, none)", WebkitBackdropFilter: "var(--header-blur, none)",
      paddingTop: "env(safe-area-inset-top)", transition: "width .18s ease",
    }}>
      {/* Workspace header */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: collapsed ? "16px 0" : "16px 14px", justifyContent: collapsed ? "center" : "space-between" }}>
        <div onClick={() => onSelectTab("dashboard")} title={branding.logoText}
          style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", minWidth: 0 }}>
          <div style={{ width: 30, height: 30, flexShrink: 0, background: GOLD, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, fontWeight: 700, color: "#000" }}>{branding.logoMonogram}</div>
          {!collapsed && <span style={{ fontSize: 14, fontWeight: 650, color: "var(--nav-text, #fff)", letterSpacing: "-0.3px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{branding.logoText}</span>}
        </div>
        {!collapsed && (
          <button onClick={onToggleCollapse} title="Collapse sidebar" aria-label="Collapse sidebar" style={collapseBtn}>
            <Chevron dir="left" />
          </button>
        )}
      </div>

      {collapsed && (
        <button onClick={onToggleCollapse} title="Expand sidebar" aria-label="Expand sidebar" style={{ ...collapseBtn, alignSelf: "center", marginBottom: 4 }}>
          <Chevron dir="right" />
        </button>
      )}

      {/* Main nav group */}
      <nav style={{ display: "flex", flexDirection: "column", gap: 2, padding: collapsed ? "6px 10px" : "6px 12px", overflowY: "auto" }}>
        {tabs.map(([tab, label]) => (
          <Row key={tab} icon={<NavIcon name={tab} />} label={label}
            active={shownTab === tab} dim collapsed={collapsed}
            onClick={() => onSelectTab(tab)} title={label} />
        ))}
      </nav>

      <div style={{ flex: 1 }} />

      {/* Bottom block: theme toggle · notifications · log out */}
      <div style={{ padding: collapsed ? "6px 10px 10px" : "6px 12px 12px", display: "flex", flexDirection: "column", gap: 2, borderTop: "1px solid var(--border-soft, rgba(255,255,255,0.06))" }}>
        <ThemeToggle variant="sidebar" collapsed={collapsed} />
        <div ref={notifRef} style={{ position: "relative" }}>
          <Row icon={<BellIcon />} label={t("notif_title")} dim collapsed={collapsed}
            onClick={onToggleNotif} title={t("notif_title")} trailing={badge} />
          {collapsed && badge && (
            <span style={{ position: "absolute", top: 4, right: 10, width: 7, height: 7, borderRadius: "50%", background: GOLD }} />
          )}
          {notifOpen && (
            <div style={{
              position: "fixed", left: W + 10, bottom: 14, zIndex: 200, width: 320,
              background: "var(--pop-bg, white)", border: "1px solid var(--border, transparent)", borderRadius: 16, overflow: "hidden",
              boxShadow: "var(--shadow-pop, 0 12px 48px rgba(0,0,0,0.15), 0 0 0 1px rgba(0,0,0,0.06))",
            }}>{notifPanelInner}</div>
          )}
        </div>
        <Row icon={<LogoutIcon />} label={t("logout")} dim collapsed={collapsed} onClick={onLogout} title={t("logout")} />
      </div>
    </aside>
  );
}

const collapseBtn = {
  display: "flex", alignItems: "center", justifyContent: "center", width: 26, height: 26, flexShrink: 0,
  border: "none", borderRadius: 7, cursor: "pointer", background: "var(--nav-chip-bg, rgba(255,255,255,0.08))",
  color: "var(--nav-chip-text, rgba(255,255,255,0.7))",
};

function Chevron({ dir }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {dir === "left" ? <polyline points="15 18 9 12 15 6" /> : <polyline points="9 18 15 12 9 6" />}
    </svg>
  );
}
