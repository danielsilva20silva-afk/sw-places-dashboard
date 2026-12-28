import { useState, useMemo } from "react";
import { createPortal } from "react-dom";
import { GOLD, STATUSES } from "../constants";
import * as api from "../api";
import { CONDITION_FIELDS, OPERATOR_LABELS, fieldDef, matchCount } from "../../api/_adapters/emailSegments";
import { selectChevron } from "../selectStyle";

// Create / edit a custom audience segment for the brandon Emails tab: a name plus a
// list of conditions combined with AND, with a live "X emailable leads match" count.
// Glass style reusing the same scrim + surface tokens as CampaignModal (foreground
// separates cleanly). The evaluation is the SAME pure matcher the server uses, so
// the count shown here equals the count a campaign to this segment will reach.

const muted = "var(--text-muted, #6B6B6B)";
const faint = "var(--text-faint, #AEAEAE)";
const inputStyle = {
  width: "100%", boxSizing: "border-box", border: "1px solid var(--border, #E0DCD2)",
  borderRadius: 10, padding: "9px 12px", fontSize: 13, outline: "none",
  color: "var(--text, #111)", background: "var(--surface-2, #fff)", fontFamily: "inherit",
};
const labelStyle = { fontSize: 10.5, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px", color: faint, margin: "0 0 6px", display: "block" };

// Status options come from the client config (CONDITION_FIELDS leaves them empty, as
// they're not intrinsic to the pure adapter). Everything else carries its own options.
function optionsFor(field) {
  if (field === "status") return STATUSES.map((v) => ({ value: v, label: v }));
  return fieldDef(field)?.options || [];
}

// A sensible default value when a field (or the whole condition) is first chosen, so
// the row is always valid: enum/bool → first option, number → a round default.
function defaultValueFor(field) {
  const def = fieldDef(field);
  if (!def) return "";
  if (def.type === "number") return 30;
  const opts = optionsFor(field);
  return opts.length ? opts[0].value : "";
}
const newCondition = (field = "class") => ({ field, op: fieldDef(field)?.ops[0] || "is", value: defaultValueFor(field) });

export default function SegmentModal({ leads, suppressed, initial, onClose, onSaved }) {
  const [name, setName] = useState(initial?.name || "");
  const [conditions, setConditions] = useState(() =>
    Array.isArray(initial?.conditions) && initial.conditions.length ? initial.conditions.map((c) => ({ ...c })) : [newCondition()]
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  const count = useMemo(() => matchCount(leads, suppressed, conditions), [leads, suppressed, conditions]);

  const setCond = (i, patch) => setConditions((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const onFieldChange = (i, field) => setCond(i, newCondition(field)); // reset op + value to valid defaults
  const onOpChange = (i, op) => setCond(i, { op });
  const onValueChange = (i, value) => setCond(i, { value });
  const addCond = () => setConditions((cs) => (cs.length >= 10 ? cs : [...cs, newCondition()]));
  const removeCond = (i) => setConditions((cs) => (cs.length <= 1 ? cs : cs.filter((_, j) => j !== i)));

  const canSave = name.trim().length > 0 && !busy;

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const saved = await api.saveEmailSegment({ id: initial?.id, name: name.trim(), conditions });
      onSaved?.(saved);
    } catch (e) {
      setErr(e.message || "Couldn't save the segment.");
      setBusy(false);
    }
  };

  return createPortal(
    <div onClick={onClose} style={overlay}>
      <div onClick={(e) => e.stopPropagation()} style={sheet}>
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "18px 22px", borderBottom: "1px solid var(--border-soft, #EFEBE3)" }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>{initial ? "Edit segment" : "New segment"}</h2>
          <button onClick={onClose} aria-label="Close" style={{ border: "none", background: "transparent", cursor: "pointer", fontSize: 20, color: muted, lineHeight: 1 }}>×</button>
        </div>

        {/* Body */}
        <div style={{ overflowY: "auto", padding: "20px 22px", display: "flex", flexDirection: "column", gap: 18, minHeight: 0 }}>
          <div>
            <label style={labelStyle}>Segment name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cold leads in Vilamoura" style={inputStyle} autoFocus />
          </div>

          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <label style={{ ...labelStyle, margin: 0 }}>Conditions · all must match</label>
              <button onClick={addCond} disabled={conditions.length >= 10} style={{ border: "none", background: "transparent", color: conditions.length >= 10 ? faint : "var(--accent, #8A6D2F)", cursor: conditions.length >= 10 ? "default" : "pointer", fontSize: 12, fontWeight: 600, padding: 0 }}>+ Add condition</button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {conditions.map((c, i) => {
                const def = fieldDef(c.field);
                const isNumber = def?.type === "number";
                const opts = optionsFor(c.field);
                return (
                  <div key={i} style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    {i > 0 && <span style={{ fontSize: 10.5, fontWeight: 700, color: faint, width: 26, flexShrink: 0 }}>AND</span>}
                    {i === 0 && <span style={{ fontSize: 10.5, fontWeight: 700, color: faint, width: 26, flexShrink: 0 }}>IF</span>}
                    <select value={c.field} onChange={(e) => onFieldChange(i, e.target.value)} style={{ ...inputStyle, flex: "1 1 130px", width: "auto", cursor: "pointer", ...selectChevron }}>
                      {CONDITION_FIELDS.map((f) => <option key={f.field} value={f.field}>{f.label}</option>)}
                    </select>
                    <select value={c.op} onChange={(e) => onOpChange(i, e.target.value)} style={{ ...inputStyle, flex: "0 1 92px", width: "auto", cursor: "pointer", ...selectChevron }}>
                      {(def?.ops || ["is"]).map((op) => <option key={op} value={op}>{OPERATOR_LABELS[op] || op}</option>)}
                    </select>
                    {isNumber ? (
                      <input type="number" min="0" value={c.value} onChange={(e) => onValueChange(i, e.target.value === "" ? "" : Number(e.target.value))} style={{ ...inputStyle, flex: "1 1 90px", width: "auto" }} />
                    ) : (
                      <select value={String(c.value)} onChange={(e) => {
                        // keep booleans boolean (hasEmail) so the stored value round-trips cleanly
                        const raw = e.target.value;
                        const match = opts.find((o) => String(o.value) === raw);
                        onValueChange(i, match ? match.value : raw);
                      }} style={{ ...inputStyle, flex: "1 1 130px", width: "auto", cursor: "pointer", ...selectChevron }}>
                        {opts.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
                      </select>
                    )}
                    <button onClick={() => removeCond(i)} disabled={conditions.length <= 1} aria-label="Remove condition" style={{ border: "none", background: "transparent", color: conditions.length <= 1 ? "var(--border, #E0DCD2)" : faint, cursor: conditions.length <= 1 ? "default" : "pointer", fontSize: 16, lineHeight: 1, padding: "0 2px", flexShrink: 0 }}>×</button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Live match count */}
          <div style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "12px 14px", borderRadius: 12, background: "var(--surface-inset, #F4F1EB)", border: "1px solid var(--border-soft, #ECE8E0)" }}>
            <span style={{ fontSize: 22, fontWeight: 700, color: "var(--text, #111)", lineHeight: 1 }}>{count}</span>
            <span style={{ fontSize: 12.5, color: muted }}>emailable {count === 1 ? "lead matches" : "leads match"} these conditions.</span>
          </div>
        </div>

        {/* Footer */}
        <div style={{ borderTop: "1px solid var(--border-soft, #EFEBE3)", padding: "14px 22px", display: "flex", flexDirection: "column", gap: 10 }}>
          {err && (
            <div style={{ fontSize: 12.5, fontWeight: 500, color: "var(--danger, #B91C1C)", background: "var(--danger-bg, #FEF6F6)", border: "1px solid var(--danger-border, #F3D9D9)", borderRadius: 10, padding: "8px 12px" }}>{err}</div>
          )}
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            <button onClick={onClose} disabled={busy} style={btn(false, busy)}>Cancel</button>
            <button onClick={save} disabled={!canSave} style={btn(true, !canSave)}>{busy ? "Saving…" : initial ? "Save changes" : "Create segment"}</button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

// Scrim + surface reuse the same tokens as CampaignModal / LeadDrawer so the modal
// reads clearly as foreground: --overlay dims the page, a firm blur drops it to
// texture, and the sheet sits on the solid --pop-bg with --shadow-pop elevation.
const overlay = {
  position: "fixed", inset: 0, zIndex: 300, background: "var(--overlay, rgba(10,8,6,0.55))",
  backdropFilter: "blur(6px)", WebkitBackdropFilter: "blur(6px)",
  display: "flex", alignItems: "center", justifyContent: "center", padding: 16,
};
const sheet = {
  background: "var(--pop-bg, #fff)", border: "1px solid var(--border, #E6E2DA)", borderRadius: 18,
  boxShadow: "var(--shadow-pop, 0 24px 80px rgba(0,0,0,0.28))",
  width: "min(560px, 100%)", maxHeight: "92vh", display: "flex", flexDirection: "column", overflow: "hidden",
};
function btn(primary, disabled) {
  return {
    border: primary ? "none" : "1px solid var(--border, #E0DCD2)",
    background: primary ? (disabled ? "var(--surface-inset, #E7E3DB)" : GOLD) : "var(--surface-2, #fff)",
    color: primary ? (disabled ? faint : "#1a1505") : "var(--text-muted, #555)",
    cursor: disabled ? "not-allowed" : "pointer", borderRadius: 10, padding: "9px 16px",
    fontSize: 13, fontWeight: 650, whiteSpace: "nowrap",
  };
}
