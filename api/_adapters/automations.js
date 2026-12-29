// Email-automation flow engine for the brandon Emails tab. PURE logic (no I/O, no
// Node/browser-only APIs) so it drives BOTH sides: the frontend builder (preview,
// summaries, sanitize-on-save) and the server tick (enrol, advance, send/queue).
// Leading underscore folder → never its own serverless function.
//
// A flow is { trigger, steps[] }. Steps run top-to-bottom; a `cond` node forks into
// a yes/no branch (Klaviyo-style), each a nested steps[] that rejoins after the cond.
// An enrollment walks the tree via a serializable `cursor` path and a `next_due_at`.
//
// SAFETY RAILS (enforced here, exercised by the tests):
//   • Only EMAILABLE leads are ever enrolled or emailed (valid email, not suppressed,
//     class ≠ A) — isEmailable() is the single gate, shared with campaigns.
//   • At most ONE automation email per lead per 7 days, GLOBAL across every automation
//     (the caller supplies each lead's last automation-send time).
//   • One active enrollment per automation+lead; re-triggering while enrolled is a noop
//     (the caller passes the set of already-active lead ids; the DB has a matching
//     partial-unique index as a hard backstop).
//   • No send happens unless the automation is ACTIVE and (approve-before-send is off,
//     or the queued approval was approved). Paused/draft automations are never ticked.

import { isEmailable, findSegment, matchesCondition } from "./emailSegments.js";

export const DAY_MS = 86400000;
export const HOUR_MS = 3600000;
export const SEVEN_DAYS_MS = 7 * DAY_MS;
// Per-tick global cap on real sends, so repeated/overlapping ticks stay bounded and
// safe on Hobby timeouts (work left over is simply picked up by the next tick).
export const DEFAULT_SEND_CAP = 25;

export const TRIGGER_TYPES = ["recurring", "lead_created", "enters_segment", "status_changes", "no_contact"];
export const BLOCK_KINDS = ["wait", "cond", "email", "action"];
export const ACTION_TYPES = ["tag", "status", "task"];
export const AUTOMATION_STATUSES = ["draft", "active", "paused"];
export const ENROLLMENT_STATUSES = ["active", "waiting_approval", "done", "cancelled"];

const s = (v) => (v == null ? "" : String(v));
const clampInt = (v, lo, hi, dflt) => {
  const n = Math.trunc(Number(v));
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, n));
};

// ───────────────────────── time helpers ─────────────────────────
// A lead's "age" in days (created_at | date), mirroring emailSegments' private helper.
// Used by the no-contact trigger. `now` is injected so tests are deterministic.
export function daysSinceCreated(lead, now = Date.now()) {
  const raw = s(lead?.created_at || lead?.date).trim();
  if (!raw) return 0;
  const t = new Date(raw).getTime();
  if (!Number.isFinite(t)) return 0;
  return Math.floor((now - t) / DAY_MS);
}
export function createdMs(lead) {
  const raw = s(lead?.created_at || lead?.date).trim();
  if (!raw) return null;
  const t = new Date(raw).getTime();
  return Number.isFinite(t) ? t : null;
}

export function durationMs(node) {
  const value = clampInt(node?.value, 0, 100000, 0);
  return (s(node?.unit) === "hours" ? HOUR_MS : DAY_MS) * value;
}

// ───────────────────────── flow-tree navigation ─────────────────────────
// A cursor is a serializable path into the steps tree: alternating [index, branch,
// index, branch, …, index]. Even positions are array indices; odd positions are the
// branch key ("yes" | "no") taken at a cond. Length is always odd.

export function firstPath(steps) {
  return Array.isArray(steps) && steps.length ? [0] : null;
}

export function nodeAtPath(steps, path) {
  if (!Array.isArray(steps) || !Array.isArray(path) || !path.length) return null;
  let list = steps;
  let node = null;
  for (let i = 0; i < path.length; i += 2) {
    node = list[path[i]];
    if (!node) return null;
    const br = path[i + 1];
    if (br === undefined) break;
    list = Array.isArray(node[br]) ? node[br] : [];
  }
  return node;
}

// The array that the LAST index of `path` indexes into (its container list).
function listForPath(steps, path) {
  let list = steps;
  for (let i = 0; i + 2 < path.length; i += 2) {
    const node = list[path[i]];
    const br = path[i + 1];
    list = Array.isArray(node?.[br]) ? node[br] : [];
  }
  return list;
}

// Which branch a cond takes for a given lead ("yes" when the condition matches).
export function condBranch(node, lead) {
  return matchesCondition(lead, { field: node?.field, op: node?.op, value: node?.value }) ? "yes" : "no";
}

// The next path to visit after the node at `path`. A cond descends into its chosen,
// non-empty branch; otherwise we move to the next sibling, popping back up out of a
// finished branch (so a branch rejoins the main line after the cond). null = flow end.
export function advance(steps, path, lead) {
  const node = nodeAtPath(steps, path);
  if (node && node.kind === "cond") {
    const br = condBranch(node, lead);
    const branchList = Array.isArray(node[br]) ? node[br] : [];
    if (branchList.length) return [...path, br, 0];
    // empty branch → fall through to the sibling after this cond
  }
  let p = path.slice();
  while (p.length) {
    const list = listForPath(steps, p);
    const lastIdx = p[p.length - 1];
    if (lastIdx + 1 < list.length) {
      p[p.length - 1] = lastIdx + 1;
      return p;
    }
    p = p.slice(0, p.length - 2); // pop [branch, index] back to the parent
  }
  return null;
}

// ───────────────────────── the per-enrollment engine ─────────────────────────
// Walks one enrollment forward from its cursor until it hits a wait, a parked
// approval, the send budget, the 7-day rail, or the end. PURE: it returns the next
// enrollment state plus a list of effects for the caller to actually perform.
//
// ctx = {
//   now,                 ms
//   lead,                the resolved lead (for cond evaluation + rails)
//   canEmail,            isEmailable(lead) right now — a send is skipped if false
//   lastEmailAt,         ms of this lead's most recent automation send, or null (7-day rail)
//   sendBudget,          how many real sends are still allowed this tick
//   approveBeforeSend,   the automation's toggle
// }
// Returns { enrollment:{status,cursor,next_due_at}, effects:[{type,node}], sends }.
// effect.type ∈ "send" | "approval" | "action".
export function runEnrollment(automation, enrollment, ctx) {
  const steps = (automation && automation.definition && automation.definition.steps) || [];
  const now = ctx.now;
  let cursor = enrollment.cursor || null;
  let status = "active";
  let nextDue = null;
  let sends = 0;
  let lastEmail = ctx.lastEmailAt == null ? null : Number(ctx.lastEmailAt);
  const effects = [];

  let guard = 0;
  while (cursor && guard++ < 1000) {
    const node = nodeAtPath(steps, cursor);
    if (!node) { cursor = null; break; } // malformed cursor → treat as finished

    if (node.kind === "wait") {
      nextDue = now + durationMs(node);
      cursor = advance(steps, cursor, ctx.lead);
      break; // park until the wait elapses
    }

    if (node.kind === "cond") {
      cursor = advance(steps, cursor, ctx.lead);
      continue;
    }

    if (node.kind === "email") {
      // Rail: never email a lead that isn't emailable right now — skip the node.
      if (!ctx.canEmail) { cursor = advance(steps, cursor, ctx.lead); continue; }
      // Rail: at most one automation email per lead per 7 days (global). Hold here.
      if (lastEmail != null && now - lastEmail < SEVEN_DAYS_MS) {
        nextDue = lastEmail + SEVEN_DAYS_MS;
        break; // cursor stays ON the email node
      }
      // Out of send budget for this tick — defer, keep the cursor on the email.
      if (sends >= ctx.sendBudget) { nextDue = now; break; }

      if (ctx.approveBeforeSend) {
        effects.push({ type: "approval", node });
        status = "waiting_approval";
        nextDue = null; // parked until Brandon approves/rejects
        break; // cursor stays ON the email node
      }
      effects.push({ type: "send", node });
      sends++;
      lastEmail = now; // the just-sent email counts toward the rail for later email nodes
      cursor = advance(steps, cursor, ctx.lead);
      continue;
    }

    if (node.kind === "action") {
      effects.push({ type: "action", node });
      cursor = advance(steps, cursor, ctx.lead);
      continue;
    }

    cursor = advance(steps, cursor, ctx.lead); // unknown kind → skip defensively
  }

  if (!cursor && status === "active") status = "done";
  return { enrollment: { ...enrollment, status, cursor, next_due_at: nextDue }, effects, sends };
}

// Resolve a parked approval: advance the cursor PAST the email node it was waiting on
// and re-activate so the next tick continues the flow. The send itself (on approve)
// is the caller's job; this only moves the enrollment forward. `lead` is optional —
// an email node is never a cond, so advancing off it doesn't consult the lead.
export function resolveApproval(automation, enrollment, { now = Date.now(), lead = {} } = {}) {
  const steps = (automation && automation.definition && automation.definition.steps) || [];
  const cursor = advance(steps, enrollment.cursor || [], lead);
  return { ...enrollment, status: "active", cursor, next_due_at: cursor ? now : null };
}

// ───────────────────────── enrollment (trigger matching) ─────────────────────────
// Which leads should be enrolled into `automation` on this tick. PURE: the caller
// supplies the current world (leads, suppression, existing enrollments) and we return
// the lead ids to enrol. Every candidate must be emailable AND have no active
// enrollment; the per-trigger rule decides the rest.
//
// state = {
//   now, suppressed,                     Set of suppressed lead ids (or array)
//   activeLeadIds,                       Set of lead ids with an active/waiting enrollment here
//   everEnrolledLeadIds,                 Set of lead ids EVER enrolled here (any status)
//   lastCompletedAtByLead,               Map lead_id → ms of the last completed enrollment
//   customSegments,                      resolved custom segment objects (for segment keys)
// }
export function leadsToEnroll(automation, leads, state) {
  const def = automation?.definition || {};
  const trigger = def.trigger || {};
  const now = state.now ?? Date.now();
  const active = toSet(state.activeLeadIds);
  const ever = toSet(state.everEnrolledLeadIds);
  const lastDone = state.lastCompletedAtByLead instanceof Map ? state.lastCompletedAtByLead : new Map();
  const custom = state.customSegments || [];
  const supp = toSet(state.suppressed);
  const createdFloor = createdMs(automation) ?? 0; // never enrol leads older than the automation (lead_created)

  const seg = trigger.segmentKey ? findSegment(trigger.segmentKey, custom) : null;

  const out = [];
  for (const lead of leads || []) {
    const id = s(lead?.id);
    if (!id) continue;
    if (!isEmailable(lead, supp)) continue;     // rail: emailable only
    if (active.has(id)) continue;               // one active enrollment per lead

    let ok = false;
    switch (trigger.type) {
      case "recurring": {
        if (!seg || !seg.match(lead)) break;
        const done = lastDone.get(id);
        const everyMs = clampInt(trigger.everyDays, 1, 3650, 90) * DAY_MS;
        ok = done == null ? true : now - done >= everyMs;
        break;
      }
      case "enters_segment":
        ok = !!seg && seg.match(lead) && !ever.has(id); // enrol once per lead
        break;
      case "lead_created": {
        const c = createdMs(lead);
        ok = !ever.has(id) && c != null && c >= createdFloor;
        break;
      }
      case "status_changes":
        // No status history is stored, so this enrols a lead that CURRENTLY holds the
        // target status (once). Documented simplification for v1.
        ok = !ever.has(id) && s(lead?.status) === s(trigger.status) && !!s(trigger.status);
        break;
      case "no_contact":
        ok = !ever.has(id) && daysSinceCreated(lead, now) >= clampInt(trigger.days, 1, 3650, 60);
        break;
      default:
        ok = false;
    }
    if (ok) out.push(id);
  }
  return out;
}

function toSet(v) {
  if (v instanceof Set) return v;
  return new Set((v || []).map((x) => s(x)));
}

// ───────────────────────── sanitize (CRUD save) ─────────────────────────
// Normalize an incoming flow definition to a safe, bounded shape. Never throws; drops
// anything malformed. Assigns stable ids where missing. The server stores exactly what
// this returns, so the engine above only ever sees well-formed nodes.
const MAX_NODES = 100;
const MAX_DEPTH = 6;
const MAX_PROPS = 6;

export function sanitizeDefinition(input) {
  const raw = input && typeof input === "object" ? input : {};
  let n = 0;
  const seq = () => `n${++n}`;

  const prop = (p) => ({
    title: s(p?.title).slice(0, 200),
    price: s(p?.price).slice(0, 80),
    location: s(p?.location).slice(0, 200),
    photo: s(p?.photo).slice(0, 2000),
    link: s(p?.link).slice(0, 2000),
  });

  const node = (raw2, depth) => {
    if (!raw2 || typeof raw2 !== "object" || n >= MAX_NODES) return null;
    const kind = s(raw2.kind);
    if (!BLOCK_KINDS.includes(kind)) return null;
    const id = raw2.id != null && s(raw2.id) ? s(raw2.id) : seq();
    n++;
    if (kind === "wait") {
      const unit = s(raw2.unit) === "hours" ? "hours" : "days";
      return { id, kind, unit, value: clampInt(raw2.value, 1, 365, 1) };
    }
    if (kind === "cond") {
      const yes = depth < MAX_DEPTH ? list(raw2.yes, depth + 1) : [];
      const no = depth < MAX_DEPTH ? list(raw2.no, depth + 1) : [];
      return { id, kind, field: s(raw2.field), op: s(raw2.op), value: raw2.value ?? "", yes, no };
    }
    if (kind === "email") {
      const props = (Array.isArray(raw2.properties) ? raw2.properties : []).slice(0, MAX_PROPS).map(prop);
      return {
        id, kind,
        template: s(raw2.template).slice(0, 80),
        subject: s(raw2.subject).slice(0, 300),
        intro: s(raw2.intro).slice(0, 4000),
        properties: props,
      };
    }
    // action
    const actionType = ACTION_TYPES.includes(s(raw2.actionType)) ? s(raw2.actionType) : "tag";
    return { id, kind, actionType, value: s(raw2.value).slice(0, 200) };
  };

  const list = (arr, depth) => {
    const out = [];
    for (const item of Array.isArray(arr) ? arr : []) {
      if (n >= MAX_NODES) break;
      const node2 = node(item, depth);
      if (node2) out.push(node2);
    }
    return out;
  };

  return { trigger: sanitizeTrigger(raw.trigger), steps: list(raw.steps, 0) };
}

export function sanitizeTrigger(raw) {
  const t = raw && typeof raw === "object" ? raw : {};
  const type = TRIGGER_TYPES.includes(s(t.type)) ? s(t.type) : "recurring";
  const out = { type };
  if (type === "recurring") { out.everyDays = clampInt(t.everyDays, 1, 3650, 90); out.segmentKey = s(t.segmentKey) || "list:all"; }
  else if (type === "enters_segment") { out.segmentKey = s(t.segmentKey) || "list:all"; }
  else if (type === "status_changes") { out.status = s(t.status); }
  else if (type === "no_contact") { out.days = clampInt(t.days, 1, 3650, 60); }
  return out;
}

// ───────────────────────── human-readable summary ─────────────────────────
// The one-liner under an automation's name in the list (mirrors the approved mock).
export function describeTrigger(automation, segmentName = null) {
  const t = (automation?.definition || {}).trigger || {};
  const segLabel = segmentName || t.segmentKey || "a segment";
  switch (t.type) {
    case "recurring": return `Recurring · every ${t.everyDays || 90} days · segment “${segLabel}”`;
    case "enters_segment": return `Trigger: lead enters “${segLabel}”`;
    case "lead_created": return "Trigger: lead created";
    case "status_changes": return `Trigger: status becomes “${t.status || "—"}”`;
    case "no_contact": return `Trigger: ${t.days || 60} days without contact`;
    default: return "Trigger";
  }
}

export function describeAutomation(automation, segmentName = null) {
  const bits = [describeTrigger(automation, segmentName)];
  const steps = (automation?.definition || {}).steps || [];
  const emails = countKind(steps, "email");
  if (emails) bits.push(`${emails} email${emails === 1 ? "" : "s"}`);
  if (automation?.approve_before_send) bits.push("approval before sending");
  return bits.join(" · ");
}

function countKind(steps, kind) {
  let c = 0;
  for (const node of Array.isArray(steps) ? steps : []) {
    if (node?.kind === kind) c++;
    if (node?.kind === "cond") c += countKind(node.yes, kind) + countKind(node.no, kind);
  }
  return c;
}
