import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DAY_MS, HOUR_MS, SEVEN_DAYS_MS,
  firstPath, nodeAtPath, advance, condBranch,
  runEnrollment, resolveApproval, leadsToEnroll,
  sanitizeDefinition, sanitizeTrigger, describeAutomation, describeTrigger,
  daysSinceCreated, createdMs, durationMs,
} from "./automations.js";

// ── tiny builders ──
const email = (id, over = {}) => ({ id, kind: "email", subject: `s-${id}`, intro: "", properties: [], ...over });
const wait = (id, value, unit = "days") => ({ id, kind: "wait", value, unit });
const action = (id, actionType = "tag", value = "x") => ({ id, kind: "action", actionType, value });
const cond = (id, field, op, value, yes = [], no = []) => ({ id, kind: "cond", field, op, value, yes, no });

const automation = (steps, over = {}) => ({
  id: "a1", status: "active", approve_before_send: false,
  definition: { trigger: { type: "recurring", everyDays: 90, segmentKey: "list:all" }, steps },
  ...over,
});

const NOW = Date.parse("2026-01-15T12:00:00Z");
const baseCtx = (over = {}) => ({ now: NOW, lead: {}, canEmail: true, lastEmailAt: null, sendBudget: 25, approveBeforeSend: false, ...over });
const enrollAt = (steps) => ({ id: "e1", automation_id: "a1", lead_id: "L1", status: "active", cursor: firstPath(steps), next_due_at: NOW });

// ───────────────────────── navigation ─────────────────────────
test("firstPath is [0] for a non-empty flow and null when empty", () => {
  assert.deepEqual(firstPath([email("a")]), [0]);
  assert.equal(firstPath([]), null);
  assert.equal(firstPath(null), null);
});

test("advance walks siblings, descends a cond's taken branch, then rejoins after it", () => {
  const steps = [
    email("E0"),
    cond("C1", "class", "is", "C", [email("Ey")], [email("En0"), email("En1")]),
    email("E2"),
  ];
  const leadYes = { classification: "C" };
  const leadNo = { classification: "B" };

  // yes branch
  let p = [0];
  p = advance(steps, p, leadYes); assert.equal(nodeAtPath(steps, p).id, "C1");
  p = advance(steps, p, leadYes); assert.equal(nodeAtPath(steps, p).id, "Ey");
  p = advance(steps, p, leadYes); assert.equal(nodeAtPath(steps, p).id, "E2");
  assert.equal(advance(steps, p, leadYes), null);

  // no branch (two nodes), then rejoin at E2
  p = advance(steps, [0], leadNo); assert.equal(nodeAtPath(steps, p).id, "C1");
  p = advance(steps, p, leadNo); assert.equal(nodeAtPath(steps, p).id, "En0");
  p = advance(steps, p, leadNo); assert.equal(nodeAtPath(steps, p).id, "En1");
  p = advance(steps, p, leadNo); assert.equal(nodeAtPath(steps, p).id, "E2");
  assert.equal(advance(steps, p, leadNo), null);
});

test("advance skips a cond whose taken branch is empty", () => {
  const steps = [cond("C", "class", "is", "C", [email("Y")], []), email("After")];
  // lead is B → takes the empty 'no' branch → falls through to After
  const p = advance(steps, [0], { classification: "B" });
  assert.equal(nodeAtPath(steps, p).id, "After");
});

test("condBranch picks yes when the condition matches, no otherwise", () => {
  const c = cond("C", "daysSince", "gte", 60);
  assert.equal(condBranch(c, { created_at: new Date(NOW - 70 * DAY_MS).toISOString() }), "yes");
  // daysSince uses Date.now() inside matchesCondition's field eval; a very old date → yes, fresh → no
  assert.equal(condBranch(c, { created_at: new Date().toISOString() }), "no");
});

// ───────────────────────── runEnrollment ─────────────────────────
test("a wait node parks the enrollment and sets next_due_at to now + duration", () => {
  const steps = [wait("W", 7), email("E")];
  const r = runEnrollment(automation(steps), enrollAt(steps), baseCtx());
  assert.equal(r.enrollment.status, "active");
  assert.equal(r.enrollment.next_due_at, NOW + 7 * DAY_MS);
  assert.equal(nodeAtPath(steps, r.enrollment.cursor).id, "E"); // parked on the node after the wait
  assert.equal(r.effects.length, 0);
});

test("hours wait uses the hour unit", () => {
  const steps = [wait("W", 12, "hours"), action("A")];
  const r = runEnrollment(automation(steps), enrollAt(steps), baseCtx());
  assert.equal(r.enrollment.next_due_at, NOW + 12 * HOUR_MS);
});

test("an email with approve-off emits a send and the flow completes", () => {
  const steps = [email("E")];
  const r = runEnrollment(automation(steps), enrollAt(steps), baseCtx({ approveBeforeSend: false }));
  assert.equal(r.sends, 1);
  assert.equal(r.effects.length, 1);
  assert.equal(r.effects[0].type, "send");
  assert.equal(r.effects[0].node.id, "E");
  assert.equal(r.enrollment.status, "done");
  assert.equal(r.enrollment.cursor, null);
});

test("an email with approve-ON queues an approval and parks (no send, cursor stays on the email)", () => {
  const steps = [email("E"), email("E2")];
  const r = runEnrollment(automation(steps), enrollAt(steps), baseCtx({ approveBeforeSend: true }));
  assert.equal(r.sends, 0);
  assert.equal(r.effects.length, 1);
  assert.equal(r.effects[0].type, "approval");
  assert.equal(r.enrollment.status, "waiting_approval");
  assert.equal(r.enrollment.next_due_at, null);
  assert.equal(nodeAtPath(steps, r.enrollment.cursor).id, "E"); // still on the email
});

test("RAIL: no send within 7 days of the lead's last automation email — it holds", () => {
  const steps = [email("E")];
  const lastEmailAt = NOW - 3 * DAY_MS;
  const r = runEnrollment(automation(steps), enrollAt(steps), baseCtx({ lastEmailAt }));
  assert.equal(r.sends, 0);
  assert.equal(r.effects.length, 0);
  assert.equal(r.enrollment.status, "active");
  assert.equal(r.enrollment.next_due_at, lastEmailAt + SEVEN_DAYS_MS);
  assert.equal(nodeAtPath(steps, r.enrollment.cursor).id, "E"); // held on the email
});

test("RAIL: a send is allowed once the 7-day window has elapsed", () => {
  const steps = [email("E")];
  const r = runEnrollment(automation(steps), enrollAt(steps), baseCtx({ lastEmailAt: NOW - SEVEN_DAYS_MS - 1 }));
  assert.equal(r.sends, 1);
  assert.equal(r.effects[0].type, "send");
});

test("RAIL: the second email in one run respects the 7-day rule against the first (held, not double-sent)", () => {
  const steps = [email("E1"), wait("W", 0), email("E2")];
  const r = runEnrollment(automation(steps), enrollAt(steps), baseCtx());
  // E1 sends; wait(0) is still a wait → parks right after sending E1, before E2.
  assert.equal(r.sends, 1);
  assert.equal(r.effects.length, 1);
  assert.equal(nodeAtPath(steps, r.enrollment.cursor).id, "E2");
  // next tick: E2 would be within 7d of E1's send → held
  const r2 = runEnrollment(automation(steps), r.enrollment, baseCtx({ now: NOW + 1000, lastEmailAt: NOW }));
  assert.equal(r2.sends, 0);
  assert.equal(r2.enrollment.next_due_at, NOW + SEVEN_DAYS_MS);
});

test("RAIL: a non-emailable lead skips email nodes entirely (no send, flow still advances)", () => {
  const steps = [email("E"), action("A")];
  const r = runEnrollment(automation(steps), enrollAt(steps), baseCtx({ canEmail: false }));
  assert.equal(r.sends, 0);
  assert.equal(r.effects.length, 1);
  assert.equal(r.effects[0].type, "action"); // email skipped, action still runs
  assert.equal(r.enrollment.status, "done");
});

test("send budget of 0 defers the email to the next tick (cursor stays, next_due = now)", () => {
  const steps = [email("E")];
  const r = runEnrollment(automation(steps), enrollAt(steps), baseCtx({ sendBudget: 0 }));
  assert.equal(r.sends, 0);
  assert.equal(r.effects.length, 0);
  assert.equal(r.enrollment.status, "active");
  assert.equal(r.enrollment.next_due_at, NOW);
  assert.equal(nodeAtPath(steps, r.enrollment.cursor).id, "E");
});

test("an action emits an action effect and advances", () => {
  const steps = [action("A", "task", "Call them"), email("E")];
  const r = runEnrollment(automation(steps), enrollAt(steps), baseCtx());
  assert.equal(r.effects[0].type, "action");
  assert.equal(r.effects[0].node.value, "Call them");
  assert.equal(r.effects[1].type, "send");
  assert.equal(r.enrollment.status, "done");
});

test("a cond routes the run down the matching branch", () => {
  const steps = [cond("C", "class", "is", "C", [action("Yes")], [action("No")])];
  const rYes = runEnrollment(automation(steps), enrollAt(steps), baseCtx({ lead: { classification: "C" } }));
  assert.equal(rYes.effects[0].node.id, "Yes");
  const rNo = runEnrollment(automation(steps), enrollAt(steps), baseCtx({ lead: { classification: "A" } }));
  assert.equal(rNo.effects[0].node.id, "No");
});

test("an empty flow completes immediately", () => {
  const steps = [];
  const r = runEnrollment(automation(steps), { ...enrollAt(steps), cursor: null }, baseCtx());
  assert.equal(r.enrollment.status, "done");
  assert.equal(r.effects.length, 0);
});

// ───────────────────────── resolveApproval ─────────────────────────
test("resolveApproval advances past the parked email and re-activates (due now)", () => {
  const steps = [email("E"), email("E2")];
  const parked = { id: "e1", status: "waiting_approval", cursor: [0] };
  const next = resolveApproval(automation(steps), parked, { now: NOW });
  assert.equal(next.status, "active");
  assert.equal(next.next_due_at, NOW);
  assert.equal(nodeAtPath(steps, next.cursor).id, "E2");
});

test("resolveApproval on the last email completes the flow (cursor null, no due)", () => {
  const steps = [email("E")];
  const next = resolveApproval(automation(steps), { cursor: [0] }, { now: NOW });
  assert.equal(next.cursor, null);
  assert.equal(next.next_due_at, null);
});

// ───────────────────────── leadsToEnroll ─────────────────────────
const LEADS = [
  { id: "C1", classification: "C", email: "c1@x.com", created_at: "2025-01-01T00:00:00Z", status: "New" },
  { id: "C2", classification: "C", email: "c2@x.com", created_at: "2025-06-01T00:00:00Z", status: "Lost" },
  { id: "A1", classification: "A", email: "a1@x.com", created_at: "2025-01-01T00:00:00Z" },      // A → never
  { id: "NOEMAIL", classification: "C", email: "", created_at: "2025-01-01T00:00:00Z" },          // no email → never
  { id: "SUPP", classification: "C", email: "s@x.com", created_at: "2025-01-01T00:00:00Z" },       // suppressed → never
];
const baseState = (over = {}) => ({
  now: NOW, suppressed: new Set(["SUPP"]), activeLeadIds: new Set(), everEnrolledLeadIds: new Set(),
  lastCompletedAtByLead: new Map(), customSegments: [], ...over,
});

test("recurring over 'C leads' enrols emailable C leads, never A / no-email / suppressed", () => {
  const a = automation([email("E")], { definition: { trigger: { type: "recurring", everyDays: 90, segmentKey: "list:c" }, steps: [email("E")] } });
  const ids = leadsToEnroll(a, LEADS, baseState());
  assert.deepEqual(ids.sort(), ["C1", "C2"]);
});

test("one active enrollment per lead — an already-active lead is not re-enrolled", () => {
  const a = automation([email("E")], { definition: { trigger: { type: "recurring", everyDays: 90, segmentKey: "list:c" }, steps: [email("E")] } });
  const ids = leadsToEnroll(a, LEADS, baseState({ activeLeadIds: new Set(["C1"]) }));
  assert.deepEqual(ids, ["C2"]);
});

test("recurring cadence: a lead completed less than everyDays ago is not re-enrolled; past the window it is", () => {
  const a = automation([email("E")], { definition: { trigger: { type: "recurring", everyDays: 90, segmentKey: "list:c" }, steps: [email("E")] } });
  const recent = new Map([["C1", NOW - 10 * DAY_MS], ["C2", NOW - 100 * DAY_MS]]);
  const ids = leadsToEnroll(a, LEADS, baseState({ lastCompletedAtByLead: recent }));
  assert.deepEqual(ids, ["C2"]); // C1 completed 10d ago (<90), C2 100d ago (≥90)
});

test("enters_segment enrols current matches once (ever-enrolled leads are skipped)", () => {
  const a = automation([email("E")], { definition: { trigger: { type: "enters_segment", segmentKey: "list:c" }, steps: [email("E")] } });
  const ids = leadsToEnroll(a, LEADS, baseState({ everEnrolledLeadIds: new Set(["C1"]) }));
  assert.deepEqual(ids, ["C2"]);
});

test("lead_created only enrols leads created at/after the automation and never twice", () => {
  const a = {
    id: "a1", status: "active", created_at: "2025-03-01T00:00:00Z",
    definition: { trigger: { type: "lead_created" }, steps: [email("E")] },
  };
  const ids = leadsToEnroll(a, LEADS, baseState());
  assert.deepEqual(ids, ["C2"]); // C2 created 2025-06 (after floor); C1 created 2025-01 (before)
});

test("status_changes enrols leads currently holding the target status, once", () => {
  const a = automation([email("E")], { definition: { trigger: { type: "status_changes", status: "Lost" }, steps: [email("E")] } });
  const ids = leadsToEnroll(a, LEADS, baseState());
  assert.deepEqual(ids, ["C2"]);
});

test("no_contact enrols leads older than N days, once", () => {
  const a = automation([email("E")], { definition: { trigger: { type: "no_contact", days: 60 }, steps: [email("E")] } });
  const ids = leadsToEnroll(a, LEADS, baseState()); // all C leads are >60d old at NOW
  assert.deepEqual(ids.sort(), ["C1", "C2"]);
});

// ───────────────────────── sanitizeDefinition ─────────────────────────
test("sanitizeDefinition keeps a well-formed nested flow and assigns missing ids", () => {
  const out = sanitizeDefinition({
    trigger: { type: "recurring", everyDays: "45", segmentKey: "list:c", junk: 1 },
    steps: [
      { kind: "wait", value: "7", unit: "days" },
      { kind: "cond", field: "budget", op: "is", value: "u1", yes: [{ kind: "email", subject: "Hi", properties: [{ title: "V", price: 1, link: "x" }] }], no: [] },
      { kind: "action", actionType: "task", value: "Call" },
      { kind: "bogus" },
    ],
  });
  assert.equal(out.trigger.everyDays, 45);
  assert.equal(out.steps.length, 3); // bogus dropped
  assert.ok(out.steps.every((n) => n.id));
  assert.equal(out.steps[1].yes[0].kind, "email");
  assert.equal(out.steps[1].yes[0].properties.length, 1);
});

test("sanitizeTrigger falls back to recurring and clamps numbers", () => {
  assert.deepEqual(sanitizeTrigger({ type: "nope" }), { type: "recurring", everyDays: 90, segmentKey: "list:all" });
  assert.equal(sanitizeTrigger({ type: "no_contact", days: 9999 }).days, 3650);
  assert.equal(sanitizeTrigger({ type: "recurring", everyDays: 0 }).everyDays, 1);
});

test("sanitizeDefinition caps wait value and property count", () => {
  const out = sanitizeDefinition({ steps: [{ kind: "wait", value: 999, unit: "weeks" }, { kind: "email", properties: Array(20).fill({ title: "x" }) }] });
  assert.equal(out.steps[0].value, 365);
  assert.equal(out.steps[0].unit, "days"); // unknown unit → days
  assert.equal(out.steps[1].properties.length, 6);
});

// ───────────────────────── describe ─────────────────────────
test("describeTrigger / describeAutomation read like the mock", () => {
  const a = automation([email("E1"), email("E2")], { approve_before_send: true,
    definition: { trigger: { type: "recurring", everyDays: 90, segmentKey: "list:c" }, steps: [email("E1"), email("E2")] } });
  assert.equal(describeTrigger(a, "C leads"), "Recurring · every 90 days · segment “C leads”");
  assert.equal(describeAutomation(a, "C leads"), "Recurring · every 90 days · segment “C leads” · 2 emails · approval before sending");
});

// ───────────────────────── small time helpers ─────────────────────────
test("daysSinceCreated / createdMs / durationMs behave", () => {
  assert.equal(daysSinceCreated({ created_at: new Date(NOW - 10 * DAY_MS).toISOString() }, NOW), 10);
  assert.equal(daysSinceCreated({}, NOW), 0);
  assert.equal(createdMs({ date: "2025-01-01T00:00:00Z" }), Date.parse("2025-01-01T00:00:00Z"));
  assert.equal(createdMs({}), null);
  assert.equal(durationMs({ unit: "days", value: 2 }), 2 * DAY_MS);
  assert.equal(durationMs({ unit: "hours", value: 5 }), 5 * HOUR_MS);
});
