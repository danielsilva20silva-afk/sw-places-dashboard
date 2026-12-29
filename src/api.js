import { apiFetch } from "./session";

// API helpers for the leads endpoint (backed by Google Sheets).

// GET /api/leads → array of leads (normalized to an array)
export async function getLeads() {
  try {
    const res = await apiFetch("/api/leads");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (e) {
    // DEV-ONLY: when the Supabase-backed endpoint isn't running locally, fall back
    // to a brandon preview seed so the UI can be run/screenshotted. Stripped from
    // production (import.meta.env.DEV is false there) and never used by swplaces.
    if (import.meta.env.DEV && import.meta.env.VITE_CLIENT === "brandon") {
      const { DEV_BRANDON_LEADS } = await import("./devSeed.js");
      return DEV_BRANDON_LEADS;
    }
    throw e;
  }
}

// PATCH /api/leads → update a lead by id. `fields` is a partial object; any of
// name/email/phone/budget/intention/status/notes may be present. Fields left
// out are preserved server-side (id/source/date/created_at always are).
export function updateLead(id, fields) {
  return apiFetch("/api/leads", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, ...fields }),
  });
}

// POST /api/leads → append a new lead row
export function addLead(lead) {
  return apiFetch("/api/leads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(lead),
  });
}

// DELETE /api/leads?id=X → delete a lead by id
export function deleteLead(id) {
  return apiFetch(`/api/leads?id=${encodeURIComponent(id)}`, { method: "DELETE" });
}

// Lead-merge links + WhatsApp templates share one serverless function
// (/api/brandon-store?resource=…) to stay within Vercel's 12-function cap.
const LINKS_URL = "/api/brandon-store?resource=links";
const TEMPLATES_URL = "/api/brandon-store?resource=templates";

// GET links → all lead-merge links [{ id, primary_id, secondary_id }].
// Returns [] on any failure so the dashboard just shows no merges (degrades to
// every lead standing on its own).
export async function getLeadLinks() {
  try {
    const res = await apiFetch(LINKS_URL);
    const data = await res.json().catch(() => []);
    return res.ok && Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

// POST links → merge two records (create a link). Returns the created row
// ({ id, primary_id, secondary_id }); throws the server message on failure.
export async function createLeadLink(primaryId, secondaryId) {
  const res = await apiFetch(LINKS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ primary_id: primaryId, secondary_id: secondaryId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// DELETE links (id=X) → unmerge (delete the link). Throws on failure.
export async function deleteLeadLink(id) {
  const res = await apiFetch(`${LINKS_URL}&id=${encodeURIComponent(id)}`, { method: "DELETE" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ── Lead actions (next-action tracking) ──
const ACTIONS_URL = "/api/brandon-store?resource=actions";

// GET actions → all pending + recent completed. [] on failure (feature degrades).
export async function getActions() {
  try {
    const res = await apiFetch(ACTIONS_URL);
    const data = await res.json().catch(() => []);
    return res.ok && Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

// POST actions → create { lead_id, title, description?, due_at }. Returns the row.
export async function createAction(payload) {
  const res = await apiFetch(ACTIONS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// PATCH actions → edit/complete/reopen by id. Returns the updated row.
export async function updateAction(id, fields) {
  const res = await apiFetch(ACTIONS_URL, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, ...fields }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// DELETE actions (id=X). Throws on failure.
export async function deleteAction(id) {
  const res = await apiFetch(`${ACTIONS_URL}&id=${encodeURIComponent(id)}`, { method: "DELETE" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ── Archived leads (hide from the working list without deleting) ──
const ARCHIVE_URL = "/api/brandon-store?resource=archive";

// GET archive → array of archived composite lead ids (strings). [] on any failure
// so the dashboard degrades to "nothing archived" rather than breaking the list.
export async function getArchived() {
  try {
    const res = await apiFetch(ARCHIVE_URL);
    const data = await res.json().catch(() => []);
    if (!res.ok || !Array.isArray(data)) return [];
    return data.map((r) => String(r.lead_id)).filter(Boolean);
  } catch {
    return [];
  }
}

// POST archive → archive one lead by id (idempotent). Throws on failure.
export async function addArchived(leadId) {
  const res = await apiFetch(ARCHIVE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lead_id: leadId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// DELETE archive (lead_id=X) → unarchive one lead. Throws on failure.
export async function removeArchived(leadId) {
  const res = await apiFetch(`${ARCHIVE_URL}&lead_id=${encodeURIComponent(leadId)}`, { method: "DELETE" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ── Emails (segments + broadcast campaigns, brandon-only) ──
// Served by api/brandon-store.js (?resource=email-*). All degrade gracefully so the
// Emails tab renders (segments compute client-side) even when the backend is down.
const EMAIL_CAMPAIGNS_URL = "/api/brandon-store?resource=email-campaigns";
const EMAIL_SUPPRESSION_URL = "/api/brandon-store?resource=email-suppression";
const EMAIL_SEND_URL = "/api/brandon-store?resource=email-send";
const EMAIL_SEGMENTS_URL = "/api/brandon-store?resource=email-segments";
const EMAIL_ANALYTICS_URL = "/api/brandon-store?resource=email-analytics";

// GET analytics → { weeklySends:[{weekStart,label,sent}], campaigns:[{…,openRate,clickRate,
// hasEvents}], automations:[…], counts:{campaigns,automations}, budget, tracking,
// trackingSince }. Any failure → a soft `unavailable` flag; the Overview then hides the
// analytics section rather than showing broken charts.
export async function getEmailAnalytics() {
  const empty = { weeklySends: [], campaigns: [], automations: [], counts: { campaigns: 0, automations: 0 }, budget: { dailyBudget: 80, sentToday: 0 }, tracking: false, trackingSince: null, unavailable: true };
  try {
    const res = await apiFetch(EMAIL_ANALYTICS_URL);
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) return empty;
    const b = data.budget || {};
    return {
      weeklySends: Array.isArray(data.weeklySends) ? data.weeklySends : [],
      campaigns: Array.isArray(data.campaigns) ? data.campaigns : [],
      automations: Array.isArray(data.automations) ? data.automations : [],
      counts: { campaigns: Number(data.counts?.campaigns) || 0, automations: Number(data.counts?.automations) || 0 },
      budget: { dailyBudget: Number(b.dailyBudget) || 80, sentToday: Number(b.sentToday) || 0 },
      tracking: !!data.tracking,
      trackingSince: data.trackingSince || null,
      setupNeeded: !!data.setupNeeded,
      unavailable: false,
    };
  } catch {
    return empty;
  }
}

// GET campaigns → { campaigns:[...], setupNeeded:bool, budget:{ dailyBudget, sentToday } }.
// `budget` drives the Overview "Today's sends" line and the composer's drip estimate.
// Any failure → empty + a soft `unavailable` flag so the UI can show a notice.
export async function getEmailCampaigns() {
  try {
    const res = await apiFetch(EMAIL_CAMPAIGNS_URL);
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) return { campaigns: [], setupNeeded: false, unavailable: true };
    const b = data.budget || {};
    return {
      campaigns: Array.isArray(data.campaigns) ? data.campaigns : [],
      setupNeeded: !!data.setupNeeded,
      budget: { dailyBudget: Number(b.dailyBudget) || 80, sentToday: Number(b.sentToday) || 0 },
    };
  } catch {
    return { campaigns: [], setupNeeded: false, unavailable: true };
  }
}

// GET suppression → array of suppressed lead ids (strings). [] on any failure.
export async function getEmailSuppression() {
  try {
    const res = await apiFetch(EMAIL_SUPPRESSION_URL);
    const data = await res.json().catch(() => []);
    if (!res.ok || !Array.isArray(data)) return [];
    return data.map((r) => String(r.lead_id)).filter(Boolean);
  } catch {
    return [];
  }
}

// GET suppression → the raw rows [{ lead_id, email, created_at }] (the same op the
// backend already returns in full). The Emails Overview needs created_at to count
// recent unsubscribes; getEmailSuppression() above keeps returning ids for callers
// that only need membership. [] on any failure.
export async function getEmailSuppressionRows() {
  try {
    const res = await apiFetch(EMAIL_SUPPRESSION_URL);
    const data = await res.json().catch(() => []);
    if (!res.ok || !Array.isArray(data)) return [];
    return data;
  } catch {
    return [];
  }
}

// GET newsletter audience → { total, byLanguage:{en,pt,fr,de}, unavailable?, reason? }.
// The BSV website subscriber list (count-only — no emails or tokens ever reach the
// client). Fetched live by the backend on every call; nothing is cached here. Any
// failure → a soft `unavailable` + reason so the composer can show it and block Send.
const NEWSLETTER_AUDIENCE_URL = "/api/brandon-store?resource=newsletter-subscribers";
export async function getNewsletterAudience() {
  try {
    const res = await apiFetch(NEWSLETTER_AUDIENCE_URL);
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) return { total: 0, byLanguage: { en: 0, pt: 0, fr: 0, de: 0 }, unavailable: true, reason: "error" };
    const bl = data.byLanguage || {};
    return {
      total: Number(data.total) || 0,
      byLanguage: { en: Number(bl.en) || 0, pt: Number(bl.pt) || 0, fr: Number(bl.fr) || 0, de: Number(bl.de) || 0 },
      unavailable: !!data.unavailable,
      reason: data.reason || null,
    };
  } catch {
    return { total: 0, byLanguage: { en: 0, pt: 0, fr: 0, de: 0 }, unavailable: true, reason: "error" };
  }
}

// POST send → { ok, sent, failed, simulated?, setupNeeded? }. Throws on a clean
// backend error (message surfaced in the UI).
export async function sendEmailCampaign(payload) {
  const res = await apiFetch(EMAIL_SEND_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ── custom (user-defined) email segments ──
// GET → array of { id, name, conditions, created_at }. Any failure → [] (the UI
// still shows the computed built-in segments), matching getEmailSuppression.
export async function getEmailSegments() {
  try {
    const res = await apiFetch(EMAIL_SEGMENTS_URL);
    const data = await res.json().catch(() => []);
    if (!res.ok || !Array.isArray(data)) return [];
    return data;
  } catch {
    return [];
  }
}

// POST upsert → the saved row. Throws on a clean backend error (surfaced in the UI).
export async function saveEmailSegment(payload) {
  const res = await apiFetch(EMAIL_SEGMENTS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// DELETE one by id. Throws on a clean backend error.
export async function deleteEmailSegment(id) {
  const res = await apiFetch(`${EMAIL_SEGMENTS_URL}&id=${encodeURIComponent(id)}`, { method: "DELETE" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ── email automations (visual flow builder + engine, brandon-only) ──
// Served by api/brandon-store.js (?resource=automations | automation-approvals). The
// engine itself runs from an external scheduler (automations-tick) — no client call.
const AUTOMATIONS_URL = "/api/brandon-store?resource=automations";
const AUTOMATION_APPROVALS_URL = "/api/brandon-store?resource=automation-approvals";

// GET → { automations:[...], setupNeeded:bool }. Any failure → empty + a soft
// `unavailable` flag so the Automations view renders a notice without breaking.
export async function getAutomations() {
  try {
    const res = await apiFetch(AUTOMATIONS_URL);
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) return { automations: [], setupNeeded: false, unavailable: true };
    return { automations: Array.isArray(data.automations) ? data.automations : [], setupNeeded: !!data.setupNeeded };
  } catch {
    return { automations: [], setupNeeded: false, unavailable: true };
  }
}

// POST create → the saved row. Throws on a clean backend error (surfaced in the UI).
export async function createAutomation(payload) {
  const res = await apiFetch(AUTOMATIONS_URL, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// PATCH update by id (name / emoji / status / approve_before_send / definition).
export async function updateAutomation(id, fields) {
  const res = await apiFetch(`${AUTOMATIONS_URL}&id=${encodeURIComponent(id)}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...fields }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// DELETE one by id (cancels its enrollments server-side via cascade). Throws on error.
export async function deleteAutomation(id) {
  const res = await apiFetch(`${AUTOMATIONS_URL}&id=${encodeURIComponent(id)}`, { method: "DELETE" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// GET pending approvals → array of rows [{ id, automation_id, lead_id, email, subject, … }].
// [] on any failure so the Automations view still renders.
export async function getAutomationApprovals() {
  try {
    const res = await apiFetch(AUTOMATION_APPROVALS_URL);
    const data = await res.json().catch(() => []);
    return res.ok && Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

// POST { id, action:"approve"|"reject" } → { ok, held?, message? }. Approve sends the
// email now (rails re-checked server-side); reject skips it. Throws on a hard error.
export async function resolveAutomationApproval(id, action) {
  const res = await apiFetch(AUTOMATION_APPROVALS_URL, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ── properties (live BSV listings from the external Neon DB) ──
// GET → { properties:[...], unavailable?:bool }. Any failure → empty + `unavailable`
// so the Properties tab + campaign picker show a soft notice instead of breaking.
const PROPERTIES_URL = "/api/brandon-store?resource=properties";
export async function getProperties() {
  try {
    const res = await apiFetch(PROPERTIES_URL);
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !Array.isArray(data.properties)) return { properties: [], unavailable: true };
    return { properties: data.properties, unavailable: !!data.unavailable, stale: !!data.stale };
  } catch {
    return { properties: [], unavailable: true };
  }
}

// ── content calendar (Brandon's posting schedule, proxied from Silva OS) ──
// GET → { posts:[{id,date,status,platforms,type,title,caption,thumbnailUrl,videoUrl}], unavailable?:bool }.
// Any failure → empty + `unavailable` so the Content tab shows a soft notice, never breaks.
const CONTENT_CALENDAR_URL = "/api/brandon-store?resource=content-calendar";
// The server caches the calendar for 15 min per lambda, and an edit clears it only in the
// one that handled it. So for that long after an edit, this browser asks for a fresh read.
const CONTENT_EDITED_KEY = "content_edited_at";
const CONTENT_FRESH_MS = 15 * 60 * 1000;
const contentEditedRecently = () => {
  try { return Date.now() - Number(localStorage.getItem(CONTENT_EDITED_KEY) || 0) < CONTENT_FRESH_MS; } catch { return false; }
};
export async function getContentCalendar() {
  try {
    const res = await apiFetch(CONTENT_CALENDAR_URL + (contentEditedRecently() ? "&fresh=1" : ""));
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !Array.isArray(data.posts)) return { posts: [], unavailable: true };
    return { posts: data.posts, unavailable: !!data.unavailable, stale: !!data.stale };
  } catch {
    return { posts: [], unavailable: true };
  }
}

// POST one change → the updated post. `op` is move { newDate }, platforms { platforms } or
// caption { caption }. Throws with Silva OS's own message when it's refused.
export async function updateContentPost({ op, postId, month, ...change }) {
  let res;
  try {
    res = await apiFetch("/api/brandon-store?resource=content-update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op, postId, month, ...change }),
    });
  } catch {
    throw new Error("Couldn't reach the server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => null);
  if (res.ok || res.status === 502) {
    try { localStorage.setItem(CONTENT_EDITED_KEY, String(Date.now())); } catch { /* private mode */ }
  }
  if (!res.ok || !data?.post) throw new Error(data?.message || "Couldn't save the change.");
  return data.post;
}

// ── content notes (Brandon's notes/requests on the content calendar) ──
const CONTENT_NOTES_URL = "/api/brandon-store?resource=content-notes";
// GET → array of notes (newest first). Soft-fails to [] so the Content tab still
// renders the calendar if the notes table isn't set up or the request errors.
export async function getContentNotes() {
  try {
    const res = await apiFetch(CONTENT_NOTES_URL);
    const data = await res.json().catch(() => null);
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}
// POST → the saved note row. Throws on error so the composer can surface it.
// `timestamp_seconds` (optional) pins the note to a point in the post's video.
export async function createContentNote({ note, post_id = null, post_title = null, day = null, timestamp_seconds = null }) {
  const res = await apiFetch(CONTENT_NOTES_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ note, post_id, post_title, day, timestamp_seconds }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.error) || "Couldn't save the note.");
  return data;
}
// PATCH → the updated note row (mark done and/or reply).
export async function updateContentNote({ id, status, reply }) {
  const res = await apiFetch(`${CONTENT_NOTES_URL}&id=${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, status, reply }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.error) || "Couldn't update the note.");
  return data;
}

// ── WhatsApp templates (manager UI) ──
// GET templates → ALL rows (full shape, incl. inactive). Throws on error.
export async function getWaTemplates() {
  const res = await apiFetch(TEMPLATES_URL);
  const data = await res.json().catch(() => []);
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return Array.isArray(data) ? data : [];
}

// POST templates → create a template. Returns the created row.
export async function createWaTemplate(fields) {
  const res = await apiFetch(TEMPLATES_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(fields),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// PATCH templates → update a template by id. Returns the updated row.
export async function updateWaTemplate(id, fields) {
  const res = await apiFetch(TEMPLATES_URL, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, ...fields }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// DELETE templates (id=X) → remove a template.
export async function deleteWaTemplate(id) {
  const res = await apiFetch(`${TEMPLATES_URL}&id=${encodeURIComponent(id)}`, { method: "DELETE" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ── Greetings (the {greeting} rotation list) ──
const GREETINGS_URL = "/api/brandon-store?resource=greetings";

// GET greetings → array of strings. Throws on error.
export async function getGreetings() {
  const res = await apiFetch(GREETINGS_URL);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return Array.isArray(data.greetings) ? data.greetings : [];
}

// POST greetings → replace the whole list (server cleans + requires ≥1).
// Returns the saved list.
export async function saveGreetings(greetings) {
  const res = await apiFetch(GREETINGS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ greetings }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return Array.isArray(data.greetings) ? data.greetings : [];
}

// GET /api/follow-ups → upcoming lead follow-ups (our calendar events only).
// Returns [] on any failure so the dashboard card degrades gracefully.
export async function getFollowUps() {
  try {
    const res = await apiFetch("/api/follow-ups");
    const data = await res.json().catch(() => []);
    return res.ok && Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

// POST /api/follow-ups → schedule a follow-up calendar event. Throws with the
// server's friendly message so the drawer can surface it inline.
export async function scheduleFollowUp(payload) {
  const res = await apiFetch("/api/follow-ups", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// GET /api/calendar?start&end → events in a range (backed by Google Calendar)
export async function getCalendarEvents(startISO, endISO) {
  const qs = new URLSearchParams();
  if (startISO) qs.set("start", startISO);
  if (endISO) qs.set("end", endISO);
  const res = await apiFetch(`/api/calendar?${qs.toString()}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  // New shape: { events, errors } (per-calendar). Tolerate the old bare array.
  if (Array.isArray(data)) return { events: data, errors: [] };
  return { events: Array.isArray(data.events) ? data.events : [], errors: Array.isArray(data.errors) ? data.errors : [] };
}

// POST /api/calendar → create an event, returns the created event
export async function createEvent(event) {
  const res = await apiFetch("/api/calendar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(event),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// PATCH /api/calendar → update an event by id
export async function updateEvent(event) {
  const res = await apiFetch("/api/calendar", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(event),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// DELETE /api/calendar?id=X → delete an event
export async function deleteEvent(id) {
  const res = await apiFetch(`/api/calendar?id=${encodeURIComponent(id)}`, { method: "DELETE" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// POST /api/ai-reply → { reply } from Ana for a contact's conversation
export async function aiReply(contactId, message) {
  const res = await apiFetch("/api/ai-reply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contact_id: contactId, message }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// DELETE /api/ai-reply?contact_id=X → clear a conversation's history
export function clearConversation(contactId) {
  return apiFetch(`/api/ai-reply?contact_id=${encodeURIComponent(contactId)}`, { method: "DELETE" });
}

// GET /api/conversations → all conversations (with isLead + full threads)
export async function getConversations() {
  const res = await apiFetch("/api/conversations");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

// GET /api/conversations?contact_id=X → just that thread's messages
// (each with its sheet `row`, needed for edit/delete).
export async function getConversation(contactId) {
  const res = await apiFetch(`/api/conversations?contact_id=${encodeURIComponent(contactId)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return Array.isArray(data.messages) ? data.messages : [];
}

// PATCH /api/conversations → edit a stored message's text
export async function editMessage({ contactId, row, timestamp, message }) {
  const res = await apiFetch("/api/conversations", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contact_id: contactId, row, timestamp, message }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// DELETE /api/conversations?contact_id&row&timestamp → remove one message
export async function deleteMessage({ contactId, row, timestamp }) {
  const qs = new URLSearchParams({ contact_id: String(contactId), row: String(row) });
  if (timestamp) qs.set("timestamp", timestamp);
  const res = await apiFetch(`/api/conversations?${qs.toString()}`, { method: "DELETE" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// POST /api/conversations → append a message to a thread
export async function addMessage({ contactId, role, message, timestamp }) {
  const res = await apiFetch("/api/conversations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contact_id: contactId, role, message, timestamp }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// POST /api/recover-conversation (mode "generate") → Ana's reply for a pre-Ana
// DM, resolving the subscriber from a handle or an explicit subscriber_id.
// On a failed handle lookup the thrown error carries .needSubscriberId = true.
export async function recoverGenerate({ handle, subscriberId, message }) {
  const res = await apiFetch("/api/recover-conversation", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "generate", handle, subscriber_id: subscriberId, message }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.needSubscriberId = data.status === "need_subscriber_id";
    throw err;
  }
  return data;
}

// POST /api/recover-conversation (mode "save") → save the (message, reply) pair
// to the conversation history so live Ana has context next time.
export async function recoverSave({ subscriberId, message, reply, name, username }) {
  const res = await apiFetch("/api/recover-conversation", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "save", subscriber_id: subscriberId, message, reply, name, username }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// POST /api/log-flow-message → record a manually-sent DM (or flow message) as an
// assistant turn in the conversation history (and stamp the reel origin on the
// lead), so live Ana has context when the person replies. Returns { status:"ok" }.
export async function logFlowMessage({ subscriberId, message, name, username, sourceContent, sourceUrl }) {
  const res = await apiFetch("/api/log-flow-message", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      subscriber_id: subscriberId,
      message,
      name,
      username,
      source_content: sourceContent,
      source_url: sourceUrl,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// POST /api/convert-lead → promote a conversation into a lead (id = contact_id).
// Returns { status: "created" | "exists", lead }.
export async function convertToLead({ contactId, name, username }) {
  const res = await apiFetch("/api/convert-lead", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contact_id: contactId, name, username }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// GET /api/toggle-ana?subscriber_id=X → { active }
export async function getAnaState(subscriberId) {
  const res = await apiFetch(`/api/toggle-ana?subscriber_id=${encodeURIComponent(subscriberId)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// POST /api/toggle-ana → set Ana active/silenced for a subscriber
export async function setAnaState(subscriberId, active) {
  const res = await apiFetch("/api/toggle-ana", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscriber_id: subscriberId, active }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// GET /api/brandon-store?resource=ads-insights&preset=7d → assembled Ads page
// payload (Meta Ads creative metrics joined with our lead-quality data). brandon
// only (adsInsights feature). Returns the parsed body as-is: on success
// { ok:true, totals, ads, unmatchedLeadAds, cachedAt, cached }; on a handled Meta
// problem { ok:false, errorCode, error } (HTTP is still 200 — the UI shows the
// message). `force=1` bypasses the 15-min cache.
export async function getAdsInsights(preset = "7d", { force = false } = {}) {
  const q = new URLSearchParams({ resource: "ads-insights", preset });
  if (force) q.set("force", "1");
  const res = await apiFetch(`/api/brandon-store?${q.toString()}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
