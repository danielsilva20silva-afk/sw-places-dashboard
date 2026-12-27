import { t } from "../labels";
import ClassificationBadge from "./ClassificationBadge";
import QuickActions from "./QuickActions";
import useIsMobile from "../useIsMobile";

// Brandon Home "Today's calls" — ONE ordered work queue merging overdue follow-ups,
// due no-answer retries and yesterday's new leads. Agent mindset: every row is an
// action, not a stat. Each row: name + A/B/C, days since contact, a reason chip, and
// one-tap Call/WhatsApp; the row opens the lead modal. Capped (default 8) with a
// "show all" that deep-links to the filtered leads list. brandon-only (the caller
// gates on followupCadence) → never reaches swplaces.

// Reason chips — STABLE semantics shared with the rest of the app: overdue = amber,
// retry (no-answer) = red, new = cyan, due today = muted, classify = gold.
const REASON = {
  overdue: { label: "Overdue", bg: "var(--warn-bg, #FFFBEB)", color: "var(--warn, #B45309)", border: "var(--warn-border, #FDE68A)" },
  retry: { label: "Retry", bg: "var(--danger-bg, #FEF2F2)", color: "var(--danger, #DC2626)", border: "var(--danger-border, #FECACA)" },
  new: { label: "New", bg: "var(--info-bg, #EFF6FF)", color: "var(--info, #2563EB)", border: "var(--info-border, #BFDBFE)" },
  due: { label: "Due today", bg: "var(--surface-2, #F3F4F6)", color: "var(--text-muted, #6B7280)", border: "var(--border, #E5E7EB)" },
  classify: { label: "Classify", bg: "var(--accent-tint, #F5F0E6)", color: "var(--accent, #8A6D2F)", border: "var(--accent-tint-strong, #E7DCC4)" },
};

function Chip({ reason }) {
  const c = REASON[reason] || REASON.due;
  return (
    <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 700, letterSpacing: "0.3px", textTransform: "uppercase", color: c.color, background: c.bg, border: `1px solid ${c.border}`, borderRadius: 999, padding: "2px 8px" }}>
      {c.label}
    </span>
  );
}

function daysLabel(days) {
  if (days == null) return null;
  if (days <= 0) return "today";
  return `${days}d`;
}

function Row({ row, list, onOpenLead, isMobile }) {
  const { lead, days, reason } = row;
  const dl = daysLabel(days);
  return (
    <div
      onClick={() => onOpenLead(lead, list)}
      style={{ display: "flex", alignItems: "center", flexWrap: isMobile ? "wrap" : "nowrap", gap: 9, width: "100%", cursor: "pointer", padding: "10px 6px", borderRadius: 9 }}
      onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-hover, #FAFAFA)")}
      onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
    >
      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 13.5, fontWeight: 600, color: "var(--text, #111)" }}>
        {lead.name || "—"}
      </span>
      <ClassificationBadge value={lead.classification} />
      {dl && (
        <span style={{ flexShrink: 0, fontSize: 12, fontWeight: 600, color: reason === "overdue" || reason === "retry" ? "var(--danger, #DC2626)" : "var(--text-muted, #6B7280)", fontVariantNumeric: "tabular-nums" }}>{dl}</span>
      )}
      <Chip reason={reason} />
      <div onClick={(e) => e.stopPropagation()} style={{ flexShrink: 0 }}>
        <QuickActions lead={lead} size={isMobile ? 36 : 30} />
      </div>
    </div>
  );
}

export default function TodaysCalls({ rows = [], onOpenLead, onShowAll, preview = 8 }) {
  const isMobile = useIsMobile();
  const list = rows.map((r) => r.lead);
  const shown = rows.slice(0, preview);
  const more = rows.length - shown.length;

  return (
    <div id="due-today" className="b-glass" style={{ scrollMarginTop: 72, background: "var(--surface, white)", borderRadius: "var(--radius-card, 16px)", border: "1px solid var(--border, #EBEBEB)", boxShadow: "var(--shadow-card, none)", display: "flex", flexDirection: "column", minWidth: 0 }}>
      <div style={{ padding: "16px 18px 8px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
          <span aria-hidden style={{ width: 26, height: 26, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", borderRadius: 8, background: "var(--accent-tint, #F5F0E6)", fontSize: 13 }}>📞</span>
          <p style={{ fontSize: 14, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>Today's calls</p>
        </div>
        {rows.length > 0 && <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text-muted, #888)", flexShrink: 0 }}>{rows.length} to work</span>}
      </div>
      <div style={{ padding: "0 14px 12px" }}>
        {rows.length === 0 ? (
          <div style={{ padding: "22px 6px", color: "var(--text-faint, #9CA3AF)", fontSize: 13 }}>All caught up — no calls queued. ✓</div>
        ) : (
          <>
            {shown.map((r) => <Row key={String(r.lead.id)} row={r} list={list} onOpenLead={onOpenLead} isMobile={isMobile} />)}
            {more > 0 && (
              <button type="button" onClick={onShowAll} style={{ marginTop: 8, marginLeft: 6, background: "none", border: "none", padding: "4px 0", cursor: "pointer", fontSize: 13, fontWeight: 600, color: "var(--accent, #8A6D2F)" }}>
                Show all ({rows.length}) →
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
