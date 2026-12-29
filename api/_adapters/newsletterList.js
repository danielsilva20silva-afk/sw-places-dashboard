// Blue Sky Villas website newsletter list — a SECOND audience source for Brandon's
// email campaigns, alongside the lead segments. The list lives in another system
// (the BSV site's own database) and is reached READ-ONLY over HTTP. This module is
// PURE (fetch is injected) so every branch is unit-testable; it holds no I/O of its
// own and no module-level state. Leading-underscore folder → never its own function.
//
// HARD RULES this module exists to enforce (see the feature spec):
//  • The list is fetched fresh for every count and every send — never cached or stored.
//  • No filtering on our side beyond the optional language pick: the upstream list is
//    already only confirmed, non-cancelled subscribers.
//  • Each recipient's unsubscribe is the upstream "cancelar" URL, used VERBATIM — the
//    site's database is the single source of truth for cancellations. We never run a
//    newsletter recipient through the dashboard's HMAC unsubscribe or suppression table.
//  • A test send must never carry a real subscriber's cancelar token (TEST_UNSUBSCRIBE_URL).

export const NEWSLETTER_LANGS = ["en", "pt", "fr", "de"];

// A test send's unsubscribe link points at the site root instead of any real token,
// so a preview can never cancel a genuine subscriber.
export const TEST_UNSUBSCRIBE_URL = "https://sales.blue-sky-villas.com";

const str = (v) => (v == null ? "" : String(v));

// Normalize a requested language filter to one of the four, or null for "all".
export function normalizeLang(lang) {
  const l = str(lang).trim().toLowerCase();
  return NEWSLETTER_LANGS.includes(l) ? l : null;
}

// One upstream subscriber → our minimal shape. Values are trimmed; language is
// lower-cased but NOT coerced (an unknown language stays as-is so grouping/filtering
// are honest rather than silently folding it into "en").
export function parseSubscriber(raw) {
  return {
    email: str(raw?.email).trim(),
    lingua: str(raw?.lingua).trim().toLowerCase(),
    cancelar: str(raw?.cancelar).trim(),
  };
}

// Map an upstream HTTP status to a stable reason code. The three documented error
// states each have their own code; anything else is a generic http-<status>.
export function reasonForStatus(status) {
  if (status === 401) return "nao-autorizado";
  if (status === 500) return "sem-base";
  if (status === 503) return "base-indisponivel";
  return `http-${status}`;
}

// Fetch + parse + classify. Returns { ok, reason, status, subscribers }. Never throws:
// a network error, a non-2xx, or malformed JSON all resolve to { ok:false, ... } with an
// empty list, so callers can abort cleanly. `fetchImpl` is injected (global fetch in prod,
// a stub in tests). Only entries with both an email AND a cancelar link survive — we never
// keep a subscriber we couldn't give a working unsubscribe link.
export async function fetchNewsletterList(fetchImpl, { url, secret } = {}) {
  if (!url || !secret) return { ok: false, reason: "not-configured", status: 0, subscribers: [] };

  let resp;
  try {
    resp = await fetchImpl(url, { headers: { "x-lista-secret": secret } });
  } catch {
    return { ok: false, reason: "network", status: 0, subscribers: [] };
  }

  const status = Number(resp?.status) || 0;
  if (!resp?.ok) return { ok: false, reason: reasonForStatus(status), status, subscribers: [] };

  let data;
  try {
    data = await resp.json();
  } catch {
    return { ok: false, reason: "malformed", status, subscribers: [] };
  }
  if (!data || data.estado !== "ok" || !Array.isArray(data.subscritores)) {
    return { ok: false, reason: "malformed", status, subscribers: [] };
  }

  const subscribers = data.subscritores.map(parseSubscriber).filter((x) => x.email && x.cancelar);
  return { ok: true, reason: null, status, subscribers };
}

// Count-only summary for the UI — total plus a per-language breakdown of the four known
// languages. Unknown languages count toward `total` but not toward any bucket (so the
// buckets can legitimately sum to less than total). No emails or tokens leave this module.
export function groupByLanguage(subscribers) {
  const byLanguage = { en: 0, pt: 0, fr: 0, de: 0 };
  for (const s of subscribers || []) {
    if (byLanguage[s.lingua] !== undefined) byLanguage[s.lingua] += 1;
  }
  return { total: (subscribers || []).length, byLanguage };
}

// Filter by the optional language pick. An omitted/blank/unknown lang means "all".
export function filterByLang(subscribers, lang) {
  const l = normalizeLang(lang);
  const list = subscribers || [];
  return l ? list.filter((s) => s.lingua === l) : list.slice();
}

// Resolve the actual send recipients for a newsletter campaign: { email, unsubscribeUrl,
// lingua } per subscriber, where unsubscribeUrl is the upstream cancelar link VERBATIM and
// lingua drives the localized footer. There is no suppression step and no filtering beyond
// the language pick — by design.
export function newsletterRecipients(subscribers, { lang } = {}) {
  return filterByLang(subscribers, lang).map((sub) => ({
    email: sub.email,
    unsubscribeUrl: sub.cancelar,
    lingua: sub.lingua,
  }));
}

// Localized email footer for newsletter (website-subscriber) sends — the reason line and
// the unsubscribe link's visible label, by the recipient's own language. The unsubscribe
// HREF is NOT here: it stays the subscriber's own cancelar URL, verbatim. Lead-segment
// campaigns never use these (they keep the template's default English wording).
export const NEWSLETTER_FOOTER_NOTE = {
  en: "You're receiving this because you subscribed to updates from Blue Sky Villas.",
  pt: "Recebe este email porque subscreveu as novidades da Blue Sky Villas.",
  fr: "Vous recevez cet email car vous êtes inscrit aux nouvelles de Blue Sky Villas.",
  de: "Sie erhalten diese E-Mail, weil Sie die Neuigkeiten von Blue Sky Villas abonniert haben.",
};
export const NEWSLETTER_UNSUBSCRIBE_LABEL = {
  en: "Unsubscribe",
  pt: "Cancelar subscrição",
  fr: "Se désinscrire",
  de: "Abbestellen",
};

// { footerNote, unsubscribeLabel } for a recipient's language. Unknown/missing → English.
export function newsletterFooter(lingua) {
  const l = normalizeLang(lingua) || "en";
  return { footerNote: NEWSLETTER_FOOTER_NOTE[l], unsubscribeLabel: NEWSLETTER_UNSUBSCRIBE_LABEL[l] };
}

// Human label recorded on the campaign so the Campaigns view shows what was targeted.
export function audienceLabel(lang) {
  const l = normalizeLang(lang);
  return l ? `Newsletter — ${l.toUpperCase()}` : "Newsletter — All languages";
}
