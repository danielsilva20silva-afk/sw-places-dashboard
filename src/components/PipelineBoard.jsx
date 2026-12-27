import { useRef, useState } from "react";
import { STATUSES, STATUS_CONFIG } from "../constants";
import { solidChipStyle } from "../themeColors";
import { attemptDotsInfo } from "../followups";
import { sourceCampaignLabel, cleanField } from "../utils";
import Avatar from "./Avatar";
import ClassificationBadge from "./ClassificationBadge";
import DupBadge from "./DupBadge";

// Kanban pipeline board (brandon glass). One column per pipeline status; HTML5
// drag-and-drop moves a card to another column, which calls the EXISTING
// status-change path via onStatusChange (no mutation here). The board fills the
// viewport height below the filters: columns are equal fixed width, never stretch,
// scroll vertically inside themselves under a sticky header, and the board itself
// scrolls horizontally. Large columns (e.g. 331 leads) render ~30 cards with a
// "Show more" pager — the count badge always shows the TRUE total.
const TERMINAL = ["Closed", "Lost"];
const DAY_MS = 86400000;
const PAGE = 30;        // cards rendered per column before "Show more"
const COL_W = 312;      // fixed equal column width (desktop)
const COL_W_MOBILE = 280;

// Attempt dots — mirrors DueTodayCard/NotesHistory's renderer so the pipeline card
// stays in lockstep: `total` = max(threshold, attempts) dots, filled up to attempts.
function AttemptDots({ attempts, threshold }) {
  const total = Math.max(threshold || 0, attempts || 0);
  if (!total) return null;
  return (
    <span title={`${attempts}${threshold ? ` / ${threshold}` : ""} attempts`} style={{ display: "inline-flex", alignItems: "center", gap: 3, flexShrink: 0 }}>
      {Array.from({ length: total }).map((_, i) => (
        <span key={i} style={{ width: 6, height: 6, borderRadius: "50%", background: i < attempts ? "var(--danger, #DC2626)" : "var(--border-strong, #E5E7EB)" }} />
      ))}
    </span>
  );
}

function LeadCard({ lead, fu, isMobile, onOpenLead, flattened, dragRef, justDragged }) {
  const source = cleanField(lead.source);
  const sourceLabel = source ? sourceCampaignLabel(source) : null;

  let daysLabel = null;
  if (fu && fu.lastContacted != null) {
    const d = Math.floor((Date.now() - fu.lastContacted) / DAY_MS);
    daysLabel = d <= 0 ? "today" : `${d}d`;
  }
  const overdue = !!(fu && fu.isOverdue);
  const dots = fu ? attemptDotsInfo(fu, lead.status) : null;
  const hasMeta = fu != null && (daysLabel != null || dots != null);

  return (
    <div
      draggable={!isMobile}
      onDragStart={(e) => {
        dragRef.current = lead;
        justDragged.current = false;
        try {
          e.dataTransfer.setData("text/plain", String(lead.id));
          e.dataTransfer.effectAllowed = "move";
        } catch { /* some browsers restrict dataTransfer during tests */ }
      }}
      onDrag={() => { justDragged.current = true; }}
      onDragEnd={() => { dragRef.current = null; setTimeout(() => { justDragged.current = false; }, 0); }}
      onClick={() => { if (!justDragged.current) onOpenLead(lead, flattened); }}
      style={{
        background: "var(--surface-2, white)",
        border: "1px solid var(--border, #EBEBEB)",
        borderRadius: 12,
        padding: "10px 12px",
        marginBottom: 8,
        cursor: isMobile ? "pointer" : "grab",
        boxShadow: "var(--shadow-sm, none)",
      }}
    >
      {/* Row 1: avatar + name + classification + dup badge */}
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Avatar name={lead.name || "?"} size={28} />
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 13, fontWeight: 700, color: "var(--text, #111)" }}>
          {lead.name || "—"}
        </span>
        <ClassificationBadge value={lead.classification} />
        <DupBadge lead={lead} />
      </div>

      {/* Row 2: source chip */}
      {sourceLabel && (
        <div style={{ marginTop: 7 }}>
          <span style={{ display: "inline-block", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", verticalAlign: "bottom", fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 999, background: "var(--surface-2, #F3F4F6)", color: "var(--text-muted, #6B7280)", border: "1px solid var(--border, #EBEBEB)" }}>
            {sourceLabel}
          </span>
        </div>
      )}

      {/* Row 3: days-since-contact + attempt dots */}
      {hasMeta && (
        <div style={{ marginTop: 7, display: "flex", alignItems: "center", gap: 8 }}>
          {daysLabel != null && (
            <span style={{ fontSize: 11, fontWeight: 600, color: overdue ? "var(--danger, #DC2626)" : "var(--text-muted, #6B7280)" }}>{daysLabel}</span>
          )}
          {dots && <AttemptDots attempts={dots.attempts || 0} threshold={dots.threshold} />}
        </div>
      )}
    </div>
  );
}

// One column — fixed equal width, sticky header, its own scrolling body with a
// "Show more" pager so a 300+ lead column never renders every card at once.
function Column({ status, colLeads, isTerminal, isMobile, isOver, onDragOver, onDragLeave, onDrop, onOpenLead, flattened, fuFor, dragRef, justDragged }) {
  const [visible, setVisible] = useState(PAGE);
  const cfg = STATUS_CONFIG[status] || {};
  const accent = solidChipStyle(cfg);
  const shown = colLeads.slice(0, visible);
  const more = colLeads.length - shown.length;

  return (
    <div
      className="b-glass"
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      style={{
        flex: `0 0 ${isMobile ? COL_W_MOBILE : COL_W}px`,
        display: "flex", flexDirection: "column", maxHeight: "100%", minHeight: 0,
        background: isOver ? "var(--surface-3, #ECECEC)" : "var(--surface, #F7F7F5)",
        border: `1px solid ${isOver ? "var(--accent, #C9A96E)" : "var(--border, #EBEBEB)"}`,
        borderRadius: isMobile ? "var(--radius-card, 12px)" : "var(--radius-card, 16px)",
        padding: 10, opacity: isTerminal ? 0.82 : 1,
        transition: "background 120ms ease, border-color 120ms ease",
      }}
    >
      {/* Sticky column header: status dot + muted uppercase label + TRUE-total pill */}
      <div style={{ flexShrink: 0, display: "flex", alignItems: "center", gap: 8, marginBottom: 10, padding: "2px 2px 0" }}>
        <span style={{ width: 8, height: 8, borderRadius: "50%", flexShrink: 0, background: accent.background, border: accent.border }} />
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 11, fontWeight: 600, letterSpacing: "0.5px", textTransform: "uppercase", color: "var(--text-muted, #6B7280)" }}>
          {status}
        </span>
        <span style={{ flexShrink: 0, minWidth: 20, textAlign: "center", fontSize: 11, fontWeight: 700, padding: "1px 7px", borderRadius: 999, background: "var(--surface-3, #ECECEC)", color: "var(--text-muted, #666)" }}>
          {colLeads.length}
        </span>
      </div>

      {/* Scrolling body */}
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
        {shown.map((lead) => (
          <LeadCard key={lead.id} lead={lead} fu={fuFor(lead)} isMobile={isMobile} onOpenLead={onOpenLead} flattened={flattened} dragRef={dragRef} justDragged={justDragged} />
        ))}
        {more > 0 && (
          <button type="button" onClick={() => setVisible((v) => v + PAGE)} style={{ width: "100%", marginTop: 2, background: "var(--surface-2, #F3F4F6)", border: "1px solid var(--border, #E5E7EB)", borderRadius: 9, padding: "8px", cursor: "pointer", fontSize: 12, fontWeight: 600, color: "var(--text-muted, #6B7280)" }}>
            Show more ({more})
          </button>
        )}
      </div>
    </div>
  );
}

export default function PipelineBoard({
  leads = [],
  followupsView = null,
  onStatusChange = () => {},
  onOpenLead = () => {},
  isMobile = false,
}) {
  const [dragOverStatus, setDragOverStatus] = useState(null);
  const dragRef = useRef(null);       // the lead currently being dragged
  const justDragged = useRef(false);  // guards a click firing right after a drag

  const activeStatuses = STATUSES.filter((s) => !TERMINAL.includes(s));
  const columns = [...activeStatuses, ...TERMINAL.filter((s) => STATUSES.includes(s))];

  const buckets = {};
  columns.forEach((s) => { buckets[s] = []; });
  for (const lead of leads) {
    if (buckets[lead.status]) buckets[lead.status].push(lead);
  }

  // Flattened board order (column-by-column) for modal prev/next — ALL leads, so
  // stepping works past the per-column "Show more" cap.
  const flattened = columns.flatMap((s) => buckets[s]);

  const fuFor = (lead) => (followupsView ? followupsView.get(String(lead.id)) || null : null);

  return (
    <div style={{
      display: "flex", gap: 12, overflowX: "auto", paddingBottom: 10, alignItems: "stretch",
      height: isMobile ? undefined : "calc(100vh - 232px)",
      minHeight: isMobile ? undefined : 440,
    }}>
      {columns.map((status) => {
        const isTerminal = TERMINAL.includes(status);
        const isOver = dragOverStatus === status;
        return (
          <Column
            key={status}
            status={status}
            colLeads={buckets[status]}
            isTerminal={isTerminal}
            isMobile={isMobile}
            isOver={isOver}
            onDragOver={(e) => {
              if (isMobile) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (dragOverStatus !== status) setDragOverStatus(status);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) {
                setDragOverStatus((cur) => (cur === status ? null : cur));
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverStatus(null);
              const lead = dragRef.current;
              dragRef.current = null;
              if (lead && lead.status !== status) onStatusChange(lead, status);
            }}
            onOpenLead={onOpenLead}
            flattened={flattened}
            fuFor={fuFor}
            dragRef={dragRef}
            justDragged={justDragged}
          />
        );
      })}
    </div>
  );
}
