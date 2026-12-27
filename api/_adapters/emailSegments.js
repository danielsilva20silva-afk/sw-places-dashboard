// Audience segmentation for the brandon Emails feature. PURE logic, no I/O and no
// Node/browser-only APIs, so BOTH sides import it directly:
//   • the frontend (src/tabs/EmailsTab.jsx) — live segment cards + recipient counts
//   • the backend  (api/brandon-store.js email-send) — resolve recipients server-side
// Keeping one source of truth means the count the user sees always equals the count
// that is actually sent to. Leading underscore folder → never its own serverless fn.
//
// A lead is EMAILABLE for a newsletter iff it has a valid email, is NOT suppressed
// (unsubscribed), and is not an "A" lead (A leads are hand-managed, never bulk-mailed).

// ── contact validation (same shape as api/_notify.js / utils.js) ──
function isPlaceholder(v) {
  if (typeof v !== "string") return true;
  const s = v.trim();
  return s === "" || s.startsWith("{{");
}
export function hasValidEmail(v) {
  if (isPlaceholder(v)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v).trim());
}

// A Set/array of suppressed lead ids → a fast membership test (ids compared as strings).
function suppressedSet(suppressed) {
  if (suppressed instanceof Set) return suppressed;
  return new Set((suppressed || []).map((x) => String(x)));
}

export function isEmailable(lead, suppressed) {
  if (!lead) return false;
  const supp = suppressedSet(suppressed);
  if (supp.has(String(lead.id))) return false;
  if (String(lead.classification || "").toUpperCase() === "A") return false;
  return hasValidEmail(lead.email);
}

// ── budget band ──────────────────────────────────────────────────────────────
// Brandon's Meta form stores one of four labels ("Under €1M", "€1M – €2M",
// "€2M – €5M", "Over €5M"); the subscribers table may also hold free text. Map the
// known labels first (exact intent), then fall back to parsing euro amounts, then
// "unknown". Defensive: never throws on odd input.
export const BUDGET_BANDS = [
  { key: "u1", label: "Under €1M" },
  { key: "b1_25", label: "€1M – €2.5M" },
  { key: "b25_5", label: "€2.5M – €5M" },
  { key: "o5", label: "€5M+" },
  { key: "unknown", label: "Budget unknown" },
];

function parseAmounts(s) {
  const out = [];
  const re = /(\d[\d.,]*)\s*(m|k|mil|million)?/gi;
  let m;
  while ((m = re.exec(s))) {
    let digits = m[1];
    // strip thousands separators (both "1.500.000" and "1,500,000")
    if (/[.,]\d{3}(\D|$)/.test(digits)) digits = digits.replace(/[.,]/g, "");
    else digits = digits.replace(/,/g, ".");
    let n = parseFloat(digits);
    if (isNaN(n) || n <= 0) continue;
    const unit = (m[2] || "").toLowerCase();
    if (unit === "m" || unit === "million") n *= 1e6;
    else if (unit === "k" || unit === "mil") n *= 1e3;
    out.push(n);
  }
  return out;
}

// A euro amount → band key, using the band thresholds. The ONE source of truth for
// the thresholds, so listings (which have a numeric price) bucket into the exact same
// bands the email segments use — essential for auto-matching listings to a segment.
export function budgetBandForAmount(amount) {
  const n = Number(amount);
  if (!isFinite(n) || n <= 0) return "unknown";
  if (n < 1e6) return "u1";
  if (n < 2.5e6) return "b1_25";
  if (n < 5e6) return "b25_5";
  return "o5";
}

export function budgetBand(lead) {
  const raw = String(lead?.budget || "").trim();
  if (!raw) return "unknown";
  const s = raw.toLowerCase();
  // Explicit known phrasings first.
  if (/\bunder\b/.test(s) || /^\s*<\s*€?\s*1/.test(s) || /up to\s*€?\s*1\s*m/.test(s)) return "u1";
  if (/\bover\b/.test(s) || /€?\s*5\s*m\s*\+/.test(s) || /\b5\s*m\+?\s*(and|or)?\s*(over|above|more|up)/.test(s)) return "o5";
  const nums = parseAmounts(s);
  if (nums.length) {
    // A range → its midpoint; a single figure → itself.
    const rep = nums.length > 1 ? (Math.min(...nums) + Math.max(...nums)) / 2 : nums[0];
    return budgetBandForAmount(rep);
  }
  return "unknown";
}

// ── area band ────────────────────────────────────────────────────────────────
// Prefer the lead's own `area` field; fall back to source/notes for the dev seed
// (which encodes the area inside the source string). The two prime areas are their
// own buckets; any other NAMED area folds into "Vilamoura / other"; no signal →
// "Area unknown" (we never guess).
export const AREA_BANDS = [
  { key: "qdl", label: "Quinta do Lago" },
  { key: "vdl", label: "Vale do Lobo" },
  { key: "vilamoura", label: "Vilamoura / other" },
  { key: "unknown", label: "Area unknown" },
];

export function areaBand(lead) {
  const area = String(lead?.area || "").trim();
  const hay = (area + " " + String(lead?.source || "") + " " + String(lead?.notes || "")).toLowerCase();
  if (/quinta\s*do\s*lago|\bqdl\b/.test(hay)) return "qdl";
  if (/vale\s*do\s*lobo|\bvdl\b/.test(hay)) return "vdl";
  if (/vilamoura/.test(hay)) return "vilamoura";
  if (area) return "vilamoura"; // a named area that isn't one of the two prime spots
  return "unknown";
}

// ── staleness ──
function daysSince(lead) {
  const raw = String(lead?.created_at || lead?.date || "").trim();
  if (!raw) return 0;
  const t = new Date(raw).getTime();
  if (isNaN(t)) return 0;
  return Math.floor((Date.now() - t) / 86400000);
}

// ── segment definitions ────────────────────────────────────────────────────────
// Each segment is one targetable audience: a predicate over a lead plus the
// secondary dimension to break its card down by. `group` drives the UI sectioning.
const BUDGET_SEGMENTS = BUDGET_BANDS.filter((b) => b.key !== "unknown").map((b) => ({
  key: `budget:${b.key}`,
  name: b.label,
  group: "budget",
  breakdownBy: "area",
  match: (l) => budgetBand(l) === b.key,
}));

const AREA_SEGMENTS = AREA_BANDS.filter((a) => a.key !== "unknown").map((a) => ({
  key: `area:${a.key}`,
  name: a.label,
  group: "area",
  breakdownBy: "budget",
  match: (l) => areaBand(l) === a.key,
}));

const LIST_SEGMENTS = [
  { key: "list:c", name: "C leads", group: "list", breakdownBy: "area", match: (l) => String(l.classification || "").toUpperCase() === "C" },
  { key: "list:b-stale60", name: "B leads · stale 60d+", group: "list", breakdownBy: "area", match: (l) => String(l.classification || "").toUpperCase() === "B" && daysSince(l) >= 60 },
  { key: "list:all", name: "All leads with email", group: "list", breakdownBy: "budget", match: () => true },
];

export const SEGMENTS = [...LIST_SEGMENTS, ...BUDGET_SEGMENTS, ...AREA_SEGMENTS];

// Resolve a segment by key. `custom` is an optional list of user-defined segment
// objects (from makeCustomSegment) so custom:<id> keys resolve the same way as the
// built-ins — on BOTH the server (send) and the client (count), keeping them equal.
export function findSegment(key, custom = []) {
  return SEGMENTS.find((s) => s.key === key) || (custom || []).find((s) => s.key === key) || null;
}

// Emailable recipients of one segment (used by the server send path AND the UI
// count). Suppressed / A / invalid-email leads are already excluded by isEmailable.
export function recipientsForSegment(leads, suppressed, key, custom = []) {
  const seg = findSegment(key, custom);
  if (!seg) return [];
  const supp = suppressedSet(suppressed);
  return (leads || []).filter((l) => isEmailable(l, supp) && seg.match(l));
}

// Everything the Segments view needs, in one pass: for every segment, its emailable
// count and a small breakdown (top sub-buckets of its secondary dimension).
export function computeSegments(leads, suppressed) {
  const supp = suppressedSet(suppressed);
  const emailable = (leads || []).filter((l) => isEmailable(l, supp));
  const bandLabel = (dim, lead) =>
    dim === "budget"
      ? (BUDGET_BANDS.find((b) => b.key === budgetBand(lead)) || {}).label
      : (AREA_BANDS.find((a) => a.key === areaBand(lead)) || {}).label;

  return SEGMENTS.map((seg) => {
    const members = emailable.filter(seg.match);
    const counts = new Map();
    for (const l of members) {
      const label = bandLabel(seg.breakdownBy, l) || "—";
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    const breakdown = [...counts.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 3);
    return { key: seg.key, name: seg.name, group: seg.group, emailable: members.length, breakdown };
  });
}

// ── custom (user-defined) segments ───────────────────────────────────────────────
// A custom segment is a name + a list of conditions combined with AND. Each
// condition is { field, op, value }. Evaluation is PURE and shared by the server
// (send path) and the client (live count + cards), so a campaign to a custom
// segment reaches exactly the leads the UI counted — and suppression + the no-A
// rule still apply, because the final filter always goes through isEmailable.

// The condition fields, their operators and (for enums) their intrinsic options.
// `status` has no options here — it's client-configured, so the UI injects the
// current STATUSES. This is the single source of truth the builder UI renders from.
export const CLASS_OPTIONS = [
  { value: "A", label: "A · Hot" },
  { value: "B", label: "B · Warm" },
  { value: "C", label: "C · Cold" },
  { value: "unclassified", label: "Unclassified" },
];
export const CONDITION_FIELDS = [
  { field: "class", label: "Classification", type: "enum", ops: ["is", "is_not"], options: CLASS_OPTIONS },
  { field: "budget", label: "Budget band", type: "enum", ops: ["is", "is_not"], options: BUDGET_BANDS.map((b) => ({ value: b.key, label: b.label })) },
  { field: "area", label: "Area", type: "enum", ops: ["is", "is_not"], options: AREA_BANDS.map((a) => ({ value: a.key, label: a.label })) },
  { field: "status", label: "Status", type: "enum", ops: ["is", "is_not"], options: [] },
  { field: "daysSince", label: "Days since last contact", type: "number", ops: ["gte", "lte"] },
  { field: "hasEmail", label: "Has email", type: "bool", ops: ["is"], options: [{ value: true, label: "Yes" }, { value: false, label: "No" }] },
];
export const OPERATOR_LABELS = { is: "is", is_not: "is not", gte: "≥", lte: "≤" };

export function fieldDef(field) {
  return CONDITION_FIELDS.find((f) => f.field === field) || null;
}

// The lead's value for a condition field, normalised to the same space the options
// use (class "" → "unclassified"; budget/area → band keys; hasEmail → boolean).
function fieldValue(field, lead) {
  switch (field) {
    case "class": {
      const c = String(lead?.classification || "").toUpperCase();
      return c === "A" || c === "B" || c === "C" ? c : "unclassified";
    }
    case "budget": return budgetBand(lead);
    case "area": return areaBand(lead);
    case "status": return String(lead?.status || "");
    case "daysSince": return daysSince(lead);
    case "hasEmail": return hasValidEmail(lead?.email);
    default: return null;
  }
}

export function matchesCondition(lead, cond) {
  if (!cond || !cond.field) return true;
  const v = fieldValue(cond.field, lead);
  switch (cond.op) {
    case "is": return String(v) === String(cond.value);
    case "is_not": return String(v) !== String(cond.value);
    case "gte": return Number(v) >= Number(cond.value);
    case "lte": return Number(v) <= Number(cond.value);
    default: return false;
  }
}

// AND over all conditions. An empty list matches every lead (so a new, condition-less
// segment behaves like "all leads with email" once isEmailable is applied).
export function matchesConditions(lead, conditions) {
  if (!Array.isArray(conditions) || conditions.length === 0) return true;
  return conditions.every((c) => matchesCondition(lead, c));
}

// A stored row { id, name, conditions } → a segment object shaped like the built-ins,
// so findSegment / recipientsForSegment treat it identically.
export function makeCustomSegment(row) {
  const conditions = Array.isArray(row?.conditions) ? row.conditions : [];
  return {
    key: `custom:${row?.id}`, id: row?.id, name: row?.name || "Untitled segment",
    group: "custom", breakdownBy: "budget", conditions,
    match: (l) => matchesConditions(l, conditions),
  };
}

// Live emailable-match count for an in-progress condition list (the modal's counter).
export function matchCount(leads, suppressed, conditions) {
  const supp = suppressedSet(suppressed);
  return (leads || []).filter((l) => isEmailable(l, supp) && matchesConditions(l, conditions)).length;
}

// Stats for each stored custom segment (count + a budget breakdown), carrying `id`
// and `conditions` through so the UI can edit them. Mirrors computeSegments' shape.
export function computeCustomSegments(leads, suppressed, rows) {
  const supp = suppressedSet(suppressed);
  const emailable = (leads || []).filter((l) => isEmailable(l, supp));
  return (rows || []).map((row) => {
    const conditions = Array.isArray(row?.conditions) ? row.conditions : [];
    const members = emailable.filter((l) => matchesConditions(l, conditions));
    const counts = new Map();
    for (const l of members) {
      const label = (BUDGET_BANDS.find((b) => b.key === budgetBand(l)) || {}).label || "—";
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    const breakdown = [...counts.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 3);
    return { key: `custom:${row.id}`, id: row.id, name: row.name, group: "custom", conditions, emailable: members.length, breakdown };
  });
}
