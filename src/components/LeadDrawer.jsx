import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { STATUSES, STATUS_CONFIG, CLASSIFICATION_CONFIG, calendarTriggerStatus, statusRoles } from "../constants";
import { branding, hasFeature } from "../config";
import { suggestClassification } from "../suggestClassification";
import { isNoAnswerNote, noAnswerChipVisible, attemptDotsInfo } from "../followups";
import { t } from "../labels";
import { leadWhen, relDate, isValidEmail, isValidPhone, cleanField, waNumber, emailHref, emailOpensNewTab, sourceCampaignLabel } from "../utils";
import { appendNote } from "../notesFormat";
import { solidChipStyle, hollowChipStyle } from "../themeColors";
import Avatar from "./Avatar";
import AnaToggle from "./AnaToggle";
import LeadConversation from "./LeadConversation";
import NotesHistory from "./NotesHistory";
import ClassificationSelect from "./ClassificationSelect";
import FollowUpScheduler from "./FollowUpScheduler";
import DuplicateCandidates from "./DuplicateCandidates";
import MergedRecords from "./MergedRecords";
import MergedNotes from "./MergedNotes";
import NextActions from "./NextActions";
import ActivityTimeline from "./ActivityTimeline";
import useIsMobile from "../useIsMobile";

// Per-client WhatsApp message for the "Sem resposta" button (empty when the
// client hasn't configured one → the button is hidden).
const WA_NO_ANSWER = branding.noAnswerMessage || "";
const TEXT_KEYS = ["name", "email", "phone", "budget", "intention", "area", "manual_notes"];
const SAVE_DEBOUNCE = 900;

const fieldInput = {
  width: "100%", boxSizing: "border-box", border: "1px solid var(--border, #E5E5E5)", borderRadius: 10,
  padding: "9px 12px", fontSize: 13, color: "var(--text, #111)", background: "var(--surface-2, white)", outline: "none", fontFamily: "inherit",
};
const fieldLabel = { fontSize: 10, color: "var(--text-muted, #888)", textTransform: "uppercase", letterSpacing: "0.5px", margin: "0 0 5px" };

export default function LeadDrawer({ lead, onClose, onUpdate, onDelete, onRequestMeeting, candidates, onMerge, onUnmerge, followup, onLogNoAnswer, onLogNoAnswerEmail, onDeleteAttempt, leadActions, contactLog, onActionCreate, onActionEdit, onActionComplete, onActionDelete, archiveEnabled, isArchived, onArchive, onUnarchive, isUnsubscribed = false, modal = false, onPrev, onNext, navInfo }) {
  // brandon renders the lead as a centered glass modal; every other client keeps
  // the right-side drawer. `modal` is the single gate: when false the markup and
  // styles below are byte-identical to the original drawer. On a phone the modal
  // becomes a full-screen sheet.
  const isMobileView = useIsMobile();
  const mobileModal = modal && isMobileView;
  const [name, setName] = useState(lead.name || "");
  const [email, setEmail] = useState(lead.email || "");
  const [phone, setPhone] = useState(lead.phone || "");
  const [budget, setBudget] = useState(lead.budget || "");
  const [intention, setIntention] = useState(lead.intention || "");
  const [area, setArea] = useState(lead.area || "");
  const [status, setStatus] = useState(lead.status);
  const [classification, setClassification] = useState(lead.classification || "");
  const [manualNotes, setManualNotes] = useState(lead.manual_notes || "");
  const [deleting, setDeleting] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [save, setSave] = useState("idle"); // idle | saving | saved | error

  // Lock background scroll while the drawer is open. In an iOS standalone PWA an
  // unlocked body keeps the page scroller "attached" and steals touches from the
  // fixed overlay, which is what makes the drawer feel frozen. Restore on close.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);

  // notes (Ana's auto conversation summary) is READ-ONLY here.
  const summary = (cleanField(lead.notes) || "").trim();

  // Dedupe (merge) — all gated on the feature; off clients see none of this.
  const dedupeOn = hasFeature("dedupe");
  const mergedSecondaries = dedupeOn && lead.__merged ? (lead.mergedSecondaries || []) : [];
  const isMerged = mergedSecondaries.length > 0;
  const dupCandidates = dedupeOn ? (candidates || []) : [];
  // When merged, form answers ("summary") are shown grouped per record. Include a
  // record if it has notes OR any contact/profile value, so every raw value stays
  // visible under its source — nothing is lost when the composite shows just one.
  const answerRecords = isMerged
    ? [lead, ...mergedSecondaries.map((s) => s.lead)].filter((r) => {
        const contact = [r.phone, r.email, r.budget, r.intention].some((v) => cleanField(v));
        return (cleanField(r.notes) || "").trim() || contact;
      })
    : [];
  // Origin hint for a contact field whose displayed value was borrowed from a
  // secondary (see computeDedupe.__fieldOrigins). Null in every other case.
  const fieldOrigins = isMerged ? (lead.__fieldOrigins || {}) : {};
  const originHint = (key) => {
    const o = fieldOrigins[key];
    if (!o) return null;
    return (
      <span title={`${t("dup_from")} ${o.source}`} style={{ marginLeft: 6, fontSize: 9, fontWeight: 600, color: "var(--accent, #8A6D2F)", textTransform: "none", letterSpacing: 0 }}>
        ↳ {sourceCampaignLabel(cleanField(o.source)) || cleanField(o.source)}
      </span>
    );
  };

  // Refs so the debounced/close/unmount flush always reads current values.
  const fieldsRef = useRef({ name: lead.name || "", email: lead.email || "", phone: lead.phone || "", budget: lead.budget || "", intention: lead.intention || "", area: lead.area || "", manual_notes: lead.manual_notes || "" });
  const savedRef = useRef({ ...fieldsRef.current });
  const timerRef = useRef(null);
  const fadeRef = useRef(null);
  const aliveRef = useRef(true);
  const lastPatchRef = useRef(null); // for retry after a failed save
  const flushRef = useRef(() => {});

  const phoneOk = isValidPhone(phone);
  const emailOk = isValidEmail(email);
  const igHandle = (cleanField(lead.username) || "").replace(/^@+/, "").trim();
  const igOk = igHandle.length > 0;
  const sourceContent = (cleanField(lead.source_content) || "").trim();
  const sourceOk = /^https?:\/\//i.test(sourceContent);
  const reelUrl = (cleanField(lead.source_url) || "").trim();
  const reelOk = /^https?:\/\//i.test(reelUrl);
  // source_content used as a human label (e.g. "REEL 300K MAR"). When it's itself
  // a URL it's a legacy "shared publication" shown lower down, not a label here.
  const sourceContentLabel = sourceOk ? "" : sourceContent;
  const isAnaSubscriber = hasFeature("ana") && String(lead.source || "").startsWith("DM · ANA") && /^\d+$/.test(String(lead.id));

  const persist = async (patch) => {
    if (!patch || Object.keys(patch).length === 0) return;
    if (aliveRef.current) setSave("saving");
    const r = await onUpdate(lead.id, patch);
    if (r?.ok) {
      Object.assign(savedRef.current, patch);
      lastPatchRef.current = null;
      if (aliveRef.current) {
        setSave("saved");
        clearTimeout(fadeRef.current);
        fadeRef.current = setTimeout(() => { if (aliveRef.current) setSave("idle"); }, 1600);
      }
    } else {
      lastPatchRef.current = patch; // keep the typed values, allow retry
      if (aliveRef.current) setSave("error");
    }
  };

  // Save any text fields that differ from what's on the server.
  const flushText = () => {
    clearTimeout(timerRef.current);
    const cur = fieldsRef.current;
    const patch = {};
    for (const k of TEXT_KEYS) if (cur[k] !== savedRef.current[k]) patch[k] = cur[k];
    if (Object.keys(patch).length) persist(patch);
  };
  flushRef.current = flushText;

  const scheduleFlush = () => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => flushRef.current(), SAVE_DEBOUNCE);
  };

  // Flush a pending debounced save when the drawer unmounts.
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      clearTimeout(timerRef.current);
      clearTimeout(fadeRef.current);
      flushRef.current();
    };
  }, []);

  // Input binding: local state + ref update + debounced save; flush on blur.
  const bind = (key, val, setter) => ({
    value: val,
    onChange: (e) => { setter(e.target.value); fieldsRef.current[key] = e.target.value; scheduleFlush(); },
    onBlur: () => flushText(),
  });

  const pickStatus = (s) => {
    setStatus(s);
    // When calendar is enabled, selecting the client's meeting status opens the
    // calendar form pre-filled with the lead's current (edited) details; that
    // flow owns persisting the status. Calendar-less clients skip straight to save.
    if (hasFeature("calendar") && s === calendarTriggerStatus && onRequestMeeting) {
      onRequestMeeting({ ...lead, ...fieldsRef.current });
      return;
    }
    persist({ status: s }); // every other status saves immediately
  };

  const pickClassification = (v) => {
    setClassification(v);
    persist({ classification: v }); // A/B/C or "" (cleared)
  };

  // NotesHistory commits the whole re-serialized notes value on each add/edit/
  // delete. Persist immediately (these are discrete actions, not typing), and
  // keep the refs in sync so the close/unmount flush sees no phantom diff.
  const commitNotes = (next) => {
    setManualNotes(next);
    fieldsRef.current.manual_notes = next;
    persist({ manual_notes: next });
  };
  // Merged view: new notes append to the PRIMARY's own manual_notes (writes never
  // touch a secondary record).
  const appendNoteToPrimary = (text) => commitNotes(appendNote(manualNotes, text));

  // Next-action tracking. Completing an action marks it done AND appends a
  // "✓ {title}" entry to the notes history, so everything stays interlinked.
  const actionsOn = hasFeature("actions");
  const completeActionWithNote = async (action) => {
    const r = await onActionComplete(action.id);
    if (r?.ok) commitNotes(appendNote(manualNotes, `✓ ${action.title}`));
  };

  const handleClose = () => { clearTimeout(timerRef.current); flushText(); onClose(); };

  // Modal-only keyboard: Esc closes; ←/→ step through the filtered list (unless a
  // text field is focused). Non-modal drawer keeps no global key handler.
  useEffect(() => {
    if (!modal) return;
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); handleClose(); return; }
      const el = e.target;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if (typing) return;
      if (e.key === "ArrowLeft" && onPrev) { e.preventDefault(); onPrev(); }
      else if (e.key === "ArrowRight" && onNext) { e.preventDefault(); onNext(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modal, onPrev, onNext]);

  const retry = () => { if (lastPatchRef.current) persist(lastPatchRef.current); };

  const handleDelete = async () => {
    if (deleting) return;
    if (!window.confirm(t("d_delete_confirm"))) return;
    setDeleting(true);
    const ok = await onDelete(lead.id);
    if (ok) onClose();
    else { setDeleting(false); alert(t("d_delete_failed")); }
  };

  // Archive / unarchive (hide-without-delete). Both close the drawer on success —
  // the lead moves between the active list and the "Archived" view. Meta leads
  // can't be deleted (Meta owns the row), so Archive is their removal path; the
  // Delete button is hidden for them when the feature is on.
  const isMetaLead = String(lead.id).startsWith("l:");
  const showDelete = !archiveEnabled || !isMetaLead;

  // Meta leads' Budget/Area/Intent map to plain sheet columns when the tab has
  // them (editable), else a form-answer column wins (read-only), else there's no
  // column (disabled + hint). renderMetaField renders that 3-way gate; non-Meta
  // leads keep their normal editable inputs (Supabase writes budget_range/purpose).
  const metaFieldStyle = { ...fieldInput, background: "var(--surface-2, #FAFAF9)", color: "var(--text-muted, #555)", minHeight: 20 };
  const renderMetaField = (key, value, setter, { editable, fromForm, placeholder }) =>
    editable
      ? <input {...bind(key, value, setter)} placeholder={placeholder} style={fieldInput} />
      : <div style={metaFieldStyle} title={fromForm ? t("cls_from_form") : t("d_no_column")}>{value || "—"}</div>;
  // Follow-up cadence (brandon only; derived, read-only). Muted cadence line:
  // override > classify-deadline > "{class} · every {n} days".
  const followupCadenceOn = hasFeature("followupCadence");
  // "📞 No answer" quick-log, shared by BOTH notes views (normal + merged) so a
  // merged multi-form lead never loses the chip. Shown for every lead/status/class
  // except terminal (Closed/Lost) — see noAnswerChipVisible. Uses the live-synced
  // local `status`, so it reacts if the status changes while the drawer is open.
  const onNoAnswerChip = (onLogNoAnswer && noAnswerChipVisible(followupCadenceOn, status))
    ? () => onLogNoAnswer(lead.id) : undefined;
  // Parallel ✉️ email no-answer chip (same visibility gate). call + email on one day
  // count as a single round (the engine de-dupes by day) — see src/followups.js.
  const onNoAnswerEmailChip = (onLogNoAnswerEmail && noAnswerChipVisible(followupCadenceOn, status))
    ? () => onLogNoAnswerEmail(lead.id) : undefined;
  // Attempt dots: no-answer leads keep the threshold-capped "n / M" dots; any other
  // non-terminal lead with logged attempts shows the raw count (threshold null). Uses
  // the live-synced local `status` so it reacts to status changes while open.
  const noAnswerAttemptsInfo = followupCadenceOn ? attemptDotsInfo(followup, status) : null;
  const followupCadenceText = (fu) => {
    if (!fu) return "";
    if (fu.overridden) return t("fu_from_action");
    // Untagged (classify) leads now have a weekly cadence too — show it, still
    // flagged to classify. Classified leads show "{class} · every {n} days".
    if (fu.reason === "classify") return fu.cadenceDays
      ? `${t("fu_classify")} · ${t("fu_every")} ${fu.cadenceDays} ${t("fu_days")}`
      : t("fu_classify_within");
    if (fu.cadenceDays) return `${fu.classification} · ${t("fu_every")} ${fu.cadenceDays} ${t("fu_days")}`;
    return "";
  };
  // Keep the notes field in sync when the lead's manual_notes changes from OUTSIDE
  // the drawer (the one-click "No answer" log / an auto-downgrade note) so history
  // refreshes immediately without reopening. Gated on the cadence feature so other
  // clients' drawer behaviour is unchanged; safe because notes are committed
  // atomically here (NotesHistory), never typed char-by-char.
  useEffect(() => {
    if (!followupCadenceOn) return;
    const v = lead.manual_notes || "";
    setManualNotes(v);
    fieldsRef.current.manual_notes = v;
    savedRef.current.manual_notes = v;
  }, [lead.manual_notes, followupCadenceOn]);

  // Same for classification: an auto-downgrade (or its Undo) changes the lead's
  // class from OUTSIDE the drawer, so re-sync the local pills live — same render,
  // no reopen — exactly as if the user had picked the pill. (The attempt dots come
  // straight from the `followup` prop, so they already reset to the new chain when
  // it recomputes.) Idempotent for the user's own pick (prop settles to the same).
  useEffect(() => {
    if (!followupCadenceOn) return;
    setClassification(lead.classification || "");
  }, [lead.classification, followupCadenceOn]);

  // Status changes from OUTSIDE the drawer too: the "📞 No answer" chip auto-moves a
  // still-New lead to the no-answer status, and the list dropdown can change it while
  // the drawer is open. Re-sync the local pills live (same render, no reopen), exactly
  // like classification above. Idempotent for the user's own pick (the prop settles to
  // the same value); for a "Viewing booked" pick that is cancelled, the prop never
  // changed, so this also reverts the optimistic pill to the real status.
  useEffect(() => {
    if (!followupCadenceOn) return;
    setStatus(lead.status);
  }, [lead.status, followupCadenceOn]);

  const suggestOn = hasFeature("classSuggest");
  const suggestedClass = suggestOn ? suggestClassification(lead) : null;
  const handleArchive = async () => {
    if (archiving) return;
    setArchiving(true);
    const r = await onArchive(lead.id);
    if (r?.ok) onClose();
    else { setArchiving(false); alert(t("arch_failed")); }
  };
  const handleUnarchive = async () => {
    if (archiving) return;
    setArchiving(true);
    const r = await onUnarchive(lead.id);
    if (r?.ok) onClose();
    else { setArchiving(false); alert(t("arch_failed")); }
  };

  // The Delete button, unchanged from before. Rendered directly (no wrapper) so
  // archive-off clients are byte-identical; null for Meta leads when archive is on.
  const deleteButton = showDelete ? (
    <button onClick={handleDelete} disabled={deleting} style={{
      width: "100%", background: "var(--danger-bg, #FFF1F2)", color: "var(--danger, #DC2626)",
      border: "1px solid var(--danger-border, #FECDD3)", borderRadius: 10, padding: "11px",
      fontSize: 13, fontWeight: 600, cursor: deleting ? "not-allowed" : "pointer",
      opacity: deleting ? 0.6 : 1,
    }}>{deleting ? t("d_deleting") : t("d_delete")}</button>
  ) : null;

  // Portaled to <body> so the fixed overlay escapes the Dashboard root, which has
  // `overflow-x: hidden`. In an iOS standalone PWA a position:fixed descendant of
  // an overflow-clipped ancestor gets detached from the touch layer — the whole
  // drawer (scroll + × button) goes dead — while normal Safari/Chrome composite it
  // fine. Rendering at the body level removes that ancestor entirely.
  // Overlay + panel styles. The non-modal branch is the exact original literal, so
  // swplaces (and every drawer client) renders identically; the modal branch
  // centers a bounded glass dialog, full-screen on a phone.
  const overlayStyle = modal
    ? { position: "fixed", inset: 0, zIndex: 50, display: "flex", justifyContent: "center", alignItems: mobileModal ? "stretch" : "center", padding: mobileModal ? 0 : "24px", boxSizing: "border-box" }
    : { position: "fixed", inset: 0, zIndex: 50, display: "flex", justifyContent: "flex-end" };
  const panelStyle = modal
    ? (mobileModal
        ? { position: "relative", background: "var(--pop-bg, white)", width: "100%", height: "100%", overflowY: "auto", WebkitOverflowScrolling: "touch", overscrollBehavior: "contain", boxShadow: "var(--shadow-pop, 0 8px 40px rgba(0,0,0,0.1))", display: "flex", flexDirection: "column" }
        : { position: "relative", background: "var(--pop-bg, white)", width: "100%", maxWidth: 780, maxHeight: "92vh", borderRadius: "var(--radius-card, 18px)", overflow: "hidden", overflowY: "auto", WebkitOverflowScrolling: "touch", overscrollBehavior: "contain", boxShadow: "var(--shadow-pop, 0 24px 80px rgba(0,0,0,0.35))", display: "flex", flexDirection: "column" })
    : { position: "relative", background: "var(--pop-bg, white)", width: "100%", maxWidth: 420,
        height: "100%", overflowY: "auto", WebkitOverflowScrolling: "touch", overscrollBehavior: "contain",
        boxShadow: "var(--shadow-pop, -8px 0 40px rgba(0,0,0,0.1))",
        display: "flex", flexDirection: "column" };
  const navBtn = (enabled) => ({ background: "var(--surface-2, #F5F5F5)", border: "none", borderRadius: 8, width: 28, height: 28, fontSize: 17, lineHeight: 1, color: enabled ? "var(--text, #333)" : "var(--text-faint, #CCC)", cursor: enabled ? "pointer" : "default", display: "flex", alignItems: "center", justifyContent: "center" });
  const headerIcon = (bg) => ({ width: 34, height: 34, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", borderRadius: 10, background: bg, color: "white", textDecoration: "none", fontSize: 15 });

  return createPortal(
    <div style={overlayStyle} onClick={handleClose}>
      <div style={{ position: "absolute", inset: 0, background: "var(--overlay, rgba(0,0,0,0.3))", backdropFilter: "blur(2px)" }} />
      <div style={panelStyle} onClick={e => e.stopPropagation()}>
        <div style={{ padding: "calc(20px + env(safe-area-inset-top)) 24px 16px", borderBottom: "1px solid var(--border-soft, #F0F0F0)", position: "sticky", top: 0, background: "var(--pop-bg, white)", zIndex: 10 }}>
          {modal ? (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <button onClick={handleClose} style={{ background: "var(--surface-2, #F5F5F5)", border: "none", borderRadius: 8, width: 28, height: 28, fontSize: 16, color: "var(--text-muted, #888)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>×</button>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 12, color: "var(--text-faint, #AAA)" }}>{leadWhen(lead)}</span>
                {(onPrev || onNext) && (
                  <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <button onClick={onPrev} disabled={!onPrev} title={t("nav_prev")} style={navBtn(!!onPrev)}>‹</button>
                    {navInfo && <span style={{ fontSize: 11, color: "var(--text-faint, #AAA)", fontVariantNumeric: "tabular-nums", minWidth: 36, textAlign: "center" }}>{navInfo.index}/{navInfo.total}</span>}
                    <button onClick={onNext} disabled={!onNext} title={t("nav_next")} style={navBtn(!!onNext)}>›</button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 14 }}>
              <button onClick={handleClose} style={{ background: "var(--surface-2, #F5F5F5)", border: "none", borderRadius: 8, width: 28, height: 28, fontSize: 16, color: "var(--text-muted, #888)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>×</button>
              <span style={{ fontSize: 12, color: "var(--text-faint, #AAA)" }}>{leadWhen(lead)}</span>
            </div>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <Avatar name={name} size={48} />
            <div style={{ minWidth: 0 }}>
              {isUnsubscribed ? (
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  <h2 style={{ fontSize: 17, fontWeight: 700, color: "var(--text, #111)", margin: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{name || t("d_no_name")}</h2>
                  <span title="This lead unsubscribed from emails — excluded from all broadcasts" style={{ flexShrink: 0, fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.4px", color: "var(--text-muted, #92400E)", background: "var(--surface-inset, #FEF3C7)", border: "1px solid var(--border-soft, #FDE68A)", borderRadius: 20, padding: "2px 8px" }}>Unsubscribed</span>
                </div>
              ) : (
                <h2 style={{ fontSize: 17, fontWeight: 700, color: "var(--text, #111)", margin: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{name || t("d_no_name")}</h2>
              )}
              <p style={{ fontSize: 12, color: "var(--text-muted, #888)", margin: "3px 0 0" }}>{lead.source}</p>
              {/* Reel origin: if there's a link, the label (or "Ver reel") is the
                  clickable text; otherwise show the label as discreet text. */}
              {reelOk ? (
                <a href={reelUrl} target="_blank" rel="noopener noreferrer" style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--accent, #8A6D2F)", fontWeight: 600, textDecoration: "none", margin: "5px 0 0", minWidth: 0, maxWidth: "100%" }}>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>🎬 {sourceContentLabel || "Ver reel"}</span>
                  <span style={{ flexShrink: 0 }}>↗</span>
                </a>
              ) : sourceContentLabel ? (
                <p title={sourceContentLabel} style={{ fontSize: 12, color: "var(--accent, #8A6D2F)", fontWeight: 600, margin: "5px 0 0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>🎬 {sourceContentLabel}</p>
              ) : null}
            </div>
          </div>
          {/* Modal-only: status + classification + Call/WhatsApp/Email kept in the
              sticky header so they stay reachable while the body scrolls. */}
          {modal && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
              <span style={{ ...solidChipStyle(STATUS_CONFIG[status] || {}), padding: "4px 11px", borderRadius: 999, fontSize: 11, fontWeight: 600 }}>{status}</span>
              {classification && CLASSIFICATION_CONFIG[classification] && (
                <span style={{ ...solidChipStyle(CLASSIFICATION_CONFIG[classification]), padding: "4px 11px", borderRadius: 999, fontSize: 11, fontWeight: 600 }}>{CLASSIFICATION_CONFIG[classification].emoji} {classification}</span>
              )}
              <span style={{ flex: 1, minWidth: 8 }} />
              {phoneOk && <a href={`tel:${phone}`} title={t("act_call")} style={headerIcon("#16A34A")}>📞</a>}
              {phoneOk && <a href={`https://wa.me/${waNumber(phone)}`} target="_blank" rel="noreferrer" title={t("act_whatsapp")} style={headerIcon("#25D366")}>💬</a>}
              {emailOk && <a href={emailHref(email)} {...(emailOpensNewTab ? { target: "_blank", rel: "noopener noreferrer" } : {})} title={t("act_email")} style={headerIcon("#2563EB")}>✉️</a>}
              {igOk && <a href={`https://instagram.com/${igHandle}`} target="_blank" rel="noopener noreferrer" title={t("act_instagram")} style={headerIcon("#C13584")}>📷</a>}
            </div>
          )}
        </div>
        <div style={{ padding: "20px 24px", flex: 1, display: "flex", flexDirection: "column", gap: 20 }}>
          {!modal && ((phoneOk || emailOk || igOk) ? (
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              {phoneOk && (
                <a href={`tel:${phone}`} style={{ flex: 1, minWidth: 120, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, background: "#16A34A", color: "white", borderRadius: 12, padding: "12px", textDecoration: "none", fontSize: 13, fontWeight: 600 }}>📞 {t("act_call")}</a>
              )}
              {phoneOk && (
                <a href={`https://wa.me/${waNumber(phone)}`} target="_blank" rel="noreferrer" style={{ flex: 1, minWidth: 120, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, background: "#25D366", color: "white", borderRadius: 12, padding: "12px", textDecoration: "none", fontSize: 13, fontWeight: 600 }}>💬 {t("act_whatsapp")}</a>
              )}
              {emailOk && (
                <a href={emailHref(email)} {...(emailOpensNewTab ? { target: "_blank", rel: "noopener noreferrer" } : {})} style={{ flex: 1, minWidth: 120, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, background: "#2563EB", color: "white", borderRadius: 12, padding: "12px", textDecoration: "none", fontSize: 13, fontWeight: 600 }}>✉️ {t("act_email")}</a>
              )}
              {igOk && (
                <a href={`https://instagram.com/${igHandle}`} target="_blank" rel="noopener noreferrer" style={{ flex: 1, minWidth: 120, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, background: "linear-gradient(45deg, #F58529, #DD2A7B, #8134AF)", color: "white", borderRadius: 12, padding: "12px", textDecoration: "none", fontSize: 13, fontWeight: 600 }}>📷 {t("act_instagram")}</a>
              )}
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", background: "var(--surface-2, #F8F7F4)", color: "var(--text-faint, #AAA)", borderRadius: 12, padding: "12px", fontSize: 13, fontWeight: 500 }}>{t("no_contact")}</div>
          ))}
          {isAnaSubscriber && (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, background: "var(--surface-2, #F8F7F4)", borderRadius: 12, padding: "12px 14px" }}>
              <div style={{ minWidth: 0 }}>
                <p style={{ fontSize: 13, fontWeight: 600, color: "var(--text, #111)", margin: 0 }}>Assistente Ana</p>
                <p style={{ fontSize: 11, color: "var(--text-muted, #888)", margin: "2px 0 0" }}>Desliga para responderes tu (a Ana fica em silêncio no Instagram).</p>
              </div>
              <AnaToggle subscriberId={String(lead.id)} />
            </div>
          )}
          {/* Possible-duplicate candidates (merge) + merged-records (unmerge) */}
          {dupCandidates.length > 0 && (
            <DuplicateCandidates self={lead} candidates={dupCandidates} onMerge={onMerge} />
          )}
          {isMerged && (
            <MergedRecords primary={lead} secondaries={mergedSecondaries} onUnmerge={onUnmerge} />
          )}
          {/* Editable details (auto-save) */}
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div>
              <p style={fieldLabel}>{t("d_name")}</p>
              {lead.name_editable === false
                ? <div style={metaFieldStyle} title={t("d_name_derived")}>{name || "—"}</div>
                : <input {...bind("name", name, setName)} placeholder={t("nl_name_ph")} style={fieldInput} />}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div>
                <p style={fieldLabel}>{t("d_email")}{originHint("email")}</p>
                {lead.email_editable === false
                  ? <div style={metaFieldStyle} title={t("d_no_column")}>{email || "—"}</div>
                  : <input {...bind("email", email, setEmail)} placeholder="email@…" style={fieldInput} />}
              </div>
              <div>
                <p style={fieldLabel}>{t("d_phone")}{originHint("phone")}</p>
                {isMetaLead
                  ? renderMetaField("phone", phone, setPhone, { editable: lead.phone_editable, fromForm: false, placeholder: "+351…" })
                  : lead.phone_editable === false
                    ? <div style={metaFieldStyle} title={t("d_not_stored")}>{phone || "—"}</div>
                    : <input {...bind("phone", phone, setPhone)} placeholder="+351…" style={fieldInput} />}
              </div>
              <div>
                <p style={fieldLabel}>{t("d_budget")}{originHint("budget")}</p>
                {isMetaLead
                  ? renderMetaField("budget", budget, setBudget, { editable: lead.budget_editable, fromForm: false, placeholder: t("d_budget_ph") })
                  : <input {...bind("budget", budget, setBudget)} placeholder="ex. 300k–500k" style={fieldInput} />}
              </div>
              <div>
                <p style={fieldLabel}>{t("d_intention")}{originHint("intention")}</p>
                {isMetaLead
                  ? renderMetaField("intention", intention, setIntention, { editable: lead.intention_editable, fromForm: lead.intention_from_form, placeholder: t("d_intention_ph") })
                  : <input {...bind("intention", intention, setIntention)} placeholder="ex. investir" style={fieldInput} />}
              </div>
              {isMetaLead && (
                <div>
                  <p style={fieldLabel}>{t("d_area")}</p>
                  {renderMetaField("area", area, setArea, { editable: lead.area_editable, fromForm: lead.area_from_form, placeholder: t("d_area_ph") })}
                </div>
              )}
            </div>
          </div>
          {/* Derived follow-up (brandon only; read-only, never stored/editable). */}
          {followupCadenceOn && followup && (
            <div style={{ display: "flex", gap: 10 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={fieldLabel}>{t("d_last_contacted")}</p>
                <div style={{ ...fieldInput, background: "var(--surface-2, #FAFAF9)", color: "var(--text-muted, #555)" }}>
                  {followup.lastContacted ? relDate(new Date(followup.lastContacted).toISOString()) : t("fu_none")}
                </div>
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={fieldLabel}>{t("d_next_followup")}</p>
                <div style={{ ...fieldInput, background: "var(--surface-2, #FAFAF9)", color: followup.isOverdue ? "var(--danger, #DC2626)" : "var(--text-muted, #555)" }}>
                  {followup.nextFollowUp ? relDate(new Date(followup.nextFollowUp).toISOString()) : "—"}
                </div>
                <p style={{ fontSize: 10, color: "var(--text-faint, #AAA)", margin: "4px 0 0" }}>{followupCadenceText(followup)}</p>
              </div>
            </div>
          )}
          <div>
            <p style={{ fontSize: 10, color: "var(--text-muted, #888)", textTransform: "uppercase", letterSpacing: "0.5px", margin: "0 0 10px" }}>{t("d_status")}</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {STATUSES.map(s => {
                const c = STATUS_CONFIG[s]; const active = status === s;
                const chip = active ? solidChipStyle(c) : null;
                return <button key={s} onClick={() => pickStatus(s)} style={{ padding: "7px 14px", borderRadius: 20, fontSize: 12, fontWeight: 500, border: `1.5px solid ${active ? c.dot : "var(--border, #E5E5E5)"}`, background: active ? chip.background : "var(--surface-2, white)", color: active ? chip.color : "var(--text-muted, #555)", cursor: "pointer" }}>{s}</button>;
              })}
            </div>
            {statusRoles.noAnswer && status === statusRoles.noAnswer && phoneOk && WA_NO_ANSWER && (
              <a href={`https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(WA_NO_ANSWER)}`} target="_blank" rel="noopener noreferrer" style={{
                display: "flex", alignItems: "center", justifyContent: "center", gap: 8, marginTop: 12,
                background: "#25D366", color: "white", borderRadius: 10, padding: "11px", textDecoration: "none",
                fontSize: 13, fontWeight: 600,
              }}>{t("d_send_whatsapp")}</a>
            )}
          </div>
          {/* Next action — placed right after status (the "what's next" layer). */}
          {actionsOn && (
            <NextActions
              actions={leadActions || []}
              contactLog={contactLog || []}
              onCreate={onActionCreate}
              onComplete={completeActionWithNote}
              onEdit={onActionEdit}
              onDelete={onActionDelete}
            />
          )}
          {lead.classification_editable && (
            <div>
              <p style={{ fontSize: 10, color: "var(--text-muted, #888)", textTransform: "uppercase", letterSpacing: "0.5px", margin: "0 0 10px" }}>{t("d_classification")}</p>
              {/* Suggested chip (from the form Intent) — only when unclassified.
                  Suggests, never auto-assigns; Applying writes it the normal way,
                  which clears the suggestion (a set classification wins). */}
              {suggestedClass && !classification && (
                <button type="button" onClick={() => pickClassification(suggestedClass)} style={{
                  display: "inline-flex", alignItems: "center", gap: 8, marginBottom: 10, cursor: "pointer",
                  background: "transparent", ...hollowChipStyle(CLASSIFICATION_CONFIG[suggestedClass] || { text: "#555", border: "#E5E5E5" }),
                  borderRadius: 999, padding: "5px 11px", fontSize: 12,
                }}>
                  <span>{t("cls_suggested")}: {suggestedClass} {(CLASSIFICATION_CONFIG[suggestedClass] || {}).emoji} <span style={{ color: "var(--text-muted, #999)" }}>({t("cls_from_form")})</span></span>
                  <span style={{ fontWeight: 700, color: "var(--text, #111)" }}>{t("cls_apply")}</span>
                </button>
              )}
              <ClassificationSelect value={classification} onChange={pickClassification} />
            </div>
          )}
          {/* Legacy "Schedule follow-up" — removed for brandon (followupCadence on);
              "Next action" is the only way to schedule now. Other clients keep it. */}
          {hasFeature("followups") && !followupCadenceOn && <FollowUpScheduler lead={lead} />}
          {/* Form answers / summary. Merged → grouped per record; else the single summary. */}
          {isMerged ? (
            answerRecords.length > 0 && (
              <div>
                <p style={{ fontSize: 10, color: "var(--text-muted, #888)", textTransform: "uppercase", letterSpacing: "0.5px", margin: "0 0 8px" }}>{t("merged_answers")}</p>
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {answerRecords.map((r) => {
                    const contact = [cleanField(r.phone), cleanField(r.email), cleanField(r.budget), cleanField(r.intention)].filter(Boolean).join(" · ");
                    const notes = (cleanField(r.notes) || "").trim();
                    return (
                      <div key={String(r.id)}>
                        <p style={{ fontSize: 11, fontWeight: 600, color: "var(--accent, #8A6D2F)", margin: "0 0 4px" }}>{cleanField(r.source)}</p>
                        {contact && <p style={{ fontSize: 12, color: "var(--text-muted, #888)", margin: "0 0 4px" }}>{contact}</p>}
                        {notes && <div style={{ background: "var(--surface-2, #FAFAF9)", border: "1px solid var(--border-soft, #F0F0F0)", borderRadius: 10, padding: "12px 14px", fontSize: 13, color: "var(--text-muted, #666)", fontStyle: "italic", lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{notes}</div>}
                      </div>
                    );
                  })}
                </div>
              </div>
            )
          ) : (
            summary && (
              <div>
                <p style={{ fontSize: 10, color: "var(--text-muted, #888)", textTransform: "uppercase", letterSpacing: "0.5px", margin: "0 0 8px" }}>{t("d_summary")}</p>
                <div style={{ background: "var(--surface-2, #FAFAF9)", border: "1px solid var(--border-soft, #F0F0F0)", borderRadius: 10, padding: "12px 14px", fontSize: 13, color: "var(--text-muted, #666)", fontStyle: "italic", lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{summary}</div>
              </div>
            )
          )}
          {/* Activity feed (modal/brandon only): dated notes + status-change actions,
              merged newest-first. Read-only overview above the editable notes. */}
          {modal && <ActivityTimeline notes={manualNotes} contactLog={contactLog || []} />}
          {isMerged ? (
            <MergedNotes
              primaryNotes={manualNotes}
              secondaries={mergedSecondaries.map((s) => s.lead)}
              onAppend={appendNoteToPrimary}
              busy={save === "saving"}
              onNoAnswer={onNoAnswerChip}
              onNoAnswerEmail={onNoAnswerEmailChip}
              attemptsInfo={noAnswerAttemptsInfo}
            />
          ) : (
            <NotesHistory
              value={manualNotes}
              onChange={commitNotes}
              busy={save === "saving"}
              onNoAnswer={onNoAnswerChip}
              onNoAnswerEmail={onNoAnswerEmailChip}
              attemptsInfo={noAnswerAttemptsInfo}
              onNoteDeleted={followupCadenceOn && onDeleteAttempt ? (entry) => { if (entry && entry.dated && isNoAnswerNote(entry.text)) onDeleteAttempt(lead.id, entry.stamp); } : undefined}
            />
          )}
          {sourceOk && (
            <div>
              <p style={{ fontSize: 10, color: "var(--text-muted, #888)", textTransform: "uppercase", letterSpacing: "0.5px", margin: "0 0 6px" }}>{t("d_source_post")}</p>
              <a href={sourceContent} target="_blank" rel="noopener noreferrer" style={{
                display: "flex", alignItems: "center", gap: 8, background: "var(--surface-2, #F8F7F4)", borderRadius: 10,
                padding: "10px 12px", textDecoration: "none", fontSize: 12, color: "var(--accent, #8A6D2F)", fontWeight: 600, wordBreak: "break-all",
              }}>{t("d_view_shared")}</a>
            </div>
          )}
          {hasFeature("ana") && <LeadConversation lead={lead} />}
          {/* Delete stays exactly as before; when archive is OFF this renders the
              bare button (no wrapper) so those clients are byte-identical. */}
          {deleteButton}
          {/* Archive (hide-without-delete) — only for clients with the feature. For
              Meta leads it REPLACES Delete above (showDelete false); Supabase leads
              keep both. Sits below Delete as the softer, reversible removal. */}
          {archiveEnabled && (isArchived ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <button onClick={handleUnarchive} disabled={archiving} style={{
                width: "100%", background: "var(--ok-bg, #F0FDF4)", color: "var(--ok, #15803D)",
                border: "1px solid var(--ok-border, #BBF7D0)", borderRadius: 10, padding: "11px",
                fontSize: 13, fontWeight: 600, cursor: archiving ? "not-allowed" : "pointer",
                opacity: archiving ? 0.6 : 1,
              }}>{archiving ? t("arch_working") : t("arch_unarchive")}</button>
              <p style={{ fontSize: 11, color: "var(--text-muted, #999)", margin: "0 2px", lineHeight: 1.5 }}>{t("arch_archived_hint")}</p>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <button onClick={handleArchive} disabled={archiving} style={{
                width: "100%", background: "var(--surface-2, #F8F7F4)", color: "var(--text-muted, #57534E)",
                border: "1px solid var(--border, #E7E5E4)", borderRadius: 10, padding: "11px",
                fontSize: 13, fontWeight: 600, cursor: archiving ? "not-allowed" : "pointer",
                opacity: archiving ? 0.6 : 1,
              }}>{archiving ? t("arch_working") : t("arch_archive")}</button>
              <p style={{ fontSize: 11, color: "var(--text-muted, #999)", margin: "0 2px", lineHeight: 1.5 }}>{t("arch_hint")}</p>
            </div>
          ))}
        </div>
        {/* Auto-save indicator (replaces the old Guardar/Cancelar buttons) */}
        <div style={{ padding: "12px 24px calc(12px + env(safe-area-inset-bottom))", borderTop: "1px solid var(--border-soft, #F0F0F0)", position: "sticky", bottom: 0, background: "var(--pop-bg, white)" }}>
          {save === "error" ? (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <span style={{ fontSize: 12, color: "var(--danger, #BE123C)", fontWeight: 500 }}>{t("save_failed")}</span>
              <button onClick={retry} style={{ fontSize: 12, fontWeight: 600, color: "var(--text, #111)", background: "var(--surface-2, white)", border: "1px solid var(--border, #E5E5E5)", borderRadius: 8, padding: "6px 12px", cursor: "pointer" }}>{t("save_retry")}</button>
            </div>
          ) : (
            <span style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6, color: save === "saved" ? "var(--ok, #15803D)" : "var(--text-faint, #AAA)", transition: "color 0.2s" }}>
              {save === "saving" ? t("save_saving") : save === "saved" ? t("save_saved") : t("save_auto")}
            </span>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
