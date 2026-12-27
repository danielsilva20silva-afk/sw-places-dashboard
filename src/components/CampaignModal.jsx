import { useState, useMemo } from "react";
import { createPortal } from "react-dom";
import { GOLD } from "../constants";
import * as api from "../api";

// New-campaign flow for the brandon Emails tab: pick a segment (live recipient
// count), compose (subject + intro + 3–5 property cards), preview the real email
// HTML, then Send test or Send to segment (with a confirm step). Glass style,
// theme-aware. The actual send is a user action (button) — never automatic.

const muted = "var(--text-muted, #6B6B6B)";
const faint = "var(--text-faint, #AEAEAE)";
const inputStyle = {
  width: "100%", boxSizing: "border-box", border: "1px solid var(--border, #E0DCD2)",
  borderRadius: 10, padding: "9px 12px", fontSize: 13, outline: "none",
  color: "var(--text, #111)", background: "var(--surface-2, #fff)", fontFamily: "inherit",
};
const labelStyle = { fontSize: 10.5, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px", color: faint, margin: "0 0 6px", display: "block" };

const emptyProp = () => ({ photo: "", title: "", price: "", location: "", link: "" });

export default function CampaignModal({
  leads, suppressed, initialSegmentKey, segments, customSegments = [],
  onClose, onSent, recipientsForSegment, renderCampaignEmail,
}) {
  const [segmentKey, setSegmentKey] = useState(initialSegmentKey || "list:all");
  const [subject, setSubject] = useState("");
  const [intro, setIntro] = useState("");
  const [properties, setProperties] = useState([emptyProp(), emptyProp(), emptyProp()]);
  const [showPreview, setShowPreview] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null); // { kind:'ok'|'err', text }

  const recipientCount = useMemo(
    () => recipientsForSegment(leads, suppressed, segmentKey, customSegments).length,
    [leads, suppressed, segmentKey, recipientsForSegment, customSegments]
  );
  const segName = segments.find((s) => s.key === segmentKey)?.name || segmentKey;

  const cleanProps = properties.filter((p) => p.title || p.photo || p.price || p.link);
  const previewHtml = useMemo(
    () => renderCampaignEmail({ subject, intro, properties: cleanProps, unsubscribeUrl: "#preview" }).html,
    [subject, intro, cleanProps, renderCampaignEmail]
  );

  const setProp = (i, key, val) => setProperties((ps) => ps.map((p, j) => (j === i ? { ...p, [key]: val } : p)));
  const addProp = () => setProperties((ps) => (ps.length >= 5 ? ps : [...ps, emptyProp()]));
  const removeProp = (i) => setProperties((ps) => ps.filter((_, j) => j !== i));

  const canSend = subject.trim().length > 0;

  const doSend = async ({ test }) => {
    setBusy(true);
    setNote(null);
    try {
      const res = await api.sendEmailCampaign({
        test, testEmail: test ? testEmail.trim() : undefined,
        segmentKey, subject: subject.trim(), intro, properties: cleanProps,
      });
      if (test) {
        setNote({ kind: "ok", text: res.simulated ? `Test prepared (no email key configured — logged on the server).` : `Test sent (${res.sent}).` });
      } else {
        setNote({ kind: "ok", text: res.simulated ? `Prepared ${res.recipientCount} email(s) — simulated (no email key configured).` : `Sent to ${res.sent} of ${res.recipientCount}.` });
        setConfirm(false);
        setTimeout(() => onSent?.(res), 900);
      }
    } catch (e) {
      setNote({ kind: "err", text: e.message || "Send failed." });
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div onClick={onClose} style={overlay}>
      <div onClick={(e) => e.stopPropagation()} style={sheet}>
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "18px 22px", borderBottom: "1px solid var(--border-soft, #EFEBE3)" }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>New campaign</h2>
          <button onClick={onClose} aria-label="Close" style={{ border: "none", background: "transparent", cursor: "pointer", fontSize: 20, color: muted, lineHeight: 1 }}>×</button>
        </div>

        <div style={{ display: "flex", minHeight: 0, flex: 1 }}>
          {/* Compose */}
          <div style={{ flex: "1 1 50%", overflowY: "auto", padding: "20px 22px", display: "flex", flexDirection: "column", gap: 18 }}>
            <div>
              <label style={labelStyle}>Segment</label>
              <select value={segmentKey} onChange={(e) => setSegmentKey(e.target.value)} style={{ ...inputStyle, cursor: "pointer" }}>
                {segments.map((s) => <option key={s.key} value={s.key}>{s.name} ({s.emailable})</option>)}
              </select>
              <p style={{ fontSize: 12, color: muted, margin: "7px 0 0" }}>
                <strong style={{ color: "var(--text, #111)" }}>{recipientCount}</strong> emailable recipient{recipientCount === 1 ? "" : "s"} in “{segName}”.
              </p>
            </div>

            <div>
              <label style={labelStyle}>Subject</label>
              <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Three new Quinta do Lago villas this week" style={inputStyle} />
            </div>

            <div>
              <label style={labelStyle}>Intro note from Brandon</label>
              <textarea value={intro} onChange={(e) => setIntro(e.target.value)} rows={4} placeholder="A short personal note to open the email…" style={{ ...inputStyle, resize: "vertical", lineHeight: 1.6 }} />
            </div>

            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <label style={{ ...labelStyle, margin: 0 }}>Properties ({cleanProps.length})</label>
                <button onClick={addProp} disabled={properties.length >= 5} style={{ border: "none", background: "transparent", color: properties.length >= 5 ? faint : "var(--accent, #8A6D2F)", cursor: properties.length >= 5 ? "default" : "pointer", fontSize: 12, fontWeight: 600, padding: 0 }}>+ Add property</button>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {properties.map((p, i) => (
                  <div key={i} style={{ border: "1px solid var(--border-soft, #ECE8E0)", borderRadius: 12, padding: 12, display: "flex", flexDirection: "column", gap: 8, background: "var(--surface-inset, #FAF8F4)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontSize: 11, fontWeight: 600, color: faint }}>Property {i + 1}</span>
                      {properties.length > 1 && <button onClick={() => removeProp(i)} style={{ border: "none", background: "transparent", color: faint, cursor: "pointer", fontSize: 11, padding: 0 }}>Remove</button>}
                    </div>
                    <input value={p.title} onChange={(e) => setProp(i, "title", e.target.value)} placeholder="Title — e.g. Contemporary 5-bed villa" style={inputStyle} />
                    <div style={{ display: "flex", gap: 8 }}>
                      <input value={p.price} onChange={(e) => setProp(i, "price", e.target.value)} placeholder="Price — €3,250,000" style={inputStyle} />
                      <input value={p.location} onChange={(e) => setProp(i, "location", e.target.value)} placeholder="Location" style={inputStyle} />
                    </div>
                    <input value={p.photo} onChange={(e) => setProp(i, "photo", e.target.value)} placeholder="Photo URL (https://…)" style={inputStyle} />
                    <input value={p.link} onChange={(e) => setProp(i, "link", e.target.value)} placeholder="Listing link (https://…)" style={inputStyle} />
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Preview */}
          <div style={{ flex: "1 1 50%", borderLeft: "1px solid var(--border-soft, #EFEBE3)", display: "flex", flexDirection: "column", minWidth: 0, background: "var(--surface-inset, #F4F1EB)" }}>
            <div style={{ padding: "12px 18px", borderBottom: "1px solid var(--border-soft, #EFEBE3)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.5px", color: faint }}>Email preview</span>
              <button onClick={() => setShowPreview((v) => !v)} style={{ border: "none", background: "transparent", color: "var(--accent, #8A6D2F)", cursor: "pointer", fontSize: 12, fontWeight: 600, padding: 0 }}>{showPreview ? "Hide" : "Show"}</button>
            </div>
            {showPreview ? (
              <iframe title="Email preview" srcDoc={previewHtml} style={{ flex: 1, width: "100%", border: "none", background: "#F0EEEA" }} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 24, textAlign: "center", color: muted, fontSize: 13 }}>
                Press “Show” to render the exact email the recipients will get, including the unsubscribe footer.
              </div>
            )}
          </div>
        </div>

        {/* Footer actions */}
        <div style={{ borderTop: "1px solid var(--border-soft, #EFEBE3)", padding: "14px 22px", display: "flex", flexDirection: "column", gap: 10 }}>
          {note && (
            <div style={{ fontSize: 12.5, fontWeight: 500, color: note.kind === "ok" ? "#15803D" : "var(--danger, #B91C1C)", background: note.kind === "ok" ? "#F0FDF4" : "var(--danger-bg, #FEF6F6)", border: `1px solid ${note.kind === "ok" ? "#BBF7D0" : "var(--danger-border, #F3D9D9)"}`, borderRadius: 10, padding: "8px 12px" }}>{note.text}</div>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input value={testEmail} onChange={(e) => setTestEmail(e.target.value)} placeholder="you@example.com" style={{ ...inputStyle, width: 190 }} />
              <button onClick={() => doSend({ test: true })} disabled={!canSend || busy} style={btn(false, !canSend || busy)}>Send test</button>
            </div>
            <button onClick={() => setConfirm(true)} disabled={!canSend || busy || recipientCount === 0} style={btn(true, !canSend || busy || recipientCount === 0)}>
              Send to {recipientCount} recipient{recipientCount === 1 ? "" : "s"}
            </button>
          </div>
        </div>

        {/* Confirm send-to-segment */}
        {confirm && (
          <div style={overlay} onClick={() => !busy && setConfirm(false)}>
            <div onClick={(e) => e.stopPropagation()} style={{ ...sheet, maxWidth: 400, height: "auto" }}>
              <div style={{ padding: 24 }}>
                <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text, #111)", margin: "0 0 8px" }}>Send this campaign?</h3>
                <p style={{ fontSize: 13.5, color: muted, lineHeight: 1.6, margin: "0 0 18px" }}>
                  “{subject.trim() || "(no subject)"}” will be emailed to <strong style={{ color: "var(--text, #111)" }}>{recipientCount}</strong> emailable recipient{recipientCount === 1 ? "" : "s"} in “{segName}”. Each email includes an unsubscribe link. This can't be undone.
                </p>
                <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                  <button onClick={() => setConfirm(false)} disabled={busy} style={btn(false, busy)}>Cancel</button>
                  <button onClick={() => doSend({ test: false })} disabled={busy} style={btn(true, busy)}>{busy ? "Sending…" : "Send now"}</button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

// Scrim + surface reuse the same tokens as the LeadDrawer modal so the foreground
// separates cleanly: --overlay dims the page (theme-aware), a firm blur drops it to
// texture, and the sheet sits on the solid --pop-bg (NOT the translucent --surface
// that cards use) with a clear border + --shadow-pop elevation.
const overlay = {
  position: "fixed", inset: 0, zIndex: 300, background: "var(--overlay, rgba(10,8,6,0.55))",
  backdropFilter: "blur(6px)", WebkitBackdropFilter: "blur(6px)",
  display: "flex", alignItems: "center", justifyContent: "center", padding: 16,
};
const sheet = {
  background: "var(--pop-bg, #fff)", border: "1px solid var(--border, #E6E2DA)", borderRadius: 18,
  boxShadow: "var(--shadow-pop, 0 24px 80px rgba(0,0,0,0.28))",
  width: "min(920px, 100%)", height: "min(720px, 92vh)", display: "flex", flexDirection: "column", overflow: "hidden",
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
