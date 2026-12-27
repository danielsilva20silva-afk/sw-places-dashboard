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
    if (rep < 1e6) return "u1";
    if (rep < 2.5e6) return "b1_25";
    if (rep < 5e6) return "b25_5";
    return "o5";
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

export function findSegment(key) {
  return SEGMENTS.find((s) => s.key === key) || null;
}

// Emailable recipients of one segment (used by the server send path AND the UI
// count). Suppressed / A / invalid-email leads are already excluded by isEmailable.
export function recipientsForSegment(leads, suppressed, key) {
  const seg = findSegment(key);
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
