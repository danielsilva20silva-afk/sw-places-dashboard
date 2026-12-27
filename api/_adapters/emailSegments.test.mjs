import { test } from "node:test";
import assert from "node:assert/strict";
import {
  budgetBand, areaBand, isEmailable, computeSegments, recipientsForSegment, findSegment,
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
