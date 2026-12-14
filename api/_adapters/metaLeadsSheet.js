import { getSheetsContext } from "./googleAuth.js";
import { getContext as getSupabaseContext } from "./supabase.js";
import { combineStatusClass, stripClassSuffix } from "./leadStatusSignal.js";

// Meta Ads Instant Forms → Google Sheet(s) adapter (READ + status write-back).
// The Meta Ads sync owns these sheets; their column layout is FIXED by Meta —
// never rename/reorder. Used only INSIDE the brandon composite adapter, alongside
// the Supabase (landing-page) source — never selected on its own.
//
// MULTIPLE SHEETS + MULTIPLE TABS: Meta writes each Instant Form's leads to its
// own TAB inside a master spreadsheet (e.g. "Folha1", "Quadradinhos Nº8", …), and
// adds new tabs over time — so we enumerate and read EVERY tab, never a hardcoded
// name. GOOGLE_SHEETS_ID still accepts a comma-separated list of spreadsheets
// (id1,id2,…); a single id keeps working. getLeads reads every tab of every
// spreadsheet in parallel and merges (a failing spreadsheet doesn't sink the
// others), de-dupes by id; writes locate the lead's origin tab by id.
//
// Reuses the shared service-account auth (googleAuth.js) and the same env as
// sheets.js: GOOGLE_SERVICE_ACCOUNT_EMAIL / GOOGLE_PRIVATE_KEY / GOOGLE_SHEETS_ID.

// Read a generous window: base Meta columns + however many form-question columns.
const READ_RANGE = "A1:AZ";
const STATUS_COL = "lead_status";
// Optional column WE add to the sheet (like lead_status, written back from the
// dashboard). Absent → classification is read-only/blank for that tab.
const CLASS_COL = "classification";
// Optional plain columns WE may add to a tab, matched case-insensitively by
// normalized header (normQ): free-text Budget, and Area/Intent for tabs that
// DON'T carry the form-answer question columns. When a tab has the form-answer
// column, that wins and the field stays read-only (see rowToLead). Absent →
// the field is read-only/blank for that tab (graceful gate, like classification).
const BUDGET_COL = "budget";
const AREA_COL = "area";
const INTENT_COL = "intent";

// Manual (human) notes for Meta leads live in a side table in the SAME Supabase
// project as the brandon subscribers — the Meta Ads sync owns the Sheet and has
// no column of ours. One row per Meta lead id:
//   meta_lead_notes(lead_id text PK, manual_notes text, updated_at timestamptz)
const NOTES_TABLE = "meta_lead_notes";

// The FIXED Meta columns. Any header NOT in this set is treated as a form
// question (they differ per Instant Form, e.g. "what_would_you_like_to_do_next?"
// vs "which_areas_are_you_interested_in?").
const STANDARD_COLS = new Set([
  "id", "created_time", "ad_id", "ad_name", "adset_id", "adset_name",
  "campaign_id", "campaign_name", "form_id", "form_name", "is_organic",
  "platform", "email", "full_name", "phone", "lead_status", "classification",
]);

// Dashboard statuses (brandon). Meta writes CREATED/OK/empty for fresh leads.
// Kept in sync with src/config/brandon.js STATUSES (this adapter is server-side
// and can't import the frontend config).
const DASHBOARD_STATUSES = ["New", "Contacted — no answer", "Contacted — qualifying", "Contacted — answered", "Viewing booked", "Closed", "Lost"];

// The puller's safety-net tab (see api/brandon-store.js handleMetaPull). A lead
// recovered there may ALSO exist in its NATIVE Meta form tab under the same id.
// When an id appears in both, the native tab is the single source of truth for
// BOTH the read-side de-dupe and the write-side locate (see tabRank below), so a
// status / classification edit is always read from, and written to, the SAME
// (native) row — never shadowed by the pull tab. Keep in sync with brandon-store
// PULL_TAB.
export const PULL_TAB_TITLE = "AI CLAUDE PULL";

// Domain error the endpoints surface directly (duck-typed via `.expose`).
export class DataError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

// Context carries the shared Sheets client + the list of spreadsheet ids, plus a
// Supabase client (same project as the brandon subscribers) for the manual-notes
// side table. The comma-list is parsed here so googleAuth.js / sheets.js stay
// single-id. A missing/broken Supabase env leaves supabase=null → notes degrade
// gracefully (leads still load, just without manual notes).
export function getContext() {
  const base = getSheetsContext();
  if (!base) return null;
  const spreadsheetIds = String(base.spreadsheetId)
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  if (!spreadsheetIds.length) return null;
  let supabase = null;
  try {
    supabase = getSupabaseContext()?.supabase || null;
  } catch (err) {
    console.error("metaLeadsSheet: Supabase context unavailable for notes:", err?.message || err);
  }
  return { sheets: base.sheets, spreadsheetIds, supabase };
}

// ── Manual notes side table (meta_lead_notes) ──
// Read: one batched select for a set of lead ids → { id: notes }. Best-effort;
// any failure logs and yields {} so the leads list never breaks.
async function fetchNotes(ctx, ids) {
  if (!ctx.supabase || !ids.length) return {};
  try {
    const { data, error } = await ctx.supabase
      .from(NOTES_TABLE)
      .select("lead_id, manual_notes")
      .in("lead_id", ids);
    if (error) {
      console.error("metaLeadsSheet fetchNotes:", error.message);
      return {};
    }
    const map = {};
    for (const r of data || []) map[s(r.lead_id)] = s(r.manual_notes);
    return map;
  } catch (err) {
    console.error("metaLeadsSheet fetchNotes threw:", err?.message || err);
    return {};
  }
}

// Write: upsert one lead's notes (bumping updated_at). Unlike reads, a write
// failure is surfaced so the drawer can show an error / retry.
async function upsertNote(ctx, id, notes) {
  if (!ctx.supabase) throw new DataError(500, "Armazenamento de notas indisponível.");
  const value = s(notes);
  const { error } = await ctx.supabase
    .from(NOTES_TABLE)
    .upsert(
      { lead_id: s(id), manual_notes: value, updated_at: new Date().toISOString() },
      { onConflict: "lead_id" }
    );
  if (error) {
    console.error("metaLeadsSheet upsertNote:", error.message);
    throw new DataError(500, "Não foi possível guardar a nota.");
  }
  return value;
}

// This adapter owns the Meta lead ids, which keep Meta's "l:" prefix.
export const ownsId = (id) => String(id).startsWith("l:");

const s = (v) => (v == null ? "" : String(v));

// Normalize a Meta lead id for cross-tab matching: trim, lowercase, drop a leading
// "l:" prefix. Native tabs store ids as "l:<n>"; a lead recovered into the pull tab
// before the puller prefixed ids could be the bare "<n>". Matching on this key lets
// the two collapse to one lead (native wins — see dedupeByIdPreferNative/updateLead).
const idKey = (x) => s(x).trim().toLowerCase().replace(/^l:/, "");

// Quote a tab title for A1 notation. Meta tab names contain spaces/accents
// (e.g. "Quadradinhos Nº8"), which MUST be single-quoted; embedded quotes double.
function a1Tab(title) {
  return `'${s(title).replace(/'/g, "''")}'`;
}

// 0-based column index → A1 letter (0→A, 16→Q, 26→AA).
function colLetter(n) {
  let out = "";
  let i = n + 1;
  while (i > 0) {
    const m = (i - 1) % 26;
    out = String.fromCharCode(65 + m) + out;
    i = Math.floor((i - 1) / 26);
  }
  return out;
}

// Enumerate ALL tab titles in a spreadsheet, in tab order. Meta creates one tab
// per Instant Form and adds more over time, so nothing is hardcoded.
async function allTabTitles(sheets, spreadsheetId) {
  const meta = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: "sheets.properties(title,index)",
  });
  return (meta.data.sheets || [])
    .slice()
    .sort((a, b) => (a.properties?.index ?? 0) - (b.properties?.index ?? 0))
    .map((sh) => sh.properties?.title)
    .filter(Boolean);
}

// Read EVERY tab of a spreadsheet in one batched call. Returns one entry per tab:
// { spreadsheetId, title, header, idx, rows } where idx maps a column name → its
// 0-based index. Each tab carries its OWN header/idx, so tabs whose forms have
// slightly different question columns are handled per-tab (missing → blank).
async function readAllTabs(sheets, spreadsheetId) {
  const titles = await allTabTitles(sheets, spreadsheetId);
  if (!titles.length) return [];
  const resp = await sheets.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: titles.map((t) => `${a1Tab(t)}!${READ_RANGE}`),
  });
  const valueRanges = resp.data.valueRanges || [];
  return titles.map((title, i) => {
    const values = valueRanges[i]?.values || [];
    const header = (values[0] || []).map((h) => s(h).trim());
    const idx = {};
    header.forEach((h, k) => { idx[h] = k; });
    return { spreadsheetId, title, header, idx, rows: values.slice(1) };
  });
}

function cell(row, idx, name) {
  const i = idx[name];
  return i == null ? "" : s(row[i]);
}

// Contact fields (phone/email/name) are usually the NATIVE Meta prefill columns
// ("phone", "email", "full_name"). But when a form configures one as a CUSTOM
// QUESTION, Meta names the column after the question instead — e.g. the Sellers
// Reel form writes the phone to "phone_number" — so the value lands in a
// non-standard column and (before this) leaked into the summary as a
// "Phone number: p:+351…" answer line while the lead's phone field stayed empty.
// Match the common variants too, so the value fills the real field (working
// Call/WhatsApp buttons) and is kept OUT of the summary.
//
// Normalise a header for matching: strip accents, drop every non-alphanumeric,
// lowercase — so "Phone number", "phone_number" and "phone-number" all become
// "phonenumber".
function normHeader(h) {
  return s(h).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/gi, "").toLowerCase();
}
const PHONE_ALIASES = new Set(["phone", "phonenumber", "contactnumber", "mobile", "mobilenumber", "telephone"]);
const EMAIL_ALIASES = new Set(["email", "emailaddress", "emailid", "mail"]);
const NAME_ALIASES = new Set(["fullname", "name"]);

// A header that duplicates a native contact field (native OR a custom-question
// variant) — read into the lead field and excluded from the summary.
function isContactHeader(h) {
  const n = normHeader(h);
  return PHONE_ALIASES.has(n) || EMAIL_ALIASES.has(n) || NAME_ALIASES.has(n);
}

// First NON-EMPTY value among the row's columns whose header matches `aliases`,
// in sheet-column order — so a native column (usually leftmost) wins over a later
// custom one, and a lead carrying the value in both never doubles it.
function resolveContact(row, idx, header, aliases) {
  for (const col of header) {
    if (col && aliases.has(normHeader(col))) {
      const v = cell(row, idx, col).trim();
      if (v) return v;
    }
  }
  return "";
}

// Write target for phone edits: the FIRST phone-alias column in sheet-column order
// (same aliases + precedence resolveContact reads with). Writing to the first match
// makes it the first non-empty column, so what we write is what reads back. null when
// the tab has no phone-alias column → phone is read-only and edits are ignored.
function findPhoneCol(header, idx) {
  for (const col of header) {
    if (col && PHONE_ALIASES.has(normHeader(col))) return { name: col, index: idx[col] };
  }
  return null;
}

// Write target for name edits: the FIRST name-alias column (native "full_name" or a
// custom-question variant). Same matching + precedence resolveContact reads name with.
// null when the tab has no name column → name is read-only and edits are ignored.
function findNameCol(header, idx) {
  for (const col of header) {
    if (col && NAME_ALIASES.has(normHeader(col))) return { name: col, index: idx[col] };
  }
  return null;
}

// Write target for email edits: the FIRST email-alias column (native "email" or a
// custom-question variant). Same matching + precedence resolveContact reads email with.
// null when the tab has no email column → email is read-only and edits are ignored.
function findEmailCol(header, idx) {
  for (const col of header) {
    if (col && EMAIL_ALIASES.has(normHeader(col))) return { name: col, index: idx[col] };
  }
  return null;
}

// Meta test leads: dummy rows with test@meta.com or "<test lead:" placeholders
// (the placeholder can land in any question column, so scan the whole row).
function isTestRow(row, idx) {
  if (cell(row, idx, "email").trim().toLowerCase() === "test@meta.com") return true;
  return (row || []).some((c) => s(c).includes("<test lead:"));
}

// Meta lead_status → dashboard status. Known Meta values (CREATED/OK/empty) and
// anything unrecognized map to "New"; a value already in the dashboard set is
// kept as-is (so a status set from the dashboard round-trips).
function mapStatus(raw) {
  // Tolerate the appended classification signal ("Contacted — qualifying — A"):
  // strip a trailing " — A|B|C" before matching, so the combined value we write
  // for Meta round-trips to the same dashboard status (never re-imported wrongly).
  const v = stripClassSuffix(s(raw).trim());
  // Legacy single "Contacted" (pre status-split) → the conservative granular one.
  if (v === "Contacted") return "Contacted — no answer";
  return DASHBOARD_STATUSES.includes(v) ? v : "New";
}

// "which_areas_are_you_interested_in?" → "Which areas are you interested in".
function humanizeQuestion(q) {
  const t = s(q).replace(/\?/g, "").replace(/_/g, " ").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

// ── Structured field mapping from known form-question columns ──
// Two known buyer-form questions populate the lead's structured Area / Intent
// fields (which otherwise sit empty for Meta leads). Tolerant header match:
// case-insensitive, trimmed, trailing "?" ignored, spaces ≡ underscores. The
// mapped columns ALSO stay in the summary (composeNotes doesn't skip them) — no
// information is lost; the structured fields are derived in addition.
function normQ(h) {
  return s(h).trim().toLowerCase().replace(/\?+$/, "").replace(/\s+/g, "_");
}
const AREA_Q = "which_areas_are_you_interested_in";
const INTENT_Q = "when_are_you_looking_to_buy";

// First non-empty answer whose header matches the wanted normalized question.
function answerFor(row, idx, header, wantNorm) {
  for (const col of header) {
    if (col && normQ(col) === wantNorm) {
      const v = cell(row, idx, col).trim();
      if (v) return v;
    }
  }
  return "";
}

// Locate a column by normalized header → { name, index } (or null). Used for the
// optional plain read/write columns (budget/area/intent), case-insensitively.
function findCol(header, idx, wantNorm) {
  for (const col of header) {
    if (col && normQ(col) === wantNorm) return { name: col, index: idx[col] };
  }
  return null;
}

// Header presence of a form-answer question column (regardless of this row's value).
function hasCol(header, wantNorm) {
  return header.some((c) => c && normQ(c) === wantNorm);
}

// Our plain structured columns are kept OUT of the summary (their value lives in
// the lead's own field, like classification). The form-answer question columns
// are NOT plain columns, so they still show in the summary as before.
const PLAIN_MAPPED = new Set([BUDGET_COL, AREA_COL, INTENT_COL]);
function isMappedPlainCol(h) {
  return PLAIN_MAPPED.has(normQ(h));
}

// Portuguese connectors kept lowercase inside a title-cased place name.
const SMALL_WORDS = new Set(["do", "da", "de", "dos", "das", "e"]);
function titleCasePt(str) {
  return str.split(" ").filter(Boolean).map((w, i) => {
    const lw = w.toLowerCase();
    if (i > 0 && SMALL_WORDS.has(lw)) return lw;
    return lw.charAt(0).toUpperCase() + lw.slice(1);
  }).join(" ");
}

// Humanize an area answer: "quinta_do_lago" → "Quinta do Lago"; open/all →
// "Open to all". Multi-select (comma/semicolon separated) humanized per part.
function humanizeArea(raw) {
  const v = s(raw).trim();
  if (!v) return "";
  const parts = v.split(/[;,]+/).map((p) => p.replace(/_/g, " ").trim()).filter(Boolean);
  const out = parts.map((p) => {
    const low = p.toLowerCase();
    if (low === "open" || low === "all" || low.startsWith("open to") || low.includes("all areas")) return "Open to all";
    return titleCasePt(p);
  });
  return Array.from(new Set(out)).join(", ");
}

// Humanize an intent answer: "i'm_actively_looking_now" → "Actively looking now".
// (The suggested-classification rule keys on substrings — "actively" / "6" /
// "12 months" / "exploring" — so exact phrasing here is display-only.)
function humanizeIntent(raw) {
  let v = s(raw).replace(/_/g, " ").trim();
  if (!v) return "";
  v = v.replace(/^i['’]?\s*m\s+/i, "").replace(/^i\s+am\s+/i, ""); // drop a leading "I'm" / "I am"
  return v.charAt(0).toUpperCase() + v.slice(1);
}

// Notes = campaign name, then every answered form question ("Question: answer"),
// with the question label humanized and the answer's underscores spaced out.
function composeNotes(row, idx, header) {
  const parts = [];
  const campaign = cell(row, idx, "campaign_name").trim();
  if (campaign) parts.push(campaign);
  for (const col of header) {
    // Skip the fixed Meta columns, any custom-question column that's really a
    // contact field (phone/email/name variant), and our own plain structured
    // columns (budget/area/intent) — their values live in the lead's own fields,
    // not in the summary. (The form-answer question columns are NOT plain columns,
    // so they still appear here as before.)
    if (!col || STANDARD_COLS.has(col) || isContactHeader(col) || isMappedPlainCol(col)) continue;
    const answer = cell(row, idx, col).replace(/_/g, " ").trim();
    if (!answer) continue;
    parts.push(`${humanizeQuestion(col)}: ${answer}`);
  }
  return parts.join("\n\n");
}

function rowToLead(row, idx, header) {
  const adName = cell(row, idx, "ad_name").trim();
  const formName = cell(row, idx, "form_name").trim();
  const label = adName || formName;
  const createdTime = cell(row, idx, "created_time");

  // Area / Intent precedence: a form-answer question column (buyers reel) WINS
  // and stays read-only (source of truth = the form answer). Otherwise, if the
  // tab has our plain "area"/"intent" column, read it and make the field editable.
  // Budget has no form question — it's only ever the plain "budget" column.
  const areaFromForm = hasCol(header, AREA_Q);
  const intentFromForm = hasCol(header, INTENT_Q);
  const areaCol = areaFromForm ? null : findCol(header, idx, AREA_COL);
  const intentCol = intentFromForm ? null : findCol(header, idx, INTENT_COL);
  const budgetCol = findCol(header, idx, BUDGET_COL);
  // Classification: matched with the SAME tolerant, normalized header lookup as
  // budget/area/intent — so a sheet whose header is "Classification" (or any
  // casing/spacing variant) is still read, editable and (critically) available to
  // build the combined lead_status signal. An exact "classification[idx]" match
  // used to miss such variants, leaving classification "" at write time → the
  // lead_status combo silently degraded to the plain status.
  const classCol = findCol(header, idx, CLASS_COL);

  const area = areaFromForm
    ? humanizeArea(answerFor(row, idx, header, AREA_Q))
    : (areaCol ? cell(row, idx, areaCol.name) : "");
  const intention = intentFromForm
    ? humanizeIntent(answerFor(row, idx, header, INTENT_Q))
    : (intentCol ? cell(row, idx, intentCol.name) : "");
  const budget = budgetCol ? cell(row, idx, budgetCol.name) : "";

  return {
    id: cell(row, idx, "id"),
    // Native columns win when present; custom-question variants (e.g. Sellers
    // Reel's "phone_number") are the fallback. First non-empty in column order.
    name: resolveContact(row, idx, header, NAME_ALIASES),
    // Name: editable only when the tab has a name-alias column to write back to
    // (native "full_name" or a custom-question variant). No column → read-only.
    name_editable: !!findNameCol(header, idx),
    email: resolveContact(row, idx, header, EMAIL_ALIASES),
    // Email: editable only when the tab has an email-alias column to write back to.
    email_editable: !!findEmailCol(header, idx),
    phone: resolveContact(row, idx, header, PHONE_ALIASES).replace(/^p:/, ""),
    // Phone: editable only when the tab has a phone-alias column to write back to
    // (native "phone" or a custom-question variant). No column → read-only in the UI.
    phone_editable: !!findPhoneCol(header, idx),
    // Budget: free-text plain column (editable when the tab has it). No form Q.
    budget,
    budget_editable: !!budgetCol,
    // Intent / Area: form answer wins (read-only); else the plain column (editable);
    // else blank/read-only. *_from_form tells the drawer which hint to show.
    intention,
    intention_editable: !!intentCol,
    intention_from_form: intentFromForm,
    area,
    area_editable: !!areaCol,
    area_from_form: areaFromForm,
    source: label ? `Meta Ads · ${label}` : "Meta Ads",
    date: createdTime.slice(0, 10), // YYYY-MM-DD
    status: mapStatus(cell(row, idx, STATUS_COL)),
    notes: composeNotes(row, idx, header),
    created_at: createdTime,
    username: "", // no column
    source_content: "", // no column
    manual_notes: "", // filled from the meta_lead_notes side table in getLeads
    manual_notes_editable: true, // notes live in our Supabase side table now
    classification: classCol ? cell(row, idx, classCol.name) : "", // "" unless the tab has the column
    classification_editable: !!classCol, // only if the sheet has the column (any casing)
    source_url: "", // no reel-link column for brandon (uniform shape only)
  };
}

// Tab priority when one id lives in more than one tab: native Meta form tabs win
// (rank 0) over the puller's safety-net tab (rank 1). BOTH getLeads' de-dupe and
// updateLead's locate use this, so the dashboard shows and edits the SAME row.
// Case/space-insensitive match on the title (normHeader strips spacing & case).
export function tabRank(title) {
  return normHeader(title) === normHeader(PULL_TAB_TITLE) ? 1 : 0;
}

// De-dupe by the Meta id column. A lead can transiently live in two tabs — its
// native Meta form tab AND the pull tab — under the same id; when it does, keep the
// row from the lowest-rank tab (native beats pull), REGARDLESS of tab order, so the
// surviving lead matches the row updateLead writes to. Ties (same rank) keep the
// first seen. Input items are { lead, rank }; display order is first-seen order.
export function dedupeByIdPreferNative(items) {
  const best = new Map(); // id key → { lead, rank }
  const order = [];
  for (const it of items || []) {
    const key = idKey(it?.lead?.id);
    if (!key) continue;
    const prev = best.get(key);
    if (!prev) { best.set(key, it); order.push(key); continue; }
    if (it.rank < prev.rank) best.set(key, { ...it }); // lower rank (native) wins
  }
  return order.map((k) => best.get(k).lead);
}

// All non-test leads across EVERY tab of one spreadsheet, each tagged with its tab
// rank (native=0, pull=1) so the cross-tab de-dupe can prefer the native row.
// Throws on read failure (the caller decides how to degrade).
async function rankedLeadsFromSpreadsheet(sheets, spreadsheetId) {
  const tabs = await readAllTabs(sheets, spreadsheetId);
  const out = [];
  for (const tab of tabs) {
    if (tab.idx.id == null) continue; // non-lead tab (no id header) — skip
    const rank = tabRank(tab.title);
    for (const row of tab.rows) {
      if (!row || !s(row[tab.idx.id])) continue;
      if (isTestRow(row, tab.idx)) continue;
      out.push({ lead: rowToLead(row, tab.idx, tab.header), rank });
    }
  }
  return out;
}

// ────────────────────────────── Leads ──────────────────────────────
// Read every tab of every configured spreadsheet in parallel and merge. A
// spreadsheet that fails logs and yields [] so the others still render (same
// resilience as the composite). Results are de-duped by lead id.
export async function getLeads(ctx) {
  const { sheets, spreadsheetIds } = ctx;
  const perSpreadsheet = await Promise.all(
    spreadsheetIds.map(async (spreadsheetId) => {
      try {
        return await rankedLeadsFromSpreadsheet(sheets, spreadsheetId);
      } catch (err) {
        console.error(`metaLeadsSheet getLeads: spreadsheet ${spreadsheetId} failed:`, err?.message || err);
        return [];
      }
    })
  );
  const leads = dedupeByIdPreferNative(perSpreadsheet.flat());
  // Join the human notes from the side table (best-effort — no notes on failure).
  const notes = await fetchNotes(ctx, leads.map((l) => l.id));
  for (const l of leads) l.manual_notes = notes[l.id] || "";
  return leads;
}

// Two writable fields, to two different stores:
//   • status       → the lead_status column of the matching Sheet row
//   • manual_notes  → the meta_lead_notes side table (our Supabase)
// They're independent and can arrive in the same request; a status write never
// touches the note and vice-versa. The lead may live in any configured sheet, so
// locate its origin sheet by id first. Other fields are ignored silently.
export async function updateLead(ctx, id, b) {
  const { sheets, spreadsheetIds } = ctx;
  // Read every tab of every configured spreadsheet; a failed spreadsheet
  // contributes nothing (the lead may still be found in another).
  const tabGroups = await Promise.all(
    spreadsheetIds.map(async (spreadsheetId) => {
      try {
        return await readAllTabs(sheets, spreadsheetId);
      } catch (err) {
        console.error(`metaLeadsSheet updateLead: read ${spreadsheetId} failed:`, err?.message || err);
        return [];
      }
    })
  );

  // Locate EVERY tab holding this id, then pick the winner by tabRank (native beats
  // the pull tab; ties → iteration order) — the SAME row getLeads surfaces — so an
  // edit never lands on a shadow pull-tab row the dashboard isn't showing.
  let target = null; // { tab, dataIdx, rank }
  for (const tab of tabGroups.flat()) {
    if (tab.idx.id == null) continue;
    const dataIdx = tab.rows.findIndex((row) => row && idKey(row[tab.idx.id]) === idKey(id));
    if (dataIdx === -1) continue;
    const rank = tabRank(tab.title);
    if (!target || rank < target.rank) target = { tab, dataIdx, rank };
  }
  if (!target) throw new DataError(404, "Lead não encontrado.");

  {
    const { tab, dataIdx } = target;
    const current = rowToLead(tab.rows[dataIdx], tab.idx, tab.header);

    // manual_notes → side table (independent of the Sheet, surfaced on failure).
    let manualNotes = current.manual_notes;
    if (b.manual_notes !== undefined) {
      manualNotes = await upsertNote(ctx, id, b.manual_notes);
    }

    const statusChanged = b.status !== undefined;
    const classChanged = b.classification !== undefined;

    // classification → its OWN dedicated column (unchanged; the dashboard reads the
    // lead's classification from here, independent of the combined lead_status). If
    // the tab has no such column, ignore silently — the source can't store it
    // (classification_editable is false, so the UI won't offer it).
    let classification = current.classification;
    if (classChanged) {
      // Tolerant header match (findCol), same as the read side — so a "Classification"
      // (or other casing) column is still written. Missing column → ignore silently.
      const classCol = findCol(tab.header, tab.idx, CLASS_COL);
      if (classCol && classCol.index != null) {
        const sheetRow = dataIdx + 2; // +1 header, +1 for 1-based rows
        await sheets.spreadsheets.values.update({
          spreadsheetId: tab.spreadsheetId,
          range: `${a1Tab(tab.title)}!${colLetter(classCol.index)}${sheetRow}`,
          valueInputOption: "RAW",
          requestBody: { values: [[s(b.classification)]] },
        });
        classification = s(b.classification);
      }
    }

    // lead_status (column Q) → the COMBINED quality signal Meta's CAPI watches:
    // "<status>" or "<status> — <A|B|C>". Refreshed on a status change AND on a
    // classification change (a reclassification is a quality signal too — it must
    // reach Meta), reusing this single write-back path. Effective status/class are
    // the post-patch values: whichever the request changed, else the lead's current
    // value (so a status-only change keeps the existing class, and a class-only
    // change keeps the existing status).
    let status = current.status;
    if (statusChanged) status = mapStatus(b.status);
    if (statusChanged || classChanged) {
      const statusColIdx = tab.idx[STATUS_COL];
      if (statusColIdx == null) {
        // A status change still requires the column (preserve the old contract); a
        // classification-only change on a tab lacking lead_status is a silent no-op.
        if (statusChanged) throw new DataError(500, `Coluna "${STATUS_COL}" não encontrada no Sheet.`);
      } else {
        const effStatus = statusChanged ? b.status : current.status;
        const effClass = classChanged ? b.classification : current.classification;
        const sheetRow = dataIdx + 2; // +1 header, +1 for 1-based rows
        await sheets.spreadsheets.values.update({
          spreadsheetId: tab.spreadsheetId,
          range: `${a1Tab(tab.title)}!${colLetter(statusColIdx)}${sheetRow}`,
          valueInputOption: "RAW",
          requestBody: { values: [[combineStatusClass(effStatus, effClass)]] },
        });
      }
    }

    // budget / area / intent → their plain free-text columns, when the tab has
    // them. Same graceful pattern as classification: no column → ignore silently
    // (the field is read-only in the UI, so an edit shouldn't arrive anyway).
    // Area/Intent are NEVER written when the tab carries the form-answer column —
    // that's the read-only source of truth (and Meta owns it).
    const sheetRow = dataIdx + 2; // +1 header, +1 for 1-based rows
    const writeCol = async (col, value) => {
      await sheets.spreadsheets.values.update({
        spreadsheetId: tab.spreadsheetId,
        range: `${a1Tab(tab.title)}!${colLetter(col.index)}${sheetRow}`,
        valueInputOption: "RAW",
        requestBody: { values: [[s(value)]] },
      });
    };

    // name → the first name-alias column (native "full_name" or a custom-question
    // variant). No name-alias column → ignore silently (name_editable is false, so the
    // UI renders it read-only and no edit should arrive).
    let name = current.name;
    if (b.name !== undefined) {
      const col = findNameCol(tab.header, tab.idx);
      if (col && col.index != null) { await writeCol(col, b.name); name = s(b.name); }
    }

    // email → the first email-alias column (native "email" or a custom-question
    // variant). No email-alias column → ignore silently (email_editable is false).
    let email = current.email;
    if (b.email !== undefined) {
      const col = findEmailCol(tab.header, tab.idx);
      if (col && col.index != null) { await writeCol(col, b.email); email = s(b.email); }
    }

    // phone → the first phone-alias column (native "phone" or a custom-question
    // variant). Raw value as typed: the read side strips a leading "p:", and we add
    // none. No phone-alias column → ignore silently (phone_editable is false, so the
    // UI renders it read-only and no edit should arrive).
    let phone = current.phone;
    if (b.phone !== undefined) {
      const col = findPhoneCol(tab.header, tab.idx);
      if (col && col.index != null) { await writeCol(col, b.phone); phone = s(b.phone); }
    }

    let budget = current.budget;
    if (b.budget !== undefined) {
      const col = findCol(tab.header, tab.idx, BUDGET_COL);
      if (col && col.index != null) { await writeCol(col, b.budget); budget = s(b.budget); }
    }

    let area = current.area;
    if (b.area !== undefined && !hasCol(tab.header, AREA_Q)) {
      const col = findCol(tab.header, tab.idx, AREA_COL);
      if (col && col.index != null) { await writeCol(col, b.area); area = s(b.area); }
    }

    let intention = current.intention;
    if (b.intention !== undefined && !hasCol(tab.header, INTENT_Q)) {
      const col = findCol(tab.header, tab.idx, INTENT_COL);
      if (col && col.index != null) { await writeCol(col, b.intention); intention = s(b.intention); }
    }

    return { ...current, status, manual_notes: manualNotes, classification, budget, area, intention, phone, name, email };
  }
}

// Not supported: the Meta sync owns these rows.
export async function addLead() {
  throw new DataError(400, "Leads do Meta Ads não podem ser criados no dashboard.");
}

export async function deleteLead() {
  throw new DataError(400, "Leads do Meta Ads não podem ser apagados no dashboard.");
}
