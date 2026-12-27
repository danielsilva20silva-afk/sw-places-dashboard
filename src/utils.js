import { branding } from "./config";
import { t } from "./labels";

// Email link for a lead, honouring the client's emailProvider:
//  - "gmail"  → Gmail web compose in a new tab
//  - "system" → mailto: (default; opens the OS default mail app)
// `subject` is optional; only appended when present.
export function emailHref(email, subject) {
  const addr = String(email || "").trim();
  if (branding.emailProvider === "gmail") {
    let url = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(addr)}`;
    if (subject) url += `&su=${encodeURIComponent(subject)}`;
    return url;
  }
  return `mailto:${addr}${subject ? `?subject=${encodeURIComponent(subject)}` : ""}`;
}
export const emailOpensNewTab = branding.emailProvider === "gmail";

// Integer day index (days since epoch) of an instant, on the Europe/Lisbon
// CALENDAR. Used so "Hoje"/"Ontem" reflect real Lisbon days, not a 24h window.
function lisbonDayIndex(d) {
  const s = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const [y, m, day] = s.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, day) / 86400000);
}

// Relative, human-friendly day label in pt-PT, based on the Europe/Lisbon
// calendar day (a lead from yesterday 21:48 reads "Ontem", never "Hoje").
export function relDate(dateStr) {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "";
  const diff = lisbonDayIndex(new Date()) - lisbonDayIndex(d);
  if (diff === 0) return t("today");
  if (diff === 1) return t("yesterday");
  if (diff > 1 && diff < 7) return `${diff}d ${t("days_ago_suffix")}`;
  return d.toLocaleDateString(t("date_locale"), { timeZone: "Europe/Lisbon", day: "numeric", month: "short" });
}

// Contact validation. Empty values and leftover webhook placeholders
// (anything starting with "{{", e.g. "{{phone}}") are treated as invalid.
function isPlaceholder(value) {
  if (typeof value !== "string") return true;
  const v = value.trim();
  return v === "" || v.startsWith("{{");
}

export function isValidEmail(value) {
  if (isPlaceholder(value)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function isValidPhone(value) {
  if (isPlaceholder(value)) return false;
  // Require at least 7 digits once non-numeric chars (+, spaces, ()) are stripped
  return value.replace(/[^0-9]/g, "").length >= 7;
}

// Returns the trimmed value if it's real data, or null if empty/placeholder.
// Use for display so raw "{{...}}" placeholders never reach the UI.
export function cleanField(value) {
  return isPlaceholder(value) ? null : value.trim();
}

// Short, readable label for a lead's source in the filter dropdown. Meta form
// leads carry a source like "Brandon — BUYERS REEL — Instant Form Leads"; when a
// value matches that "X — Y — Z" shape (three em/en-dash-separated parts) we show
// just the middle segment ("BUYERS REEL"), so the campaign/reel is legible and
// new campaigns appear automatically. Anything that doesn't match the pattern
// (every current swplaces source: "ALGARVE", "DM · ANA", "Manual"…) is returned
// unchanged — so those clients' options render exactly as before. No hardcoded
// campaign list; derived purely from the value.
export function sourceCampaignLabel(source) {
  if (!source) return source;
  const parts = source.split(/\s+[—–]\s+/);
  if (parts.length === 3) {
    const mid = parts[1].trim();
    if (mid) return mid;
  }
  return source;
}

// A record counts as a real LEAD once it has any contact (phone OR email).
// Reel-flow / manually-logged DM entries (source "DM · ANA") are written to the
// Sheet early — on purpose, to preserve source_content/source_url until Ana
// enriches the same row (upsert by contact_id) — but until a phone or email is
// captured they're still just a conversation, so they're hidden from the Leads
// views and stats (they live in the Conversas tab). Any OTHER source is always a
// lead, even without contact (manual entries, ALGARVE, Meta Ads…). Once Ana
// extracts a phone/email the row appears in Leads automatically — no extra code.
export function isRealLead(lead) {
  if (isValidPhone(lead.phone) || isValidEmail(lead.email)) return true;
  // Prefix match so Messenger ("DM · ANA · Messenger") behaves like Instagram.
  return !String(lead.source || "").startsWith("DM · ANA");
}

// Relative time with minute/hour granularity (for conversation freshness)
export function relTime(dateStr) {
  const then = new Date(dateStr).getTime();
  if (isNaN(then)) return "";
  const min = Math.floor((Date.now() - then) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h}h`;
  return relDate(dateStr);
}

// Day + time label for a lead, in Europe/Lisbon.
// Uses created_at (full ISO) when present → "Hoje, 14:32" / "9 jul, 09:15".
// Falls back to date-only (relDate) for legacy rows without a created_at.
export function leadWhen(lead) {
  const iso = lead && lead.created_at;
  if (!iso) return relDate(lead && lead.date);
  const d = new Date(iso);
  if (isNaN(d.getTime())) return relDate(lead.date);
  const time = d.toLocaleTimeString(t("date_locale"), { timeZone: "Europe/Lisbon", hour: "2-digit", minute: "2-digit" });
  return `${relDate(iso)}, ${time}`;
}

// Lowercase + strip diacritics, for case/accent-insensitive search matching.
export function normalizeText(v) {
  return String(v ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
}

// Normalised sort instant (epoch ms). Uses created_at when present; otherwise
// the date-only column treated as the END of that day, so legacy date-only
// leads sort at-or-after same-day timestamped ones (no interleaving). Both
// paths yield a comparable instant. Returns 0 when neither parses.
export function leadTime(lead) {
  const ca = lead && lead.created_at;
  if (ca) {
    const t = new Date(ca).getTime();
    if (!isNaN(t)) return t;
  }
  const dt = lead && lead.date;
  if (dt) {
    const [y, m, day] = String(dt).split("-").map(Number);
    if (y && m && day) return Date.UTC(y, m - 1, day, 23, 59, 59); // end of that calendar day
    const t = new Date(dt).getTime();
    if (!isNaN(t)) return t;
  }
  return 0;
}

// Phone → wa.me digits (no '+'). Strips spaces/punctuation; a bare Portuguese
// 9-digit number (starts 9/2/3) gets the 351 country code; anything with a '+',
// '00' prefix or an existing country code is used as-is.
export function waNumber(phone) {
  const s = String(phone || "").trim();
  if (!s) return "";
  const intl = s.startsWith("+") || s.startsWith("00");
  let d = s.replace(/\D/g, "");
  if (s.startsWith("00")) d = d.replace(/^00/, "");
  if (intl) return d;
  if (d.startsWith("351")) return d;
  if (d.length === 9 && /^[923]/.test(d)) return "351" + d; // PT mobile/landline
  return d;
}

// Zone of interest, parsed from the notes ("Zona de interesse: X" / "Zona: X").
function extractZone(lead) {
  const notes = cleanField(lead && lead.notes) || "";
  const m = notes.match(/Zona(?:\s+de\s+interesse)?:\s*([^\n]+)/i);
  return m ? m[1].trim() : "";
}

// Build the Google Calendar event prefill for a lead's meeting: a titled event
// with the full lead context in the description, location = zone if known, and
// a default slot of tomorrow 10:00 (the user still picks).
export function buildMeetingPrefill(lead) {
  const name = (cleanField(lead.name) || "Lead").trim();
  const lines = [];
  if (isValidPhone(lead.phone)) lines.push(`Telefone: ${lead.phone}`);
  if (isValidEmail(lead.email)) lines.push(`Email: ${lead.email}`);
  const budget = cleanField(lead.budget); if (budget) lines.push(`Orçamento: ${budget}`);
  const intention = cleanField(lead.intention); if (intention) lines.push(`Intenção: ${intention}`);
  const source = cleanField(lead.source); if (source) lines.push(`Origem: ${source}`);
  const notes = cleanField(lead.notes); if (notes) lines.push(`Notas: ${notes}`);
  const handle = (cleanField(lead.username) || "").replace(/^@+/, "").trim();
  if (handle) lines.push(`Instagram: https://instagram.com/${handle}`);
  const start = new Date();
  start.setDate(start.getDate() + 1);
  start.setHours(10, 0, 0, 0);
  return { title: `Visita — ${name}`, description: lines.join("\n"), location: extractZone(lead), start };
}

// Chart data — leads per day, last 14 days, computed from live leads
const LISBON_TZ = "Europe/Lisbon";

// Calendar date (YYYY-MM-DD) of an instant, in Lisbon local time. en-CA formats
// as YYYY-MM-DD.
function lisbonDateStr(ms) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: LISBON_TZ, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(ms));
}

// The Lisbon-local day a lead belongs to. Prefer the full created_at timestamp,
// so a lead created just after midnight in Lisbon lands on the correct local day
// even if its source timezone still reads the previous date (e.g. Meta stamps at
// -05:00). Fall back to the plain date string when there's no timestamp (it's
// already a calendar date — don't reinterpret it and risk a midnight shift).
function leadLisbonDay(l) {
  const ca = l && l.created_at;
  if (ca) {
    const t = new Date(ca).getTime();
    if (!isNaN(t)) return lisbonDateStr(t);
  }
  const dt = l && l.date ? String(l.date) : "";
  if (/^\d{4}-\d{2}-\d{2}/.test(dt)) return dt.slice(0, 10);
  if (dt) {
    const t = new Date(dt).getTime();
    if (!isNaN(t)) return lisbonDateStr(t);
  }
  return null;
}

// Daily lead counts for the "Leads over time" chart, over the last 14 Lisbon
// calendar days. Buckets are keyed by each lead's Lisbon-local day (see
// leadLisbonDay), so leads near midnight land on the correct local day.
export function buildChartData(leads) {
  const byDay = new Map();
  for (const l of leads) {
    const key = leadLisbonDay(l);
    if (key) byDay.set(key, (byDay.get(key) || 0) + 1);
  }
  // Axis: the last 14 Lisbon calendar days, oldest → today. Anchor on the UTC
  // midnight of today's Lisbon date so stepping back a day at a time is DST-safe.
  const [ty, tm, td] = lisbonDateStr(Date.now()).split("-").map(Number);
  const anchor = Date.UTC(ty, tm - 1, td);
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(anchor - i * 86400000);
    const dateStr = d.toISOString().slice(0, 10);
    days.push({
      day: d.toLocaleDateString(t("date_locale"), { timeZone: "UTC", day: "numeric", month: "short" }),
      leads: byDay.get(dateStr) || 0,
    });
  }
  return days;
}
