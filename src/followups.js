// Derived follow-up cadence engine (pure, node-testable). brandon-only — the
// caller gates everything on hasFeature('followupCadence'). NOTHING is stored:
// lastContacted / nextFollowUp / the attempts counter are computed at read time
// from data we already have (the lead's notes-history timestamps, its completed
// actions, its creation date, classification and status). Imports only the shared
// action comparator (also a pure helper) so the chosen override action orders
// identically everywhere.

import { compareActions } from "./actions.js";

const DAY = 86400000;
// Normal cadence (days) by classification; the retry chain used while a lead is
// "Contacted — no answer" is longer (give the lead room between call attempts).
const CADENCE_DAYS = { A: 7, B: 28, C: 75 };
export const RETRY_DAYS = { A: 7, B: 30, C: 180 };
const UNCLASSIFIED_HOURS = 48;
// Terminal statuses (brandon): never due, and the "No answer" chip is hidden on
// them (you don't log call attempts on a Closed/Lost lead). Single source of truth.
export const TERMINAL_STATUSES = ["Closed", "Lost"];
export function isTerminalStatus(status) { return TERMINAL_STATUSES.includes(String(status || "")); }
const DEFAULT_TERMINAL = TERMINAL_STATUSES;

// The status whose cadence is the no-answer retry chain (brandon label). Overridable
// via opts.noAnswerStatus for tests.
export const NO_ANSWER_STATUS = "Contacted — no answer";

// Conventions for the "No answer" one-click log: a completed action with this exact
// title is an ATTEMPT (structured counter source); a notes-history entry with this
// exact text is the prefilled no-answer note (NOT a "real contact"). The counter is
// derived from attempt ACTIONS, never from note text.
export const ATTEMPT_TITLE = "📞 No-answer attempt";
export const PREFILLED_NO_ANSWER_NOTE = "Tried calling, no answer";
// A completed action with this title (prefix) is the STRUCTURED downgrade marker
// that anchors the attempts counter — independent of the human-readable journal
// note (which stays, but the counter never reads note text for the anchor).
export const DOWNGRADE_TITLE = "⤵️ Auto-downgrade";

// Auto-downgrade: on the 4th no-answer attempt since the last real contact, ANY
// non-terminal lead goes DIRECTLY to classification C — whether it was A, B or
// unclassified (the "" key). C is terminal for the chain (no further downgrade), so
// it maps to nothing. Normalise null/undefined classification to "" so an
// unclassified lead resolves to C / 4 rather than null. The status gate (fires on any
// non-terminal status) lives in Dashboard.jsx logNoAnswer.
const DOWNGRADE_TARGET = { A: "C", B: "C", "": "C" };
const DOWNGRADE_THRESHOLD = { A: 4, B: 4, "": 4 };
export function downgradeTarget(cls) { return DOWNGRADE_TARGET[cls || ""] || null; }
export function downgradeThreshold(cls) { return DOWNGRADE_THRESHOLD[cls || ""] || null; }

// Statuses that count as REAL CONTACT the moment the user selects them (brandon
// labels). Setting one logs a completed system action (see STATUS_CHANGE_TITLE)
// which anchors the cadence to now — next follow-up recalculates from that moment
// (A +7 / B +28 / C +75). "Contacted — no answer", "New", "Closed" and "Lost" are
// intentionally absent: selecting them logs nothing.
export const CONTACT_ANCHOR_STATUSES = ["Contacted — qualifying", "Contacted — answered", "Viewing booked"];
export function isContactAnchorStatus(status) { return CONTACT_ANCHOR_STATUSES.includes(String(status || "")); }

// Title convention for that completed system action. Recognizable as a system
// action (like ATTEMPT_TITLE / DOWNGRADE_TITLE): it anchors the cadence as a real
// completed non-attempt contact, never creates a Google event, and never appears
// as a pending task (it is completed at creation). Deleting it reverts the anchor.
export const STATUS_CHANGE_TITLE = "Status changed to";
export function statusChangeActionTitle(status) { return `${STATUS_CHANGE_TITLE} ${status}`; }

// The drawer's "📞 No answer" chip is visible for EVERY lead when the cadence
// engine is on — regardless of status (an attempt can be logged from any status).
// (The compact Today-panel button keeps its own no-answer-only gating.)
// Visible for EVERY lead when the cadence engine is on — any status, any
// classification, single-form OR merged multi-form — EXCEPT the terminal statuses
// (Closed/Lost). It depends only on the flag + status, never on merge state: that's
// what keeps merged leads (which render MergedNotes) from silently losing the chip.
export function noAnswerChipVisible(followupCadenceOn, status) {
  return !!followupCadenceOn && !isTerminalStatus(status);
}

// Attempt-dots visibility + shape, shared by the drawer notes views (NotesHistory /
// MergedNotes) and the Due-Today rows so they stay in lockstep. Dots show for ANY
// non-terminal lead that has logged attempts since its last real contact — not only
// the no-answer status — because Brandon logs the "No answer" chip from other
// statuses (e.g. "Contacted — qualifying") too and expects to see the count.
//   • NO_ANSWER_STATUS → carry the downgrade threshold cap (the "n / 4" dots), even
//     at 0 attempts — the empty threshold dots communicate the chain length.
//   • any other non-terminal status WITH attempts > 0 → carry the cap too. The
//     auto-downgrade to C now fires on ANY non-terminal status (not just no-answer),
//     so "n / 4" is meaningful everywhere. The cap is null only for C leads (terminal
//     for the chain), whose dots then render the raw count.
//   • terminal (Closed/Lost), or no followup, or other status with 0 attempts → null.
// Callers already gate on the followupCadence flag (brandon-only); the overridden
// gate (Due-Today) stays with the caller. Pure — takes the computed followup record.
export function attemptDotsInfo(followup, status) {
  if (!followup || isTerminalStatus(status)) return null;
  const attempts = followup.attempts || 0;
  const threshold = followup.attemptThreshold || null;
  if (status === NO_ANSWER_STATUS) return { attempts, threshold };
  if (attempts > 0) return { attempts, threshold };
  return null;
}

// Clicking "No answer" transitions a brand-new lead to the no-answer status (he
// tried calling a new lead and nobody picked up); any other status is unchanged.
// Returns the status to set, or null to leave it as is. newStatus defaults to the
// brandon "New" label; both are overridable for tests / other clients.
export function noAnswerStatusTransition(currentStatus, opts = {}) {
  const newStatus = opts.newStatus != null ? opts.newStatus : "New";
  const noAnswerStatus = opts.noAnswerStatus != null ? opts.noAnswerStatus : NO_ANSWER_STATUS;
  return String(currentStatus || "") === String(newStatus) ? noAnswerStatus : null;
}

// Launch floor (Europe/Lisbon day): the cadence baseline is never older than this,
// so at launch the "Due today" list drains gradually from the reset instead of
// dumping the entire historical backlog as overdue on day one. Overridable per
// call via opts.resetDate (for tests).
export const CADENCE_RESET_DATE = "2026-10-13";

// "YYYY-MM-DD" → ms at UTC midnight (comparable with the ms instants we use; the
// final overdue/today check is day-indexed in Lisbon, so midnight-UTC is fine).
function dateStrMs(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ""));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
}

// Europe/Lisbon day index (days since epoch). Mirrors utils.lisbonDayIndex;
// inlined so this module imports nothing (beyond the comparator) and stays testable.
function lisbonDayIndex(ms) {
  const s = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
  const [y, m, d] = s.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / DAY);
}

// All dated notes-history entries → [{ ms, text }], matching notesFormat's stored
// marker "[DD/MM/YYYY HH:mm]" (optionally " · editada"), Lisbon wall-clock.
const MARK_RE = /\[(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})(?: · editada)?\]/g;
function datedNoteEntries(notes) {
  const s = String(notes || "");
  const marks = [];
  let m;
  MARK_RE.lastIndex = 0;
  while ((m = MARK_RE.exec(s)) !== null) {
    marks.push({ ms: Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]), start: m.index, end: MARK_RE.lastIndex });
  }
  return marks.map((mk, i) => ({
    ms: mk.ms,
    text: s.slice(mk.end, i + 1 < marks.length ? marks[i + 1].start : s.length).trim(),
  }));
}

function latestNoteMs(notes) {
  let best = null;
  for (const e of datedNoteEntries(notes)) if (best == null || e.ms > best) best = e.ms;
  return best;
}

function toMs(v) {
  if (!v) return null;
  const t = new Date(v).getTime();
  return isNaN(t) ? null : t;
}

// created_at (full ISO) preferred, else the date column ("YYYY-MM-DD").
function creationMs(lead) {
  return toMs(lead && lead.created_at) ?? toMs(lead && lead.date);
}

// Strict total order over events by (ms, then id) so same-minute collisions are
// deterministic: an attempt logged right after a downgrade (its id sorts after the
// downgrade's) counts toward the NEW chain, while the triggering attempt (logged
// just before the downgrade) does not.
function keyCmp(a, b) {
  if (a.ms !== b.ms) return a.ms - b.ms;
  return String(a.id).localeCompare(String(b.id));
}

// Attempts since the last REAL contact, anchored on STRUCTURED markers (never note
// text). The anchor is the latest of: a manual notes entry that is NOT the
// prefilled no-answer note; a completed action that is NOT an attempt (a normal
// completed action, OR the structured downgrade action). Attempts = completed
// attempt-actions ordered strictly after that anchor.
//
// The downgrade NOTE is journal-only: the downgrade ACTION shares its minute but
// carries an id and (seconds-precision) timestamp, so it always dominates the
// note as the anchor — deleting the note never changes the counter.
export function attemptStats(lead, actions = [], cls = (lead && lead.classification) || "") {
  const list = Array.isArray(actions) ? actions : [];
  let anchor = { ms: -Infinity, id: "" };
  const bump = (k) => { if (keyCmp(k, anchor) > 0) anchor = k; };
  for (const e of datedNoteEntries(lead && lead.manual_notes)) {
    if (e.text && e.text !== PREFILLED_NO_ANSWER_NOTE) bump({ ms: e.ms, id: "" });
  }
  const attempts = [];
  for (const a of list) {
    if (!a || !a.done) continue;
    const ms = toMs(a.done_at) ?? toMs(a.created_at);
    if (ms == null) continue;
    const key = { ms, id: String(a.id ?? "") };
    if ((a.title || "") === ATTEMPT_TITLE) attempts.push(key);
    else bump(key); // completed non-attempt action (incl the downgrade action) = anchor
  }
  const count = attempts.filter((k) => keyCmp(k, anchor) > 0).length;
  // Threshold is 4 for A, B and unclassified (all downgrade to C on the 4th attempt),
  // and null for C (terminal for the chain → no cap).
  return { attempts: count, threshold: DOWNGRADE_THRESHOLD[cls || ""] || null };
}

// computeFollowup(lead, actions, opts?) → { lastContacted, nextFollowUp, isOverdue,
// isDueToday, daysOverdue, reason, classification, cadenceDays, overridden,
// nextAction, attempts, attemptThreshold }. Times are ms (or null). reason ∈
// "cadence" | "classify" | "scheduled" | "terminal".
export function computeFollowup(lead, actions = [], opts = {}) {
  const now = opts.now != null ? opts.now : Date.now();
  const terminal = new Set(opts.terminalStatuses || DEFAULT_TERMINAL);
  const noAnswerStatus = opts.noAnswerStatus != null ? opts.noAnswerStatus : NO_ANSWER_STATUS;
  const list = Array.isArray(actions) ? actions : [];
  const cls = (lead && lead.classification) || "";
  const classified = cls === "A" || cls === "B" || cls === "C";
  // Status-aware cadence: the no-answer retry chain is longer than the normal one.
  const noAnswer = !!lead && lead.status === noAnswerStatus;
  const cadenceDays = classified ? (noAnswer ? RETRY_DAYS[cls] : CADENCE_DAYS[cls]) : null;
  const stats = attemptStats(lead, list, cls);

  // lastContacted = latest of note timestamps and completed-action timestamps.
  let lastContacted = latestNoteMs(lead && lead.manual_notes);
  for (const a of list) {
    if (!a || !a.done) continue;
    const ms = toMs(a.done_at) ?? toMs(a.created_at);
    if (ms != null && (lastContacted == null || ms > lastContacted)) lastContacted = ms;
  }

  const base = {
    lastContacted, nextFollowUp: null, isOverdue: false, isDueToday: false,
    daysOverdue: 0, reason: "cadence", classification: cls, cadenceDays, overridden: false,
    nextAction: null, attempts: stats.attempts, attemptThreshold: stats.threshold,
  };

  // Closed / Lost are never due.
  if (lead && terminal.has(lead.status)) return { ...base, reason: "terminal" };

  // Baseline = most recent contact (or creation), FLOORED at the cadence reset.
  const resetMs = dateStrMs(opts.resetDate != null ? opts.resetDate : CADENCE_RESET_DATE) ?? 0;
  const contactedOrCreated = lastContacted != null ? lastContacted : creationMs(lead);
  const baseline = Math.max(contactedOrCreated != null ? contactedOrCreated : resetMs, resetMs);

  let nextFollowUp;
  let reason;
  if (classified) {
    nextFollowUp = baseline + cadenceDays * DAY;
    reason = "cadence";
  } else {
    nextFollowUp = baseline + UNCLASSIFIED_HOURS * 3600000;
    reason = "classify";
  }

  // A pending (not-done) action with a due date overrides the cadence. Pick the
  // lead's winning action with the SHARED comparator (due_at, then created_at,
  // then id) and expose it as nextAction so the Today list tie-breaks identically.
  let nextAction = null;
  for (const a of list) {
    if (!a || a.done || toMs(a.due_at) == null) continue;
    if (nextAction == null || compareActions(a, nextAction) < 0) nextAction = a;
  }
  let overridden = false;
  if (nextAction != null) { nextFollowUp = toMs(nextAction.due_at); reason = "scheduled"; overridden = true; }

  if (nextFollowUp == null) return { ...base, reason, overridden, nextAction };

  const todayIdx = lisbonDayIndex(now);
  const nextIdx = lisbonDayIndex(nextFollowUp);
  const isOverdue = nextIdx < todayIdx;
  const isDueToday = nextIdx === todayIdx;

  return {
    ...base,
    nextFollowUp,
    isOverdue,
    isDueToday,
    daysOverdue: isOverdue ? todayIdx - nextIdx : 0,
    reason,
    overridden,
    nextAction,
  };
}
