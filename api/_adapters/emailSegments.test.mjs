import { test } from "node:test";
import assert from "node:assert/strict";
import {
  budgetBand, areaBand, isEmailable, computeSegments, recipientsForSegment, findSegment,
  matchesConditions, matchesCondition, matchCount, makeCustomSegment, computeCustomSegments,
} from "./emailSegments.js";

// A small fixture mirroring the real lead shape (subscribers + Meta-sheet leads).
const leads = [
  { id: "1", email: "a@x.com", classification: "A", budget: "Under €1M", area: "Quinta do Lago" }, // A → never emailable
  { id: "2", email: "b@x.com", classification: "B", budget: "€1M – €2M", area: "Vale do Lobo", created_at: "2024-01-01" }, // B, stale
  { id: "3", email: "c@x.com", classification: "C", budget: "€2M – €5M", area: "Vilamoura" },
  { id: "4", email: "d@x.com", classification: "", budget: "Over €5M", source: "Meta · Quinta do Lago villas" },
  { id: "5", email: "", classification: "C", budget: "Under €1M", area: "Loulé" }, // no email → never emailable
  { id: "6", email: "f@x.com", classification: "C", budget: "", area: "" }, // unknown budget + area
];

test("budgetBand maps the known form labels to the spec bands", () => {
  assert.equal(budgetBand({ budget: "Under €1M" }), "u1");
  assert.equal(budgetBand({ budget: "€1M – €2M" }), "b1_25");
  assert.equal(budgetBand({ budget: "€2M – €5M" }), "b25_5");
  assert.equal(budgetBand({ budget: "Over €5M" }), "o5");
  assert.equal(budgetBand({ budget: "" }), "unknown");
  assert.equal(budgetBand({}), "unknown");
});

test("budgetBand falls back to parsing free-text amounts", () => {
  assert.equal(budgetBand({ budget: "around 800k" }), "u1");
  assert.equal(budgetBand({ budget: "1.5M" }), "b1_25");
  assert.equal(budgetBand({ budget: "€3,250,000" }), "b25_5");
  assert.equal(budgetBand({ budget: "7 million" }), "o5");
});

test("areaBand prefers the area field, then source, else unknown", () => {
  assert.equal(areaBand({ area: "Quinta do Lago" }), "qdl");
  assert.equal(areaBand({ area: "Vale do Lobo" }), "vdl");
  assert.equal(areaBand({ area: "Vilamoura" }), "vilamoura");
  assert.equal(areaBand({ area: "Loulé" }), "vilamoura"); // named but not a prime area → other
  assert.equal(areaBand({ source: "Meta · Quinta do Lago villas" }), "qdl"); // dev-seed style
  assert.equal(areaBand({ source: "Meta · EN Community" }), "unknown"); // no area signal
});

test("isEmailable excludes A leads, invalid emails and suppressed leads", () => {
  assert.equal(isEmailable(leads[0], []), false); // A
  assert.equal(isEmailable(leads[1], []), true);
  assert.equal(isEmailable(leads[4], []), false); // no email
  assert.equal(isEmailable(leads[1], ["2"]), false); // suppressed
});

test("'All leads with email' segment counts every emailable lead", () => {
  const segs = computeSegments(leads, []);
  const all = segs.find((s) => s.key === "list:all");
  // emailable: ids 2,3,4,6 (1 is A, 5 has no email) → 4
  assert.equal(all.emailable, 4);
});

test("suppressing a lead drops it from the counts and recipients", () => {
  const before = computeSegments(leads, []).find((s) => s.key === "list:all").emailable;
  const after = computeSegments(leads, ["3"]).find((s) => s.key === "list:all").emailable;
  assert.equal(after, before - 1);

  const recips = recipientsForSegment(leads, ["3"], "list:all").map((l) => l.id);
  assert.ok(!recips.includes("3"));
  assert.ok(recips.includes("2"));
});

test("B-stale-60d segment only includes old B leads", () => {
  const seg = computeSegments(leads, []).find((s) => s.key === "list:b-stale60");
  assert.equal(seg.emailable, 1); // only lead 2 (B, created 2024)
});

test("recipientsForSegment matches the budget band predicate", () => {
  const recips = recipientsForSegment(leads, [], "budget:o5").map((l) => l.id);
  assert.deepEqual(recips, ["4"]); // Over €5M, emailable
});

test("findSegment returns null for an unknown key", () => {
  assert.equal(findSegment("nope"), null);
});

// ── custom (user-defined) segments ──────────────────────────────────────────────

test("matchesCondition handles enum is / is_not", () => {
  assert.equal(matchesCondition({ classification: "C" }, { field: "class", op: "is", value: "C" }), true);
  assert.equal(matchesCondition({ classification: "C" }, { field: "class", op: "is_not", value: "C" }), false);
  // empty classification normalises to "unclassified"
  assert.equal(matchesCondition({ classification: "" }, { field: "class", op: "is", value: "unclassified" }), true);
  assert.equal(matchesCondition({ budget: "Under €1M" }, { field: "budget", op: "is", value: "u1" }), true);
  assert.equal(matchesCondition({ area: "Vale do Lobo" }, { field: "area", op: "is_not", value: "qdl" }), true);
});

test("matchesCondition handles numeric gte / lte on days since", () => {
  const stale = { created_at: "2024-01-01" };
  assert.equal(matchesCondition(stale, { field: "daysSince", op: "gte", value: 60 }), true);
  assert.equal(matchesCondition(stale, { field: "daysSince", op: "lte", value: 60 }), false);
});

test("matchesCondition handles the hasEmail boolean", () => {
  assert.equal(matchesCondition({ email: "a@x.com" }, { field: "hasEmail", op: "is", value: true }), true);
  assert.equal(matchesCondition({ email: "" }, { field: "hasEmail", op: "is", value: true }), false);
  assert.equal(matchesCondition({ email: "" }, { field: "hasEmail", op: "is", value: false }), true);
});

test("matchesConditions ANDs every condition; empty list matches all", () => {
  const lead = { classification: "C", budget: "€2M – €5M", area: "Vilamoura", email: "c@x.com" };
  assert.equal(matchesConditions(lead, []), true);
  assert.equal(matchesConditions(lead, [
    { field: "class", op: "is", value: "C" },
    { field: "budget", op: "is", value: "b25_5" },
  ]), true);
  assert.equal(matchesConditions(lead, [
    { field: "class", op: "is", value: "C" },
    { field: "budget", op: "is", value: "u1" }, // fails → whole AND fails
  ]), false);
});

test("matchCount applies suppression and the no-A rule to custom conditions", () => {
  // Condition "class is C" matches leads 3 and 6 (both emailable); lead 5 is C but has no email.
  const conds = [{ field: "class", op: "is", value: "C" }];
  assert.equal(matchCount(leads, [], conds), 2);
  assert.equal(matchCount(leads, ["3"], conds), 1); // suppress one
  // "class is A" can never yield an emailable recipient (A leads are excluded).
  assert.equal(matchCount(leads, [], [{ field: "class", op: "is", value: "A" }]), 0);
});

test("recipientsForSegment resolves a custom:<id> key via makeCustomSegment", () => {
  const seg = makeCustomSegment({ id: "x1", name: "Cold Vilamoura", conditions: [
    { field: "class", op: "is", value: "C" },
    { field: "area", op: "is", value: "vilamoura" },
  ] });
  const recips = recipientsForSegment(leads, [], "custom:x1", [seg]).map((l) => l.id);
  assert.deepEqual(recips, ["3"]); // lead 3 is C + Vilamoura + emailable
  // the count equals what computeCustomSegments reports (UI == send)
  const stats = computeCustomSegments(leads, [], [{ id: "x1", name: "Cold Vilamoura", conditions: seg.conditions }]);
  assert.equal(stats[0].emailable, recips.length);
  assert.equal(stats[0].key, "custom:x1");
});
