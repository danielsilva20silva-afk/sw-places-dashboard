import { useMemo } from "react";
import { parseNotes, formatStampDisplay } from "../notesFormat";
import { STATUS_CHANGE_TITLE } from "../followups";
import { STATUS_CONFIG } from "../constants";
import { solidChipStyle } from "../themeColors";
import { t } from "../labels";

// Read-only "what happened" feed for the lead modal (brandon, Round 2). It MERGES
// data that already exists — dated journal notes (which already include no-answer
// attempts + auto-downgrades) and the completed status-change actions (the contact
// log) — into one reverse-chronological list. Nothing new is stored or fetched.

const MONTHS_NUM = { "01": 1, "02": 2, "03": 3, "04": 4, "05": 5, "06": 6, "07": 7, "08": 8, "09": 9, "10": 10, "11": 11, "12": 12 };

// "DD/MM/YYYY HH:mm" (Lisbon wall-clock stamp) → a comparable epoch for ordering.
function stampToMs(stamp) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/.exec(stamp || "");
  if (!m) return 0;
  return new Date(+m[3], (MONTHS_NUM[m[2]] || 1) - 1, +m[1], +m[4], +m[5]).getTime() || 0;
}

// ISO (action done_at/created_at) → the same "DD Mon YYYY, HH:mm" label the notes use.
function isoDisplay(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const mon = (t("months_short") || [])[d.getMonth()] || "";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getDate()} ${mon} ${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function ActivityTimeline({ notes = "", contactLog = [] }) {
  const items = useMemo(() => {
    const out = [];
    for (const e of parseNotes(notes)) {
      out.push({
        kind: "note",
        ms: e.dated ? stampToMs(e.stamp) : 0,
        label: e.text,
        when: e.dated ? formatStampDisplay(e.stamp) : "",
        edited: e.edited,
      });
    }
    for (const a of contactLog || []) {
      const iso = a.done_at || a.created_at;
      const status = String(a.title || "").replace(`${STATUS_CHANGE_TITLE} `, "").trim();
      out.push({ kind: "status", ms: iso ? new Date(iso).getTime() : 0, label: status, when: isoDisplay(iso) });
    }
    // Reverse-chronological; undated legacy notes (ms 0) sink to the bottom.
    out.sort((x, y) => (y.ms || 0) - (x.ms || 0));
    return out;
  }, [notes, contactLog]);

  if (!items.length) return null;

  return (
    <div>
      <p style={{ fontSize: 10, color: "var(--text-muted, #888)", textTransform: "uppercase", letterSpacing: "0.5px", margin: "0 0 10px" }}>{t("activity_title")}</p>
      <div style={{ position: "relative", display: "flex", flexDirection: "column", gap: 2 }}>
        {items.map((it, i) => {
          const isStatus = it.kind === "status";
          const cfg = isStatus ? (STATUS_CONFIG[it.label] || {}) : null;
          const chip = cfg ? solidChipStyle(cfg) : null;
          const dotColor = isStatus ? (chip ? chip.color : "var(--accent, #8A6D2F)") : "var(--text-faint, #AAA)";
          return (
            <div key={i} style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "6px 0" }}>
              {/* Rail: dot + connector line */}
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", flexShrink: 0, alignSelf: "stretch" }}>
                <span style={{ width: 9, height: 9, borderRadius: "50%", background: dotColor, marginTop: 4, boxShadow: isStatus && chip ? `0 0 0 3px ${chip.background}` : "none" }} />
                {i < items.length - 1 && <span style={{ flex: 1, width: 2, background: "var(--border-soft, #F0F0F0)", marginTop: 3, minHeight: 10 }} />}
              </div>
              <div style={{ flex: 1, minWidth: 0, paddingBottom: 4 }}>
                <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: "var(--text, #111)", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                  {isStatus ? <span style={{ color: "var(--text-muted, #888)" }}>{t("activity_status_prefix")} </span> : null}
                  <span style={isStatus ? { fontWeight: 600 } : undefined}>{it.label || "—"}</span>
                </p>
                {it.when && <p style={{ margin: "2px 0 0", fontSize: 11, color: "var(--text-faint, #AAA)" }}>{it.when}{it.edited ? ` · ${t("notes_edited")}` : ""}</p>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
