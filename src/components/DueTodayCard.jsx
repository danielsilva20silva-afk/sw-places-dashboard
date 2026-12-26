import { useState } from "react";
import { t } from "../labels";
import { NO_ANSWER_STATUS, attemptDotsInfo } from "../followups";
import ClassificationBadge from "./ClassificationBadge";
import useIsMobile from "../useIsMobile";

// Dashboard "Due today" panel (brandon only, gated by the caller on the
// followupCadence flag). Lists leads due today or overdue — derived, never stored.
// `items` is a pre-sorted [{ lead, fu }] (overdue first, then A/B/C, then classify).
// Clicking a row opens the lead drawer. Compact so a big backlog stays usable:
// first PREVIEW rows + a count summary header, expanding to a scrollable list.
// Rows with logged call attempts since the last real contact get attempt dots (any
// non-terminal status, not just no-answer); the no-answer status also gets a compact
// one-click "No answer" button.
const PREVIEW = 15;

function Dots({ attempts, threshold }) {
  const total = Math.max(threshold || 0, attempts || 0);
  if (!total) return null;
  return (
    <span title={`${attempts}${threshold ? ` / ${threshold}` : ""} ${t("fu_attempts_title")}`} style={{ display: "inline-flex", alignItems: "center", gap: 3, flexShrink: 0 }}>
      {Array.from({ length: total }).map((_, i) => (
        <span key={i} style={{ width: 6, height: 6, borderRadius: "50%", background: i < attempts ? "var(--danger, #DC2626)" : "var(--border-strong, #E5E7EB)" }} />
      ))}
    </span>
  );
}

function Row({ item, onOpenLead, onLogNoAnswer, onLogNoAnswerEmail, onCompleteAction, isMobile }) {
  const { lead, fu } = item;
  const label = fu.isOverdue ? `${fu.daysOverdue}d ${t("fu_overdue_suffix")}` : t("fu_today");
  const noAnswer = !fu.overridden && lead.status === NO_ANSWER_STATUS; // gates the quick "No answer" button (no-answer only)
  // Dots are broader than the button: any non-terminal lead with logged attempts,
  // threshold-capped only for no-answer. Keep the overridden gate (scheduled-action
  // rows don't show the cadence attempt dots).
  const dots = !fu.overridden ? attemptDotsInfo(fu, lead.status) : null;
  // Scheduled-action rows keep a complete-checkbox (like the old Actions card).
  const scheduled = fu.overridden && fu.nextAction;
  return (
    <div
      onClick={() => onOpenLead(lead)}
      // On a phone let the row wrap so the controls never overflow or clip; the
      // lead name still ellipsizes first so wrapping only happens when truly needed.
      style={{ display: "flex", alignItems: "center", flexWrap: isMobile ? "wrap" : "nowrap", gap: 8, width: "100%", cursor: "pointer", padding: "9px 4px", borderRadius: 8 }}
      onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-hover, #FAFAFA)")}
      onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
    >
      {scheduled && onCompleteAction && (
        <label onClick={(e) => e.stopPropagation()} title={t("na_complete")} style={{ display: "inline-flex", padding: 2, cursor: "pointer", flexShrink: 0 }}>
          <input type="checkbox" checked={false} onChange={() => onCompleteAction(fu.nextAction.id)} aria-label={t("na_complete")} style={{ width: 16, height: 16, cursor: "pointer", accentColor: "var(--ok, #16A34A)" }} />
        </label>
      )}
      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 13, fontWeight: 600, color: "var(--text, #111)" }}>
        {lead.name || "—"}
      </span>
      <ClassificationBadge value={lead.classification} />
      {fu.reason === "classify" && (
        <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 700, letterSpacing: "0.3px", textTransform: "uppercase", color: "var(--text-muted, #6B7280)", background: "var(--surface-2, #F3F4F6)", borderRadius: 6, padding: "1px 6px" }}>
          {t("fu_classify")}
        </span>
      )}
      {dots && <Dots attempts={dots.attempts || 0} threshold={dots.threshold} />}
      <span style={{ flexShrink: 0, fontSize: 12, fontWeight: 600, color: fu.isOverdue ? "var(--danger, #DC2626)" : "var(--warn, #B45309)" }}>{label}</span>
      {noAnswer && onLogNoAnswer && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onLogNoAnswer(lead.id); }}
          // Comfortable ~40px touch target on phones; unchanged compact size on desktop.
          style={{ flexShrink: 0, background: "var(--surface-2, white)", color: "var(--warn, #92400E)", border: "1px solid var(--warn-border, #FDE68A)", borderRadius: 8, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap", ...(isMobile ? { minHeight: 40, display: "inline-flex", alignItems: "center", padding: "0 14px", fontSize: 13 } : { padding: "4px 8px", fontSize: 11 }) }}
        >
          {t("na_no_answer")}
        </button>
      )}
      {noAnswer && onLogNoAnswerEmail && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onLogNoAnswerEmail(lead.id); }}
          style={{ flexShrink: 0, background: "var(--surface-2, white)", color: "var(--info, #1D4ED8)", border: "1px solid var(--info-border, #BFDBFE)", borderRadius: 8, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap", ...(isMobile ? { minHeight: 40, display: "inline-flex", alignItems: "center", padding: "0 14px", fontSize: 13 } : { padding: "4px 8px", fontSize: 11 }) }}
        >
          {t("na_no_answer_email")}
        </button>
      )}
    </div>
  );
}

export default function DueTodayCard({ items, onOpenLead, onLogNoAnswer, onLogNoAnswerEmail, onCompleteAction }) {
  const list = items || [];
  const isMobile = useIsMobile();
  const [expanded, setExpanded] = useState(false); // collapsed on every load
  const overdueCount = list.filter((it) => it.fu.isOverdue).length;
  const todayCount = list.length - overdueCount; // dueToday and overdue are exclusive
  const shown = expanded ? list : list.slice(0, PREVIEW);
  const hasMore = list.length > PREVIEW;

  return (
    <div style={{ background: "var(--surface, white)", borderRadius: "var(--radius-card, 16px)", border: "1px solid var(--border, #EBEBEB)", boxShadow: "var(--shadow-card, none)", marginBottom: 20 }}>
      <div style={{ padding: "16px 20px 8px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <p style={{ fontSize: 14, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>{t("fu_today_panel_title")}</p>
        {list.length > 0 && (
          <span style={{ fontSize: 12, fontWeight: 600, display: "flex", gap: 6, flexShrink: 0 }}>
            <span style={{ color: "var(--danger, #DC2626)" }}>{overdueCount} {t("fu_overdue_suffix")}</span>
            <span style={{ color: "var(--text-ghost, #CBD5E1)" }}>·</span>
            <span style={{ color: "var(--text-muted, #888)" }}>{todayCount} {t("fu_today")}</span>
          </span>
        )}
      </div>
      <div style={{ padding: "0 16px 14px" }}>
        {list.length === 0 ? (
          <div style={{ padding: "16px 4px", color: "var(--text-faint, #9CA3AF)", fontSize: 13 }}>{t("fu_empty")}</div>
        ) : (
          <>
            <div style={expanded ? { maxHeight: "60vh", overflowY: "auto" } : undefined}>
              {shown.map((it) => <Row key={String(it.lead.id)} item={it} onOpenLead={onOpenLead} onLogNoAnswer={onLogNoAnswer} onLogNoAnswerEmail={onLogNoAnswerEmail} onCompleteAction={onCompleteAction} isMobile={isMobile} />)}
            </div>
            {hasMore && (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                style={{ marginTop: 8, marginLeft: 4, background: "none", border: "none", padding: "4px 0", cursor: "pointer", fontSize: 13, fontWeight: 600, color: "var(--accent, #8A6D2F)" }}
              >
                {expanded ? t("fu_show_less") : `${t("fu_show_all")} (${list.length})`}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
