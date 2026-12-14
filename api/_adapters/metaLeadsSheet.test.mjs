// Integration tests for metaLeadsSheet.updateLead — the Meta sheet write-back that
// produces the combined lead_status signal. Drives the REAL updateLead with a
// mocked Sheets client, reproducing the production PATCH shapes. Run:
//   node api/_adapters/metaLeadsSheet.test.mjs
import assert from "node:assert/strict";
import { updateLead, getLeads, tabRank, dedupeByIdPreferNative, PULL_TAB_TITLE } from "./metaLeadsSheet.js";

let n = 0; const ok = (name) => { n++; console.log("✓", name); };

// Build a mock Sheets client over a single tab: `header` (row 1) + one lead row.
// Captures every values.update so we can assert exactly what lands in each cell.
function mockCtx({ header, row }) {
  const writes = [];
  const sheets = {
    spreadsheets: {
      get: async () => ({ data: { sheets: [{ properties: { title: "Folha1", index: 0 } }] } }),
      values: {
        batchGet: async () => ({ data: { valueRanges: [{ values: [header, row] }] } }),
        update: async (args) => { writes.push({ range: args.range, value: args.requestBody.values[0][0] }); return { data: {} }; },
      },
    },
  };
  return { ctx: { sheets, spreadsheetIds: ["sheet1"], supabase: null }, writes };
}
// The value written to a given column LETTER (last write wins), or undefined.
const wroteTo = (writes, letter) => {
  const hits = writes.filter((w) => w.range.includes(`!${letter}`));
  return hits.length ? hits[hits.length - 1].value : undefined;
};

// Fixed Meta columns + lead_status (col I here) + a classification column. We vary
// only the classification HEADER CASING between the two blocks below.
const baseHeader = (classHeader) => ["id", "created_time", "ad_name", "form_name", "campaign_name", "email", "full_name", "phone", "lead_status", classHeader];
const baseRow = (cls) => ["l:1", "2026-10-01T10:00:00Z", "Ad", "Form", "Camp", "a@b.com", "Jane", "+351900000000", "CREATED", cls];
// lead_status is the 9th column → letter I; classification the 10th → letter J.
const STATUS_LETTER = "I";
const CLASS_LETTER = "J";

// ── Canonical header "classification" (the already-working case) ──
{
  const { ctx, writes } = mockCtx({ header: baseHeader("classification"), row: baseRow("A") });
  const res = await updateLead(ctx, "l:1", { status: "Contacted — qualifying" }); // status-only
  assert.equal(wroteTo(writes, STATUS_LETTER), "Contacted — qualifying — A", "status-only on classified lead → combo");
  assert.equal(res.status, "Contacted — qualifying");
  ok("canonical header: status-only change writes the combo");
}
{
  const { ctx, writes } = mockCtx({ header: baseHeader("classification"), row: baseRow("") });
  await updateLead(ctx, "l:1", { status: "Viewing booked" }); // no classification yet
  assert.equal(wroteTo(writes, STATUS_LETTER), "Viewing booked", "no classification → status alone");
  ok("canonical header: no classification → status alone");
}

// ── THE BUG: a real-world header casing variant "Classification" ──
// Before the fix, the exact-match read (idx["classification"]) misses "Classification",
// so current.classification is "" and the combo is dropped — exactly the production
// symptom (plain statuses, zero " — A/B/C"). These are the failing-first assertions.
{
  const { ctx, writes } = mockCtx({ header: baseHeader("Classification"), row: baseRow("A") });
  const res = await updateLead(ctx, "l:1", { status: "Contacted — qualifying" }); // status-only
  assert.equal(wroteTo(writes, STATUS_LETTER), "Contacted — qualifying — A", "status-only must still write the combo when the header is 'Classification'");
  assert.equal(res.classification, "A", "classification must be read from a case-variant header");
  ok("variant header 'Classification': status-only change still writes the combo");
}
{
  // A reclassification (classification-only PATCH) must persist to the class column
  // AND refresh the combo, even with the variant header.
  const { ctx, writes } = mockCtx({ header: baseHeader("Classification"), row: baseRow("B") });
  await updateLead(ctx, "l:1", { classification: "A" });
  assert.equal(wroteTo(writes, CLASS_LETTER), "A", "classification persisted to the (variant-header) column");
  assert.equal(wroteTo(writes, STATUS_LETTER), "New — A", "reclassification refreshes the combo with current status");
  ok("variant header 'Classification': reclassification persists + refreshes the combo");
}
{
  // Tolerance covers spacing/trailing-space variants too (e.g. "Classification ").
  const { ctx, writes } = mockCtx({ header: baseHeader("Classification "), row: baseRow("C") });
  await updateLead(ctx, "l:1", { status: "Closed" });
  assert.equal(wroteTo(writes, STATUS_LETTER), "Closed — C");
  ok("variant header with trailing space: combo still written");
}

// ── Phone write-back (persist phone edits on Meta-sheet leads) ──
// phone is the 8th column → letter H.
const PHONE_LETTER = "H";
{
  // Native "phone" column: the edit lands there, raw (no "p:" prefix), and echoes back.
  const { ctx, writes } = mockCtx({ header: baseHeader("classification"), row: baseRow("A") });
  const res = await updateLead(ctx, "l:1", { phone: "+351912345678" });
  assert.equal(wroteTo(writes, PHONE_LETTER), "+351912345678", "phone written to the native phone column, raw");
  assert.equal(res.phone, "+351912345678", "returned lead carries the new phone");
  assert.equal(res.phone_editable, true, "phone_editable true when a phone column exists");
  ok("phone write-back: native column persists + echoes back");
}
{
  // Custom-question variant ("phone_number", no native "phone"): tolerant match writes it.
  const varHeader = ["id", "created_time", "ad_name", "form_name", "campaign_name", "email", "full_name", "phone_number", "lead_status", "classification"];
  const varRow = ["l:1", "2026-10-01T10:00:00Z", "Ad", "Form", "Camp", "a@b.com", "Jane", "", "CREATED", "A"];
  const { ctx, writes } = mockCtx({ header: varHeader, row: varRow });
  const res = await updateLead(ctx, "l:1", { phone: "+351900111222" });
  assert.equal(wroteTo(writes, PHONE_LETTER), "+351900111222", "phone written to the custom-question 'phone_number' column");
  assert.equal(res.phone, "+351900111222");
  ok("phone write-back: custom-question 'phone_number' column matched + written");
}
{
  // No phone-alias column at all → silent no-op (no writes), and phone_editable false.
  const noPhoneHeader = ["id", "created_time", "ad_name", "form_name", "campaign_name", "email", "full_name", "lead_status", "classification"];
  const noPhoneRow = ["l:1", "2026-10-01T10:00:00Z", "Ad", "Form", "Camp", "a@b.com", "Jane", "CREATED", "A"];
  const { ctx, writes } = mockCtx({ header: noPhoneHeader, row: noPhoneRow });
  const res = await updateLead(ctx, "l:1", { phone: "+351999999999" });
  assert.equal(writes.length, 0, "no phone-alias column → phone edit is a silent no-op");
  assert.equal(res.phone_editable, false, "phone_editable false when the tab has no phone column");
  ok("phone write-back: no phone column → ignored silently");
}
{
  // Precedence: with two phone-alias columns, the FIRST in column order wins (so what
  // we write becomes the first non-empty column resolveContact reads back).
  const dualHeader = [...baseHeader("classification"), "mobile"]; // phone → H, mobile → K
  const dualRow = [...baseRow(""), ""];
  const { ctx, writes } = mockCtx({ header: dualHeader, row: dualRow });
  await updateLead(ctx, "l:1", { phone: "+351800800800" });
  assert.equal(wroteTo(writes, PHONE_LETTER), "+351800800800", "writes to the first phone-alias column (native phone)");
  assert.equal(wroteTo(writes, "K"), undefined, "the later 'mobile' column is left untouched");
  ok("phone write-back: first phone-alias column in order wins");
}

// ── Name write-back (persist name edits on Meta-sheet leads) ──
// full_name is the 7th column → letter G.
const NAME_LETTER = "G";
{
  // Native "full_name" column: the edit lands there and echoes back.
  const { ctx, writes } = mockCtx({ header: baseHeader("classification"), row: baseRow("A") });
  const res = await updateLead(ctx, "l:1", { name: "Joana Silva" });
  assert.equal(wroteTo(writes, NAME_LETTER), "Joana Silva", "name written to the full_name column");
  assert.equal(res.name, "Joana Silva", "returned lead carries the new name");
  assert.equal(res.name_editable, true, "name_editable true when a name column exists");
  ok("name write-back: native full_name column persists + echoes back");
}
{
  // No name-alias column at all → silent no-op, and name_editable false.
  const noNameHeader = ["id", "created_time", "ad_name", "form_name", "campaign_name", "email", "phone", "lead_status", "classification"];
  const noNameRow = ["l:1", "2026-10-01T10:00:00Z", "Ad", "Form", "Camp", "a@b.com", "+351900000000", "CREATED", "A"];
  const { ctx, writes } = mockCtx({ header: noNameHeader, row: noNameRow });
  const res = await updateLead(ctx, "l:1", { name: "Nobody" });
  assert.equal(writes.length, 0, "no name-alias column → name edit is a silent no-op");
  assert.equal(res.name_editable, false, "name_editable false when the tab has no name column");
  ok("name write-back: no name column → ignored silently");
}
{
  // Precedence: with two name-alias columns, the FIRST in column order wins.
  const dualHeader = [...baseHeader("classification"), "name"]; // full_name → G, name → K
  const dualRow = [...baseRow(""), ""];
  const { ctx, writes } = mockCtx({ header: dualHeader, row: dualRow });
  await updateLead(ctx, "l:1", { name: "First Wins" });
  assert.equal(wroteTo(writes, NAME_LETTER), "First Wins", "writes to the first name-alias column (full_name)");
  assert.equal(wroteTo(writes, "K"), undefined, "the later 'name' column is left untouched");
  ok("name write-back: first name-alias column in order wins");
}

// ── Email write-back (persist email edits on Meta-sheet leads) ──
// email is the 6th column → letter F.
const EMAIL_LETTER = "F";
{
  // Native "email" column: the edit lands there and echoes back.
  const { ctx, writes } = mockCtx({ header: baseHeader("classification"), row: baseRow("A") });
  const res = await updateLead(ctx, "l:1", { email: "nova@cliente.pt" });
  assert.equal(wroteTo(writes, EMAIL_LETTER), "nova@cliente.pt", "email written to the email column");
  assert.equal(res.email, "nova@cliente.pt", "returned lead carries the new email");
  assert.equal(res.email_editable, true, "email_editable true when an email column exists");
  ok("email write-back: native email column persists + echoes back");
}
{
  // No email-alias column at all → silent no-op, and email_editable false.
  const noEmailHeader = ["id", "created_time", "ad_name", "form_name", "campaign_name", "full_name", "phone", "lead_status", "classification"];
  const noEmailRow = ["l:1", "2026-10-01T10:00:00Z", "Ad", "Form", "Camp", "Jane", "+351900000000", "CREATED", "A"];
  const { ctx, writes } = mockCtx({ header: noEmailHeader, row: noEmailRow });
  const res = await updateLead(ctx, "l:1", { email: "x@y.pt" });
  assert.equal(writes.length, 0, "no email-alias column → email edit is a silent no-op");
  assert.equal(res.email_editable, false, "email_editable false when the tab has no email column");
  ok("email write-back: no email column → ignored silently");
}
{
  // Precedence: with two email-alias columns, the FIRST in column order wins.
  const dualHeader = [...baseHeader("classification"), "mail"]; // email → F, mail → K
  const dualRow = [...baseRow(""), ""];
  const { ctx, writes } = mockCtx({ header: dualHeader, row: dualRow });
  await updateLead(ctx, "l:1", { email: "first@wins.pt" });
  assert.equal(wroteTo(writes, EMAIL_LETTER), "first@wins.pt", "writes to the first email-alias column (email)");
  assert.equal(wroteTo(writes, "K"), undefined, "the later 'mail' column is left untouched");
  ok("email write-back: first email-alias column in order wins");
}

// ──────────────────────────────────────────────────────────────────────────
// Tab priority: a lead recovered into the "AI CLAUDE PULL" tab may ALSO exist in
// its native Meta form tab (same id). The native tab must win for BOTH the read-
// side de-dupe (getLeads) and the write-side locate (updateLead), so an edit is
// read from, and written to, the SAME row — never shadowed by the pull tab.
// ──────────────────────────────────────────────────────────────────────────

// Multi-tab mock: tabs = [{ title, index?, header, rows }]. Serves readAllTabs
// (spreadsheets.get → titles+index; values.batchGet → one valueRange per tab in
// index order) and captures every values.update. supabase:null → notes skipped.
function mockMultiTab(tabs) {
  const writes = [];
  const sorted = tabs.slice().sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const sheets = {
    spreadsheets: {
      get: async () => ({ data: { sheets: sorted.map((t, i) => ({ properties: { title: t.title, index: t.index ?? i } })) } }),
      values: {
        batchGet: async () => ({ data: { valueRanges: sorted.map((t) => ({ values: [t.header, ...(t.rows || [])] })) } }),
        update: async (args) => { writes.push({ range: args.range, value: args.requestBody.values[0][0] }); return { data: {} }; },
      },
    },
  };
  return { ctx: { sheets, spreadsheetIds: ["m"], supabase: null }, writes };
}

// A native Meta form tab (lead_status → col I) and the pull tab (PULL_BASE_COLS;
// lead_status → col P), carrying the same id in both for the duplicate scenario.
const NATIVE_HEADER = ["id", "created_time", "ad_name", "form_name", "campaign_name", "email", "full_name", "phone", "lead_status", "classification"];
const PULL_HEADER = ["id", "created_time", "ad_id", "ad_name", "adset_id", "adset_name", "campaign_id", "campaign_name", "form_id", "form_name", "is_organic", "platform", "email", "full_name", "phone", "lead_status", "classification"];
const nativeRow = (id, status, cls = "") => [id, "2026-10-01T10:00:00Z", "Ad", "Vale Formoso", "Camp", "a@b.com", "MARCIO", "+351900000000", status, cls];
const pullRow = (id, status, cls = "") => [id, "2026-10-01T10:00:00Z", "", "Ad", "", "", "", "Camp", "f1", "Vale Formoso", "", "", "a@b.com", "MARCIO", "+351900000000", status, cls];
const NATIVE_TAB = "VALE FORMOSO - MARCIO";

// ── tabRank: native=0, pull=1 (case/space-insensitive) ──
{
  assert.equal(tabRank("Folha1"), 0, "native tab → rank 0");
  assert.equal(tabRank(NATIVE_TAB), 0, "native form tab → rank 0");
  assert.equal(tabRank(PULL_TAB_TITLE), 1, "pull tab → rank 1");
  assert.equal(tabRank("ai claude pull"), 1, "pull-tab match is case-insensitive");
  assert.equal(tabRank("AI  CLAUDE  PULL"), 1, "pull-tab match ignores spacing");
  ok("tabRank: native=0, pull=1 (case/space-insensitive)");
}

// ── dedupeByIdPreferNative: native wins by rank (not order); ties keep first ──
{
  const nativeLead = { id: "l:1", status: "Closed" };
  const pullLead = { id: "l:1", status: "New" };
  // Pull listed FIRST (earlier in order) but higher rank → native still wins.
  const a = dedupeByIdPreferNative([{ lead: pullLead, rank: 1 }, { lead: nativeLead, rank: 0 }]);
  assert.equal(a.length, 1, "one row per id");
  assert.equal(a[0].status, "Closed", "native (rank 0) wins even when listed after the pull row");
  const b = dedupeByIdPreferNative([{ lead: nativeLead, rank: 0 }, { lead: pullLead, rank: 1 }]);
  assert.equal(b[0].status, "Closed", "native wins when listed first too");
  // Same rank → first seen kept.
  const c = dedupeByIdPreferNative([{ lead: { id: "l:2", status: "X" }, rank: 0 }, { lead: { id: "l:2", status: "Y" }, rank: 0 }]);
  assert.equal(c[0].status, "X", "ties keep the first seen");
  // First-seen display order preserved across distinct ids.
  const d = dedupeByIdPreferNative([{ lead: { id: "l:3", status: "A" }, rank: 0 }, { lead: nativeLead, rank: 0 }, { lead: pullLead, rank: 1 }]);
  assert.deepEqual(d.map((l) => l.id), ["l:3", "l:1"], "first-seen display order kept");
  ok("dedupeByIdPreferNative: native wins by rank, ties first-seen, order preserved");
}

// ── getLeads: a duplicated lead surfaces the NATIVE row even when the pull tab has
//    the LOWER index (proves it's rank-based, not tab-order-based) ──
{
  const { ctx } = mockMultiTab([
    { title: PULL_TAB_TITLE, index: 0, header: PULL_HEADER, rows: [pullRow("l:1", "CREATED")] },
    { title: NATIVE_TAB, index: 1, header: NATIVE_HEADER, rows: [nativeRow("l:1", "Closed")] },
  ]);
  const leads = await getLeads(ctx);
  assert.equal(leads.length, 1, "duplicate id collapses to one lead");
  assert.equal(leads[0].id, "l:1");
  assert.equal(leads[0].status, "Closed", "native row wins even though the pull tab has the lower index");
  ok("getLeads: native row wins over the pull-tab shadow (rank beats tab order)");
}

// ── updateLead: a duplicated lead's edit lands on the NATIVE row, never the pull
//    shadow — again with the pull tab at the lower index ──
{
  const { ctx, writes } = mockMultiTab([
    { title: PULL_TAB_TITLE, index: 0, header: PULL_HEADER, rows: [pullRow("l:1", "CREATED")] },
    { title: NATIVE_TAB, index: 1, header: NATIVE_HEADER, rows: [nativeRow("l:1", "New")] },
  ]);
  const res = await updateLead(ctx, "l:1", { status: "Lost" });
  assert.ok(writes.length >= 1, "a status write happened");
  assert.ok(writes.every((w) => w.range.includes(NATIVE_TAB)), "every write targets the native tab");
  assert.ok(!writes.some((w) => w.range.includes(PULL_TAB_TITLE)), "the pull-tab shadow row is never written");
  assert.equal(res.status, "Lost", "returned lead reflects the edit");
  ok("updateLead: a duplicated lead's edit lands on the native row, not the pull shadow");
}

// ── updateLead: a pull-ONLY lead (genuinely lost, in no native tab) stays editable
//    in the pull tab ──
{
  const { ctx, writes } = mockMultiTab([
    { title: NATIVE_TAB, index: 0, header: NATIVE_HEADER, rows: [nativeRow("l:9", "New")] },
    { title: PULL_TAB_TITLE, index: 1, header: PULL_HEADER, rows: [pullRow("l:5", "CREATED")] },
  ]);
  const res = await updateLead(ctx, "l:5", { status: "Viewing booked" });
  assert.ok(writes.some((w) => w.range.includes(PULL_TAB_TITLE)), "the pull-only lead is written in the pull tab");
  assert.ok(!writes.some((w) => w.range.includes(NATIVE_TAB)), "the unrelated native tab is untouched");
  assert.equal(res.status, "Viewing booked");
  ok("updateLead: a pull-only (genuinely lost) lead stays editable in the pull tab");
}

// ── id format: a BARE-id pull row de-dupes with its "l:" native twin; native wins
//    for both read and write (regression for the recovered-leads bug, where the
//    puller wrote bare Graph ids while native tabs use "l:<n>") ──
{
  const PLAIN = "1154810543794852", PREFIXED = "l:1154810543794852";
  const { ctx, writes } = mockMultiTab([
    { title: PULL_TAB_TITLE, index: 0, header: PULL_HEADER, rows: [pullRow(PLAIN, "CREATED")] },
    { title: NATIVE_TAB, index: 1, header: NATIVE_HEADER, rows: [nativeRow(PREFIXED, "Closed")] },
  ]);
  const leads = await getLeads(ctx);
  assert.equal(leads.length, 1, "a bare-id pull row collapses with its l: native twin");
  assert.equal(leads[0].id, PREFIXED, "the surviving lead keeps the native l: id (ownsId routes it)");
  assert.equal(leads[0].status, "Closed", "native status wins across id formats");
  const res = await updateLead(ctx, PREFIXED, { status: "Lost" });
  assert.ok(writes.every((w) => w.range.includes(NATIVE_TAB)), "the edit lands on the native tab");
  assert.ok(!writes.some((w) => w.range.includes(PULL_TAB_TITLE)), "the bare-id pull row is never written");
  assert.equal(res.status, "Lost");
  ok("id format: bare pull id de-dupes with l: native twin; native wins for read + write");
}

console.log(`\nALL ${n} TESTS PASSED ✓`);
