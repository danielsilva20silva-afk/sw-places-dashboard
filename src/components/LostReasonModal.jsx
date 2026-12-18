import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { LOST_REASONS } from "../followups";
import { t } from "../labels";

// Rule 8: marking a lead "Lost" requires a reason. Small modal with a fixed
// dropdown; confirm is disabled until a reason is picked, so the reason is always
// captured. The chosen reason is stored by the caller (as a notes marker). brandon
// only — the caller gates on the followupCadence feature.
const label = { fontSize: 10, color: "#888", textTransform: "uppercase", letterSpacing: "0.5px", fontWeight: 600, display: "block", marginBottom: 6 };
const input = { width: "100%", border: "1px solid #E5E5E5", borderRadius: 10, padding: "10px 12px", fontSize: 13, outline: "none", color: "#111", boxSizing: "border-box", fontFamily: "inherit", background: "white" };

export default function LostReasonModal({ onConfirm, onClose }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  // Lock background scroll while open (same as the other portaled modals).
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);

  const confirm = async () => {
    if (!reason || busy) return;
    setBusy(true);
    try { await onConfirm(reason); } finally { setBusy(false); }
  };

  return createPortal(
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 70, background: "rgba(0,0,0,0.35)", backdropFilter: "blur(2px)", display: "flex", alignItems: "center", justifyContent: "center", padding: "calc(16px + env(safe-area-inset-top)) calc(16px + env(safe-area-inset-right)) calc(16px + env(safe-area-inset-bottom)) calc(16px + env(safe-area-inset-left))", fontFamily: "'Inter', -apple-system, sans-serif" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "white", borderRadius: 16, width: "100%", maxWidth: 380, padding: 24, boxShadow: "0 12px 48px rgba(0,0,0,0.18)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: "#111", margin: 0 }}>{t("lost_reason_title")}</h2>
          <button onClick={onClose} style={{ background: "#F5F5F5", border: "none", borderRadius: 8, width: 28, height: 28, fontSize: 16, color: "#888", cursor: "pointer" }}>×</button>
        </div>
        <p style={{ fontSize: 12, color: "#888", margin: "0 0 16px", lineHeight: 1.5 }}>{t("lost_reason_hint")}</p>
        <div style={{ marginBottom: 18 }}>
          <label style={label}>{t("d_lost_reason")}</label>
          <select value={reason} onChange={(e) => setReason(e.target.value)} style={{ ...input, cursor: "pointer" }} autoFocus>
            <option value="">—</option>
            {LOST_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={confirm} disabled={!reason || busy} style={{ flex: 1, background: reason ? "#F43F5E" : "#F3F4F6", color: reason ? "white" : "#9CA3AF", border: "none", borderRadius: 12, padding: 12, fontSize: 14, fontWeight: 600, cursor: reason && !busy ? "pointer" : "not-allowed" }}>{busy ? t("save_saving") : t("lost_reason_confirm")}</button>
          <button onClick={onClose} disabled={busy} style={{ padding: "12px 18px", border: "1px solid #E5E5E5", borderRadius: 12, fontSize: 14, color: "#555", background: "white", cursor: "pointer" }}>{t("lost_reason_cancel")}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}
