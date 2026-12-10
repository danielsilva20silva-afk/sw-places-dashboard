// Unit tests for the meta-pull safety net (resource=meta-pull) pure helpers.
// Drives the REAL exported helpers with injected fakes — no network, no Google.
// Run: node api/_tests/brandon-store.test.mjs
// Lives under api/_tests/ (underscore-excluded) so Vercel never counts it as a
// serverless function — the Hobby plan caps api/ at 12 functions.
import assert from "node:assert/strict";
import { isPullAuthorized, flattenFieldData, buildPullRows } from "../brandon-store.js";

let n = 0;
const ok = (name) => { n++; console.log("✓", name); };

// ── auth gate ──
{
  const req = (tok) => ({ headers: tok == null ? {} : { "x-pull-token": tok } });
  assert.equal(isPullAuthorized(req("s3cret"), "s3cret"), true, "matching token authorizes");
  assert.equal(isPullAuthorized(req("wrong"), "s3cret"), false, "wrong token → 401");
  assert.equal(isPullAuthorized(req(null), "s3cret"), false, "missing header → 401");
  assert.equal(isPullAuthorized(req(""), "s3cret"), false, "empty header → 401");
  assert.equal(isPullAuthorized(req("anything"), ""), false, "unset secret authorizes nobody (fail closed)");
  assert.equal(isPullAuthorized(req("anything"), undefined), false, "undefined secret fails closed");
  assert.equal(isPullAuthorized({}, "s3cret"), false, "no headers object → 401");
  ok("auth gate: only x-pull-token === META_PULL_SECRET passes; fails closed");
}

// ── field_data flattening → standard + custom columns ──
{
  const flat = flattenFieldData([
    { name: "email", values: ["eric@eneconveyors.com"] },
    { name: "full_name", values: ["Eric Niblock"] },
    { name: "phone_number", values: ["+351912345678"] },
    { name: "which_areas_are_you_interested_in?", values: ["quinta_do_lago"] },
  ]);
  assert.equal(flat.email, "eric@eneconveyors.com", "native email → email col");
  assert.equal(flat.full_name, "Eric Niblock", "native full_name → full_name col");
  assert.equal(flat.phone, "+351912345678", "phone_number alias → phone col");
  assert.equal(flat["which_areas_are_you_interested_in?"], "quinta_do_lago", "custom question kept by field name");
  assert.ok(!("phone_number" in flat), "phone_number is NOT kept as its own column (mapped to phone)");
  ok("flatten: native prefill → standard cols; custom question kept by name");
}
{
  // multi-value joins; empty values skipped; first non-empty wins per column
  const flat = flattenFieldData([
    { name: "Email", values: [""] },
    { name: "mail", values: ["a@b.com"] },
    { name: "interests", values: ["golf", "beach"] },
    { name: "blank", values: [] },
  ]);
  assert.equal(flat.email, "a@b.com", "empty native email skipped; later email-alias wins");
  assert.equal(flat.interests, "golf, beach", "multi-value custom joined with comma");
  assert.ok(!("blank" in flat), "no-value field produces no column");
  ok("flatten: empty-skip, multi-value join, alias casing");
}

// ── dedup by id (existing tab ids + within-run) ──
{
  const forms = [{ id: "f1", name: "Form One" }];
  const leadsByForm = {
    f1: [
      { id: "L1", created_time: "2026-12-07T10:00:00+0000", field_data: [{ name: "email", values: ["x@y.com"] }] },
      { id: "L2", created_time: "2026-12-07T11:00:00+0000", field_data: [] },
      { id: "L1", created_time: "2026-12-07T10:00:00+0000", field_data: [] }, // dup within run
    ],
  };
  const built = await buildPullRows({
    forms,
    fetchFormLeads: (id) => Promise.resolve(leadsByForm[id] || []),
    existingIds: new Set(["L2"]), // L2 already in the tab
    baseHeader: [],
    cutoffMs: 0,
  });
  assert.equal(built.leadsSeen, 3, "all rows counted as seen");
  assert.equal(built.leadsNew, 1, "only L1 is new (L2 pre-existing, second L1 deduped)");
  assert.equal(built.rows.length, 1);
  assert.equal(built.rows[0][built.header.indexOf("id")], "l:L1", "written id carries the native 'l:' prefix");
  assert.deepEqual(built.perForm, [{ form_name: "Form One", new: 1 }]);
  ok("dedup: skips tab-existing ids and within-run duplicates");
}

// ── lookback window filters old leads ──
{
  const now = Date.now();
  const forms = [{ id: "f1", name: "F" }];
  const leads = [
    { id: "new", created_time: new Date(now - 1 * 3600 * 1000).toISOString() },
    { id: "old", created_time: new Date(now - 100 * 3600 * 1000).toISOString() },
  ];
  const built = await buildPullRows({
    forms,
    fetchFormLeads: () => Promise.resolve(leads),
    existingIds: new Set(),
    baseHeader: [],
    cutoffMs: now - 72 * 3600 * 1000,
  });
  assert.equal(built.leadsNew, 1, "only the lead inside the 72h window is written");
  assert.equal(built.rows[0][built.header.indexOf("id")], "l:new");
  ok("lookback: leads older than the cutoff are skipped");
}

// ── per-form error isolation ──
{
  const forms = [
    { id: "good1", name: "Good One" },
    { id: "bad", name: "Broken Form" },
    { id: "good2", name: "Good Two" },
  ];
  const built = await buildPullRows({
    forms,
    fetchFormLeads: (id) => {
      if (id === "bad") return Promise.reject(new Error("form-level boom"));
      return Promise.resolve([{ id: `${id}-L`, created_time: "2026-12-07T10:00:00+0000", field_data: [] }]);
    },
    existingIds: new Set(),
    baseHeader: [],
    cutoffMs: 0,
  });
  assert.equal(built.leadsNew, 2, "both good forms' leads still collected");
  assert.equal(built.errors.length, 1, "exactly one per-form error recorded");
  assert.match(built.errors[0], /Broken Form: form-level boom/, "error names the failing form");
  assert.deepEqual(built.perForm, [
    { form_name: "Good One", new: 1 },
    { form_name: "Broken Form", new: 0 },
    { form_name: "Good Two", new: 1 },
  ]);
  ok("per-form isolation: one form failing never sinks the others");
}

// ── token error short-circuits with the canonical renew message ──
{
  const forms = [{ id: "f1", name: "F1" }, { id: "f2", name: "F2" }];
  const tokenErr = Object.assign(new Error("Error validating access token"), { code: "token" });
  let calls = 0;
  const built = await buildPullRows({
    forms,
    fetchFormLeads: () => { calls++; return Promise.reject(tokenErr); },
    existingIds: new Set(),
    baseHeader: [],
    cutoffMs: 0,
  });
  assert.equal(calls, 1, "stops after the first token failure (no point hitting more forms)");
  assert.deepEqual(built.errors, ["Meta token expired — renew it"]);
  assert.equal(built.leadsNew, 0);
  ok("token error: short-circuits with 'Meta token expired — renew it'");
}

// ── header grows for new custom columns; base cols preserved ──
{
  const base = ["id", "created_time", "email", "full_name", "phone"];
  const built = await buildPullRows({
    forms: [{ id: "f1", name: "F1" }],
    fetchFormLeads: () => Promise.resolve([
      { id: "L1", created_time: "2026-12-07T10:00:00+0000", field_data: [{ name: "budget_range", values: ["1M+"] }] },
    ]),
    existingIds: new Set(),
    baseHeader: base,
    cutoffMs: 0,
  });
  assert.deepEqual(built.header.slice(0, base.length), base, "existing header preserved in order");
  assert.ok(built.header.includes("budget_range"), "new custom column appended");
  assert.equal(built.rows[0][built.header.indexOf("budget_range")], "1M+");
  ok("header: new question columns appended, base order preserved");
}

// ── fix: the pull tab only gains genuinely-lost leads ──
// handleMetaPull now seeds existingIds from the id column of EVERY tab (native form
// tabs + the pull tab), so a lead already living in a native tab is never written
// to the pull tab (no shadow row). buildPullRows enforces it via existingIds.
{
  const forms = [{ id: "f1", name: "Vale Formoso" }];
  const built = await buildPullRows({
    forms,
    fetchFormLeads: () => Promise.resolve([
      { id: "l:native", created_time: "2026-12-09T10:00:00+0000", field_data: [] }, // already in a native tab
      { id: "l:lost", created_time: "2026-12-09T11:00:00+0000", field_data: [] },   // in no other tab → lost
    ]),
    existingIds: new Set(["l:native"]), // union of every tab's ids (handleMetaPull)
    baseHeader: [],
    cutoffMs: 0,
  });
  assert.equal(built.leadsNew, 1, "only the genuinely-lost lead is written");
  assert.equal(built.rows[0][built.header.indexOf("id")], "l:lost", "the native-tab duplicate is skipped");
  ok("all-tabs dedup: ids present in any other tab are skipped (pull tab holds only lost leads)");
}

// ── id format: pull rows are written as l:<id> and de-dupe against native l: ids ──
// The native Sheet tabs store Meta ids as "l:<n>"; the Graph API returns bare "<n>".
// The puller now writes the "l:" form (so ownsId routes recovered leads) and de-dupes
// with the prefix normalized away (so a bare id matches its native "l:" twin).
{
  const built = await buildPullRows({
    forms: [{ id: "f1", name: "F" }],
    fetchFormLeads: () => Promise.resolve([
      { id: "123", created_time: "2026-12-09T10:00:00+0000", field_data: [] }, // bare Graph id, native twin exists
      { id: "456", created_time: "2026-12-09T10:00:00+0000", field_data: [] }, // bare Graph id, genuinely new
    ]),
    existingIds: new Set(["l:123"]), // native twin present in the "l:" form
    baseHeader: [],
    cutoffMs: 0,
  });
  const idIdx = built.header.indexOf("id");
  assert.equal(built.leadsNew, 1, "the lead whose native l: twin exists is skipped (bare vs l: normalized)");
  assert.equal(built.rows[0][idIdx], "l:456", "the new lead is written in the native 'l:' form");
  ok("id format: pull rows written as l:<id>; bare ids de-dupe against native l: ids");
}

console.log(`\nALL ${n} TESTS PASSED ✓`);
