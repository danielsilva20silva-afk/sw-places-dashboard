import serverConfig from "./_config.js";
import { getContext } from "./_adapters/supabase.js";
import { getSheetsContext } from "./_adapters/googleAuth.js";
import dataAdapter from "./_adapters/index.js";
import { assembleAdsInsights, metaDatePreset } from "./_adapters/adsInsights.js";
import { recipientsForSegment, findSegment, makeCustomSegment, isEmailable } from "./_adapters/emailSegments.js";
import {
  firstPath, runEnrollment, resolveApproval, leadsToEnroll,
  sanitizeDefinition, sanitizeTrigger, DEFAULT_SEND_CAP,
} from "./_adapters/automations.js";
import { normalizeListings, classifyListing, parseOgImage, extractPublishedSlugs, matchPublishedSlug, SITE_BASE } from "./_adapters/listings.js";
import { neon } from "@neondatabase/serverless";
import { renderCampaignEmail } from "./_adapters/emailTemplate.js";
import { DEFAULT_DAILY_BUDGET, CAMPAIGN_DRAIN_CAP, lisbonDayKey, remainingBudget, campaignBudgetAfterAutomations, newsletterRefusal } from "./_adapters/emailBudget.js";
import { sanitizeContentPost, buildContentWrite, contentWriteUrl, mapContentWriteResult } from "./_adapters/contentUpdate.js";
import { buildNoteInsert, buildNoteUpdate, noteEmail } from "./_adapters/contentNotes.js";
import { fetchNewsletterList, groupByLanguage, newsletterRecipients, newsletterFooter, audienceLabel, normalizeLang, TEST_UNSUBSCRIBE_URL } from "./_adapters/newsletterList.js";
import { verifyResendWebhook, normalizeResendEvent } from "./_adapters/resendWebhook.js";
import { verifyUnsub, unsubUrl } from "./_emailTokens.js";
import { allowRequest, handleSession } from "./_session.js";

/* global process, Buffer */ // Node serverless runtime; eslint's config only sets browser globals.

// Headroom for the heaviest route — the properties cold-cache build probes every listing's
// live page (≈60 fetches, concurrency-limited). It runs in ~2s today, but a timeout would
// poison the 15-min cache, so give the function a comfortable ceiling (other network-heavy
// routes here are far lighter). No cost unless the time is actually used.
export const config = { maxDuration: 30 };

// Combined Supabase-backed store for several brandon-only features, behind ONE
// serverless function (Vercel Hobby caps deployments at 12 functions). Dispatch
// by ?resource=:
//   • resource=links       → lead-merge links    (feature: dedupe)
//   • resource=templates   → WhatsApp templates   (feature: templates)
//   • resource=greetings   → greeting snippets     (feature: templates)
//   • resource=actions     → lead actions log      (feature: actions)
//   • resource=archive     → lead archive          (feature: archive)
//   • resource=ads-insights→ Meta ad performance   (feature: adsInsights)
//   • resource=meta-pull   → Meta leads SAFETY NET  (feature: adsInsights) — below
//
// Each resource keeps the exact behaviour of its former standalone endpoint; only
// the route changed (/api/lead-links → /api/brandon-store?resource=links, and
// /api/wa-templates → /api/brandon-store?resource=templates). Reuses the brandon
// Supabase service-role client. Frozen files untouched; swplaces never calls this
// (every feature is off there).
//
// ── meta-pull: operations / cron setup (for Daniel) ──
// A fallback that pulls leads directly from Meta's Leads Center into the dedicated
// "AI CLAUDE PULL" tab of the master Sheet, so a broken Meta→Sheets integration
// never silently loses a lead. It writes a lead ONLY when that id is absent from
// EVERY tab (native form tabs included), so the pull tab holds only genuinely-lost
// leads and never shadows a native row. It is NOT public — every call must send the header
//   x-pull-token: <META_PULL_SECRET>
// (401 otherwise). The once-daily Vercel cron (see vercel.json) is only a backstop;
// the REAL driver is an EXTERNAL scheduler hitting it every ~15 min:
//   POST https://<brandon-domain>/api/brandon-store?resource=meta-pull
//   header  x-pull-token: <META_PULL_SECRET>
// Point cron-job.org (or the Apps Script "Meta Leads Notifier") at that URL.
// ENV (set in Vercel — brandon project): META_PULL_SECRET (new random secret),
// META_PAGE_ID (default 111053964554949), META_PULL_LOOKBACK_HOURS (default 72).
// Reuses the existing GOOGLE_* (Sheets write), SUPABASE_* and app_config
// meta_ads_token. The daily Vercel cron can't send a custom header, so when the
// optional CRON_SECRET env is set, Vercel's own "Authorization: Bearer <CRON_SECRET>"
// is accepted too (Vercel injects it on cron invocations). cron-job.org with the
// x-pull-token header remains the primary, 15-min driver.

const s = (v) => (v == null ? "" : String(v));

class DomainError extends Error {
  constructor(status, message) { super(message); this.status = status; this.expose = true; }
}

// ───────────────────────── lead-merge links ─────────────────────────
// Reversible "these two records are the same person" links. GET all / POST merge
// (upsert by secondary_id) / DELETE unmerge (by id or secondary_id).
const LINKS_TABLE = "lead_links";

async function handleLinks(req, res, supabase) {
  if (req.method === "GET") {
    const { data, error } = await supabase
      .from(LINKS_TABLE)
      .select("id, primary_id, secondary_id, created_at")
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return res.status(200).json(data || []);
  }

  if (req.method === "POST") {
    const b = req.body ?? {};
    const primary_id = s(b.primary_id).trim();
    const secondary_id = s(b.secondary_id).trim();
    if (!primary_id || !secondary_id) {
      return res.status(400).json({ error: "Faltam primary_id / secondary_id." });
    }
    if (primary_id === secondary_id) {
      return res.status(400).json({ error: "primary_id e secondary_id não podem ser iguais." });
    }
    // A record can be a secondary of only one primary (unique(secondary_id)):
    // upsert so re-merging just re-points it, never 409s.
    const { data, error } = await supabase
      .from(LINKS_TABLE)
      .upsert({ primary_id, secondary_id }, { onConflict: "secondary_id" })
      .select("id, primary_id, secondary_id, created_at")
      .single();
    if (error) throw new Error(error.message);
    return res.status(201).json(data);
  }

  if (req.method === "DELETE") {
    const id = s(req.query?.id ?? req.body?.id).trim();
    const secondary_id = s(req.query?.secondary_id ?? req.body?.secondary_id).trim();
    if (!id && !secondary_id) {
      return res.status(400).json({ error: "Parâmetro 'id' ou 'secondary_id' em falta." });
    }
    let q = supabase.from(LINKS_TABLE).delete();
    q = id ? q.eq("id", id) : q.eq("secondary_id", secondary_id);
    const { error } = await q;
    if (error) throw new Error(error.message);
    return res.status(200).json({ ok: true });
  }

  res.setHeader("Allow", "GET, POST, DELETE");
  return res.status(405).json({ error: "Method not allowed" });
}

// ─────────────────────── WhatsApp templates ───────────────────────
// The texts the "Meta Leads Notifier" Apps Script sends per campaign.
//   • GET ?token=<WA_TEMPLATES_TOKEN> → ACTIVE templates, flat (Apps Script)
//   • GET (no token) → all rows (manager UI)
//   • POST/PATCH/DELETE → create/edit/toggle/reorder/remove
const TPL_TABLE = "wa_templates";
const TPL_COLS = "id, match_key, audience, body, active, sort, updated_at";
const AUDIENCES = new Set(["any", "specific_area", "open"]);

// Greetings for the {greeting} placeholder live in a tiny key-value settings
// table (wa_settings) under one row; the value is a JSON array of strings.
const SETTINGS_TABLE = "wa_settings";
const GREETINGS_KEY = "greetings";
const DEFAULT_GREETINGS = ["Hey", "Hi", "Hello"];

// Trim, drop empties, de-dupe (case-insensitive, first spelling wins).
function cleanGreetings(list) {
  const out = [];
  const seen = new Set();
  for (const g of Array.isArray(list) ? list : []) {
    const v = s(g).trim();
    if (!v) continue;
    const k = v.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(v);
  }
  return out;
}

async function readGreetings(supabase) {
  const { data, error } = await supabase
    .from(SETTINGS_TABLE).select("value").eq("key", GREETINGS_KEY).maybeSingle();
  if (error) throw new Error(error.message);
  const list = cleanGreetings(data?.value);
  return list.length ? list : DEFAULT_GREETINGS.slice();
}

function normAudience(v) {
  const a = s(v).trim();
  return AUDIENCES.has(a) ? a : "any";
}

function tplColumns(b, { forInsert } = {}) {
  const cols = {};
  if (b.match_key !== undefined) cols.match_key = s(b.match_key).trim().toLowerCase();
  if (b.audience !== undefined) cols.audience = normAudience(b.audience);
  if (b.body !== undefined) cols.body = s(b.body);
  if (b.active !== undefined) cols.active = !!b.active;
  if (b.sort !== undefined) cols.sort = Number.isFinite(+b.sort) ? Math.trunc(+b.sort) : 0;
  if (forInsert) {
    if (!cols.match_key) throw new DomainError(400, "match_key em falta.");
    if (!("audience" in cols)) cols.audience = "any";
    if (!("body" in cols) || !cols.body.trim()) throw new DomainError(400, "body em falta.");
  }
  return cols;
}

async function handleTemplates(req, res, supabase) {
  if (req.method === "GET") {
    // Consumer path: a `token` param means the Apps Script — validate strictly.
    if (req.query?.token !== undefined) {
      const expected = process.env.WA_TEMPLATES_TOKEN || "";
      if (!expected || s(req.query.token) !== expected) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const { data, error } = await supabase
        .from(TPL_TABLE)
        .select("match_key, audience, body")
        .eq("active", true)
        .order("match_key", { ascending: true })
        .order("audience", { ascending: true })
        .order("sort", { ascending: true });
      if (error) throw new Error(error.message);
      // Consumer response: greetings + templates (templates array shape unchanged).
      const greetings = await readGreetings(supabase);
      return res.status(200).json({ greetings, templates: data || [] });
    }
    // UI path: full rows (incl. inactive), ordered for grouping.
    const { data, error } = await supabase
      .from(TPL_TABLE)
      .select(TPL_COLS)
      .order("match_key", { ascending: true })
      .order("audience", { ascending: true })
      .order("sort", { ascending: true })
      .order("updated_at", { ascending: true });
    if (error) throw new Error(error.message);
    return res.status(200).json(data || []);
  }

  if (req.method === "POST") {
    const cols = tplColumns(req.body ?? {}, { forInsert: true });
    const { data, error } = await supabase.from(TPL_TABLE).insert(cols).select(TPL_COLS).single();
    if (error) throw new Error(error.message);
    return res.status(201).json(data);
  }

  if (req.method === "PATCH") {
    const b = req.body ?? {};
    const id = s(b.id).trim();
    if (!id) return res.status(400).json({ error: "Campo 'id' em falta." });
    const cols = tplColumns(b);
    if ("body" in cols && !cols.body.trim()) {
      return res.status(400).json({ error: "O texto não pode ficar vazio." });
    }
    if (Object.keys(cols).length === 0) {
      const { data: cur } = await supabase.from(TPL_TABLE).select(TPL_COLS).eq("id", id).maybeSingle();
      return res.status(200).json(cur || {});
    }
    cols.updated_at = new Date().toISOString();
    const { data, error } = await supabase.from(TPL_TABLE).update(cols).eq("id", id).select(TPL_COLS).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return res.status(404).json({ error: "Template não encontrado." });
    return res.status(200).json(data);
  }

  if (req.method === "DELETE") {
    const id = s(req.query?.id ?? req.body?.id).trim();
    if (!id) return res.status(400).json({ error: "Parâmetro 'id' em falta." });
    const { error } = await supabase.from(TPL_TABLE).delete().eq("id", id);
    if (error) throw new Error(error.message);
    return res.status(200).json({ ok: true });
  }

  res.setHeader("Allow", "GET, POST, PATCH, DELETE");
  return res.status(405).json({ error: "Method not allowed" });
}

// ─────────────────────────── greetings ───────────────────────────
// GET → { greetings: [...] }; POST { greetings: [...] } replaces the whole list
// (cleaned; at least one required). Shares the templates feature gate.
async function handleGreetings(req, res, supabase) {
  if (req.method === "GET") {
    return res.status(200).json({ greetings: await readGreetings(supabase) });
  }

  if (req.method === "POST" || req.method === "PUT") {
    const list = cleanGreetings((req.body ?? {}).greetings);
    if (!list.length) {
      return res.status(400).json({ error: "É preciso pelo menos uma saudação." });
    }
    const { error } = await supabase
      .from(SETTINGS_TABLE)
      .upsert({ key: GREETINGS_KEY, value: list, updated_at: new Date().toISOString() }, { onConflict: "key" });
    if (error) throw new Error(error.message);
    return res.status(200).json({ greetings: list });
  }

  res.setHeader("Allow", "GET, POST, PUT");
  return res.status(405).json({ error: "Method not allowed" });
}

// ─────────────────────────── lead actions ───────────────────────────
// Per-lead "what's next" tasks (next-action tracking). Keyed by the composite
// lead id (same ids as lead_links — works for Supabase AND Meta-sheet leads).
//   GET    → all pending + the 100 most recent completed
//   POST   → create
//   PATCH  → edit / complete (done=true stamps done_at) / reopen (clears it)
//   DELETE → remove
const ACTIONS_TABLE = "lead_actions";
// NOTE: calendar_event_id requires `alter table lead_actions add column
// calendar_event_id text;` to have been run — the SELECT below fails otherwise.
const ACTION_COLS = "id, lead_id, title, description, due_at, done, done_at, created_at, calendar_event_id";

function actionColumns(b, { forInsert } = {}) {
  const cols = {};
  if (b.lead_id !== undefined) cols.lead_id = s(b.lead_id).trim();
  if (b.title !== undefined) cols.title = s(b.title).trim();
  if (b.description !== undefined) cols.description = s(b.description);
  if (b.due_at !== undefined) cols.due_at = s(b.due_at).trim();
  // Google Calendar event id for actions mirrored to the calendar; "" clears it.
  if (b.calendar_event_id !== undefined) { const v = s(b.calendar_event_id).trim(); cols.calendar_event_id = v || null; }
  if (b.done !== undefined) {
    cols.done = !!b.done;
    cols.done_at = b.done ? new Date().toISOString() : null; // stamp/clear on toggle
  }
  if (forInsert) {
    if (!cols.lead_id) throw new DomainError(400, "lead_id em falta.");
    if (!cols.title) throw new DomainError(400, "title em falta.");
    if (!cols.due_at) throw new DomainError(400, "due_at em falta.");
    cols.done = false;
  }
  return cols;
}

async function handleActions(req, res, supabase) {
  if (req.method === "GET") {
    const [pending, done] = await Promise.all([
      supabase.from(ACTIONS_TABLE).select(ACTION_COLS).eq("done", false).order("due_at", { ascending: true }),
      supabase.from(ACTIONS_TABLE).select(ACTION_COLS).eq("done", true).order("done_at", { ascending: false }).limit(100),
    ]);
    if (pending.error) throw new Error(pending.error.message);
    if (done.error) throw new Error(done.error.message);
    return res.status(200).json([...(pending.data || []), ...(done.data || [])]);
  }

  if (req.method === "POST") {
    const cols = actionColumns(req.body ?? {}, { forInsert: true });
    const { data, error } = await supabase.from(ACTIONS_TABLE).insert(cols).select(ACTION_COLS).single();
    if (error) throw new Error(error.message);
    return res.status(201).json(data);
  }

  if (req.method === "PATCH") {
    const b = req.body ?? {};
    const id = s(b.id).trim();
    if (!id) return res.status(400).json({ error: "Campo 'id' em falta." });
    const cols = actionColumns(b);
    if ("title" in cols && !cols.title) {
      return res.status(400).json({ error: "O título não pode ficar vazio." });
    }
    if (Object.keys(cols).length === 0) {
      const { data: cur } = await supabase.from(ACTIONS_TABLE).select(ACTION_COLS).eq("id", id).maybeSingle();
      return res.status(200).json(cur || {});
    }
    const { data, error } = await supabase.from(ACTIONS_TABLE).update(cols).eq("id", id).select(ACTION_COLS).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return res.status(404).json({ error: "Ação não encontrada." });
    return res.status(200).json(data);
  }

  if (req.method === "DELETE") {
    const id = s(req.query?.id ?? req.body?.id).trim();
    if (!id) return res.status(400).json({ error: "Parâmetro 'id' em falta." });
    const { error } = await supabase.from(ACTIONS_TABLE).delete().eq("id", id);
    if (error) throw new Error(error.message);
    return res.status(200).json({ ok: true });
  }

  res.setHeader("Allow", "GET, POST, PATCH, DELETE");
  return res.status(405).json({ error: "Method not allowed" });
}

// ─────────────────────────── archived leads ───────────────────────────
// "Hide from the working list without deleting." Keyed by the composite lead id
// (same ids as lead_links / lead_actions — works for Supabase AND Meta-sheet
// leads, whose rows Meta owns and we can't delete). A merged lead is archived by
// its primary id (the composite the UI shows); secondaries follow because they're
// already folded inside it.
//   GET    → all archived ids [{ lead_id, archived_at }]
//   POST   → archive one { lead_id } (idempotent; re-archiving just refreshes it)
//   DELETE → unarchive one (by lead_id)
const ARCHIVE_TABLE = "archived_leads";

async function handleArchive(req, res, supabase) {
  if (req.method === "GET") {
    const { data, error } = await supabase
      .from(ARCHIVE_TABLE)
      .select("lead_id, archived_at")
      .order("archived_at", { ascending: false });
    if (error) throw new Error(error.message);
    return res.status(200).json(data || []);
  }

  if (req.method === "POST") {
    const lead_id = s((req.body ?? {}).lead_id).trim();
    if (!lead_id) return res.status(400).json({ error: "lead_id em falta." });
    // Idempotent: lead_id is the primary key, so upsert never 409s on re-archive.
    const { data, error } = await supabase
      .from(ARCHIVE_TABLE)
      .upsert({ lead_id }, { onConflict: "lead_id" })
      .select("lead_id, archived_at")
      .single();
    if (error) throw new Error(error.message);
    return res.status(201).json(data);
  }

  if (req.method === "DELETE") {
    const lead_id = s(req.query?.lead_id ?? req.body?.lead_id).trim();
    if (!lead_id) return res.status(400).json({ error: "Parâmetro 'lead_id' em falta." });
    const { error } = await supabase.from(ARCHIVE_TABLE).delete().eq("lead_id", lead_id);
    if (error) throw new Error(error.message);
    return res.status(200).json({ ok: true });
  }

  res.setHeader("Allow", "GET, POST, DELETE");
  return res.status(405).json({ error: "Method not allowed" });
}

// ─────────────────────────── ads insights ───────────────────────────
// Creative-performance analysis: Meta Ads insights (level=ad) joined with our own
// lead-quality data (classification A/B/C + pipeline status). Meta rate limits are
// real, so the assembled JSON is cached 15 min — a per-instance memory cache plus
// a best-effort Supabase app_config row (cross-instance). The Meta access token is
// read from app_config (key='meta_ads_token'), kept fresh by an external weekly
// job — never hardcoded, never sent to the client. All pure maths lives in
// api/_adapters/adsInsights.js (underscore-pathed → not a Vercel function).
const META_API_VERSION = "v21.0";
const META_AD_ACCOUNT_ID = "1694636325217643";
const META_TOKEN_KEY = "meta_ads_token";
const ADS_CACHE_TTL_MS = 15 * 60 * 1000;
// v2: payload now carries per-ad all-time counts (qualifiedAll/aLeadsAll/
// byClassAll) + viewings/viewingsAll. Namespacing the key means a deploy ignores
// any v1 rows still in app_config (which lack the new fields) instead of serving
// a stale payload the UI would read as all-zeros.
const ADS_CACHE_PREFIX = "ads_insights_cache_v2:";
const CONFIG_TABLE = "app_config";
const META_PRESETS = new Set(["7d", "14d", "30d", "maximum"]);
const META_PAGE_LIMIT = 200;
const META_MAX_PAGES = 25;

// ── Meta lead "puller" safety net (resource=meta-pull) ──
// A fallback that pulls leads straight from Meta's Leads Center into a dedicated
// Sheet tab so a broken Meta→Sheets CRM integration can never silently lose a
// lead. Auth is a shared secret (x-pull-token), NOT a dashboard session — only an
// external scheduler (cron-job.org / the Apps Script "Meta Leads Notifier", every
// ~15 min) and the once-daily Vercel cron call it. See handleMetaPull below.
const META_PAGE_ID = s(process.env.META_PAGE_ID).trim() || "111053964554949";
const META_PULL_LOOKBACK_HOURS = Number(process.env.META_PULL_LOOKBACK_HOURS) || 72;
// The single dedicated tab in the MASTER spreadsheet. Its row schema mirrors a
// native Meta tab (STANDARD_COLS + per-form question columns) so metaLeadsSheet.js
// reads it identically. The puller skips any id already present in ANY tab, so a
// lead never lands here AND in a native tab; if a duplicate ever arises, getLeads'
// de-dupe and updateLead both prefer the native row (metaLeadsSheet tabRank). Keep
// this title in sync with metaLeadsSheet PULL_TAB_TITLE.
const PULL_TAB = "AI CLAUDE PULL";
const PULL_BASE_COLS = [
  "id", "created_time", "ad_id", "ad_name", "adset_id", "adset_name",
  "campaign_id", "campaign_name", "form_id", "form_name", "is_organic",
  "platform", "email", "full_name", "phone", "lead_status", "classification",
];
// Fields requested per lead from /<FORM_ID>/leads.
const PULL_LEAD_FIELDS = [
  "id", "created_time", "ad_id", "ad_name", "adset_id", "adset_name",
  "campaign_id", "campaign_name", "form_id", "form_name", "is_organic",
  "platform", "field_data",
].join(",");

// Contact-field matching — IDENTICAL to api/_adapters/metaLeadsSheet.js's reader
// (normHeader + alias sets), so Meta's native prefill fields land in the same
// standard columns the reader resolves (native "full_name"/"phone_number"/"email"
// → full_name/phone/email), and anything else is kept as a custom-question column.
const normHeader = (h) =>
  s(h).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/gi, "").toLowerCase();
const PULL_PHONE_ALIASES = new Set(["phone", "phonenumber", "contactnumber", "mobile", "mobilenumber", "telephone"]);
const PULL_EMAIL_ALIASES = new Set(["email", "emailaddress", "emailid", "mail"]);
const PULL_NAME_ALIASES = new Set(["fullname", "name"]);

// Quote a tab title for A1 notation (spaces/accents need single quotes; embedded
// quotes double). Same rule as metaLeadsSheet.js's a1Tab.
const pullA1Tab = (title) => `'${s(title).replace(/'/g, "''")}'`;

// Meta lead ids in the native Sheet tabs carry Meta's "l:" prefix (the reader's
// ownsId keys on it to route these leads to the Meta adapter); the Graph API
// returns the BARE numeric id. Write the pull tab's id in the SAME "l:" form so a
// recovered lead is recognised as a Meta lead AND de-dupes against its native twin
// (without this, a bare id never matches the native "l:…" id — the lead shows
// twice and its edits don't route). Compare ids with the prefix normalized away so
// a bare-id row written before this fix still de-dupes.
const pullLeadId = (metaId) => { const v = s(metaId).trim(); return v ? (v.startsWith("l:") ? v : `l:${v}`) : ""; };
const pullIdKey = (x) => s(x).trim().toLowerCase().replace(/^l:/, "");

// Per-instance (warm) cache: preset → { at, payload }. Survives within one lambda
// instance only; the app_config row below covers cross-instance reuse.
const adsMemCache = new Map();

const isFresh = (at) => typeof at === "number" && Date.now() - at < ADS_CACHE_TTL_MS;

// Read the Meta token from app_config. Defensive about the value column name
// (value | token | access_token) since the external job owns this table.
async function readMetaToken(supabase) {
  try {
    const { data, error } = await supabase
      .from(CONFIG_TABLE)
      .select("*")
      .eq("key", META_TOKEN_KEY)
      .maybeSingle();
    if (error) {
      console.error("ads-insights readMetaToken:", error.message);
      return "";
    }
    if (!data) return "";
    return s(data.value || data.token || data.access_token || data.data).trim();
  } catch (err) {
    console.error("ads-insights readMetaToken threw:", err?.message || err);
    return "";
  }
}

// Persistent cache in app_config (best-effort both ways — a different table shape
// or a missing row just means we fetch fresh; it never breaks the request).
async function readAdsCache(supabase, preset) {
  try {
    const { data, error } = await supabase
      .from(CONFIG_TABLE)
      .select("value")
      .eq("key", ADS_CACHE_PREFIX + preset)
      .maybeSingle();
    if (error || !data) return null;
    const raw = data.value;
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (parsed && isFresh(Date.parse(parsed.cachedAt))) return parsed;
    return null;
  } catch {
    return null;
  }
}
async function writeAdsCache(supabase, preset, payload) {
  try {
    await supabase
      .from(CONFIG_TABLE)
      .upsert({ key: ADS_CACHE_PREFIX + preset, value: JSON.stringify(payload) }, { onConflict: "key" });
  } catch {
    /* best-effort: caching is an optimisation, never a hard dependency */
  }
}

// One Meta insights request, following paging.next to completion (capped). Returns
// { data } with every page concatenated. Throws a MetaError the caller maps to a
// clean, UI-showable message (never a 500 crash).
class MetaError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}
function isTokenError(errObj) {
  const code = Number(errObj?.code);
  const msg = s(errObj?.message).toLowerCase();
  return code === 190 || code === 102 || code === 10 || msg.includes("access token") || msg.includes("session has expired");
}

async function metaFetchAll(params, token, edge = "insights") {
  const base = `https://graph.facebook.com/${META_API_VERSION}/act_${META_AD_ACCOUNT_ID}/${edge}`;
  const qs = new URLSearchParams({ ...params, access_token: token, limit: String(META_PAGE_LIMIT) });
  let url = `${base}?${qs.toString()}`;
  const out = [];
  for (let page = 0; page < META_MAX_PAGES && url; page++) {
    let resp, json;
    try {
      resp = await fetch(url);
      json = await resp.json();
    } catch (err) {
      throw new MetaError(`Couldn't reach Meta: ${err?.message || err}`, "network");
    }
    if (json?.error) {
      throw new MetaError(s(json.error.message) || "Meta API error.", isTokenError(json.error) ? "token" : "meta");
    }
    if (Array.isArray(json?.data)) out.push(...json.data);
    url = json?.paging?.next || "";
  }
  return { data: out };
}

// Generic paged GET on an ARBITRARY Graph node edge (e.g. /<PAGE_ID>/leadgen_forms
// or /<FORM_ID>/leads) — unlike metaFetchAll, which is hardwired to the ad account.
// Follows paging.next to completion (capped) and throws the same MetaError the
// caller maps to a clean message. Used by the meta-pull safety net.
async function metaNodeFetchAll(node, edge, params, token) {
  const base = `https://graph.facebook.com/${META_API_VERSION}/${node}/${edge}`;
  const qs = new URLSearchParams({ ...params, access_token: token, limit: String(META_PAGE_LIMIT) });
  let url = `${base}?${qs.toString()}`;
  const out = [];
  for (let page = 0; page < META_MAX_PAGES && url; page++) {
    let resp, json;
    try {
      resp = await fetch(url);
      json = await resp.json();
    } catch (err) {
      throw new MetaError(`Couldn't reach Meta: ${err?.message || err}`, "network");
    }
    if (json?.error) {
      throw new MetaError(s(json.error.message) || "Meta API error.", isTokenError(json.error) ? "token" : "meta");
    }
    if (Array.isArray(json?.data)) out.push(...json.data);
    url = json?.paging?.next || "";
  }
  return out;
}

// Preview iframe format to request from the previews edge. Tried in order per ad
// (first one that yields an iframe wins) so an ad with only one placement still
// resolves. INSTAGRAM_STANDARD suits this IG-reel-heavy account; MOBILE_FEED is
// the broad fallback.
const META_PREVIEW_FORMATS = ["INSTAGRAM_STANDARD", "MOBILE_FEED_STANDARD"];
const MAX_PREVIEW_ADS = 60;      // cap per-ad preview calls (safety for big accounts)
const PREVIEW_CONCURRENCY = 8;

// Fetch every ad's creative thumbnail, (when a video) its video_id, and its
// effective_object_story_id (for the Facebook permalink). The ads edge carries no
// date filter, so we map ALL ads and let the caller use only the ids that have
// spend. Returns { thumbs, videoIds, storyIds } (all Map(adId→…)). Best-effort.
async function fetchAdCreatives(token) {
  const thumbs = new Map();
  const videoIds = new Map();
  const storyIds = new Map();
  try {
    const { data } = await metaFetchAll(
      { fields: "id,creative{thumbnail_url,video_id,effective_object_story_id}", thumbnail_width: "256", thumbnail_height: "256" },
      token,
      "ads"
    );
    for (const ad of data) {
      const id = s(ad?.id);
      if (!id) continue;
      const url = s(ad?.creative?.thumbnail_url);
      if (url) thumbs.set(id, url);
      const vid = s(ad?.creative?.video_id);
      if (vid) videoIds.set(id, vid);
      const story = s(ad?.creative?.effective_object_story_id);
      if (story) storyIds.set(id, story);
    }
  } catch (err) {
    // A token error is surfaced by the parallel insights calls; here we just
    // degrade media to placeholders rather than sink the whole page.
    console.error("ads-insights fetchAdCreatives:", err?.message || err);
  }
  return { thumbs, videoIds, storyIds };
}

// Resolve video ids → playable source URLs via the batch-by-ids endpoint
// (GET /?ids=v1,v2&fields=source). Signed, expiring CDN URLs. Meta commonly
// REFUSES `source` for ad-account videos (a known permission restriction); a
// failed batch logs the real error (first one, for diagnostics) and is skipped —
// the UI then falls back to the preview iframe. Returns { map, sampleError }.
async function fetchVideoSources(ids, token) {
  const map = new Map();
  let sampleError = null;
  const uniq = [...new Set(ids.filter(Boolean))];
  const CHUNK = 50;
  for (let i = 0; i < uniq.length; i += CHUNK) {
    const batch = uniq.slice(i, i + CHUNK);
    const qs = new URLSearchParams({ ids: batch.join(","), fields: "source", access_token: token });
    try {
      const resp = await fetch(`https://graph.facebook.com/${META_API_VERSION}/?${qs.toString()}`);
      const json = await resp.json();
      if (json?.error) {
        if (!sampleError) sampleError = json.error;
        continue;
      }
      for (const [vid, obj] of Object.entries(json || {})) {
        // Per-id errors can also appear inline under the id key.
        if (obj?.error && !sampleError) sampleError = obj.error;
        const src = s(obj?.source);
        if (src) map.set(vid, src);
      }
    } catch (err) {
      if (!sampleError) sampleError = { message: err?.message || String(err) };
    }
  }
  return { map, sampleError };
}

// Pull the iframe src out of a previews-edge body (HTML-unescaping &amp; etc.).
function extractIframeSrc(body) {
  const m = /<iframe[^>]+src=["']([^"']+)["']/i.exec(s(body));
  if (!m) return "";
  return m[1].replace(/&amp;/g, "&").replace(/&#0?38;/g, "&");
}

// Per-ad rendered ad preview → Map(adId → iframe src). GET /{ad_id}/previews
// returns a renderable iframe body; these URLs are signed and short-lived, so
// they get the same cache-TTL treatment as thumbnails. Scoped to the (spend) ad
// ids the caller passes, capped and concurrency-limited. Best-effort per ad;
// returns { map, sampleError }.
async function fetchAdPreviews(adIds, token) {
  const map = new Map();
  let sampleError = null;
  const ids = [...new Set(adIds.filter(Boolean))].slice(0, MAX_PREVIEW_ADS);
  for (let i = 0; i < ids.length; i += PREVIEW_CONCURRENCY) {
    const chunk = ids.slice(i, i + PREVIEW_CONCURRENCY);
    const results = await Promise.all(chunk.map(async (adId) => {
      for (const fmt of META_PREVIEW_FORMATS) {
        try {
          const qs = new URLSearchParams({ ad_format: fmt, access_token: token });
          const resp = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${adId}/previews?${qs.toString()}`);
          const json = await resp.json();
          if (json?.error) { if (!sampleError) sampleError = json.error; continue; }
          const src = extractIframeSrc(json?.data?.[0]?.body);
          if (src) return [adId, src];
        } catch (err) {
          if (!sampleError) sampleError = { message: err?.message || String(err) };
        }
      }
      return [adId, ""];
    }));
    for (const [adId, src] of results) if (src) map.set(adId, src);
  }
  return { map, sampleError };
}

// `effective_object_story_id` → Facebook permalink. The id is "{page}_{post}";
// facebook.com/{page}_{post} resolves to the post. Stable (not signed).
function facebookUrlFromStory(storyId) {
  const id = s(storyId).trim();
  return id ? `https://www.facebook.com/${id}` : "";
}

// Build the lead list exactly as the dashboard sees it (the client's configured
// adapter — for brandon the Supabase-subscribers + Meta-sheet composite), so the
// join uses the same `source`/classification/status the UI shows.
async function fetchCompositeLeads() {
  try {
    const cc = dataAdapter.getContext();
    if (!cc) return [];
    return await dataAdapter.getLeads(cc);
  } catch (err) {
    console.error("ads-insights fetchCompositeLeads:", err?.message || err);
    return []; // the page still renders Meta spend/creative metrics without the join
  }
}

async function handleAdsInsights(req, res, supabase) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const rawPreset = s(req.query?.preset).trim();
  const preset = META_PRESETS.has(rawPreset) ? rawPreset : "7d";
  const force = s(req.query?.force).trim() === "1";

  // Cache: memory first (per-instance), then the app_config row (cross-instance).
  if (!force) {
    const mem = adsMemCache.get(preset);
    if (mem && isFresh(mem.at)) {
      return res.status(200).json({ ...mem.payload, cached: true });
    }
    const persisted = await readAdsCache(supabase, preset);
    if (persisted) {
      adsMemCache.set(preset, { at: Date.parse(persisted.cachedAt), payload: persisted });
      return res.status(200).json({ ...persisted, cached: true });
    }
  }

  const token = await readMetaToken(supabase);
  if (!token) {
    return res.status(200).json({
      ok: false,
      errorCode: "token_expired",
      error: "Meta token missing or expired — renew it in Apps Script.",
    });
  }

  const datePreset = metaDatePreset(preset);
  const videoFields = [
    "ad_id", "ad_name", "spend", "impressions", "reach", "frequency", "ctr",
    "inline_link_clicks", "actions", "cost_per_action_type",
    "video_play_actions", "video_continuous_2_sec_watched_actions",
    "video_thruplay_watched_actions", "video_avg_time_watched_actions",
    "video_p25_watched_actions", "video_p50_watched_actions",
    "video_p75_watched_actions", "video_p95_watched_actions", "video_p100_watched_actions",
  ].join(",");

  // A non-token breakdown failure degrades to empty (the main table still
  // renders); a token error from any insights call bubbles to the catch.
  const softBreakdown = (label) => (e) => { if (e.code === "token") throw e; console.error(`ads-insights ${label}:`, e.message); return { data: [] }; };

  try {
    // Phase 1 — insights + creatives + leads in parallel. `main` is the heavy
    // per-ad call; `baseline` is a last-30d CTR reference (fatigue); `creatives`
    // carries thumbnails + video ids + story ids. Breakdowns/baseline/creatives
    // are best-effort; a token error from an insights call bubbles to the catch.
    const [main, platform, hourly, daily, baseline, creatives, leads] = await Promise.all([
      metaFetchAll({ level: "ad", date_preset: datePreset, fields: videoFields }, token),
      metaFetchAll({ level: "ad", date_preset: datePreset, fields: "ad_id,spend,impressions,actions", breakdowns: "publisher_platform,platform_position" }, token).catch(softBreakdown("platform breakdown")),
      metaFetchAll({ level: "ad", date_preset: datePreset, fields: "ad_id,impressions,actions", breakdowns: "hourly_stats_aggregated_by_advertiser_time_zone" }, token).catch(softBreakdown("hourly breakdown")),
      metaFetchAll({ level: "ad", date_preset: datePreset, fields: "ad_id,spend,actions", time_increment: "1" }, token).catch(softBreakdown("daily series")),
      metaFetchAll({ level: "ad", date_preset: "last_30d", fields: "ad_id,impressions,inline_link_clicks" }, token).catch(softBreakdown("30d baseline")),
      fetchAdCreatives(token),
      fetchCompositeLeads(),
    ]);

    // The ad ids with spend in the period — scope the per-ad preview calls (and
    // the video-source lookup) to just these, not the whole account.
    const spendAdIds = [...new Set((main.data || []).map((r) => s(r.ad_id)).filter(Boolean))];
    const spendVideoIds = spendAdIds.map((id) => creatives.videoIds.get(id)).filter(Boolean);

    // Phase 2 — media that depends on the spend set: video sources (often refused
    // by Meta → iframe fallback) and the rendered ad-preview iframes. Parallel.
    const [videoRes, previewRes] = await Promise.all([
      fetchVideoSources(spendVideoIds, token),
      fetchAdPreviews(spendAdIds, token),
    ]);

    // adId → playable video source (only where Meta actually served `source`).
    const videos = new Map();
    for (const adId of spendAdIds) {
      const vid = creatives.videoIds.get(adId);
      const src = vid && videoRes.map.get(vid);
      if (src) videos.set(adId, src);
    }
    // adId → Facebook permalink (from the story id).
    const facebookUrls = new Map();
    for (const [adId, story] of creatives.storyIds) {
      const url = facebookUrlFromStory(story);
      if (url) facebookUrls.set(adId, url);
    }

    const payload = assembleAdsInsights({
      main, platform, hourly, daily, baseline, leads, preset,
      thumbnails: creatives.thumbs, videos, previews: previewRes.map, facebookUrls,
      cachedAt: new Date().toISOString(),
    });

    // Diagnostics (vercel logs): coverage + the real error Meta returns for the
    // refused video `source` field, on a sample.
    const nVideo = payload.ads.filter((a) => a.videoUrl).length;
    const nPreview = payload.ads.filter((a) => a.previewUrl).length;
    const nFb = payload.ads.filter((a) => a.facebookUrl).length;
    const nNone = payload.ads.filter((a) => !a.videoUrl && !a.previewUrl && !a.facebookUrl).length;
    console.log(`ads-insights[${preset}]: ${payload.ads.length} ads — ${nVideo} video, ${nPreview} preview-iframe, ${nFb} facebook-link, ${nNone} none; thumbs ${payload.ads.filter((a) => a.thumbnailUrl).length}`);
    if (videoRes.sampleError) console.log(`ads-insights[${preset}] video source refused (sample):`, JSON.stringify(videoRes.sampleError));
    if (previewRes.sampleError) console.log(`ads-insights[${preset}] preview error (sample):`, JSON.stringify(previewRes.sampleError));

    adsMemCache.set(preset, { at: Date.parse(payload.cachedAt), payload });
    await writeAdsCache(supabase, preset, payload);
    return res.status(200).json({ ...payload, cached: false });
  } catch (err) {
    if (err instanceof MetaError && err.code === "token") {
      return res.status(200).json({
        ok: false,
        errorCode: "token_expired",
        error: "Meta token expired — renew it in Apps Script.",
      });
    }
    console.error("ads-insights fetch error:", err?.message || err);
    return res.status(200).json({
      ok: false,
      errorCode: "meta_error",
      error: "Couldn't fetch data from Meta. Please try again shortly.",
    });
  }
}

// ───────────────────────── meta-pull: pure helpers ─────────────────────────
// Exported for unit tests (no network / Google needed). handleMetaPull wires the
// real Meta fetch + Sheets client around them.

// Auth gate: the request must carry x-pull-token === META_PULL_SECRET. Fails
// closed — an unset/empty secret authorizes nobody.
export function isPullAuthorized(req, secret) {
  const want = s(secret).trim();
  if (!want) return false;
  const got = s(req?.headers?.["x-pull-token"]).trim();
  return got.length > 0 && got === want;
}

// The daily Vercel cron can't set x-pull-token. When CRON_SECRET is configured,
// Vercel adds "Authorization: Bearer <CRON_SECRET>" to its cron invocations — accept
// that as a second, cron-only path. Fails closed when CRON_SECRET is unset.
export function isVercelCron(req, cronSecret) {
  const want = s(cronSecret).trim();
  if (!want) return false;
  return s(req?.headers?.authorization).trim() === `Bearer ${want}`;
}

// Flatten a lead's field_data (array of { name, values:[…] }) into a column→value
// map. Native prefill fields collapse to the standard columns (email/full_name/
// phone) via the same aliases the reader resolves with; every other field becomes
// a custom-question column keyed by its field name. First non-empty value wins.
export function flattenFieldData(fieldData) {
  const out = {};
  for (const f of Array.isArray(fieldData) ? fieldData : []) {
    const rawName = s(f?.name).trim();
    if (!rawName) continue;
    const value = Array.isArray(f?.values)
      ? f.values.map((v) => s(v)).filter(Boolean).join(", ")
      : s(f?.values);
    if (!value) continue;
    const n = normHeader(rawName);
    let col;
    if (PULL_EMAIL_ALIASES.has(n)) col = "email";
    else if (PULL_PHONE_ALIASES.has(n)) col = "phone";
    else if (PULL_NAME_ALIASES.has(n)) col = "full_name";
    else col = rawName;
    if (out[col] == null || out[col] === "") out[col] = value;
  }
  return out;
}

// Core of the pull: walk every form, pull its leads via the injected fetcher,
// filter by the lookback window, de-dupe by id (within this run + against the
// tab's existing ids), flatten field_data and extend the header with any new
// question columns. Per-form errors are isolated (one form failing never sinks
// the rest); a token error short-circuits (no form will work) with the canonical
// renew message. Returns the final header, aligned row matrix, per-form counts,
// errors and counters. Never throws.
export async function buildPullRows({ forms, fetchFormLeads, existingIds, baseHeader, cutoffMs }) {
  const header = (baseHeader && baseHeader.length ? baseHeader.slice() : PULL_BASE_COLS.slice());
  const colSet = new Set(header);
  // Normalize existing ids (native "l:…" and any legacy bare pull ids) to a common
  // key so a lead already present in ANY tab is skipped regardless of id format.
  const seen = new Set([...(existingIds || [])].map(pullIdKey));
  const flatRows = [];
  const perForm = [];
  const errors = [];
  let leadsSeen = 0;

  for (const form of forms || []) {
    const formName = s(form?.name) || s(form?.id);
    let leads;
    try {
      leads = await fetchFormLeads(form?.id);
    } catch (err) {
      if (err?.code === "token") { errors.push("Meta token expired — renew it"); break; }
      errors.push(`${formName}: ${s(err?.message) || "erro"}`);
      perForm.push({ form_name: formName, new: 0 });
      continue;
    }
    let newCount = 0;
    for (const lead of Array.isArray(leads) ? leads : []) {
      leadsSeen++;
      const id = pullLeadId(lead?.id); // write the native "l:…" form
      if (!id) continue;
      const createdMs = Date.parse(s(lead?.created_time));
      if (cutoffMs && Number.isFinite(createdMs) && createdMs < cutoffMs) continue;
      const k = pullIdKey(id);
      if (seen.has(k)) continue;
      seen.add(k);
      const flat = {
        id,
        created_time: s(lead?.created_time),
        ad_id: s(lead?.ad_id),
        ad_name: s(lead?.ad_name),
        adset_id: s(lead?.adset_id),
        adset_name: s(lead?.adset_name),
        campaign_id: s(lead?.campaign_id),
        campaign_name: s(lead?.campaign_name),
        form_id: s(lead?.form_id) || s(form?.id),
        form_name: s(lead?.form_name) || formName,
        is_organic: lead?.is_organic == null ? "" : String(lead.is_organic),
        platform: s(lead?.platform),
      };
      const mapped = flattenFieldData(lead?.field_data);
      for (const [k, v] of Object.entries(mapped)) {
        if (flat[k] == null || flat[k] === "") flat[k] = v;
        if (!colSet.has(k)) { colSet.add(k); header.push(k); }
      }
      flatRows.push(flat);
      newCount++;
    }
    perForm.push({ form_name: formName, new: newCount });
  }

  const rows = flatRows.map((flat) => header.map((col) => (flat[col] == null ? "" : s(flat[col]))));
  return { header, rows, perForm, errors, leadsSeen, leadsNew: rows.length };
}

// ───────────────────────── meta-pull: request handler ─────────────────────────
// POST /api/brandon-store?resource=meta-pull   (header: x-pull-token: <secret>)
// Never throws a 500 — per-form failures are collected; token errors come back as
// a clean renew message. Returns { forms_checked, leads_seen, leads_new_written,
// per_form, errors }.
// Raw Graph GET that returns the parsed JSON as-is (Meta's error object included)
// WITHOUT throwing or masking — for the secret-gated meta-pull diagnostics only.
// The token goes in the query (server-side) but is NEVER returned.
async function metaRawGet(path, params, token) {
  const qs = new URLSearchParams({ ...params, access_token: token });
  const url = `https://graph.facebook.com/${META_API_VERSION}/${path}?${qs.toString()}`;
  try {
    const resp = await fetch(url);
    const json = await resp.json().catch(() => ({}));
    return { http: resp.status, json };
  } catch (err) {
    return { http: 0, json: { fetch_error: s(err?.message) || String(err) } };
  }
}

// The Page edges (/<page>/leadgen_forms and /<form>/leads) MUST be called with a
// PAGE access token, not the user/system-user token (Meta returns OAuthException
// #190 "This method must be called with a Page Access Token" otherwise — which the
// ad-account edges, used by ads-insights, do NOT require). Exchange the stored
// system-user token for the page token once via GET /<page_id>?fields=access_token.
// For a SYSTEM USER with a role on the page, the returned page token is itself
// long-lived. Throws a MetaError the caller maps (token vs other).
async function fetchPageToken(pageId, userToken) {
  const { json } = await metaRawGet(pageId, { fields: "access_token" }, userToken);
  if (json?.error) {
    throw new MetaError(s(json.error.message) || "Page token error.", isTokenError(json.error) ? "token" : "meta");
  }
  const pt = s(json?.access_token).trim();
  if (!pt) {
    throw new MetaError("Meta returned no Page access token (is the system user assigned to the Page with a role?).", "meta");
  }
  return pt;
}

// Secret-gated diagnostics for the puller (?debug=1). Surfaces the REAL Meta
// error for the exact two edges the puller uses (/<page>/leadgen_forms and a
// sample /<form>/leads), plus the stored token's identity and granted scopes, so
// a scope/asset gap can be told apart from genuine expiry. Never echoes the token
// value (only its length) and never returns lead PII (sample asks id/created_time
// only). Reachable only with a valid x-pull-token (checked by the caller).
async function metaPullDiagnostics(res, supabase) {
  const token = await readMetaToken(supabase);
  const out = {
    page_id: META_PAGE_ID,
    ad_account_id: META_AD_ACCOUNT_ID,
    api_version: META_API_VERSION,
    token_present: !!token,
    token_len: token.length, // length only — never the value
  };
  if (!token) return res.status(200).json(out);

  // Token introspection. /debug_token self-introspection may be limited for a
  // system-user token, so /me/permissions is the authoritative scope list.
  const dbg = await metaRawGet("debug_token", { input_token: token }, token);
  out.debug_token = dbg.json?.data || dbg.json;
  out.me = (await metaRawGet("me", { fields: "id,name" }, token)).json;
  out.permissions = (await metaRawGet("me/permissions", {}, token)).json;

  // Exchange for the PAGE token (the Page edges require it, #190 otherwise).
  let pageToken = "";
  const pageTokenResp = await metaRawGet(META_PAGE_ID, { fields: "access_token" }, token);
  if (pageTokenResp.json?.error) {
    out.page_token_error = pageTokenResp.json.error;
  } else {
    pageToken = s(pageTokenResp.json?.access_token).trim();
  }
  out.page_token_present = !!pageToken;

  // The two calls the puller actually makes — raw error, unmasked — with the PAGE
  // token (falls back to the user token if the exchange failed, to show #190).
  const edgeToken = pageToken || token;
  const formsResp = await metaRawGet(`${META_PAGE_ID}/leadgen_forms`, { fields: "id,name,status", limit: "5" }, edgeToken);
  out.leadgen_forms = { http: formsResp.http, ...formsResp.json };
  const firstForm = Array.isArray(formsResp.json?.data) ? formsResp.json.data[0] : null;
  if (firstForm?.id) {
    // id/created_time only — enough to prove leads access, no PII returned.
    const leadsResp = await metaRawGet(`${firstForm.id}/leads`, { fields: "id,created_time", limit: "1" }, edgeToken);
    out.leads_sample = { form_id: firstForm.id, http: leadsResp.http, ...leadsResp.json };
  }
  return res.status(200).json(out);
}

async function handleMetaPull(req, res, supabase) {
  if (!isPullAuthorized(req, process.env.META_PULL_SECRET) && !isVercelCron(req, process.env.CRON_SECRET)) {
    return res.status(401).json({ error: "Não autorizado." });
  }

  // Secret-gated diagnostics (safe to keep: only a valid x-pull-token reaches here).
  if (s(req.query?.debug).trim() === "1") {
    return await metaPullDiagnostics(res, supabase);
  }

  const summary = { forms_checked: 0, leads_seen: 0, leads_new_written: 0, per_form: [], errors: [] };

  // 1) Meta token (from app_config, same as ads-insights). Empty → treat as a
  //    token problem (nothing to pull with).
  const token = await readMetaToken(supabase);
  if (!token) {
    summary.errors.push("Meta token expired — renew it");
    return res.status(200).json(summary);
  }

  // 2) Google Sheets (MASTER spreadsheet = the FIRST configured id).
  const sheetsCtx = getSheetsContext();
  if (!sheetsCtx) {
    summary.errors.push("Google Sheets não configurado (GOOGLE_* em falta).");
    return res.status(200).json(summary);
  }
  const { sheets } = sheetsCtx;
  const masterId = s(sheetsCtx.spreadsheetId).split(",").map((x) => x.trim()).filter(Boolean)[0];
  if (!masterId) {
    summary.errors.push("GOOGLE_SHEETS_ID vazio.");
    return res.status(200).json(summary);
  }

  // 3) Enumerate ALL tabs of the master once. We collect the ids present in EVERY
  //    tab — native Meta form tabs AND the pull tab — so the pull tab only ever
  //    gains leads that exist NOWHERE else (a true safety net, never a shadow of a
  //    native lead). We also capture the pull tab's own header (for schema growth),
  //    and create the pull tab if it's missing.
  let titles;
  try {
    const meta = await sheets.spreadsheets.get({ spreadsheetId: masterId, fields: "sheets.properties(title,index)" });
    titles = (meta.data.sheets || [])
      .slice()
      .sort((a, b) => (a.properties?.index ?? 0) - (b.properties?.index ?? 0))
      .map((sh) => s(sh.properties?.title))
      .filter(Boolean);
  } catch (err) {
    summary.errors.push(`Não consegui ler o spreadsheet: ${s(err?.message) || err}`);
    return res.status(200).json(summary);
  }
  const tabExists = titles.includes(PULL_TAB);

  let existingHeader = [];
  const existingIds = new Set();
  if (!tabExists) {
    try {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId: masterId,
        requestBody: { requests: [{ addSheet: { properties: { title: PULL_TAB } } }] },
      });
    } catch (err) {
      summary.errors.push(`Não consegui criar a tab "${PULL_TAB}": ${s(err?.message) || err}`);
      return res.status(200).json(summary);
    }
  }

  // Read every EXISTING tab's values in one batched call; union their id columns
  // into existingIds, and grab the pull tab's header. (A just-created pull tab isn't
  // in `titles`, so it contributes no ids — nothing to dedupe against yet.)
  if (titles.length) {
    try {
      const resp = await sheets.spreadsheets.values.batchGet({
        spreadsheetId: masterId,
        ranges: titles.map((t) => `${pullA1Tab(t)}!A1:AZ`),
      });
      const valueRanges = resp.data.valueRanges || [];
      titles.forEach((title, i) => {
        const values = valueRanges[i]?.values || [];
        const header = (values[0] || []).map((h) => s(h).trim());
        if (title === PULL_TAB) existingHeader = header;
        const idCol = header.indexOf("id");
        if (idCol < 0) return; // non-lead tab (no id column) — contributes no ids
        for (const row of values.slice(1)) {
          const v = s(row[idCol]).trim();
          if (v) existingIds.add(v);
        }
      });
    } catch (err) {
      summary.errors.push(`Não consegui ler as tabs do spreadsheet: ${s(err?.message) || err}`);
      return res.status(200).json(summary);
    }
  }
  const baseHeader = existingHeader.length ? existingHeader : PULL_BASE_COLS.slice();

  // 3b) Exchange the system-user token for the PAGE access token — the Page edges
  //     below require it (see fetchPageToken). The ad-account side never did, which
  //     is why ads-insights worked while the puller returned #190 (masked as "token
  //     expired"). All /<page>/… and /<form>/… calls use pageToken from here on.
  let pageToken;
  try {
    pageToken = await fetchPageToken(META_PAGE_ID, token);
  } catch (err) {
    if (err?.code === "token") summary.errors.push("Meta token expired — renew it");
    else summary.errors.push(`Não consegui obter o Page access token: ${s(err?.message) || err}`);
    return res.status(200).json(summary);
  }

  // 4) List ALL lead forms on the page (with the PAGE token).
  let forms;
  try {
    forms = await metaNodeFetchAll(META_PAGE_ID, "leadgen_forms", { fields: "id,name,status" }, pageToken);
  } catch (err) {
    if (err?.code === "token") summary.errors.push("Meta token expired — renew it");
    else summary.errors.push(`Não consegui listar os formulários: ${s(err?.message) || err}`);
    return res.status(200).json(summary);
  }
  summary.forms_checked = forms.length;

  // 5) Pull every form's leads within the lookback window (incremental, PAGE token).
  const cutoffMs = Date.now() - META_PULL_LOOKBACK_HOURS * 3600 * 1000;
  const cutoffSec = Math.floor(cutoffMs / 1000);
  const built = await buildPullRows({
    forms,
    fetchFormLeads: (formId) =>
      metaNodeFetchAll(
        formId,
        "leads",
        {
          fields: PULL_LEAD_FIELDS,
          filtering: JSON.stringify([{ field: "time_created", operator: "GREATER_THAN", value: cutoffSec }]),
        },
        pageToken
      ),
    existingIds,
    baseHeader,
    cutoffMs,
  });

  summary.leads_seen = built.leadsSeen;
  summary.per_form = built.perForm;
  summary.errors.push(...built.errors);

  // 6) Write header (create / grow) then append the new rows.
  const headerGrew = built.header.length !== baseHeader.length || built.header.some((h, i) => h !== baseHeader[i]);
  try {
    if (!tabExists) {
      await sheets.spreadsheets.values.update({
        spreadsheetId: masterId,
        range: `${pullA1Tab(PULL_TAB)}!A1`,
        valueInputOption: "RAW",
        requestBody: { values: [built.header, ...built.rows] },
      });
    } else {
      if (headerGrew) {
        await sheets.spreadsheets.values.update({
          spreadsheetId: masterId,
          range: `${pullA1Tab(PULL_TAB)}!A1`,
          valueInputOption: "RAW",
          requestBody: { values: [built.header] },
        });
      }
      if (built.rows.length) {
        await sheets.spreadsheets.values.append({
          spreadsheetId: masterId,
          range: `${pullA1Tab(PULL_TAB)}!A1`,
          valueInputOption: "RAW",
          insertDataOption: "INSERT_ROWS",
          requestBody: { values: built.rows },
        });
      }
    }
    summary.leads_new_written = built.rows.length;
  } catch (err) {
    summary.errors.push(`Não consegui escrever na tab "${PULL_TAB}": ${s(err?.message) || err}`);
    return res.status(200).json(summary);
  }

  console.log(`meta-pull: ${summary.forms_checked} forms, ${summary.leads_seen} seen, ${summary.leads_new_written} new${summary.errors.length ? `, ${summary.errors.length} error(s)` : ""}`);
  return res.status(200).json(summary);
}

// ═══════════════════════════ EMAILS (Phase 1) ═══════════════════════════
// Audience segments (computed from leads), manual broadcast campaigns via Resend,
// and one-click unsubscribe/suppression. Three Supabase tables (SQL in the setup
// report): brandon_email_campaigns, brandon_email_events, brandon_email_suppression.
// Everything degrades gracefully until those tables exist (clear error, no crash).
const LEADS_TABLE = process.env.SUPABASE_LEADS_TABLE || "subscribers";
const CAMPAIGNS_TABLE = "brandon_email_campaigns";
const SUPPRESSION_TABLE = "brandon_email_suppression";
const SEGMENTS_TABLE = "brandon_email_segments";
const CAMPAIGN_COLS = "id, subject, segment_key, segment_name, intro, properties, status, recipient_count, sent_count, created_at, sent_at";
const SEGMENT_COLS = "id, name, conditions, created_at";
// Drip: lead-segment campaigns queue into brandon_email_queue and drain through the tick
// within a global daily budget; brandon_email_sends is the aggregate daily send ledger.
const QUEUE_TABLE = "brandon_email_queue";
const SEND_LOG_TABLE = "brandon_email_sends";
// Analytics: Resend webhook events (open/click/delivery), deduped by Svix id; and the
// newsletter message→campaign map (no subscriber identity — see api/_emails.sql).
const EVENTS_TABLE = "brandon_email_events";
const NEWSLETTER_SENDS_TABLE = "brandon_newsletter_sends";

// Global daily send budget (all real sends, Europe/Lisbon). Env override, else the default.
function dailyEmailBudget() {
  const v = Math.floor(Number(process.env.DAILY_EMAIL_BUDGET));
  return Number.isFinite(v) && v >= 0 ? v : DEFAULT_DAILY_BUDGET;
}
// How many real emails the dashboard has already sent today (Europe/Lisbon), summed from
// the aggregate ledger. Missing table / any error → 0 (never blocks a send on a read).
async function sentToday(supabase, now) {
  try {
    const day = lisbonDayKey(now);
    if (!day) return 0;
    const { data, error } = await supabase.from(SEND_LOG_TABLE).select("n").eq("day", day);
    if (error) { if (isMissingTable(error)) return 0; throw new Error(error.message); }
    return (data || []).reduce((a, r) => a + (Number(r.n) || 0), 0);
  } catch (e) {
    console.error("[emails] sentToday:", e?.message);
    return 0;
  }
}
// Pull the Resend message id from a single-send response ({ id } or { data: { id } }).
function resendMessageId(json) {
  const id = json?.id ?? json?.data?.id;
  return id ? String(id) : null;
}
// Pull the ordered message ids from a batch-send response ({ data: [{ id }, …] }).
function resendBatchIds(json) {
  const arr = Array.isArray(json?.data) ? json.data : [];
  return arr.map((d) => (d?.id ? String(d.id) : null));
}
// A missing table OR a missing column (the analytics columns before the setup SQL is
// run). PostgREST reports an unknown column as PGRST204; Postgres as 42703 / "does not
// exist". Used so the message-id join degrades silently until the SQL has been applied.
function isMissingSchema(error) {
  return isMissingTable(error) || error?.code === "PGRST204" || error?.code === "42703";
}
// A missing COLUMN specifically (not a missing table): Postgres 42703 ("column … does not
// exist") or PostgREST's PGRST204 schema-cache miss. Distinct from isMissingTable so a
// pending ADD COLUMN can be retried-without rather than mistaken for a missing table.
function isMissingColumn(error) {
  return !!error && (error.code === "42703" || error.code === "PGRST204" || /column .* does not exist/i.test(error.message || ""));
}
// Best-effort: stamp the Resend message id on an already-sent row so a later webhook event
// can join to it. Never on the critical path — a missing column (pre-SQL) is swallowed, so
// the send/drip/automation flow is never broken by it.
async function recordMessageId(supabase, table, id, messageId) {
  if (!messageId) return;
  try {
    const r = await supabase.from(table).update({ resend_message_id: messageId }).eq("id", id);
    if (r.error && !isMissingSchema(r.error)) console.error(`[emails] record message id (${table}):`, r.error.message);
  } catch (e) {
    console.error(`[emails] record message id (${table}):`, e?.message);
  }
}

// Append an aggregate row to today's ledger (no recipient identity). Best-effort.
async function logSends(supabase, source, count, now) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n <= 0) return;
  try {
    const r = await supabase.from(SEND_LOG_TABLE).insert({ day: lisbonDayKey(now), source: s(source).slice(0, 24) || "other", n });
    if (r.error && !isMissingTable(r.error)) console.error("[emails] logSends:", r.error.message);
  } catch (e) {
    console.error("[emails] logSends:", e?.message);
  }
}

// A Postgres "relation does not exist" (42P01) means the setup SQL hasn't been run.
function isMissingTable(error) {
  return !!error && (error.code === "42P01" || /does not exist/i.test(error.message || ""));
}

// Request origin (scheme + host) for building absolute unsubscribe links.
function reqOrigin(req) {
  const proto = s(req.headers["x-forwarded-proto"]).split(",")[0].trim() || "https";
  const host = s(req.headers["x-forwarded-host"] || req.headers.host).split(",")[0].trim();
  return host ? `${proto}://${host}` : "";
}

// Europe/Lisbon "DD/MM/YYYY HH:mm" — matches the notes-history marker the Activity
// timeline parses (src/notesFormat.js), so an appended note lands on the timeline.
function lisbonStamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Lisbon", day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(date);
  const g = (t) => parts.find((p) => p.type === t)?.value || "";
  let hh = g("hour"); if (hh === "24") hh = "00";
  return `${g("day")}/${g("month")}/${g("year")} ${hh}:${g("minute")}`;
}

// Best-effort: append a dated "Newsletter sent: …" entry to a Supabase lead's
// manual_notes (the editable notes column the Activity timeline renders). Meta-sheet
// leads ("l:" ids) have no such column, so they're skipped. Never throws.
async function appendLeadNote(supabase, lead, text) {
  try {
    if (!lead || String(lead.id).startsWith("l:")) return;
    const entry = `[${lisbonStamp()}] ${text}`;
    const { data } = await supabase.from(LEADS_TABLE).select("manual_notes").eq("id", lead.id).maybeSingle();
    const base = s(data?.manual_notes).replace(/\s+$/, "");
    const next = base ? `${base}\n${entry}` : entry;
    await supabase.from(LEADS_TABLE).update({ manual_notes: next }).eq("id", lead.id);
  } catch (e) {
    console.error("[emails] appendLeadNote:", e?.message);
  }
}

// ── suppression (unsubscribed leads) ──
// GET → array of suppressed lead ids. Missing table degrades to [] so segment
// counts still compute (just with nobody suppressed yet).
async function handleEmailSuppression(req, res, supabase) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const { data, error } = await supabase.from(SUPPRESSION_TABLE).select("lead_id, email, created_at");
  if (error) {
    if (isMissingTable(error)) return res.status(200).json([]);
    throw new Error(error.message);
  }
  return res.status(200).json(data || []);
}

// ── custom (user-defined) segments ──
// Keep only well-formed conditions: a non-empty string field + op, and a value
// (the pure matcher already treats an unknown field as "no match", so this is a
// light structural guard, not a whitelist). Caps the list to avoid absurd payloads.
function sanitizeConditions(input) {
  if (!Array.isArray(input)) return [];
  return input
    .filter((c) => c && typeof c.field === "string" && c.field && typeof c.op === "string" && c.op && c.value !== undefined && c.value !== null)
    .map((c) => ({ field: c.field, op: c.op, value: c.value }))
    .slice(0, 20);
}

// Load every stored custom segment as a segment object (for the send path to resolve
// a custom:<id> key). Missing table → [] so sends to built-in segments still work.
async function loadCustomSegments(supabase) {
  const { data, error } = await supabase.from(SEGMENTS_TABLE).select(SEGMENT_COLS);
  if (error) {
    if (isMissingTable(error)) return [];
    throw new Error(error.message);
  }
  return (data || []).map((row) => makeCustomSegment(row));
}

// GET → array of { id, name, conditions, created_at }. POST { id?, name, conditions }
// upserts (insert when no id, update when id) and returns the row. DELETE ?id= removes
// one. Missing table degrades: GET → [], write → 503 setupNeeded (same as send).
async function handleEmailSegments(req, res, supabase) {
  if (req.method === "GET") {
    const { data, error } = await supabase.from(SEGMENTS_TABLE).select(SEGMENT_COLS).order("created_at", { ascending: true });
    if (error) {
      if (isMissingTable(error)) return res.status(200).json([]);
      throw new Error(error.message);
    }
    return res.status(200).json(data || []);
  }

  if (req.method === "POST") {
    const b = req.body ?? {};
    const name = s(b.name).trim();
    if (!name) return res.status(400).json({ error: "Segment name is required." });
    const conditions = sanitizeConditions(b.conditions);
    const id = s(b.id).trim();

    const row = id
      ? await supabase.from(SEGMENTS_TABLE).update({ name, conditions }).eq("id", id).select(SEGMENT_COLS).maybeSingle()
      : await supabase.from(SEGMENTS_TABLE).insert({ name, conditions }).select(SEGMENT_COLS).maybeSingle();
    if (row.error) {
      if (isMissingTable(row.error)) return res.status(503).json({ error: "Email tables aren't set up yet. Run the setup SQL (see the Emails setup guide), then try again.", setupNeeded: true });
      throw new Error(row.error.message);
    }
    return res.status(200).json(row.data || { id, name, conditions });
  }

  if (req.method === "DELETE") {
    const id = s(req.query?.id || (req.body ?? {}).id).trim();
    if (!id) return res.status(400).json({ error: "Missing segment id." });
    const { error } = await supabase.from(SEGMENTS_TABLE).delete().eq("id", id);
    if (error && !isMissingTable(error)) throw new Error(error.message);
    return res.status(200).json({ ok: true });
  }

  res.setHeader("Allow", "GET, POST, DELETE");
  return res.status(405).json({ error: "Method not allowed" });
}

// ── campaigns (history) ──
// GET → { campaigns, setupNeeded }. setupNeeded true when the tables aren't created
// yet, so the UI can show a one-time setup banner while still rendering segments.
async function handleEmailCampaigns(req, res, supabase) {
  if (req.method === "GET") {
    const { data, error } = await supabase.from(CAMPAIGNS_TABLE).select(CAMPAIGN_COLS).order("created_at", { ascending: false }).limit(100);
    if (error) {
      if (isMissingTable(error)) return res.status(200).json({ campaigns: [], setupNeeded: true, budget: { dailyBudget: dailyEmailBudget(), sentToday: 0 } });
      throw new Error(error.message);
    }
    // Daily-budget snapshot for the Overview "Today's sends: X of 80" line + the composer.
    const budget = { dailyBudget: dailyEmailBudget(), sentToday: await sentToday(supabase, Date.now()) };
    return res.status(200).json({ campaigns: data || [], setupNeeded: false, budget });
  }
  res.setHeader("Allow", "GET");
  return res.status(405).json({ error: "Method not allowed" });
}

// ── newsletter audience (BSV website list — external, READ-ONLY, never cached) ──
// The list URL isn't a secret (overridable for testing); the secret is env-only and
// never logged or sent to the frontend. The shared secret lives in LISTA_SHARED_SECRET
// on the brandon-dashboard Vercel project.
const LISTA_URL = process.env.LISTA_URL || "https://bsv-backend.vercel.app/api/lista";
const EMPTY_LANG_COUNTS = { en: 0, pt: 0, fr: 0, de: 0 };

// GET → { total, byLanguage:{en,pt,fr,de} } ONLY. Fetches the list fresh every time
// (rule: never persist/cache). Emails and cancelar tokens NEVER reach the client. Any
// upstream failure degrades to a soft { unavailable:true, reason } (HTTP 200) so the UI
// shows the error and blocks Send for this audience — it never falls back to stale data.
async function handleNewsletterSubscribers(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const secret = process.env.LISTA_SHARED_SECRET;
  if (!secret) {
    return res.status(200).json({ total: 0, byLanguage: { ...EMPTY_LANG_COUNTS }, unavailable: true, reason: "not-configured" });
  }
  const result = await fetchNewsletterList(fetch, { url: LISTA_URL, secret });
  if (!result.ok) {
    return res.status(200).json({ total: 0, byLanguage: { ...EMPTY_LANG_COUNTS }, unavailable: true, reason: result.reason });
  }
  const { total, byLanguage } = groupByLanguage(result.subscribers);
  return res.status(200).json({ total, byLanguage });
}

// ── send (test, to a segment, or to the website newsletter audience) ──
// POST { test?:bool, testEmail?, subject, intro, properties[],
//        audience?:"newsletter", lang?:"en"|"pt"|"fr"|"de",   ← newsletter audience
//        segmentKey }.                                         ← lead-segment audience
// Segment recipients are resolved SERVER-SIDE (leads + suppression + recompute) so the
// client can never widen the audience. Newsletter recipients are fetched fresh from the
// external BSV list at send time (never cached), with each recipient's own `cancelar`
// unsubscribe link, and are NOT run through the suppression table. Sends via Resend batch
// (≤100/call) with a per-recipient unsubscribe link + List-Unsubscribe header.
async function handleEmailSend(req, res, supabase) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const b = req.body ?? {};
  const isTest = !!b.test;
  const subject = s(b.subject).trim();
  const intro = s(b.intro);
  const properties = Array.isArray(b.properties) ? b.properties : [];
  const segmentKey = s(b.segmentKey).trim();
  // Audience source: "" (lead segment, the default) or "newsletter" (BSV website list).
  const isNewsletter = s(b.audience).trim().toLowerCase() === "newsletter";
  const lang = normalizeLang(b.lang); // null = all languages
  if (!subject) return res.status(400).json({ error: "Subject is required." });

  // Custom segments live in the DB — load the referenced ones so a custom:<id> key
  // resolves exactly like a built-in does, for validation, recipient resolution AND
  // the recorded campaign name. (Only when needed; built-in + newsletter sends skip it.)
  let customSegs = [];
  if (!isTest && !isNewsletter && segmentKey.startsWith("custom:")) customSegs = await loadCustomSegments(supabase);
  if (!isTest && !isNewsletter && !findSegment(segmentKey, customSegs)) return res.status(400).json({ error: "Pick a valid segment." });

  // Confirm the tables exist up front (any one query is enough) so a send never
  // half-completes against a missing schema.
  const probe = await supabase.from(CAMPAIGNS_TABLE).select("id").limit(1);
  if (probe.error && isMissingTable(probe.error)) {
    return res.status(503).json({ error: "Email tables aren't set up yet. Run the setup SQL (see the Emails setup guide), then try again.", setupNeeded: true });
  }

  const origin = reqOrigin(req) || dashboardOrigin();
  const from = process.env.NEWSLETTER_FROM || process.env.NOTIFY_FROM_EMAIL || "Brandon van Riet <onboarding@resend.dev>";
  const apiKey = process.env.RESEND_API_KEY;

  // Resolve recipients. Each carries its OWN unsubscribeUrl so rule 1 is applied per
  // recipient at build time: segment leads → the dashboard's tokenised unsubscribe;
  // newsletter subscribers → the upstream `cancelar` link verbatim; any test → a safe
  // link that can't cancel a real subscriber.
  let recipients; // [{ id, email, unsubscribeUrl }]
  if (isTest) {
    const testEmail = s(b.testEmail).trim() || s(process.env.NOTIFY_TEST_EMAIL).trim();
    if (!testEmail) return res.status(400).json({ error: "No test address. Set NOTIFY_TEST_EMAIL or enter an email." });
    const unsubscribeUrl = isNewsletter ? TEST_UNSUBSCRIBE_URL : `${origin}/api/brandon-store?resource=unsubscribe&id=test&t=preview`;
    recipients = [{ id: "test", email: testEmail, unsubscribeUrl }];
  } else if (isNewsletter) {
    // Fetch the list FRESH, right now — never cached. On any failure, abort the whole
    // send; never fall back to stale data. Recipients are NOT run through suppression.
    const result = await fetchNewsletterList(fetch, { url: LISTA_URL, secret: process.env.LISTA_SHARED_SECRET });
    if (!result.ok) return res.status(503).json({ error: "Subscriber list unavailable — nothing was sent" });
    recipients = newsletterRecipients(result.subscribers, { lang }).map((r) => ({ id: "newsletter", email: r.email, unsubscribeUrl: r.unsubscribeUrl, lingua: r.lingua }));
    if (recipients.length === 0) return res.status(400).json({ error: "No newsletter subscribers for this selection." });
    // Newsletter sends go out immediately (never queued — no subscriber persistence), so
    // they must fit in what's left of today's budget. Refuse upfront otherwise.
    const remaining = remainingBudget(dailyEmailBudget(), await sentToday(supabase, Date.now()));
    const ref = newsletterRefusal({ recipientCount: recipients.length, remaining });
    if (!ref.ok) return res.status(400).json({ error: ref.message, budgetBlocked: true });
  } else {
    // Lead-segment campaign → DRIP. Snapshot the recipient set into the queue and return
    // immediately; the automations-tick drains it oldest-first within the daily budget.
    // Nothing is sent now (so this never trips the Resend daily cap or spam reputation).
    const [leads, suppRes] = await Promise.all([
      fetchCompositeLeads(),
      supabase.from(SUPPRESSION_TABLE).select("lead_id"),
    ]);
    if (suppRes.error && !isMissingTable(suppRes.error)) throw new Error(suppRes.error.message);
    const suppressed = new Set((suppRes.data || []).map((r) => String(r.lead_id)));
    const segRecipients = recipientsForSegment(leads, suppressed, segmentKey, customSegs);
    if (segRecipients.length === 0) return res.status(400).json({ error: "This segment has no emailable recipients." });

    const dailyBudget = dailyEmailBudget();
    // Create the campaign (status 'sending') then snapshot the queue rows.
    const ins = await supabase.from(CAMPAIGNS_TABLE).insert({
      subject, segment_key: segmentKey, segment_name: findSegment(segmentKey, customSegs)?.name || segmentKey,
      intro, properties, status: "sending", recipient_count: segRecipients.length, sent_count: 0,
    }).select("id").single();
    if (ins.error) {
      if (isMissingTable(ins.error)) return res.status(503).json({ error: "Email tables aren't set up yet. Run the setup SQL (see the Emails setup guide), then try again.", setupNeeded: true });
      throw new Error(ins.error.message);
    }
    const campaignId = ins.data?.id || null;
    const rows = segRecipients.map((l) => ({ campaign_id: campaignId, lead_id: String(l.id), email: l.email, status: "queued" }));
    for (let i = 0; i < rows.length; i += 500) {
      const qins = await supabase.from(QUEUE_TABLE).insert(rows.slice(i, i + 500));
      if (qins.error) {
        if (isMissingTable(qins.error)) return res.status(503).json({ error: "The email queue table isn't set up yet. Run the setup SQL (api/_emails.sql), then try again.", setupNeeded: true });
        throw new Error(qins.error.message);
      }
    }
    return res.status(200).json({
      ok: true, queued: segRecipients.length, perDay: dailyBudget, campaignId,
      message: `Queued ${segRecipients.length} — sending ~${dailyBudget}/day`,
    });
  }

  // Build + send in chunks of 100 via the Resend batch endpoint.
  const sent = [];
  const failed = [];
  const newsletterMsgIds = []; // Resend message ids for newsletter sends only (no email) → campaign map
  for (let i = 0; i < recipients.length; i += 100) {
    const chunk = recipients.slice(i, i + 100);
    const batch = chunk.map((r) => {
      const url = r.unsubscribeUrl; // resolved per recipient above (segment token | cancelar | test-safe)
      // Newsletter sends get a localized footer by the recipient's language (test → en via
      // the helper's fallback); lead-segment sends keep the template's default wording.
      const footer = isNewsletter ? newsletterFooter(r.lingua) : {};
      const { html, text } = renderCampaignEmail({ subject, intro, properties, unsubscribeUrl: url, ...footer });
      return {
        from, to: [r.email], subject,
        html: isTest ? `<div style="background:#FEF3C7;padding:10px 14px;font-family:sans-serif;font-size:13px;color:#92400E">TEST SEND — this is a preview to ${esc(r.email)}</div>${html}` : html,
        text: isTest ? `[TEST SEND]\n\n${text}` : text,
        headers: { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      };
    });

    if (!apiKey) {
      // No key locally → simulate (log) so the flow is testable without sending.
      console.log(`[emails] SIMULATED send (no RESEND_API_KEY): ${chunk.length} recipient(s), subject "${subject}"`);
      chunk.forEach((r) => sent.push(r));
      continue;
    }
    try {
      const resp = await fetch("https://api.resend.com/emails/batch", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(batch),
      });
      if (!resp.ok) {
        const body = await resp.text().catch(() => "");
        console.error(`[emails] Resend batch HTTP ${resp.status}: ${body}`);
        chunk.forEach((r) => failed.push(r));
      } else {
        // Batch returns { data: [{ id }, …] } in request order. For newsletter sends keep
        // ONLY the message ids (no email) so events can roll up to the campaign.
        const ids = resendBatchIds(await resp.json().catch(() => null));
        chunk.forEach((r, idx) => { sent.push(r); if (isNewsletter && ids[idx]) newsletterMsgIds.push(ids[idx]); });
      }
    } catch (e) {
      console.error("[emails] Resend batch error:", e?.message);
      chunk.forEach((r) => failed.push(r));
    }
  }

  const simulated = !apiKey;
  // Both remaining paths (test, newsletter) send immediately and count toward today's
  // budget — record the aggregate (no recipient identity) in the daily ledger.
  if (sent.length) await logSends(supabase, isTest ? "test" : "newsletter", sent.length, Date.now());

  if (isTest) {
    return res.status(200).json({ ok: true, test: true, simulated, sent: sent.length, failed: failed.length });
  }

  // Newsletter only reaches here (lead-segment campaigns are queued above and returned).
  // Record ONLY the summary — never the per-subscriber events (that would persist
  // subscriber emails, which the no-persistence rule forbids) and never a lead note
  // (these recipients aren't leads).
  let campaignId = null;
  try {
    const { data: camp, error: campErr } = await supabase.from(CAMPAIGNS_TABLE).insert({
      subject, segment_key: `newsletter:${lang || "all"}`, segment_name: audienceLabel(lang), intro, properties,
      status: "sent", recipient_count: recipients.length, sent_count: sent.length,
      sent_at: new Date().toISOString(),
    }).select("id").single();
    if (campErr) throw new Error(campErr.message);
    campaignId = camp?.id || null;
  } catch (e) {
    console.error("[emails] record campaign:", e?.message);
  }

  // Map the newsletter message ids → this campaign (message id ONLY, never the email) so
  // open/click webhooks roll up to campaign-level counts. Best-effort; a missing table
  // (analytics SQL not yet run) is skipped silently — the no-persistence rule is kept.
  if (campaignId && newsletterMsgIds.length) {
    const mapRows = newsletterMsgIds.map((mid) => ({ resend_message_id: mid, campaign_id: campaignId }));
    try {
      for (let i = 0; i < mapRows.length; i += 500) {
        const mr = await supabase.from(NEWSLETTER_SENDS_TABLE).insert(mapRows.slice(i, i + 500));
        if (mr.error) { if (!isMissingTable(mr.error)) console.error("[emails] newsletter map:", mr.error.message); break; }
      }
    } catch (e) { console.error("[emails] newsletter map:", e?.message); }
  }

  return res.status(200).json({ ok: true, simulated, sent: sent.length, failed: failed.length, recipientCount: recipients.length, campaignId });
}

// ═══════════════════════════ EMAIL ANALYTICS ═══════════════════════════
// Open/click tracking via Resend webhooks + the Overview's analytics. The webhook
// (?resource=email-events) is PUBLIC but Svix-verified (api/_adapters/resendWebhook.js);
// it writes ONLY to the event ledger (brandon_email_events) and the newsletter map, never
// to leads. ?resource=email-analytics is session-gated and read-only. Tables/columns in
// api/_emails.sql; everything degrades to "not tracked yet" until that SQL is run.

// The exact bytes Resend sent, for Svix verification. Vercel parses JSON into req.body and
// doesn't retain the raw stream, so fall back to re-serializing the parsed body (Resend
// sends compact JSON that round-trips). Prefer a platform-provided raw body if present.
function rawBodyOf(req) {
  if (typeof req.rawBody === "string") return req.rawBody;
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody.toString("utf8");
  if (typeof req.body === "string") return req.body;
  try { return JSON.stringify(req.body ?? {}); } catch { return ""; }
}

// Resolve a Resend message id back to the send it belongs to. Checks the campaign queue,
// then automation sends, then the newsletter map (campaign only, no lead). Tolerant of a
// not-yet-migrated resend_message_id column (→ unknown).
async function resolveSendTarget(supabase, messageId) {
  const unknown = { source: "unknown", campaignId: null, automationId: null, leadId: null };
  if (!messageId) return unknown;
  try {
    const q = await supabase.from(QUEUE_TABLE).select("campaign_id, lead_id").eq("resend_message_id", messageId).limit(1).maybeSingle();
    if (!q.error && q.data) return { source: "campaign", campaignId: q.data.campaign_id || null, automationId: null, leadId: q.data.lead_id ? String(q.data.lead_id) : null };
  } catch { /* fall through */ }
  try {
    const a = await supabase.from(AUTOMATION_SENDS_TABLE).select("automation_id, lead_id").eq("resend_message_id", messageId).limit(1).maybeSingle();
    if (!a.error && a.data) return { source: "automation", campaignId: null, automationId: a.data.automation_id || null, leadId: a.data.lead_id ? String(a.data.lead_id) : null };
  } catch { /* fall through */ }
  try {
    const n = await supabase.from(NEWSLETTER_SENDS_TABLE).select("campaign_id").eq("resend_message_id", messageId).limit(1).maybeSingle();
    if (!n.error && n.data) return { source: "newsletter", campaignId: n.data.campaign_id || null, automationId: null, leadId: null };
  } catch { /* fall through */ }
  return unknown;
}

// PUBLIC webhook receiver — Resend email.* events. A public endpoint must NEVER 500 on
// garbage: no secret → 503 (don't touch the body); unsigned / malformed / stale / badly
// signed → always 401; any unexpected error degrades to 401 (pre-verification) or 503
// (post-verification), never 500. Verify the Svix signature BEFORE trusting anything.
// Idempotent (dedupe by svix id). Writes only to the event ledger + (via resolve) reads
// the send tables — never leads.
export async function handleEmailEvents(req, res, supabase) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "Method not allowed" }); }
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return res.status(503).json({ error: "not-configured" }); // never read an unverifiable body

  let verified = false;
  try {
    const rawBody = rawBodyOf(req);
    const verdict = verifyResendWebhook({ rawBody, headers: req.headers, secret });
    if (!verdict.ok) return res.status(401).json({ error: "Invalid signature" }); // unsigned / stale / bad
    verified = true;

    let payload;
    try { payload = (req.body && typeof req.body === "object") ? req.body : JSON.parse(rawBody || "{}"); }
    catch { return res.status(401).json({ error: "Invalid signature" }); } // malformed body under a valid sig → reject

    const evt = normalizeResendEvent(payload);
    const svixId = String(req.headers["svix-id"] || "");
    // Ack (200) anything we don't track or can't key, so Resend doesn't retry forever.
    if (!evt.kind || !svixId || !evt.messageId) return res.status(200).json({ ok: true, ignored: true });

    const target = await resolveSendTarget(supabase, evt.messageId);
    const row = {
      svix_id: svixId, event_type: evt.kind, resend_message_id: evt.messageId,
      source: target.source, campaign_id: target.campaignId, automation_id: target.automationId,
      lead_id: target.leadId,
      occurred_at: evt.occurredAt ? new Date(evt.occurredAt).toISOString() : new Date().toISOString(),
    };
    // Idempotent insert: unique(svix_id) + ignoreDuplicates → repeat deliveries are no-ops.
    const ins = await supabase.from(EVENTS_TABLE).upsert(row, { onConflict: "svix_id", ignoreDuplicates: true });
    if (ins.error) {
      if (isMissingSchema(ins.error)) { console.error("[email-events] ledger not migrated — run api/_emails.sql"); return res.status(200).json({ ok: true, stored: false }); }
      console.error("[email-events] insert:", ins.error.message);
      return res.status(503).json({ error: "store-failed" }); // transient store issue, not a 500
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    // A public receiver degrades to 401/503, never 500. Pre-verification garbage → 401;
    // an unexpected failure after a valid signature → 503.
    console.error("[email-events] unexpected:", e?.message);
    return verified ? res.status(503).json({ error: "store-failed" }) : res.status(401).json({ error: "Invalid signature" });
  }
}

// Monday (Lisbon-day-key) helpers for the weekly bars — pure string/date arithmetic over
// 'YYYY-MM-DD' keys (the keys are labels, so UTC-midnight math is exact).
function mondayKey(dayKey) {
  const d = new Date(`${dayKey}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Mon=0 … Sun=6
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}
function addDaysKey(key, days) {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Emails sent per week for the last 8 weeks, from the aggregate ledger (no identity).
async function weeklySendSeries(supabase, now) {
  const todayKey = lisbonDayKey(now) || new Date(now).toISOString().slice(0, 10);
  const thisMon = mondayKey(todayKey);
  const starts = [];
  for (let i = 7; i >= 0; i--) starts.push(addDaysKey(thisMon, -7 * i));
  const buckets = starts.map((start) => ({ weekStart: start, label: start.slice(5), sent: 0 }));
  try {
    const r = await supabase.from(SEND_LOG_TABLE).select("day, n").gte("day", starts[0]);
    if (r.error) { if (isMissingTable(r.error)) return buckets; throw new Error(r.error.message); }
    for (const row of r.data || []) {
      const k = String(row.day);
      for (let i = buckets.length - 1; i >= 0; i--) {
        if (k >= buckets[i].weekStart) { buckets[i].sent += Number(row.n) || 0; break; }
      }
    }
  } catch (e) { console.error("[email-analytics] weekly:", e?.message); }
  return buckets;
}

// Aggregate the event ledger into per-campaign / per-automation counts. Bounded window so
// the dashboard query stays cheap. Missing schema → empty (feature not set up yet).
async function aggregateEvents(supabase) {
  const empty = { byCampaign: new Map(), byAutomation: new Map(), tracking: false, since: null };
  try {
    const r = await supabase.from(EVENTS_TABLE)
      .select("event_type, campaign_id, automation_id, occurred_at")
      .in("event_type", ["delivered", "opened", "clicked", "bounced", "complained"])
      .order("occurred_at", { ascending: true }).limit(50000);
    if (r.error) { if (isMissingSchema(r.error)) return empty; throw new Error(r.error.message); }
    const rows = r.data || [];
    if (!rows.length) return empty;
    const byCampaign = new Map();
    const byAutomation = new Map();
    let since = null;
    const bump = (map, key, type) => {
      if (!key) return;
      const k = String(key);
      let e = map.get(k);
      if (!e) { e = { delivered: 0, opened: 0, clicked: 0, bounced: 0, complained: 0 }; map.set(k, e); }
      if (e[type] != null) e[type]++;
    };
    for (const row of rows) {
      if (!since && row.occurred_at) since = row.occurred_at;
      bump(byCampaign, row.campaign_id, row.event_type);
      bump(byAutomation, row.automation_id, row.event_type);
    }
    return { byCampaign, byAutomation, tracking: true, since };
  } catch (e) {
    console.error("[email-analytics] aggregate:", e?.message);
    return empty;
  }
}

// Derive open/click rates from a counts bucket. No events (e.g. a send predating the
// webhook) → rates null so the UI shows "—".
function rateFrom(e) {
  if (!e) return { delivered: 0, opened: 0, clicked: 0, bounced: 0, complained: 0, openRate: null, clickRate: null, hasEvents: false };
  const denom = e.delivered || 0;
  return {
    delivered: e.delivered, opened: e.opened, clicked: e.clicked, bounced: e.bounced, complained: e.complained,
    openRate: denom > 0 ? e.opened / denom : null,
    clickRate: denom > 0 ? e.clicked / denom : null,
    hasEvents: (e.delivered + e.opened + e.clicked + e.bounced + e.complained) > 0,
  };
}

// Overview analytics (session-gated, read-only): weekly sent bars, per-campaign and
// per-automation open/click rates, today's budget, and section counts.
async function handleEmailAnalytics(req, res, supabase) {
  if (req.method !== "GET") { res.setHeader("Allow", "GET"); return res.status(405).json({ error: "Method not allowed" }); }
  const now = Date.now();

  const probe = await supabase.from(CAMPAIGNS_TABLE).select("id").limit(1);
  if (probe.error && isMissingTable(probe.error)) {
    return res.status(200).json({ unavailable: true, setupNeeded: true, weeklySends: [], campaigns: [], automations: [], counts: { campaigns: 0, automations: 0 }, budget: { dailyBudget: dailyEmailBudget(), sentToday: 0 }, tracking: false, trackingSince: null });
  }

  const [weeklySends, campRes, autoRes, agg, sent] = await Promise.all([
    weeklySendSeries(supabase, now),
    supabase.from(CAMPAIGNS_TABLE).select("id, subject, segment_name, status, sent_count, sent_at, created_at").order("created_at", { ascending: false }).limit(50),
    supabase.from(AUTOMATIONS_TABLE).select("id, name, emoji, sent_count").order("created_at", { ascending: false }).limit(50),
    aggregateEvents(supabase),
    sentToday(supabase, now),
  ]);

  const campaigns0 = campRes.error ? [] : (campRes.data || []);
  const automations0 = autoRes.error ? [] : (autoRes.data || []);

  const campaigns = campaigns0.map((c) => ({
    id: c.id, subject: c.subject, segmentName: c.segment_name, status: c.status,
    sent: c.sent_count ?? 0, at: c.sent_at || c.created_at, ...rateFrom(agg.byCampaign.get(String(c.id))),
  }));
  const automations = automations0.map((a) => ({
    id: a.id, name: a.name, emoji: a.emoji, sent: a.sent_count ?? 0, ...rateFrom(agg.byAutomation.get(String(a.id))),
  }));

  return res.status(200).json({
    weeklySends, campaigns, automations,
    counts: { campaigns: campaigns0.length, automations: automations0.length },
    budget: { dailyBudget: dailyEmailBudget(), sentToday: sent },
    tracking: agg.tracking, trackingSince: agg.since, unavailable: false,
  });
}

// ═══════════════════════════ EMAIL AUTOMATIONS ═══════════════════════════
// A visual, Klaviyo-style flow builder + engine. CRUD + the approvals queue are
// session-gated like every other write; the engine runs from an EXTERNAL scheduler
// hitting ?resource=automations-tick with x-tick-secret (NOT a dashboard session),
// every ~15 min. All flow logic is the pure api/_adapters/automations.js (unit-tested
// with injected clock/data); this file only does the I/O (Supabase + Resend) around it.
// Tables: brandon_email_automations, brandon_automation_enrollments,
// brandon_automation_approvals, brandon_automation_sends (SQL in api/_emails.sql).
const AUTOMATIONS_TABLE = "brandon_email_automations";
const ENROLLMENTS_TABLE = "brandon_automation_enrollments";
const APPROVALS_TABLE = "brandon_automation_approvals";
const AUTOMATION_SENDS_TABLE = "brandon_automation_sends";
const AUTOMATION_COLS = "id, name, emoji, status, approve_before_send, definition, enrolled_count, sent_count, created_at, updated_at";
const APPROVAL_COLS = "id, automation_id, enrollment_id, lead_id, email, subject, intro, properties, status, created_at";
// Bound the per-tick work so repeated/overlapping ticks stay safe on Hobby timeouts.
const TICK_ENROLL_CAP = 200;   // max new enrollments created per automation per tick
const TICK_ADVANCE_CAP = 300;  // max enrollments advanced per automation per tick

// Tick auth: the request must carry x-tick-secret === AUTOMATIONS_TICK_SECRET. Fails
// closed — an unset/empty secret authorizes nobody (mirrors isPullAuthorized).
export function isTickAuthorized(req, secret) {
  const want = s(secret).trim();
  if (!want) return false;
  const got = s(req?.headers?.["x-tick-secret"]).trim();
  return got.length > 0 && got === want;
}

const AUTOMATION_WRITE_STATUSES = new Set(["draft", "active", "paused"]);

// ── automations CRUD ──
// GET → { automations, setupNeeded }. POST create / PATCH update / DELETE one. The
// `definition` is always run through sanitizeDefinition so the engine only sees
// well-formed, bounded flows.
async function handleAutomations(req, res, supabase) {
  if (req.method === "GET") {
    const { data, error } = await supabase.from(AUTOMATIONS_TABLE).select(AUTOMATION_COLS).order("created_at", { ascending: true });
    if (error) {
      if (isMissingTable(error)) return res.status(200).json({ automations: [], setupNeeded: true });
      throw new Error(error.message);
    }
    return res.status(200).json({ automations: data || [], setupNeeded: false });
  }

  if (req.method === "POST") {
    const b = req.body ?? {};
    const name = s(b.name).trim();
    if (!name) return res.status(400).json({ error: "Automation name is required." });
    const row = {
      name,
      emoji: s(b.emoji).trim().slice(0, 8) || "🔁",
      status: AUTOMATION_WRITE_STATUSES.has(s(b.status)) ? s(b.status) : "draft",
      approve_before_send: b.approve_before_send === undefined ? true : !!b.approve_before_send,
      definition: sanitizeDefinition(b.definition),
    };
    const ins = await supabase.from(AUTOMATIONS_TABLE).insert(row).select(AUTOMATION_COLS).maybeSingle();
    if (ins.error) {
      if (isMissingTable(ins.error)) return res.status(503).json({ error: "The automation tables aren't set up yet. Run the setup SQL (api/_emails.sql), then try again.", setupNeeded: true });
      throw new Error(ins.error.message);
    }
    return res.status(200).json(ins.data || row);
  }

  if (req.method === "PATCH") {
    const b = req.body ?? {};
    const id = s(req.query?.id || b.id).trim();
    if (!id) return res.status(400).json({ error: "Missing automation id." });
    const patch = { updated_at: new Date().toISOString() };
    if (b.name !== undefined) { const nm = s(b.name).trim(); if (!nm) return res.status(400).json({ error: "Name can't be empty." }); patch.name = nm; }
    if (b.emoji !== undefined) patch.emoji = s(b.emoji).trim().slice(0, 8) || "🔁";
    if (b.status !== undefined) { if (!AUTOMATION_WRITE_STATUSES.has(s(b.status))) return res.status(400).json({ error: "Invalid status." }); patch.status = s(b.status); }
    if (b.approve_before_send !== undefined) patch.approve_before_send = !!b.approve_before_send;
    if (b.definition !== undefined) patch.definition = sanitizeDefinition(b.definition);
    const upd = await supabase.from(AUTOMATIONS_TABLE).update(patch).eq("id", id).select(AUTOMATION_COLS).maybeSingle();
    if (upd.error) {
      if (isMissingTable(upd.error)) return res.status(503).json({ error: "The automation tables aren't set up yet.", setupNeeded: true });
      throw new Error(upd.error.message);
    }
    if (!upd.data) return res.status(404).json({ error: "Automation not found." });
    return res.status(200).json(upd.data);
  }

  if (req.method === "DELETE") {
    const id = s(req.query?.id || (req.body ?? {}).id).trim();
    if (!id) return res.status(400).json({ error: "Missing automation id." });
    // Enrollments + pending approvals cascade (FK on delete cascade) — deleting an
    // automation cancels its enrollments, as the spec requires.
    const { error } = await supabase.from(AUTOMATIONS_TABLE).delete().eq("id", id);
    if (error && !isMissingTable(error)) throw new Error(error.message);
    return res.status(200).json({ ok: true });
  }

  res.setHeader("Allow", "GET, POST, PATCH, DELETE");
  return res.status(405).json({ error: "Method not allowed" });
}

// ── approvals queue ──
// GET → pending approvals (newest first). POST { id, action:"approve"|"reject" }:
// approve → send the email now (rails re-checked) + advance the enrollment; reject →
// skip the email + advance. Session-gated (a human action).
async function handleAutomationApprovals(req, res, supabase) {
  if (req.method === "GET") {
    const { data, error } = await supabase.from(APPROVALS_TABLE).select(APPROVAL_COLS).eq("status", "pending").order("created_at", { ascending: true }).limit(200);
    if (error) {
      if (isMissingTable(error)) return res.status(200).json([]);
      throw new Error(error.message);
    }
    return res.status(200).json(data || []);
  }

  if (req.method === "POST") {
    const b = req.body ?? {};
    const id = s(b.id).trim();
    const action = s(b.action).trim();
    if (!id || (action !== "approve" && action !== "reject")) return res.status(400).json({ error: "Need an approval id and action (approve|reject)." });

    const appr = await supabase.from(APPROVALS_TABLE).select(APPROVAL_COLS).eq("id", id).maybeSingle();
    if (appr.error) { if (isMissingTable(appr.error)) return res.status(503).json({ error: "The automation tables aren't set up yet.", setupNeeded: true }); throw new Error(appr.error.message); }
    const row = appr.data;
    if (!row) return res.status(404).json({ error: "Approval not found." });
    if (row.status !== "pending") return res.status(200).json({ ok: true, alreadyResolved: true });

    // Load the enrollment + its automation so we can advance the flow after.
    const [enrRes, autoRes] = await Promise.all([
      supabase.from(ENROLLMENTS_TABLE).select("id, automation_id, lead_id, status, cursor, next_due_at").eq("id", row.enrollment_id).maybeSingle(),
      supabase.from(AUTOMATIONS_TABLE).select(AUTOMATION_COLS).eq("id", row.automation_id).maybeSingle(),
    ]);
    const enrollment = enrRes.data;
    const automation = autoRes.data;

    if (action === "approve") {
      // Re-check rails at approval time: resolve the lead, confirm emailable + the
      // global 7-day rule. If held, leave the approval pending so Brandon can approve
      // later; never send in violation of a rail.
      const leads = await fetchCompositeLeads().catch(() => []);
      const lead = leads.find((l) => String(l.id) === String(row.lead_id)) || null;
      const [suppRes, recent] = await Promise.all([
        supabase.from(SUPPRESSION_TABLE).select("lead_id"),
        supabase.from(AUTOMATION_SENDS_TABLE).select("sent_at").eq("lead_id", row.lead_id).gte("sent_at", new Date(Date.now() - 7 * 86400000).toISOString()).limit(1),
      ]);
      const suppressed = new Set((suppRes.data || []).map((r) => String(r.lead_id)));
      if (!lead || !isEmailable(lead, suppressed)) return res.status(200).json({ ok: false, held: true, message: "This lead can no longer be emailed (unsubscribed, no valid email, or now class A). Nothing was sent." });
      if (!suppRes.error && Array.isArray(recent.data) && recent.data.length) return res.status(200).json({ ok: false, held: true, message: "This lead got an automation email in the last 7 days — held to respect the one-per-7-days limit. Try again later." });

      const origin = reqOrigin(req) || dashboardOrigin();
      const sendRes = await sendAutomationEmail(supabase, {
        automationId: row.automation_id, enrollmentId: row.enrollment_id, lead,
        subject: row.subject, intro: row.intro, properties: Array.isArray(row.properties) ? row.properties : [],
        origin,
      });
      if (!sendRes.ok) return res.status(200).json({ ok: false, held: true, message: "Couldn't send the email just now. The approval is still pending — try again shortly." });
      // bump the automation's sent counter (best-effort)
      await bumpSentCount(supabase, row.automation_id, 1);
    }

    // Mark the approval resolved and advance the enrollment past the email node.
    await supabase.from(APPROVALS_TABLE).update({ status: action === "approve" ? "approved" : "rejected", resolved_at: new Date().toISOString() }).eq("id", id);
    if (enrollment && automation) {
      const next = resolveApproval(automation, enrollment, { now: Date.now() });
      await supabase.from(ENROLLMENTS_TABLE).update({
        status: next.status, cursor: next.cursor, next_due_at: next.next_due_at ? new Date(next.next_due_at).toISOString() : null,
        updated_at: new Date().toISOString(),
      }).eq("id", enrollment.id);
    }
    return res.status(200).json({ ok: true });
  }

  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ error: "Method not allowed" });
}

// Send ONE automation email through the same pipeline as campaigns (Resend, Brandon
// sender, HMAC unsubscribe footer + List-Unsubscribe). Records a row in
// brandon_automation_sends on success (the source of truth for the 7-day rail). No
// RESEND_API_KEY → simulate (log) + still record, so the flow is testable locally.
async function sendAutomationEmail(supabase, { automationId, enrollmentId, lead, subject, intro, properties, origin }) {
  try {
    const from = process.env.NEWSLETTER_FROM || process.env.NOTIFY_FROM_EMAIL || "Brandon van Riet <onboarding@resend.dev>";
    const apiKey = process.env.RESEND_API_KEY;
    const unsubscribeUrl = unsubUrl(origin, lead.id);
    const { html, text } = renderCampaignEmail({ subject, intro, properties, unsubscribeUrl });
    let messageId = null;
    if (apiKey) {
      const resp = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [lead.email], subject, html, text, headers: { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } }),
      });
      if (!resp.ok) { console.error(`[automations] Resend HTTP ${resp.status}: ${await resp.text().catch(() => "")}`); return { ok: false }; }
      messageId = resendMessageId(await resp.json().catch(() => null));
    } else {
      console.log(`[automations] SIMULATED send (no RESEND_API_KEY): to ${lead.email}, subject "${subject}"`);
    }
    // Record the send (source of truth for the 7-day rail). Include the Resend message id
    // for the analytics join; if that column isn't migrated yet, retry without it so the
    // rail is NEVER broken by a pending migration.
    const sendRow = { automation_id: automationId, enrollment_id: enrollmentId, lead_id: String(lead.id), email: lead.email, subject };
    if (messageId) sendRow.resend_message_id = messageId;
    try {
      let ins = await supabase.from(AUTOMATION_SENDS_TABLE).insert(sendRow);
      if (ins.error && messageId && isMissingSchema(ins.error)) {
        delete sendRow.resend_message_id;
        ins = await supabase.from(AUTOMATION_SENDS_TABLE).insert(sendRow);
      }
      if (ins.error && !isMissingTable(ins.error)) console.error("[automations] record send:", ins.error.message);
    } catch { /* best-effort */ }
    return { ok: true, simulated: !apiKey };
  } catch (e) {
    console.error("[automations] sendAutomationEmail:", e?.message);
    return { ok: false };
  }
}

async function bumpSentCount(supabase, automationId, by) {
  try {
    const { data } = await supabase.from(AUTOMATIONS_TABLE).select("sent_count").eq("id", automationId).maybeSingle();
    await supabase.from(AUTOMATIONS_TABLE).update({ sent_count: (Number(data?.sent_count) || 0) + by }).eq("id", automationId);
  } catch { /* best-effort counter */ }
}

// Apply a non-email action node. Supabase-lead-aware (Meta-sheet "l:" leads have no
// writable row here, so status/tag are skipped for them). Best-effort; never throws.
async function applyAutomationAction(supabase, lead, node) {
  const type = s(node?.actionType);
  const value = s(node?.value).trim();
  try {
    if (type === "task") {
      await supabase.from(ACTIONS_TABLE).insert({
        lead_id: String(lead.id), title: value || "Follow up (automation)", due_at: new Date().toISOString(), done: false,
      });
    } else if (type === "status") {
      if (value && !String(lead.id).startsWith("l:")) await supabase.from(LEADS_TABLE).update({ status: value }).eq("id", lead.id);
    } else if (type === "tag") {
      await appendLeadNote(supabase, lead, `[automation] Tag: ${value || "—"}`);
    }
  } catch (e) {
    console.error("[automations] applyAutomationAction:", e?.message);
  }
}

// ── campaign drip send + queue drain ──
// Send ONE queued campaign email through the same pipeline as a blast (Resend, Brandon
// sender, per-recipient HMAC unsubscribe footer + List-Unsubscribe). The queue row is
// the per-recipient record, so nothing extra is persisted here. Simulates (logs) with no
// RESEND_API_KEY so the drip is testable locally.
async function sendOneCampaignEmail({ leadId, email, subject, intro, properties, origin }) {
  try {
    const from = process.env.NEWSLETTER_FROM || process.env.NOTIFY_FROM_EMAIL || "Brandon van Riet <onboarding@resend.dev>";
    const apiKey = process.env.RESEND_API_KEY;
    const unsubscribeUrl = unsubUrl(origin, leadId);
    const { html, text } = renderCampaignEmail({ subject, intro, properties: Array.isArray(properties) ? properties : [], unsubscribeUrl });
    let messageId = null;
    if (apiKey) {
      const resp = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [email], subject, html, text, headers: { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } }),
      });
      if (!resp.ok) { console.error(`[emails] drip Resend HTTP ${resp.status}: ${await resp.text().catch(() => "")}`); return { ok: false }; }
      messageId = resendMessageId(await resp.json().catch(() => null));
    } else {
      console.log(`[emails] SIMULATED drip send (no RESEND_API_KEY): to ${email}, subject "${subject}"`);
    }
    return { ok: true, simulated: !apiKey, messageId };
  } catch (e) {
    console.error("[emails] sendOneCampaignEmail:", e?.message);
    return { ok: false };
  }
}

// Drain up to `budget` queued campaign emails, oldest-first across all campaigns.
// Re-checks suppression at drain time (suppressed-since-queueing → status 'skipped').
// Updates each touched campaign's sent_count and marks it 'complete' once its queue is
// empty. Bounded by `budget`; leftover rows are picked up on the next tick.
async function drainCampaignQueue(supabase, { budget, suppressed, origin, now }) {
  const out = { sent: 0, skipped: 0 };
  if (!(budget > 0)) return out;
  const nowIso = new Date(now).toISOString();

  const q = await supabase.from(QUEUE_TABLE).select("id, campaign_id, lead_id, email")
    .eq("status", "queued").order("created_at", { ascending: true }).limit(budget);
  if (q.error) { if (isMissingTable(q.error)) return out; throw new Error(q.error.message); }
  const rows = q.data || [];
  if (!rows.length) return out;

  // Load the referenced campaigns once (subject/intro/properties to render + current counts).
  const campIds = [...new Set(rows.map((r) => r.campaign_id).filter(Boolean))];
  const campRes = await supabase.from(CAMPAIGNS_TABLE).select("id, subject, intro, properties, sent_count").in("id", campIds);
  const campById = new Map((campRes.data || []).map((c) => [String(c.id), c]));
  const sentByCampaign = new Map();

  for (const row of rows) {
    const camp = campById.get(String(row.campaign_id));
    // Skip (don't send) if the campaign is gone, the lead was suppressed since queueing,
    // or the snapshot has no address — mark the row 'skipped' so it leaves the queue.
    if (!camp || suppressed.has(String(row.lead_id)) || !s(row.email).trim()) {
      await supabase.from(QUEUE_TABLE).update({ status: "skipped", sent_at: nowIso }).eq("id", row.id);
      out.skipped++;
      continue;
    }
    const sr = await sendOneCampaignEmail({ leadId: row.lead_id, email: row.email, subject: camp.subject, intro: camp.intro, properties: camp.properties, origin });
    if (sr.ok) {
      await supabase.from(QUEUE_TABLE).update({ status: "sent", sent_at: nowIso }).eq("id", row.id);
      // Stamp the Resend message id separately (best-effort) so a missing column pre-SQL
      // can NEVER leave the row 'queued' and cause a re-send. The row keeps campaign_id +
      // lead_id, so an open/click webhook joins back through it.
      await recordMessageId(supabase, QUEUE_TABLE, row.id, sr.messageId);
      out.sent++;
      sentByCampaign.set(String(row.campaign_id), (sentByCampaign.get(String(row.campaign_id)) || 0) + 1);
    }
    // A failed send leaves the row 'queued' → retried next tick.
  }

  // Update campaign counters and mark complete when a campaign's queue is empty.
  for (const cid of campIds) {
    const camp = campById.get(String(cid));
    const add = sentByCampaign.get(String(cid)) || 0;
    const rem = await supabase.from(QUEUE_TABLE).select("id", { count: "exact", head: true }).eq("campaign_id", cid).eq("status", "queued");
    const remaining = rem.count || 0;
    const patch = { sent_count: (Number(camp?.sent_count) || 0) + add };
    if (remaining === 0) { patch.status = "complete"; patch.sent_at = nowIso; }
    await supabase.from(CAMPAIGNS_TABLE).update(patch).eq("id", cid);
  }
  return out;
}

// ── the engine tick (external scheduler, x-tick-secret) ──
// Idempotent + bounded: enrol new trigger matches, advance due enrollments, send (or
// queue for approval) due automation emails, THEN drip-drain the campaign queue — all
// within a global daily budget (automations have priority). Repeated/overlapping calls
// are safe — leftover work is simply picked up next run.
async function handleAutomationsTick(req, res, supabase) {
  if (!isTickAuthorized(req, process.env.AUTOMATIONS_TICK_SECRET)) {
    return res.status(401).json({ error: "Not authorized." });
  }
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "Method not allowed" }); }

  const summary = { automations: 0, enrolled: 0, advanced: 0, sent: 0, queued: 0, drained: 0, skipped: 0, errors: [] };
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  // Active automations only (paused/draft never run). Missing table → soft setup note.
  const autoRes = await supabase.from(AUTOMATIONS_TABLE).select(AUTOMATION_COLS).eq("status", "active");
  if (autoRes.error) {
    if (isMissingTable(autoRes.error)) return res.status(200).json({ ok: false, reason: "setup", ...summary });
    throw new Error(autoRes.error.message);
  }
  const automations = autoRes.data || [];

  // Global daily budget — how many real sends are still allowed today (Europe/Lisbon).
  // Automations draw from it first; the campaign-drip queue gets what's left (below).
  const dailyBudget = dailyEmailBudget();
  const remainingDaily = remainingBudget(dailyBudget, await sentToday(supabase, now));
  const origin = reqOrigin(req) || dashboardOrigin();

  // Suppression is needed by both the automation loop and the queue drain — load once.
  const suppRes = await supabase.from(SUPPRESSION_TABLE).select("lead_id");
  const suppressed = new Set((suppRes.data || []).map((r) => String(r.lead_id)));

  // Automation per-run budget, itself capped by the remaining daily budget.
  let budget = Math.min(DEFAULT_SEND_CAP, remainingDaily);

  // ── automations (only when any are active; the drip drain still runs below either way) ──
  if (automations.length) {
   // The automation world: leads, custom segments, and each lead's most recent automation
   // send (last 7 days) for the global one-per-7-days rail.
   const [leads, customSegs, recentSends] = await Promise.all([
     fetchCompositeLeads(),
     loadCustomSegments(supabase).catch(() => []),
     supabase.from(AUTOMATION_SENDS_TABLE).select("lead_id, sent_at").gte("sent_at", new Date(now - 7 * 86400000).toISOString()),
   ]);
   const byId = new Map((leads || []).map((l) => [String(l.id), l]));
   const lastEmailAt = new Map(); // lead_id → ms of most recent automation send in the window
   for (const r of recentSends.data || []) {
     const t = Date.parse(r.sent_at);
     if (Number.isFinite(t)) { const k = String(r.lead_id); if (!lastEmailAt.has(k) || t > lastEmailAt.get(k)) lastEmailAt.set(k, t); }
   }

   for (const automation of automations) {
    summary.automations++;
    try {
      // Every enrollment of this automation (for the active set, ever-enrolled set, and
      // last-completed cadence map).
      const enrRes = await supabase.from(ENROLLMENTS_TABLE).select("id, lead_id, status, cursor, next_due_at, updated_at").eq("automation_id", automation.id);
      if (enrRes.error) { if (isMissingTable(enrRes.error)) return res.status(200).json({ ok: false, reason: "setup", ...summary }); throw new Error(enrRes.error.message); }
      const enrollments = enrRes.data || [];
      const activeLeadIds = new Set(enrollments.filter((e) => e.status === "active" || e.status === "waiting_approval").map((e) => String(e.lead_id)));
      const everEnrolledLeadIds = new Set(enrollments.map((e) => String(e.lead_id)));
      const lastCompletedAtByLead = new Map();
      for (const e of enrollments) {
        if (e.status !== "done") continue;
        const t = Date.parse(e.updated_at); const k = String(e.lead_id);
        if (Number.isFinite(t) && (!lastCompletedAtByLead.has(k) || t > lastCompletedAtByLead.get(k))) lastCompletedAtByLead.set(k, t);
      }

      // 1) Enrol new trigger matches (bounded).
      const toEnroll = leadsToEnroll(automation, leads, { now, suppressed, activeLeadIds, everEnrolledLeadIds, lastCompletedAtByLead, customSegments: customSegs }).slice(0, TICK_ENROLL_CAP);
      const startCursor = firstPath((automation.definition || {}).steps || []);
      if (toEnroll.length) {
        const rows = toEnroll.map((leadId) => ({ automation_id: automation.id, lead_id: leadId, status: "active", cursor: startCursor, next_due_at: nowIso }));
        const ins = await supabase.from(ENROLLMENTS_TABLE).insert(rows).select("id, lead_id, status, cursor, next_due_at");
        if (ins.error) {
          // A unique-index race (lead already enrolled) is fine — ignore; anything else is logged.
          if (!/duplicate key|unique/i.test(ins.error.message || "")) summary.errors.push(`enrol ${automation.id}: ${ins.error.message}`);
        } else {
          summary.enrolled += (ins.data || []).length;
          for (const e of ins.data || []) { enrollments.push({ ...e, updated_at: nowIso }); activeLeadIds.add(String(e.lead_id)); }
        }
      }

      // 2) Advance every active, due enrollment (bounded).
      const due = enrollments.filter((e) => e.status === "active" && e.next_due_at && Date.parse(e.next_due_at) <= now).slice(0, TICK_ADVANCE_CAP);
      let autoSent = 0;
      for (const enrollment of due) {
        const lead = byId.get(String(enrollment.lead_id)) || null;
        if (!lead) {
          // The lead is gone (deleted/merged away) — cancel the enrollment so it stops.
          await supabase.from(ENROLLMENTS_TABLE).update({ status: "cancelled", next_due_at: null, updated_at: nowIso }).eq("id", enrollment.id);
          continue;
        }
        const canEmail = isEmailable(lead, suppressed);
        const result = runEnrollment(automation, enrollment, {
          now, lead, canEmail, lastEmailAt: lastEmailAt.has(String(lead.id)) ? lastEmailAt.get(String(lead.id)) : null,
          sendBudget: budget, approveBeforeSend: !!automation.approve_before_send,
        });

        // Perform the effects (sends count against the global budget).
        for (const eff of result.effects) {
          if (eff.type === "send") {
            const sr = await sendAutomationEmail(supabase, { automationId: automation.id, enrollmentId: enrollment.id, lead, subject: eff.node.subject, intro: eff.node.intro, properties: eff.node.properties, origin });
            if (sr.ok) { budget--; autoSent++; summary.sent++; lastEmailAt.set(String(lead.id), now); }
          } else if (eff.type === "approval") {
            const ins = await supabase.from(APPROVALS_TABLE).insert({
              automation_id: automation.id, enrollment_id: enrollment.id, lead_id: String(lead.id), email: lead.email,
              subject: eff.node.subject, intro: eff.node.intro, properties: eff.node.properties || [], status: "pending",
            });
            if (!ins.error) summary.queued++;
          } else if (eff.type === "action") {
            await applyAutomationAction(supabase, lead, eff.node);
          }
        }

        await supabase.from(ENROLLMENTS_TABLE).update({
          status: result.enrollment.status, cursor: result.enrollment.cursor,
          next_due_at: result.enrollment.next_due_at ? new Date(result.enrollment.next_due_at).toISOString() : null,
          updated_at: nowIso,
        }).eq("id", enrollment.id);
        summary.advanced++;
        if (budget <= 0) break; // global send cap reached — leftover picked up next tick
      }

      // Keep the automation's counters roughly current (best-effort).
      await supabase.from(AUTOMATIONS_TABLE).update({
        enrolled_count: enrollments.filter((e) => e.status === "active" || e.status === "waiting_approval").length,
        sent_count: (Number(automation.sent_count) || 0) + autoSent,
      }).eq("id", automation.id);

      if (budget <= 0) break;
    } catch (e) {
      summary.errors.push(`${automation.id}: ${s(e?.message) || "error"}`);
    }
   }
  }

  // Log automation sends made this run into the daily ledger (the budget source of truth).
  if (summary.sent > 0) await logSends(supabase, "automation", summary.sent, now);

  // ── campaign drip — drain the queue with whatever daily budget is left (automations
  // already took priority above). Runs even when no automations are active. ──
  try {
    const campaignBudget = campaignBudgetAfterAutomations({ remaining: remainingDaily, automationSent: summary.sent, perRunCap: CAMPAIGN_DRAIN_CAP });
    if (campaignBudget > 0) {
      const drain = await drainCampaignQueue(supabase, { budget: campaignBudget, suppressed, origin, now });
      summary.drained = drain.sent;
      summary.skipped = drain.skipped;
      if (drain.sent > 0) await logSends(supabase, "campaign", drain.sent, now);
    }
  } catch (e) {
    summary.errors.push(`drip: ${s(e?.message) || "error"}`);
  }

  console.log(`automations-tick: ${summary.automations} active, ${summary.enrolled} enrolled, ${summary.advanced} advanced, ${summary.sent} automation-sent, ${summary.queued} queued, ${summary.drained} drip-sent, ${summary.skipped} skipped${summary.errors.length ? `, ${summary.errors.length} error(s)` : ""}`);
  return res.status(200).json({ ok: true, ...summary });
}

// ── properties (live Blue Sky Villas listings, external READ-ONLY Neon DB) ──
// GET → { properties:[normalized], count, cached, fetchedAt } | { properties:[],
// unavailable:true }. The DB belongs to another system: we ONLY SELECT, never write.
// Degrades gracefully — missing NEON_LISTINGS_URL or an unreachable DB returns a soft
// `unavailable` flag (the UI shows a notice) instead of crashing. Cached 15 min in a
// warm per-instance memory cache (same spirit as ads-insights; the dataset is small).
const PROPERTIES_CACHE_TTL_MS = 15 * 60 * 1000;
let propertiesCache = null; // { at:number, payload } — survives within one warm lambda
let neonSql = null;
function getListingsSql() {
  const url = process.env.NEON_LISTINGS_URL;
  if (!url) return null;
  if (!neonSql) neonSql = neon(url); // fetch-based driver; no persistent connection
  return neonSql;
}

const COVER_FETCH_CONCURRENCY = 6;
const COVER_FETCH_TIMEOUT_MS = 4000;

async function fetchText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), COVER_FETCH_TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, redirect: "follow" });
    if (!r.ok) return null;
    return await r.text();
  } catch {
    return null; // timeout / network / abort
  } finally {
    clearTimeout(timer);
  }
}

// Probe the live site to decide, for EVERY listing, whether it has a real page — and if
// so whether it's public (in the /properties index) or private (a page that exists but is
// absent from the index). The CRM `estado` is NOT trusted: the site is the source of truth.
//
// KEY FACT: private/off-market listings DO have pages at /property/<kebab(nome_comercial)>;
// they're simply left out of the /properties index. So we can't rely on the index alone to
// find private pages — we fetch each listing's derived page directly. Reusing the og:image
// fetch as the existence probe: a 200 with a non-generic og:image means the page is live
// (the site serves its generic /og.jpg on 404s, which parseOgImage treats as "no cover").
//
// For public listings the index gives the authoritative slug (adopted); private listings
// probe their derived slug. One index fetch + one page fetch per listing, at most once per
// 15-min cache rebuild, through a small concurrency pool with a short timeout. Covers now
// resolve for private pages too (they were skipped before). Never throws: a failed/absent
// index leaves listings unclassified (dropped from the payload — better nothing than a
// dead link); a failed page probe classifies that listing as not-on-site.
async function probeAndClassify(listings) {
  const indexHtml = await fetchText(`${SITE_BASE}/properties`);
  const published = extractPublishedSlugs(indexHtml || "");
  let i = 0;
  async function worker() {
    while (i < listings.length) {
      const l = listings[i++];
      const matched = matchPublishedSlug(l.slug, published); // authoritative published slug, or null
      const inIndex = !!matched;
      const slug = matched || l.slug;
      // Public pages exist by definition (in the index) but we still fetch for the cover;
      // private pages need the fetch to confirm they're live at all.
      const html = slug ? await fetchText(`${SITE_BASE}/property/${slug}`) : null;
      const cover = html ? parseOgImage(html) : null;
      classifyListing(l, { slug, inIndex, cover });
    }
  }
  const pool = Array.from({ length: Math.min(COVER_FETCH_CONCURRENCY, listings.length) }, worker);
  await Promise.all(pool);
  return listings;
}

async function handleProperties(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  // Warm cache first.
  if (propertiesCache && Date.now() - propertiesCache.at < PROPERTIES_CACHE_TTL_MS) {
    return res.status(200).json({ ...propertiesCache.payload, cached: true });
  }

  const sql = getListingsSql();
  if (!sql) {
    return res.status(200).json({ properties: [], count: 0, unavailable: true, reason: "not-configured" });
  }

  try {
    // READ-ONLY. Only the columns the adapter maps; ordered so the warm cache is stable.
    const rows = await sql`
      select id, codigo, estado, nome_comercial, titulo_en, titulo_pt, propriedade,
             zona, tipo, moeda, preco_anunciado, preco_sob_consulta, exclusivo,
             quartos, casas_banho, suites, area_construida, slug, fotos
      from public.listings
      order by preco_anunciado desc nulls last`;
    const all = normalizeListings(rows);
    // Probe the live site: classify each listing public / private / not-on-site and resolve
    // covers (public AND private pages). Runs once per cache rebuild.
    await probeAndClassify(all);
    // The dashboard shows ONLY listings that exist on the website (public + private).
    // Everything else is unfinished and must not appear at all.
    const properties = all.filter((l) => l.onSite);
    const publicCount = properties.filter((l) => l.isPublic).length;
    const payload = {
      properties,
      count: properties.length,
      publicCount,
      privateCount: properties.length - publicCount,
      fetchedAt: new Date().toISOString(),
    };
    propertiesCache = { at: Date.now(), payload };
    return res.status(200).json({ ...payload, cached: false });
  } catch (e) {
    console.error("[properties] neon query failed:", e?.message);
    // Serve a stale cache if we have one; otherwise a soft unavailable notice.
    if (propertiesCache) return res.status(200).json({ ...propertiesCache.payload, cached: true, stale: true });
    return res.status(200).json({ properties: [], count: 0, unavailable: true, reason: "unreachable" });
  }
}

// ── content calendar (Brandon's posting schedule from Silva OS, read proxy) ──
// GET → { posts:[{id,date,status,platforms,type,title,caption,thumbnailUrl}], count, cached,
// fetchedAt } | { posts:[], unavailable:true }. Proxies the Silva OS feed (env
// SILVA_OS_FEED_URL + SILVA_OS_FEED_TOKEN) with a 15-min warm cache (ads-insights
// spirit). The feed token stays SERVER-SIDE and never reaches the frontend; `portalUrl`
// from the feed is dropped (Brandon has no Silva OS access — no portal links in the UI).
// Degrades gracefully: missing env or an unreachable feed → soft `unavailable` notice.
// ?fresh=1 skips the cache: an edit clears it only in the lambda that made it, so the
// browser that just edited asks for a fresh read (src/api.js).
const CONTENT_CACHE_TTL_MS = 15 * 60 * 1000;
const CONTENT_FETCH_TIMEOUT_MS = 8000;
let contentCache = null; // { at:number, payload } — survives within one warm lambda
let contentCacheGen = 0; // bumped by every edit, so a feed read already under way isn't cached after it

export async function handleContentCalendar(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const fresh = s(req.query?.fresh) === "1";
  if (!fresh && contentCache && Date.now() - contentCache.at < CONTENT_CACHE_TTL_MS) {
    return res.status(200).json({ ...contentCache.payload, cached: true });
  }
  const base = process.env.SILVA_OS_FEED_URL;
  const token = process.env.SILVA_OS_FEED_TOKEN;
  if (!base || !token) {
    return res.status(200).json({ posts: [], count: 0, unavailable: true, reason: "not-configured" });
  }
  const url = base + (base.includes("?") ? "&" : "?") + "client=brandon";
  const gen = contentCacheGen;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CONTENT_FETCH_TIMEOUT_MS);
  try {
    const r = await fetch(url, { headers: { "x-feed-token": token }, signal: ctrl.signal });
    if (!r.ok) throw new Error(`feed HTTP ${r.status}`);
    const data = await r.json();
    const raw = Array.isArray(data) ? data : (Array.isArray(data?.posts) ? data.posts : []);
    const posts = raw.map(sanitizeContentPost).filter((p) => p.id);
    const payload = { posts, count: posts.length, fetchedAt: new Date().toISOString() };
    if (gen === contentCacheGen) contentCache = { at: Date.now(), payload };
    return res.status(200).json({ ...payload, cached: false });
  } catch (e) {
    console.error("[content-calendar] feed fetch failed:", e?.message);
    if (contentCache) return res.status(200).json({ ...contentCache.payload, cached: true, stale: true });
    return res.status(200).json({ posts: [], count: 0, unavailable: true, reason: "unreachable" });
  } finally {
    clearTimeout(timer);
  }
}

// ── content update (move a post, change its platforms, edit its caption) ──
// POST { op, postId, month?, newDate | platforms | caption } → { post } (the same
// shape as the calendar's) | { error, message }. Proxies Silva OS (env SILVA_OS_WRITE_URL +
// SILVA_OS_WRITE_TOKEN), which owns every rule, with editedBy = the
// session's name (never the body's); its refusals pass through with their status
// and words. The token stays SERVER-SIDE. Success drops the calendar cache above.
const CONTENT_WRITE_TIMEOUT_MS = 15000;

export async function handleContentUpdate(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "method_not_allowed", message: "Method not allowed" });
  }
  const built = buildContentWrite(req.body ?? {}, req.session?.name);
  if (built.error) return res.status(400).json(built);
  const base = s(process.env.SILVA_OS_WRITE_URL).trim();
  const token = s(process.env.SILVA_OS_WRITE_TOKEN).trim();
  if (!base || !token) {
    return res.status(503).json({ error: "not_configured", message: "Editing isn't set up yet." });
  }
  let out;
  try {
    const r = await fetch(contentWriteUrl(base), {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-write-token": token },
      body: JSON.stringify(built.payload),
      signal: AbortSignal.timeout(CONTENT_WRITE_TIMEOUT_MS),
    });
    out = mapContentWriteResult(r.status, await r.json().catch(() => null));
  } catch (e) {
    console.error("[content-update] write failed:", e?.message);
    out = mapContentWriteResult(0, null);
  }
  // A 502 may still have been saved (a timeout after the write), so it drops the cache too.
  if (out.status === 200 || out.status === 502) { contentCache = null; contentCacheGen++; }
  return res.status(out.status).json(out.body);
}

// ── content notes (Brandon leaves notes/requests on his content calendar) ──
// GET  → array of notes (newest first). POST { note, post_id?, post_title?, day? } →
// create + best-effort email Daniel. PATCH { id, status?, reply? } → mark done / reply.
// Backed by Supabase brandon_content_notes; degrades to [] / setupNeeded until the
// table exists. brandon-only (contentEnabled gate in the dispatcher).
const CONTENT_NOTES_TABLE = "brandon_content_notes";
const CONTENT_NOTE_COLS = "id, post_id, post_title, day, note, reply, status, created_at";
// With the video-review timestamp column. Used first; falls back to the base cols if the
// idempotent ALTER (api/_emails.sql) hasn't been applied yet, so notes never vanish.
const CONTENT_NOTE_COLS_TS = `${CONTENT_NOTE_COLS}, timestamp_seconds`;

// Best-effort per-note notification to Daniel via the existing Resend path. Never
// throws and never blocks the note from saving: no key or no recipient → log only.
async function sendContentNoteEmail(note) {
  try {
    const to = s(process.env.CONTENT_NOTES_EMAIL).trim() || s(process.env.NOTIFY_TEST_EMAIL).trim();
    if (!to) { console.log("[content-notes] no CONTENT_NOTES_EMAIL/NOTIFY_TEST_EMAIL set — skipping email"); return; }
    const { subject, text } = noteEmail(note);
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) { console.log(`[content-notes] SIMULATED email (no RESEND_API_KEY): to ${to}, subject "${subject}"`); return; }
    const from = process.env.NEWSLETTER_FROM || process.env.NOTIFY_FROM_EMAIL || "Brandon van Riet <onboarding@resend.dev>";
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, text, html: `<pre style="font:14px/1.5 sans-serif;white-space:pre-wrap;margin:0">${esc(text)}</pre>` }),
    });
    if (!resp.ok) console.error(`[content-notes] Resend HTTP ${resp.status}: ${await resp.text().catch(() => "")}`);
  } catch (e) {
    console.error("[content-notes] email error:", e?.message);
  }
}

// Exported for unit/integration tests (the serverless entry is the default export).
export async function handleContentNotes(req, res, supabase) {
  if (req.method === "GET") {
    // Prefer the timestamp column; fall back to the base cols if it isn't migrated yet
    // (a missing column must not look like a missing table and hide every note).
    let { data, error } = await supabase.from(CONTENT_NOTES_TABLE).select(CONTENT_NOTE_COLS_TS).order("created_at", { ascending: false });
    if (error && isMissingColumn(error)) { // timestamp column not migrated yet — fall back
      ({ data, error } = await supabase.from(CONTENT_NOTES_TABLE).select(CONTENT_NOTE_COLS).order("created_at", { ascending: false }));
    }
    if (error) {
      if (isMissingTable(error)) return res.status(200).json([]);
      throw new Error(error.message);
    }
    return res.status(200).json(data || []);
  }

  if (req.method === "POST") {
    const built = buildNoteInsert(req.body ?? {});
    if (built.error) return res.status(400).json({ error: built.error });
    let ins = await supabase.from(CONTENT_NOTES_TABLE).insert(built.row).select(CONTENT_NOTE_COLS_TS).maybeSingle();
    // Column not migrated yet → drop the timestamp and save the note anyway.
    if (ins.error && "timestamp_seconds" in built.row && isMissingColumn(ins.error)) {
      const { timestamp_seconds, ...base } = built.row; // eslint-disable-line no-unused-vars
      ins = await supabase.from(CONTENT_NOTES_TABLE).insert(base).select(CONTENT_NOTE_COLS).maybeSingle();
    }
    if (ins.error) {
      if (isMissingTable(ins.error)) return res.status(503).json({ error: "The content-notes table isn't set up yet. Run the setup SQL (api/_emails.sql), then try again.", setupNeeded: true });
      throw new Error(ins.error.message);
    }
    // Email is best-effort — the note is already saved; failure must not fail the request.
    await sendContentNoteEmail(ins.data || built.row);
    return res.status(200).json(ins.data || built.row);
  }

  if (req.method === "PATCH") {
    const id = s(req.query?.id || (req.body ?? {}).id).trim();
    if (!id) return res.status(400).json({ error: "Missing note id." });
    const patch = buildNoteUpdate(req.body ?? {});
    let upd = await supabase.from(CONTENT_NOTES_TABLE).update(patch).eq("id", id).select(CONTENT_NOTE_COLS_TS).maybeSingle();
    if (upd.error && isMissingColumn(upd.error)) {
      upd = await supabase.from(CONTENT_NOTES_TABLE).update(patch).eq("id", id).select(CONTENT_NOTE_COLS).maybeSingle();
    }
    if (upd.error) {
      if (isMissingTable(upd.error)) return res.status(503).json({ error: "The content-notes table isn't set up yet.", setupNeeded: true });
      throw new Error(upd.error.message);
    }
    return res.status(200).json(upd.data || { id, ...patch });
  }

  res.setHeader("Allow", "GET, POST, PATCH");
  return res.status(405).json({ error: "Method not allowed" });
}

// ── unsubscribe (public, no auth — the token is the proof) ──
// GET  ?id=<leadId>&t=<hmac> → verify, suppress, show a branded "unsubscribed" page.
// POST (same params) → RFC 8058 one-click; suppress and return 200 (no body needed).
async function handleUnsubscribe(req, res, supabase) {
  const id = s(req.query?.id).trim();
  const token = s(req.query?.t).trim();
  const ok = id && token && verifyUnsub(id, token);

  if (req.method === "POST") {
    if (ok) {
      const up = await supabase.from(SUPPRESSION_TABLE).upsert({ lead_id: id }, { onConflict: "lead_id" });
      if (up.error && !isMissingTable(up.error)) console.error("[emails] unsub upsert:", up.error.message);
    }
    return res.status(200).json({ ok });
  }

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (!ok) {
    return res.status(400).send(unsubPage("Invalid link", "This unsubscribe link is invalid or has expired. If you'd like to stop receiving emails, just reply to one and let Brandon know."));
  }
  // Pull the email (nice touch on the page) before writing suppression.
  let email = "";
  try {
    const leads = await fetchCompositeLeads();
    email = s(leads.find((l) => String(l.id) === id)?.email);
  } catch { /* non-fatal */ }

  const up = await supabase.from(SUPPRESSION_TABLE).upsert({ lead_id: id, email: email || null }, { onConflict: "lead_id" });
  if (up.error) {
    if (isMissingTable(up.error)) {
      return res.status(503).send(unsubPage("Not available yet", "We couldn't process this right now. Please reply to the email and Brandon will remove you."));
    }
    console.error("[emails] unsub upsert:", up.error.message);
    return res.status(500).send(unsubPage("Something went wrong", "Please reply to the email and Brandon will remove you from the list."));
  }
  return res.status(200).send(unsubPage("You've been unsubscribed", `${email ? esc(email) + " has" : "You have"} been removed from Brandon van Riet's property updates. You won't receive any more newsletters. Changed your mind? Just reply to a previous email.`));
}

// Minimal branded HTML page for the unsubscribe endpoint.
function unsubPage(title, body) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;background:#F0EEEA;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:48px 16px">
    <table role="presentation" width="440" cellpadding="0" cellspacing="0" style="width:440px;max-width:100%;background:#fff;border:1px solid #ECE9E3;border-radius:16px">
      <tr><td style="padding:34px 34px 30px">
        <div style="font-size:12px;font-weight:700;letter-spacing:3px;color:#C9A96E;text-transform:uppercase">Brandon van Riet</div>
        <div style="font-size:22px;font-weight:700;color:#1a1a1a;margin-top:16px">${esc(title)}</div>
        <div style="font-size:15px;line-height:1.6;color:#555;margin-top:10px">${body}</div>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;
}

const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function dashboardOrigin() {
  return (process.env.NOTIFY_DASHBOARD_URL || "https://brandon-dashboard-one.vercel.app").replace(/\/+$/, "");
}

// ───────────────────────────── dispatch ─────────────────────────────
export default async function handler(req, res) {
  const resource = s(req.query?.resource).trim();

  // Sign-in, for BOTH clients (swplaces' only use of this function): POST → a session token.
  if (resource === "session") {
    try {
      return await handleSession(req, res);
    } catch (err) {
      console.error("brandon-store [session] error:", err?.message || err);
      return res.status(500).json({ error: "Something went wrong. Try again." });
    }
  }

  // Unsubscribe is PUBLIC and returns HTML, so it bypasses the JSON gates below.
  // Still brandon-only (swplaces never sends these links); off → a plain HTML note.
  if (resource === "unsubscribe") {
    if (!serverConfig.emailsEnabled) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.status(404).send(unsubPage("Not found", "This page isn't available."));
    }
    const uctx = getContext();
    if (!uctx) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.status(503).send(unsubPage("Not available", "We couldn't process this right now. Please reply to the email and Brandon will remove you."));
    }
    try {
      return await handleUnsubscribe(req, res, uctx.supabase);
    } catch (err) {
      console.error("brandon-store [unsubscribe] error:", err?.message || err);
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.status(500).send(unsubPage("Something went wrong", "Please reply to the email and Brandon will remove you."));
    }
  }

  // Per-resource feature gate (each stays brandon-only, off elsewhere).
  if (resource === "links" && !serverConfig.dedupe) {
    return res.status(403).json({ error: "Merge não está disponível para este cliente." });
  }
  if ((resource === "templates" || resource === "greetings") && !serverConfig.templates) {
    return res.status(403).json({ error: "Templates não estão disponíveis para este cliente." });
  }
  if (resource === "actions" && !serverConfig.actions) {
    return res.status(403).json({ error: "Ações não estão disponíveis para este cliente." });
  }
  if (resource === "archive" && !serverConfig.archive) {
    return res.status(403).json({ error: "Arquivo não está disponível para este cliente." });
  }
  if (resource === "ads-insights" && !serverConfig.adsInsights) {
    return res.status(403).json({ error: "Ads não está disponível para este cliente." });
  }
  // meta-pull is a brandon-only safety net (same Meta feature family as ads).
  // Its OWN auth is the x-pull-token secret (checked inside handleMetaPull); the
  // feature flag just keeps swplaces from ever reaching it.
  if (resource === "meta-pull" && !serverConfig.adsInsights) {
    return res.status(403).json({ error: "Indisponível para este cliente." });
  }
  // Emails feature (segments / campaigns / suppression / newsletter audience /
  // automations) — brandon-only.
  if ((resource === "email-campaigns" || resource === "email-suppression" || resource === "email-send" || resource === "email-segments" || resource === "newsletter-subscribers" || resource === "automations" || resource === "automation-approvals" || resource === "automations-tick" || resource === "email-events" || resource === "email-analytics") && !serverConfig.emailsEnabled) {
    return res.status(403).json({ error: "Emails aren't available for this client." });
  }
  // Properties feature (live BSV listings from the external Neon DB) — brandon-only.
  if (resource === "properties" && !serverConfig.propertiesEnabled) {
    return res.status(403).json({ error: "Properties aren't available for this client." });
  }
  // Content calendar (Silva OS posting feed), its edits, and content notes (Brandon's
  // notes/requests on it) — all brandon-only.
  if ((resource === "content-calendar" || resource === "content-update" || resource === "content-notes") && !serverConfig.contentEnabled) {
    return res.status(403).json({ error: "The content calendar isn't available for this client." });
  }
  const KNOWN = ["links", "templates", "greetings", "actions", "archive", "ads-insights", "meta-pull", "email-campaigns", "email-suppression", "email-send", "email-segments", "newsletter-subscribers", "automations", "automation-approvals", "automations-tick", "email-events", "email-analytics", "properties", "content-calendar", "content-update", "content-notes"];
  if (!KNOWN.includes(resource)) {
    return res.status(400).json({ error: "resource inválido (usa 'links', 'templates', 'greetings', 'actions', 'archive', 'ads-insights', 'meta-pull', 'email-campaigns', 'email-suppression', 'email-send', 'email-segments', 'newsletter-subscribers', 'automations', 'automation-approvals', 'automations-tick', 'email-events', 'email-analytics', 'properties', 'content-calendar', 'content-update', 'content-notes' ou 'unsubscribe')." });
  }

  // Reads and writes need a signed-in session, new resources included. Left out: meta-pull
  // and the Apps Script's templates read (each checks its own secret in its handler), and
  // ads-insights' GET (ad figures, no lead's data), which is public on purpose.
  const ownAuth = resource === "meta-pull"
    || resource === "automations-tick" // its own x-tick-secret (checked in the handler)
    || resource === "email-events"     // PUBLIC webhook; verifies the Svix signature itself
    || (req.method === "GET" && resource === "templates" && req.query?.token !== undefined)
    || (req.method === "GET" && resource === "ads-insights");
  if (!ownAuth && !allowRequest(req, res)) return;

  // Properties reads the external Neon DB, not Supabase — route it before the Supabase
  // context check so it works independently (and degrades on its own if Neon is unset).
  if (resource === "properties") {
    try {
      return await handleProperties(req, res);
    } catch (err) {
      console.error("brandon-store [properties] error:", err?.message || err);
      return res.status(200).json({ properties: [], count: 0, unavailable: true, reason: "error" });
    }
  }

  // Content calendar proxies an external HTTP feed (Silva OS), not Supabase — route it
  // before the Supabase check so it works independently and degrades on its own.
  if (resource === "content-calendar") {
    try {
      return await handleContentCalendar(req, res);
    } catch (err) {
      console.error("brandon-store [content-calendar] error:", err?.message || err);
      return res.status(200).json({ posts: [], count: 0, unavailable: true, reason: "error" });
    }
  }

  if (resource === "content-update") {
    try {
      return await handleContentUpdate(req, res);
    } catch (err) {
      console.error("brandon-store [content-update] error:", err?.message || err);
      return res.status(500).json({ error: "error", message: "Something went wrong. Try again." });
    }
  }

  // Newsletter audience count — reads the external BSV list over HTTP (never Supabase,
  // never stored), so route it before the Supabase context check. Degrades on its own.
  if (resource === "newsletter-subscribers") {
    try {
      return await handleNewsletterSubscribers(req, res);
    } catch (err) {
      console.error("brandon-store [newsletter-subscribers] error:", err?.message || err);
      return res.status(200).json({ total: 0, byLanguage: { en: 0, pt: 0, fr: 0, de: 0 }, unavailable: true, reason: "error" });
    }
  }

  // Supabase configured? (missing env → friendly, never a crash)
  const ctx = getContext();
  if (!ctx) {
    return res.status(400).json({ error: "Armazenamento indisponível." });
  }

  try {
    if (resource === "links") return await handleLinks(req, res, ctx.supabase);
    if (resource === "greetings") return await handleGreetings(req, res, ctx.supabase);
    if (resource === "actions") return await handleActions(req, res, ctx.supabase);
    if (resource === "archive") return await handleArchive(req, res, ctx.supabase);
    if (resource === "ads-insights") return await handleAdsInsights(req, res, ctx.supabase);
    if (resource === "meta-pull") return await handleMetaPull(req, res, ctx.supabase);
    if (resource === "email-campaigns") return await handleEmailCampaigns(req, res, ctx.supabase);
    if (resource === "email-suppression") return await handleEmailSuppression(req, res, ctx.supabase);
    if (resource === "email-send") return await handleEmailSend(req, res, ctx.supabase);
    if (resource === "email-segments") return await handleEmailSegments(req, res, ctx.supabase);
    if (resource === "automations") return await handleAutomations(req, res, ctx.supabase);
    if (resource === "automation-approvals") return await handleAutomationApprovals(req, res, ctx.supabase);
    if (resource === "automations-tick") return await handleAutomationsTick(req, res, ctx.supabase);
    if (resource === "email-events") return await handleEmailEvents(req, res, ctx.supabase);
    if (resource === "email-analytics") return await handleEmailAnalytics(req, res, ctx.supabase);
    if (resource === "content-notes") return await handleContentNotes(req, res, ctx.supabase);
    return await handleTemplates(req, res, ctx.supabase);
  } catch (err) {
    if (err?.expose) return res.status(err.status).json({ error: err.message });
    console.error(`brandon-store [${resource}] error:`, err?.message || err);
    return res.status(502).json({ error: "Erro a comunicar com o armazenamento." });
  }
}
