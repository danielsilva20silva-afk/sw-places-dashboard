import { useRef, useState } from "react";
import { STATUSES, STATUS_CONFIG } from "../constants";
import { solidChipStyle } from "../themeColors";
import { attemptDotsInfo } from "../followups";
import { sourceCampaignLabel, cleanField } from "../utils";
import Avatar from "./Avatar";
import ClassificationBadge from "./ClassificationBadge";
import DupBadge from "./DupBadge";

// Kanban pipeline board (brandon dark-glass, Round 2). One column per pipeline
// status; HTML5 drag-and-drop moves a card to another column, which calls the
// EXISTING status-change path via the onStatusChange prop (no mutation here).
//
// Columns: every active status left→right, then the terminal columns (Closed,
// Lost) de-emphasised at the end — still real drop targets. The table view stays
// the default elsewhere; this is the opt-in "Pipeline" toggle.
const TERMINAL = ["Closed", "Lost"];
const DAY_MS = 86400000;

// Attempt dots — mirrors DueTodayCard/NotesHistory's renderer so the pipeline
// card stays in lockstep: `total` = max(threshold, attempts) dots, filled (danger)
// up to `attempts`, the rest hollow. attemptDotsInfo returns null | { attempts,
// threshold } (threshold may be null → render the raw count with no cap).
function AttemptDots({ attempts, threshold }) {
  const total = Math.max(threshold || 0, attempts || 0);
  if (!total) return null;
  return (
    <span
      title={`${attempts}${threshold ? ` / ${threshold}` : ""} attempts`}
      style={{ display: "inline-flex", alignItems: "center", gap: 3, flexShrink: 0 }}
    >
      {Array.from({ length: total }).map((_, i) => (
        <span
          key={i}
          style={{
            width: 6,
            height: 6,
            borderRadius: "50%",
            background: i < attempts ? "var(--danger, #DC2626)" : "var(--border-strong, #E5E7EB)",
          }}
        />
      ))}
    </span>
  );
}

function LeadCard({ lead, fu, isMobile, onOpenLead, flattened, dragRef, justDragged }) {
  const source = cleanField(lead.source);
  const sourceLabel = source ? sourceCampaignLabel(source) : null;

  // Days since last real contact (from the followup record). null → omit.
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
        <span
          style={{
            flex: 1,
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            fontSize: 13,
            fontWeight: 700,
            color: "var(--text, #111)",
          }}
        >
          {lead.name || "—"}
        </span>
        <ClassificationBadge value={lead.classification} />
        <DupBadge lead={lead} />
      </div>

      {/* Row 2: source chip */}
      {sourceLabel && (
        <div style={{ marginTop: 7 }}>
          <span
            style={{
              display: "inline-block",
              maxWidth: "100%",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              verticalAlign: "bottom",
              fontSize: 11,
              fontWeight: 600,
              padding: "2px 8px",
              borderRadius: 999,
              background: "var(--surface-2, #F3F4F6)",
              color: "var(--text-muted, #6B7280)",
              border: "1px solid var(--border, #EBEBEB)",
            }}
          >
            {sourceLabel}
          </span>
        </div>
      )}

      {/* Row 3: days-since-contact + attempt dots */}
      {hasMeta && (
        <div style={{ marginTop: 7, display: "flex", alignItems: "center", gap: 8 }}>
          {daysLabel != null && (
            <span
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: overdue ? "var(--danger, #DC2626)" : "var(--text-muted, #6B7280)",
              }}
            >
              {daysLabel}
            </span>
          )}
          {dots && <AttemptDots attempts={dots.attempts || 0} threshold={dots.threshold} />}
        </div>
      )}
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

  // Column order: active statuses (in STATUSES order) first, then the terminal
  // columns that actually exist, de-emphasised at the end.
  const activeStatuses = STATUSES.filter((s) => !TERMINAL.includes(s));
  const columns = [...activeStatuses, ...TERMINAL.filter((s) => STATUSES.includes(s))];

  // Bucket leads by status, preserving the incoming (already-sorted) order. A
  // lead whose status matches no column is dropped silently (never crashes).
  const buckets = {};
  columns.forEach((s) => { buckets[s] = []; });
  for (const lead of leads) {
    if (buckets[lead.status]) buckets[lead.status].push(lead);
  }

  // Flattened board order (column-by-column, top-to-bottom) for modal prev/next.
  const flattened = columns.flatMap((s) => buckets[s]);

  const fuFor = (lead) =>
    followupsView ? followupsView.get(String(lead.id)) || null : null;

  return (
    <div
      style={{
        display: "flex",
        gap: 12,
        overflowX: "auto",
        paddingBottom: 10,
        alignItems: "flex-start",
      }}
    >
      {columns.map((status) => {
        const cfg = STATUS_CONFIG[status] || {};
        const accent = solidChipStyle(cfg);
        const colLeads = buckets[status];
        const isTerminal = TERMINAL.includes(status);
        const isOver = dragOverStatus === status;
        return (
          <div
            key={status}
            className="b-glass"
            onDragOver={(e) => {
              if (isMobile) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (dragOverStatus !== status) setDragOverStatus(status);
            }}
            onDragLeave={(e) => {
              // Only clear when the pointer truly leaves the column (not a child).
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
            style={{
              flex: isMobile
                ? "0 0 280px"
                : isTerminal
                  ? "0 0 240px"
                  : "0 0 300px",
              background: isOver ? "var(--surface-3, #ECECEC)" : "var(--surface, #F7F7F5)",
              border: `1px solid ${isOver ? "var(--accent, #C9A96E)" : "var(--border, #EBEBEB)"}`,
              borderRadius: isMobile ? "var(--radius-card, 12px)" : "var(--radius-card, 16px)",
              padding: 10,
              opacity: isTerminal ? 0.78 : 1,
              transition: "background 120ms ease, border-color 120ms ease",
            }}
          >
            {/* Column header: status dot + muted uppercase label + count pill */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                marginBottom: 10,
                padding: "2px 2px 0",
              }}
            >
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  flexShrink: 0,
                  background: accent.background,
                  border: accent.border,
                }}
              />
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  fontSize: 11,
                  fontWeight: 600,
                  letterSpacing: "0.5px",
                  textTransform: "uppercase",
                  color: "var(--text-muted, #6B7280)",
                }}
              >
                {status}
              </span>
              <span
                style={{
                  flexShrink: 0,
                  minWidth: 20,
                  textAlign: "center",
                  fontSize: 11,
                  fontWeight: 700,
                  padding: "1px 7px",
                  borderRadius: 999,
                  background: "var(--surface-3, #ECECEC)",
                  color: "var(--text-muted, #666)",
                }}
              >
                {colLeads.length}
              </span>
            </div>

            {/* Column body — scrolls vertically if tall */}
            <div
              style={{
                maxHeight: "calc(100vh - 260px)",
                overflowY: "auto",
              }}
            >
              {colLeads.map((lead) => (
                <LeadCard
                  key={lead.id}
                  lead={lead}
                  fu={fuFor(lead)}
                  isMobile={isMobile}
                  onOpenLead={onOpenLead}
                  flattened={flattened}
                  dragRef={dragRef}
                  justDragged={justDragged}
                />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
