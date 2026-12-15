// Unit tests for the follow-up cadence engine. Run: node src/followups.test.mjs
import assert from "node:assert/strict";
import { computeFollowup, attemptStats, downgradeTarget, downgradeThreshold, ATTEMPT_TITLE, ATTEMPT_TITLE_EMAIL, isAttemptTitle, DOWNGRADE_TITLE, STATUS_CHANGE_TITLE, PREFILLED_NO_ANSWER_NOTE, PREFILLED_NO_ANSWER_NOTE_EMAIL, isNoAnswerNote, NO_ANSWER_STATUS, CONTACT_ANCHOR_STATUSES, isContactAnchorStatus, statusChangeActionTitle, noAnswerChipVisible, noAnswerStatusTransition, TERMINAL_STATUSES, isTerminalStatus, attemptDotsInfo, EMAIL_CADENCE_DAYS, A_REQUALIFY_DAYS, POST_DOWNGRADE_CALL_DAYS, postDowngradeCallMs, VIEWING_FEEDBACK_CHASE_HOURS, viewingFeedbackChaseMs, LOST_REASONS, parseLostReason, lostReasonNote, isValidLostReason, REGRADE_TITLE, isRegradeTitle } from "./followups.js";
import { compareActions } from "./actions.js";

const DAY = 86400000;
// Fixed "now": 2026-10-12 12:00 Lisbon-ish. Use a midday instant to avoid TZ edge.
const NOW = Date.UTC(2026, 9, 12, 11, 0); // 11:00 UTC = 12:00 Lisbon (WEST)
// Pin a far-past reset for the cadence tests so the launch floor is inert here;
// the reset-floor behavior is covered by its own block below.
const opts = { now: NOW, resetDate: "2000-01-01" };
const daysAgo = (n) => new Date(NOW - n * DAY).toISOString();
let n = 0; const ok = (name) => { n++; console.log("✓", name); };

// A: 7-day cadence. Last contacted 8 days ago → overdue.
{
  const fu = computeFollowup({ classification: "A", created_at: daysAgo(40), manual_notes: `[01/10/2026 10:00] called` }, [], opts);
  // note 01/10 is 11 days before 12/10 → overdue for A(7)
  assert.equal(fu.reason, "cadence");
  assert.equal(fu.isOverdue, true);
  assert.equal(fu.isDueToday, false);
  ok("A cadence overdue from note timestamp");
}
// A: contacted exactly 7 days ago → due today.
{
  const fu = computeFollowup({ classification: "A", created_at: daysAgo(30), manual_notes: "", }, [{ done: true, done_at: daysAgo(7) }], opts);
  assert.equal(fu.isDueToday, true, `expected due today, got ${JSON.stringify(fu)}`);
  assert.equal(fu.isOverdue, false);
  ok("A cadence due today from completed action (7d)");
}
// B: 30 days (monthly). Contacted 10 days ago → not due yet.
{
  const fu = computeFollowup({ classification: "B", manual_notes: "", created_at: daysAgo(100) }, [{ done: true, done_at: daysAgo(10) }], opts);
  assert.equal(fu.isOverdue, false);
  assert.equal(fu.isDueToday, false);
  assert.equal(fu.cadenceDays, 30);
  ok("B cadence not yet due (30d)");
}
// C: 180 days (6 months). Contacted 185 days ago → overdue by 5.
{
  const fu = computeFollowup({ classification: "C", manual_notes: "", created_at: daysAgo(400) }, [{ done: true, done_at: daysAgo(185) }], opts);
  assert.equal(fu.cadenceDays, 180);
  assert.equal(fu.isOverdue, true);
  assert.equal(fu.daysOverdue, 5);
  ok("C cadence overdue by 5 days (180d)");
}
// Unclassified: every 2 days (rule 1). Created 3 days ago, no contact → overdue "classify".
{
  const fu = computeFollowup({ classification: "", created_at: daysAgo(3), manual_notes: "" }, [], opts);
  assert.equal(fu.reason, "classify");
  assert.equal(fu.cadenceDays, 2, "untagged leads are chased every 2 days");
  assert.equal(fu.isOverdue, true);
  ok("unclassified 2d overdue → classify");
}
// Unclassified contacted 1 day ago → not yet due (within the 2-day window).
{
  const fu = computeFollowup({ classification: "", created_at: daysAgo(30), manual_notes: "" }, [{ done: true, done_at: daysAgo(1) }], opts);
  assert.equal(fu.reason, "classify");
  assert.equal(fu.cadenceDays, 2);
  assert.equal(fu.isOverdue, false);
  ok("unclassified within 2 days not overdue");
}
// Pending action override: A would be overdue, but a pending action due in 3 days wins.
{
  const fu = computeFollowup(
    { classification: "A", created_at: daysAgo(40), manual_notes: "[01/10/2026 10:00] called" },
    [{ done: false, due_at: new Date(NOW + 3 * DAY).toISOString() }],
    opts
  );
  assert.equal(fu.reason, "scheduled");
  assert.equal(fu.overridden, true);
  assert.equal(fu.isOverdue, false);
  assert.equal(fu.isDueToday, false);
  ok("pending action due date overrides cadence");
}
// Pending action due today wins.
{
  const fu = computeFollowup(
    { classification: "C", created_at: daysAgo(10), manual_notes: "" },
    [{ done: false, due_at: new Date(NOW).toISOString() }],
    opts
  );
  assert.equal(fu.isDueToday, true);
  assert.equal(fu.overridden, true);
  ok("pending action due today");
}
// Closed / Lost never due.
for (const status of ["Closed", "Lost"]) {
  const fu = computeFollowup({ classification: "A", status, created_at: daysAgo(400), manual_notes: "" }, [{ done: true, done_at: daysAgo(400) }], opts);
  assert.equal(fu.reason, "terminal");
  assert.equal(fu.isOverdue, false);
  assert.equal(fu.isDueToday, false);
  assert.equal(fu.nextFollowUp, null);
  ok(`${status} never due`);
}
// No-contact fallback to creation date: A, never contacted, created 10 days ago → overdue (7).
{
  const fu = computeFollowup({ classification: "A", created_at: daysAgo(10), manual_notes: "" }, [], opts);
  assert.equal(fu.lastContacted, null);
  assert.equal(fu.isOverdue, true);
  ok("no-contact fallback to creation date");
}
// Overdue vs due-today boundary for A (7): contacted 6d ago → future (not due); 7d → today; 8d → overdue.
{
  const f6 = computeFollowup({ classification: "A", manual_notes: "", created_at: daysAgo(30) }, [{ done: true, done_at: daysAgo(6) }], opts);
  const f7 = computeFollowup({ classification: "A", manual_notes: "", created_at: daysAgo(30) }, [{ done: true, done_at: daysAgo(7) }], opts);
  const f8 = computeFollowup({ classification: "A", manual_notes: "", created_at: daysAgo(30) }, [{ done: true, done_at: daysAgo(8) }], opts);
  assert.equal(f6.isDueToday || f6.isOverdue, false);
  assert.equal(f7.isDueToday, true);
  assert.equal(f8.isOverdue, true);
  ok("overdue vs due-today boundary (6/7/8 days)");
}
// lastContacted picks the max of notes vs completed action.
{
  const fu = computeFollowup({ classification: "B", created_at: daysAgo(60), manual_notes: "[01/09/2026 09:00] old note" }, [{ done: true, done_at: daysAgo(2) }], opts);
  assert.equal(fu.lastContacted, NOW - 2 * DAY, "latest should be the 2-day-ago action");
  ok("lastContacted = max(note, completed action)");
}

// ── Cadence reset floor ──
// Reset = 2026-10-13; "now" = 2026-10-25 12:00 Lisbon unless stated.
const RESET = "2026-10-13";
const utc = (y, mo, d, h = 11, mi = 0) => Date.UTC(y, mo - 1, d, h, mi);
const ropts = (nowMs) => ({ now: nowMs, resetDate: RESET });
const OCT25 = utc(2026, 10, 25);
{
  // A, contacted + created BEFORE reset → baseline lifted to reset (Oct13) → +7 = Oct20 → overdue by 5 on Oct25.
  const fu = computeFollowup({ classification: "A", created_at: "2026-05-01T09:00:00Z", manual_notes: "[01/09/2026 10:00] called" }, [], ropts(OCT25));
  assert.equal(fu.isOverdue, true);
  assert.equal(fu.daysOverdue, 5, `expected 5, got ${fu.daysOverdue}`);
  ok("reset floor: A baseline lifted to reset (overdue by 5)");
}
{
  // B (30) from reset → Oct13 + 30 = Nov12 → not due on Oct25.
  const fu = computeFollowup({ classification: "B", created_at: "2026-01-01T00:00:00Z", manual_notes: "" }, [], ropts(OCT25));
  assert.equal(fu.isOverdue, false);
  assert.equal(fu.isDueToday, false);
  ok("reset floor: B from reset not yet due");
}
{
  // Unclassified older than reset → 2d from reset (Oct15), overdue on Oct25.
  const fu = computeFollowup({ classification: "", created_at: "2026-05-01T09:00:00Z", manual_notes: "" }, [], ropts(OCT25));
  assert.equal(fu.reason, "classify");
  assert.equal(fu.isOverdue, true);
  ok("reset floor: unclassified 2d from reset (overdue)");
}
{
  // Unclassified, now = Oct14 (reset+1, within the 2-day window) → not yet due.
  const fu = computeFollowup({ classification: "", created_at: "2026-05-01T09:00:00Z", manual_notes: "" }, [], ropts(utc(2026, 10, 14)));
  assert.equal(fu.isOverdue, false);
  assert.equal(fu.isDueToday, false);
  ok("reset floor: unclassified within 2 days of reset not overdue");
}
{
  // Created AFTER reset → uses its OWN creation (Oct20), not the reset. A+7 = Oct27 → not due on Oct25.
  // (If it had floored to reset, Oct13+7=Oct20 would be overdue on Oct25.)
  const fu = computeFollowup({ classification: "A", created_at: "2026-10-20T09:00:00Z", manual_notes: "" }, [], ropts(OCT25));
  assert.equal(fu.isOverdue, false, "lead created after reset must use its own creation date");
  ok("reset floor: lead created after reset uses own creation date");
}
{
  // Last contact AFTER reset (Oct24) → floor does NOT push it back. A+7 = Oct31 → not due on Oct25.
  const fu = computeFollowup({ classification: "A", created_at: "2026-01-01T00:00:00Z", manual_notes: "" }, [{ done: true, done_at: "2026-10-24T09:00:00Z" }], ropts(OCT25));
  assert.equal(fu.isOverdue, false, "a contact newer than the reset must win over the floor");
  ok("reset floor: newer last-contact kept (floor only lifts older)");
}
{
  // Pending scheduled action still overrides everything, floor irrelevant.
  const fu = computeFollowup(
    { classification: "A", created_at: "2026-05-01T09:00:00Z", manual_notes: "[01/09/2026 10:00] called" },
    [{ done: false, due_at: "2026-10-30T10:00:00Z" }],
    ropts(OCT25)
  );
  assert.equal(fu.reason, "scheduled");
  assert.equal(fu.overridden, true);
  assert.equal(fu.isOverdue, false);
  ok("reset floor: pending action override unaffected");
}
{
  // Default reset constant is wired when opts.resetDate is omitted.
  const fu = computeFollowup({ classification: "A", created_at: "2026-05-01T09:00:00Z", manual_notes: "" }, [], { now: OCT25 });
  assert.equal(fu.isOverdue, true); // default reset 2026-10-13 → Oct20 → overdue on Oct25
  ok("reset floor: default CADENCE_RESET_DATE applies when opts.resetDate omitted");
}

// ── Shared comparator / nextAction (Due today ↔ Actions card parity) ──
{
  // compareActions: due_at asc, then created_at asc, then id.
  const a = { due_at: "2026-10-13T11:00:00Z", created_at: "2026-10-01T00:00:00Z", id: "x" };
  const b = { due_at: "2026-10-13T11:00:00Z", created_at: "2026-10-02T00:00:00Z", id: "a" };
  assert.ok(compareActions(a, b) < 0, "earlier created_at wins on equal due_at");
  // a.id 'x' vs c.id 'b' with equal due_at + equal created_at → id tie-break: 'b' < 'x'.
  const c = { due_at: "2026-10-13T11:00:00Z", created_at: "2026-10-01T00:00:00Z", id: "b" };
  assert.ok(compareActions(a, c) > 0, "id tie-break: 'b' before 'x'");
  const earlier = { due_at: "2026-10-13T10:00:00Z", created_at: "2099-01-01", id: "z" };
  assert.ok(compareActions(earlier, a) < 0, "earlier due_at always wins");
  ok("compareActions: due_at → created_at → id");
}
{
  // computeFollowup picks the lead's winning pending action by the shared
  // comparator and exposes it as nextAction (nextFollowUp = its due_at).
  const pendingLater = { done: false, due_at: "2026-10-13T11:00:00Z", created_at: "2026-10-05", id: "later" };
  const pendingEarlierCreated = { done: false, due_at: "2026-10-13T11:00:00Z", created_at: "2026-10-01", id: "early" };
  const fu = computeFollowup(
    { classification: "A", created_at: "2026-05-01", manual_notes: "" },
    [pendingLater, pendingEarlierCreated],
    { now: utc(2026, 10, 13, 9), resetDate: RESET }
  );
  assert.equal(fu.overridden, true);
  assert.equal(fu.nextAction.id, "early", "same due_at → earlier created_at action chosen");
  assert.equal(fu.nextFollowUp, new Date("2026-10-13T11:00:00Z").getTime());
  ok("nextAction = winning pending action via shared comparator");
}

// ── Uniform cadence per tag across ALL statuses (no separate no-answer chain) ──
{
  // B = 30 days whether or not the lead is in the no-answer status.
  const base = { classification: "B", manual_notes: "", created_at: daysAgo(200) };
  const noAns = computeFollowup({ ...base, status: NO_ANSWER_STATUS }, [{ done: true, done_at: daysAgo(29) }], opts);
  const answered = computeFollowup({ ...base, status: "Contacted — answered" }, [{ done: true, done_at: daysAgo(29) }], opts);
  assert.equal(noAns.cadenceDays, 30, "no-answer B = 30d");
  assert.equal(answered.cadenceDays, 30, "answered B = 30d — same cadence regardless of status");
  assert.equal(noAns.isOverdue, false, "29 < 30 → not yet due");
  assert.equal(answered.isOverdue, false);
  ok("uniform cadence: B = 30 days on every status");
}
{
  // A = 7, C = 180, untagged = 2 — same on the no-answer status as anywhere.
  const a = computeFollowup({ classification: "A", status: NO_ANSWER_STATUS, manual_notes: "", created_at: daysAgo(30) }, [{ done: true, done_at: daysAgo(6) }], opts);
  assert.equal(a.cadenceDays, 7);
  const c = computeFollowup({ classification: "C", status: NO_ANSWER_STATUS, manual_notes: "", created_at: daysAgo(400) }, [{ done: true, done_at: daysAgo(100) }], opts);
  assert.equal(c.cadenceDays, 180);
  assert.equal(c.isOverdue, false, "100 < 180 → not yet due");
  const u = computeFollowup({ classification: "", status: NO_ANSWER_STATUS, manual_notes: "", created_at: daysAgo(1) }, [], opts);
  assert.equal(u.cadenceDays, 2, "untagged = 2d on every status");
  ok("uniform cadence: A=7, C=180, untagged=2 on every status");
}

// ── Attempt counting ──
const attempt = (ms) => ({ done: true, title: ATTEMPT_TITLE, done_at: new Date(ms).toISOString() });
{
  // Two attempts after a real note → attempts = 2 (prefilled note doesn't reset).
  const notes = `[01/10/2026 09:00] Spoke to agent\n[02/10/2026 10:00] ${PREFILLED_NO_ANSWER_NOTE}`;
  const lead = { classification: "A", status: NO_ANSWER_STATUS, manual_notes: notes };
  const acts = [attempt(Date.UTC(2026, 9, 2, 10)), attempt(Date.UTC(2026, 9, 9, 10))];
  const st = attemptStats(lead, acts);
  assert.equal(st.attempts, 2, `expected 2, got ${st.attempts}`);
  assert.equal(st.threshold, 4);
  ok("attempts: 2 attempts since real note; prefilled note doesn't reset");
}
{
  // A completed NON-attempt action (e.g. downgrade log / real contact) after the
  // attempts resets the counter to 0.
  const lead = { classification: "B", status: NO_ANSWER_STATUS, manual_notes: "[01/10/2026 09:00] call back" };
  const acts = [attempt(Date.UTC(2026, 9, 2, 10)), attempt(Date.UTC(2026, 9, 3, 10)), { done: true, title: "Reached by email", done_at: "2026-10-05T10:00:00Z" }];
  const st = attemptStats(lead, acts);
  assert.equal(st.attempts, 0, "a later non-attempt completed action resets the chain");
  assert.equal(st.threshold, 4);
  ok("attempts: non-attempt completed action resets the counter");
}
{
  // New rule: A, B and unclassified all go straight to C on the 4th attempt. C is
  // terminal for the chain (no target / no cap).
  assert.equal(downgradeTarget("A"), "C");
  assert.equal(downgradeTarget("B"), "C");
  assert.equal(downgradeTarget(""), "C", "unclassified → C");
  assert.equal(downgradeTarget(null), "C", "null classification normalises to unclassified → C");
  assert.equal(downgradeTarget("C"), null, "C is terminal for the chain");
  assert.equal(downgradeThreshold("A"), 4);
  assert.equal(downgradeThreshold("B"), 4, "B now downgrades on the 4th, not the 3rd");
  assert.equal(downgradeThreshold(""), 4, "unclassified threshold is 4");
  assert.equal(downgradeThreshold(null), 4);
  assert.equal(downgradeThreshold("C"), null);
  // attemptStats threshold: 4 for A/B/unclassified, null for C (terminal).
  assert.equal(attemptStats({ classification: "", status: "Contacted — qualifying", manual_notes: "" }, []).threshold, 4, "unclassified lead carries the 4-cap");
  assert.equal(attemptStats({ classification: "C", status: NO_ANSWER_STATUS, manual_notes: "" }, []).threshold, null, "C lead has no cap");
  // computeFollowup surfaces attempts + attemptThreshold.
  const fu = computeFollowup({ classification: "A", status: NO_ANSWER_STATUS, manual_notes: "[01/10/2026 09:00] x" }, [attempt(Date.UTC(2026, 9, 2)), attempt(Date.UTC(2026, 9, 3)), attempt(Date.UTC(2026, 9, 4))], opts);
  assert.equal(fu.attempts, 3);
  assert.equal(fu.attemptThreshold, 4);
  ok("downgrade target/threshold → C at 4 for A/B/unclassified; C terminal");
}

// ── Rounds: a round is one Lisbon day; call + email the same day count once ──
const attAt = (ms, title = ATTEMPT_TITLE, id) => ({ done: true, title, done_at: new Date(ms).toISOString(), id });
{
  const lead = { classification: "A", status: NO_ANSWER_STATUS, manual_notes: "" };
  // Call + email on the SAME day → 1 round, not 2.
  const sameDay = [attAt(Date.UTC(2026, 9, 2, 9), ATTEMPT_TITLE), attAt(Date.UTC(2026, 9, 2, 15), ATTEMPT_TITLE_EMAIL)];
  assert.equal(attemptStats(lead, sameDay).attempts, 1, "call + email same day = one round");
  // Two distinct days → 2 rounds.
  const twoDays = [attAt(Date.UTC(2026, 9, 2, 9), ATTEMPT_TITLE), attAt(Date.UTC(2026, 9, 3, 9), ATTEMPT_TITLE_EMAIL)];
  assert.equal(attemptStats(lead, twoDays).attempts, 2, "attempts on two days = two rounds");
  // Several same-day attempts + one on another day → 2 rounds.
  const mixed = [attAt(Date.UTC(2026, 9, 2, 8)), attAt(Date.UTC(2026, 9, 2, 12)), attAt(Date.UTC(2026, 9, 2, 18)), attAt(Date.UTC(2026, 9, 5, 10), ATTEMPT_TITLE_EMAIL)];
  assert.equal(attemptStats(lead, mixed).attempts, 2, "same-day attempts collapse to one round per day");
  ok("rounds: same-day call + email count once; distinct days count separately");
}
{
  // Email attempt is recognised; the email no-answer note does NOT reset the chain.
  assert.equal(isAttemptTitle(ATTEMPT_TITLE_EMAIL), true);
  assert.equal(isAttemptTitle(ATTEMPT_TITLE), true);
  assert.equal(isAttemptTitle("Call back"), false);
  assert.equal(isNoAnswerNote(PREFILLED_NO_ANSWER_NOTE_EMAIL), true);
  assert.equal(isNoAnswerNote(PREFILLED_NO_ANSWER_NOTE), true);
  assert.equal(isNoAnswerNote("Spoke to the client"), false);
  const notes = `[01/10/2026 09:00] Spoke to agent\n[02/10/2026 10:00] ${PREFILLED_NO_ANSWER_NOTE_EMAIL}`;
  const lead = { classification: "A", status: NO_ANSWER_STATUS, manual_notes: notes };
  const acts = [attAt(Date.UTC(2026, 9, 2, 10), ATTEMPT_TITLE_EMAIL), attAt(Date.UTC(2026, 9, 9, 10), ATTEMPT_TITLE)];
  assert.equal(attemptStats(lead, acts).attempts, 2, "email no-answer note is not a real contact → no reset");
  ok("email button: attempt + note recognised; email note never resets the counter");
}

// ── Deletable attempts + structured downgrade anchor ──
const att = (ms, id) => ({ done: true, title: ATTEMPT_TITLE, done_at: new Date(ms).toISOString(), id });
const dgAct = (ms, id) => ({ done: true, title: `${DOWNGRADE_TITLE} → B`, done_at: new Date(ms).toISOString(), id });
{
  // Counter decreases when an attempt is deleted (deletion = removing it from the list).
  const lead = { classification: "A", status: NO_ANSWER_STATUS, manual_notes: "[01/10/2026 09:00] call back" };
  const three = [att(Date.UTC(2026, 9, 2), "a1"), att(Date.UTC(2026, 9, 3), "a2"), att(Date.UTC(2026, 9, 4), "a3")];
  assert.equal(attemptStats(lead, three).attempts, 3);
  assert.equal(attemptStats(lead, three.filter(a => a.id !== "a3")).attempts, 2, "deleting an attempt decreases the counter");
  ok("deletable attempts: counter decreases when an attempt is removed");
}
{
  // Colliding timestamps: tie-break by id. Same ms for the triggering attempt, the
  // downgrade action and the next attempt. 'a1' < 'm' (not counted, old chain);
  // 'z1' > 'm' (counted, new chain) → attempts = 1.
  const ms = Date.UTC(2026, 9, 6, 14, 30, 0);
  const lead = { classification: "B", status: NO_ANSWER_STATUS, manual_notes: "" };
  const acts = [att(ms, "a1"), dgAct(ms, "m"), att(ms, "z1")];
  const st = attemptStats(lead, acts);
  assert.equal(st.attempts, 1, `colliding-ms tie-break by id → 1, got ${st.attempts}`);
  assert.equal(st.threshold, 4);
  ok("downgrade anchor: colliding timestamps tie-break by id");
}
{
  // Attempts after a downgrade count toward the NEW chain: 0 right after, 1 next.
  const lead = { classification: "B", status: NO_ANSWER_STATUS, manual_notes: "[01/10/2026 09:00] spoke" };
  const base = [att(Date.UTC(2026, 9, 2), "a1"), att(Date.UTC(2026, 9, 3), "a2"), att(Date.UTC(2026, 9, 4), "a3"), att(Date.UTC(2026, 9, 5), "a4"), dgAct(Date.UTC(2026, 9, 5, 0, 0, 30), "d1")];
  assert.equal(attemptStats(lead, base).attempts, 0, "right after downgrade → 0 of 4");
  const next = [...base, att(Date.UTC(2026, 9, 12), "a5")];
  assert.equal(attemptStats(lead, next).attempts, 1, "next attempt → 1 of 4");
  ok("downgrade anchor: attempts after downgrade count toward the new chain");
}
{
  // Deleting the downgrade NOTE does not change the counter (the ACTION anchors).
  const dgNote = "[05/10/2026 14:30] Auto-moved to B after 4 attempts";
  const acts = [dgAct(Date.UTC(2026, 9, 5, 14, 30, 45), "d1"), att(Date.UTC(2026, 9, 6, 10), "a5")];
  const withNote = attemptStats({ classification: "B", status: NO_ANSWER_STATUS, manual_notes: dgNote }, acts).attempts;
  const withoutNote = attemptStats({ classification: "B", status: NO_ANSWER_STATUS, manual_notes: "" }, acts).attempts;
  assert.equal(withNote, 1);
  assert.equal(withoutNote, 1, "removing the downgrade note leaves the counter unchanged (action anchors)");
  ok("downgrade anchor: deleting the downgrade note doesn't change the counter");
}

// ── Status change counts as contact (cadence anchor) ──
const statusAct = (status, ms, id) => ({ done: true, title: statusChangeActionTitle(status), done_at: new Date(ms).toISOString(), id });
{
  // Which statuses anchor the cadence (real contact) vs log nothing.
  for (const s of CONTACT_ANCHOR_STATUSES) assert.equal(isContactAnchorStatus(s), true, `${s} should anchor`);
  for (const s of ["Contacted — no answer", "New", "Closed", "Lost", "", null, undefined]) assert.equal(isContactAnchorStatus(s), false, `${s} must NOT anchor`);
  assert.deepEqual(CONTACT_ANCHOR_STATUSES, ["Contacted — qualifying", "Contacted — answered", "Viewing booked"]);
  ok("anchor statuses: qualifying/answered/viewing booked only");
}
{
  // A completed "Status changed to {anchor}" action re-anchors the cadence to its
  // done_at → next follow-up recalculates per class (A7/B30/C180). created_at kept
  // within 60d so the A 60-day re-qualify (rule 4, covered separately) doesn't fire.
  const cases = [["A", 7], ["B", 30], ["C", 180]];
  for (const [cls, days] of cases) {
    const lead = { classification: cls, status: "Contacted — qualifying", manual_notes: "[01/01/2026 09:00] old note", created_at: daysAgo(40) };
    const acts = [statusAct("Contacted — qualifying", NOW - days * DAY, `s-${cls}`)];
    const fu = computeFollowup(lead, acts, opts);
    assert.equal(fu.lastContacted, NOW - days * DAY, `${cls}: anchor = status-action done_at`);
    assert.equal(fu.cadenceDays, days, `${cls}: cadence`);
    assert.equal(fu.isDueToday, true, `${cls}: contacted exactly ${days}d ago via status change → due today`);
    assert.equal(fu.isOverdue, false);
  }
  ok("status-change anchor: next follow-up recalculates per class (A7/B30/C180)");
}
{
  // Deleting the status-change action reverts the anchor to the previous one (the
  // older note). Nothing else is stored, so removal fully undoes an accidental
  // status change. A(7): note Oct1 (overdue), status action Oct10 (not overdue).
  // created_at within 60d so rule-4 re-qualify doesn't fire (tested separately).
  const lead = { classification: "A", status: "Contacted — answered", manual_notes: "[01/10/2026 10:00] called", created_at: daysAgo(50) };
  const act = statusAct("Contacted — answered", NOW - 2 * DAY, "sx");
  const withAct = computeFollowup(lead, [act], opts);
  assert.equal(withAct.lastContacted, NOW - 2 * DAY, "anchor = status action while present");
  assert.equal(withAct.isOverdue, false, "Oct10 + 7 = Oct17 → not overdue on Oct12");
  const withoutAct = computeFollowup(lead, [].filter(() => false), opts); // action removed
  assert.equal(withoutAct.lastContacted, Date.UTC(2026, 9, 1, 10, 0), "anchor reverts to the older note");
  assert.equal(withoutAct.isOverdue, true, "Oct1 + 7 = Oct8 → overdue again once the status action is deleted");
  ok("status-change anchor: deleting the action restores the previous anchor");
}
{
  // The status-change action is a SYSTEM action (recognizable like attempt/downgrade)
  // → the caller never creates a Google event for it. Mirror Dashboard's predicate.
  const isSystemAction = (title) => isAttemptTitle(title) || String(title || "").startsWith(DOWNGRADE_TITLE) || String(title || "").startsWith(STATUS_CHANGE_TITLE);
  assert.equal(statusChangeActionTitle("Viewing booked"), "Status changed to Viewing booked");
  assert.equal(isSystemAction(statusChangeActionTitle("Viewing booked")), true);
  assert.equal(isSystemAction(ATTEMPT_TITLE), true);
  assert.equal(isSystemAction(ATTEMPT_TITLE_EMAIL), true, "email attempt is also a system action");
  assert.equal(isSystemAction(`${DOWNGRADE_TITLE} → B`), true);
  assert.equal(isSystemAction("Call back the client"), false, "a real user action is NOT a system action");
  ok("status-change action is a system action (no Google event)");
}

// ── No-answer chip visibility + New → no-answer transition ──
{
  // Off when the cadence engine is off.
  assert.equal(noAnswerChipVisible(false, "New"), false);
  assert.equal(noAnswerChipVisible(false, "Contacted — qualifying"), false);
  // On for EVERY lead/status when the engine is on — new leads (New, and a raw
  // CREATED that somehow reaches it), the new " — A/B/C" suffixed values, the
  // no-answer status itself, etc. This is status-only: it does NOT depend on
  // single-form vs merged (the bug was merged leads silently losing the chip).
  for (const st of ["New", "CREATED", "", "Contacted — no answer", "Contacted — qualifying", "Contacted — answered", "Viewing booked", "Contacted — qualifying — A", "Viewing booked — C"]) {
    assert.equal(noAnswerChipVisible(true, st), true, `chip visible for "${st}"`);
  }
  // Hidden ONLY on terminal statuses (Closed/Lost) — you don't log call attempts there.
  assert.equal(noAnswerChipVisible(true, "Closed"), false);
  assert.equal(noAnswerChipVisible(true, "Lost"), false);
  assert.equal(isTerminalStatus("Closed"), true);
  assert.equal(isTerminalStatus("Lost"), true);
  assert.equal(isTerminalStatus("New"), false);
  assert.equal(isTerminalStatus("Contacted — no answer"), false);
  assert.deepEqual(TERMINAL_STATUSES, ["Closed", "Lost"]);
  ok("no-answer chip: visible for all leads/statuses (incl. merged) except Closed/Lost");
}
{
  const o = { newStatus: "New", noAnswerStatus: NO_ANSWER_STATUS };
  assert.equal(noAnswerStatusTransition("New", o), NO_ANSWER_STATUS, "New → no-answer on click");
  for (const s of ["Contacted — qualifying", "Contacted — answered", "Viewing booked", NO_ANSWER_STATUS, "Closed", "Lost"]) {
    assert.equal(noAnswerStatusTransition(s, o), null, `${s} stays unchanged on click`);
  }
  // Defaults to the "New" label when opts omitted.
  assert.equal(noAnswerStatusTransition("New"), NO_ANSWER_STATUS);
  ok("no-answer click: only a New lead transitions to the no-answer status");
}

// ── attemptDotsInfo: dots on any non-terminal lead with logged attempts ──
{
  // No-answer keeps the threshold cap, and returns the object even at 0 attempts
  // (unchanged behavior — the empty threshold dots show the chain length).
  assert.deepEqual(
    attemptDotsInfo({ attempts: 3, attemptThreshold: 4 }, NO_ANSWER_STATUS),
    { attempts: 3, threshold: 4 },
    "no-answer: keep attempts + threshold cap",
  );
  assert.deepEqual(
    attemptDotsInfo({ attempts: 0, attemptThreshold: 4 }, NO_ANSWER_STATUS),
    { attempts: 0, threshold: 4 },
    "no-answer: shown even at 0 attempts",
  );
  // Other non-terminal status with attempts → now CARRIES the cap (the downgrade to C
  // fires on any non-terminal status, so "n / 4" is meaningful everywhere).
  for (const st of ["Contacted — qualifying", "Contacted — answered", "Viewing booked", "New"]) {
    assert.deepEqual(
      attemptDotsInfo({ attempts: 2, attemptThreshold: 4 }, st),
      { attempts: 2, threshold: 4 },
      `${st} with 2 attempts → { attempts: 2, threshold: 4 }`,
    );
  }
  // A C lead (terminal for the chain, no cap) → raw count, threshold null.
  assert.deepEqual(
    attemptDotsInfo({ attempts: 2, attemptThreshold: null }, "Contacted — qualifying"),
    { attempts: 2, threshold: null },
    "C lead (no cap) → raw count",
  );
  // Other status with 0 attempts → nothing.
  assert.equal(attemptDotsInfo({ attempts: 0, attemptThreshold: 4 }, "Contacted — qualifying"), null,
    "qualifying with 0 attempts → null");
  // Terminal statuses never show dots, even with attempts logged.
  for (const st of ["Closed", "Lost"]) {
    assert.equal(attemptDotsInfo({ attempts: 5, attemptThreshold: 4 }, st), null, `${st} → null`);
  }
  // No followup record → null.
  assert.equal(attemptDotsInfo(null, "Contacted — qualifying"), null, "no followup → null");
  ok("attemptDotsInfo: dots on any non-terminal lead with attempts; no-answer keeps the cap");
}

// ════════════════════ ROUND-2 RULES ════════════════════

// ── Rule 4: A lead re-qualify after 60 days without a "Viewing booked" ──
const viewAct = (ms, id) => ({ done: true, title: statusChangeActionTitle("Viewing booked"), done_at: new Date(ms).toISOString(), id });
{
  // A lead contacted recently (weekly cadence not due) but whose last viewing was
  // 61 days ago → re-qualify overrides and the lead is due, reason "requalify".
  const lead = { classification: "A", status: "Contacted — qualifying", manual_notes: "", created_at: daysAgo(400) };
  const acts = [
    { done: true, done_at: daysAgo(1) },                 // contacted yesterday → cadence next = +6d (future)
    viewAct(NOW - 61 * DAY, "v1"),                        // last viewing 61 days ago
  ];
  const fu = computeFollowup(lead, acts, opts);
  assert.equal(fu.reQualify, true, "A with no viewing in 61d → re-qualify");
  assert.equal(fu.reason, "requalify");
  assert.equal(fu.isOverdue, true, "re-qualify date (viewing+60d = 1d ago) is overdue");
  ok("rule 4: A re-qualifies 60 days after the last viewing");
}
{
  // A lead whose viewing was only 30 days ago → NOT yet re-qualifying; normal cadence.
  const lead = { classification: "A", status: "Contacted — qualifying", manual_notes: "", created_at: daysAgo(400) };
  const acts = [{ done: true, done_at: daysAgo(1) }, viewAct(NOW - 30 * DAY, "v1")];
  const fu = computeFollowup(lead, acts, opts);
  assert.equal(fu.reQualify, false, "viewing 30d ago → not yet");
  assert.notEqual(fu.reason, "requalify");
  ok("rule 4: A with a recent viewing does not re-qualify");
}
{
  // Currently "Viewing booked" → never re-qualifies (live viewing), even if the last
  // viewing anchor is old.
  const lead = { classification: "A", status: "Viewing booked", manual_notes: "", created_at: daysAgo(400) };
  const fu = computeFollowup(lead, [viewAct(NOW - 90 * DAY, "v1")], opts);
  assert.equal(fu.reQualify, false, "a live viewing suppresses re-qualify");
  ok("rule 4: a lead currently 'Viewing booked' never re-qualifies");
}
{
  // Re-qualify is A-only: a B lead with no viewing in 90 days does NOT re-qualify.
  const lead = { classification: "B", status: "Contacted — qualifying", manual_notes: "", created_at: daysAgo(400) };
  const fu = computeFollowup(lead, [{ done: true, done_at: daysAgo(1) }], opts);
  assert.equal(fu.reQualify, false, "B leads don't re-qualify on the 60-day rule");
  ok("rule 4: the 60-day re-qualify is A-only");
}

// ── Rule 6: email follow-up spacing is 14 days, independent of the call cadence ──
const emailAtt = (ms, id) => ({ done: true, title: ATTEMPT_TITLE_EMAIL, done_at: new Date(ms).toISOString(), id });
{
  assert.equal(EMAIL_CADENCE_DAYS, 14);
  // Last email attempt 10 days ago → next email = +14d from it = 4 days out → NOT due.
  const lead = { classification: "A", status: NO_ANSWER_STATUS, manual_notes: "", created_at: daysAgo(40) };
  const fu10 = computeFollowup(lead, [emailAtt(NOW - 10 * DAY, "e1")], opts);
  assert.equal(fu10.lastEmailAttempt, NOW - 10 * DAY);
  assert.equal(fu10.nextEmail, NOW - 10 * DAY + 14 * DAY, "next email = last email + 14d");
  assert.equal(fu10.isEmailDue, false, "10 days < 14 → email not due yet");
  // Last email 15 days ago → email due; call cadence (A=7) is a separate signal.
  const fu15 = computeFollowup(lead, [emailAtt(NOW - 15 * DAY, "e1")], opts);
  assert.equal(fu15.isEmailDue, true, "15 days ≥ 14 → email due");
  // No email attempt ever → no email cadence (null), never "due".
  const fuNone = computeFollowup(lead, [{ done: true, title: ATTEMPT_TITLE, done_at: daysAgo(1) }], opts);
  assert.equal(fuNone.lastEmailAttempt, null);
  assert.equal(fuNone.nextEmail, null);
  assert.equal(fuNone.isEmailDue, false);
  ok("rule 6: email spacing is 14d from the last email attempt, separate from calls");
}

// ── Rule 5: one last call 24 days after dropping to C (pure scheduler) ──
{
  assert.equal(POST_DOWNGRADE_CALL_DAYS, 24);
  const from = Date.UTC(2026, 9, 12, 9, 0);
  assert.equal(postDowngradeCallMs(from), from + 24 * DAY, "post-C call is 24 days out");
  // Such a pending call action then surfaces via the normal scheduled-action override.
  const dueAt = new Date(postDowngradeCallMs(NOW)).toISOString();
  const fu = computeFollowup(
    { classification: "C", status: NO_ANSWER_STATUS, manual_notes: "", created_at: daysAgo(10) },
    [{ done: false, due_at: dueAt, id: "call1" }],
    opts,
  );
  assert.equal(fu.overridden, true, "the scheduled last-call overrides the C cadence");
  assert.equal(fu.reason, "scheduled");
  assert.equal(fu.nextFollowUp, Date.parse(dueAt));
  ok("rule 5: post-downgrade call is scheduled 24 days out and surfaces as scheduled");
}

// ── Rule 7: viewing feedback chase 36 hours after the viewing (pure scheduler) ──
{
  assert.equal(VIEWING_FEEDBACK_CHASE_HOURS, 36);
  const viewingStart = Date.UTC(2026, 9, 20, 15, 0);
  assert.equal(viewingFeedbackChaseMs(viewingStart), viewingStart + 36 * 3600000, "chase = viewing + 36h");
  assert.equal(viewingFeedbackChaseMs("not-a-date"), null, "unparseable viewing time → null");
  ok("rule 7: feedback chase is 36h after the viewing start");
}

// ── Rule 8: lost reasons (required, stored as a notes marker, parseable) ──
{
  assert.deepEqual(LOST_REASONS, ["Bought elsewhere", "Budget", "Timing", "Went quiet", "Other"]);
  for (const r of LOST_REASONS) assert.equal(isValidLostReason(r), true, `${r} is a valid reason`);
  assert.equal(isValidLostReason(""), false, "empty is not a valid reason → selection required");
  assert.equal(isValidLostReason("whatever"), false, "free text is not one of the fixed reasons");
  assert.equal(lostReasonNote("Budget"), "Lost reason: Budget");
  // Parse the latest marker from a notes history (newest appended last wins).
  const notes = "[01/10/2026 10:00] Lost reason: Timing\n[05/10/2026 09:00] called back\n[06/10/2026 11:00] Lost reason: Budget";
  assert.equal(parseLostReason(notes), "Budget", "latest Lost-reason marker wins");
  assert.equal(parseLostReason("just a note"), "", "no marker → empty");
  ok("rule 8: lost reason is required, stored as a notes marker, latest wins");
}

// ── Needs-regrade flag title ──
{
  assert.equal(isRegradeTitle(REGRADE_TITLE), true);
  assert.equal(isRegradeTitle("📞 No-answer attempt"), false);
  // A pending regrade action (due now) surfaces as a scheduled override in the list.
  const fu = computeFollowup(
    { classification: "C", status: NO_ANSWER_STATUS, manual_notes: "", created_at: daysAgo(10) },
    [{ done: false, due_at: new Date(NOW).toISOString(), title: REGRADE_TITLE, id: "r1" }],
    opts,
  );
  assert.equal(fu.overridden, true);
  assert.equal(fu.isDueToday, true, "a regrade flag due now surfaces in the Today list");
  ok("regrade: a pending 'Needs regrade' action surfaces as due");
}

console.log(`\nALL ${n} TESTS PASSED ✓`);
