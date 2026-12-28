// Normalizes rows from the EXTERNAL Blue Sky Villas listings DB (a read-only Neon
// Postgres, Portuguese column names) into the shape the brandon dashboard + email
// composer use. PURE logic, no I/O — imported by both the server (api/brandon-store.js
// properties op + email-send auto-match) and the client (Properties tab, campaign
// picker). The DB belongs to another system; we only ever SELECT from it.
//
// Introspection (public.listings, 62 rows) found a CRM-shaped table: `estado` is the
// pipeline status ("Listing signed" = on the market, "Offer accepted" = under offer,
// "Prospect" = not yet signed / off-market). `slug` and `fotos` are empty in the data
// so far, so we DERIVE the public-site URL from the commercial name (the live site
// uses /property/<kebab(nome_comercial)>) and fall back to a placeholder when a row
// has no photo. Everything is defensive: a missing/odd field never throws.

import { budgetBandForAmount, areaBand } from "./emailSegments.js";

export const SITE_BASE = "https://sales.blue-sky-villas.com";

// ── market status ────────────────────────────────────────────────────────────
// Coarse status derived from `estado`. on_market = actively represented (shown on
// the site, auto-matchable); under_offer = publicly listed but an offer is accepted
// (shown, manually addable, NOT auto-matched); off_market = prospect / anything else.
export function marketStatus(row) {
  const e = String(row?.estado || "").trim().toLowerCase();
  if (e === "listing signed") return "on_market";
  if (e === "offer accepted") return "under_offer";
  return "off_market";
}

// Normalize any name/slug to a kebab token: lowercase, accents stripped, non-alphanumeric
// runs → single hyphen, trimmed. Tolerates case, accents and extra spaces — the one place
// slug/name normalization lives, used by listingSlug and the site-index matcher.
export function kebab(str) {
  return String(str || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/(^-+|-+$)/g, "");
}

// kebab-case slug for /property/<slug>, from the DB slug when present else the
// commercial name (what the live site uses), accents stripped.
export function listingSlug(row) {
  return kebab(row?.slug || row?.nome_comercial || row?.titulo_en || row?.titulo_pt || row?.codigo);
}

export function listingUrl(row) {
  const slug = listingSlug(row);
  return slug ? `${SITE_BASE}/property/${slug}` : `${SITE_BASE}/properties`;
}

// The set of slugs actually PUBLISHED on the site, pulled from the /properties index's
// /property/<slug> links (kebab-normalized, deduped). This — not the CRM `estado` — is
// the source of truth for what has a live page. Pure; the store fetches the HTML.
export function extractPublishedSlugs(indexHtml) {
  const html = typeof indexHtml === "string" ? indexHtml : "";
  const out = new Set();
  for (const m of html.matchAll(/\/property\/([A-Za-z0-9][A-Za-z0-9-]*)/g)) {
    const s = kebab(m[1]);
    if (s) out.add(s);
  }
  return out;
}

// Match a listing's name/slug to a published slug (kebab both sides; tolerates accents/
// case/spaces). Returns the published slug when it's live on the site, else null.
export function matchPublishedSlug(nameOrSlug, publishedSlugs) {
  const k = kebab(nameOrSlug);
  if (!k) return null;
  const set = publishedSlugs instanceof Set ? publishedSlugs : new Set(publishedSlugs || []);
  return set.has(k) ? k : null;
}

function absUrl(u) {
  const s = String(u || "").trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  return `${SITE_BASE}/${s.replace(/^\/+/, "")}`;
}

// First usable photo URL from the `fotos` jsonb (array of string URLs, or objects with
// url/src/path/href), made absolute. null when the row has no photo (→ UI placeholder).
export function listingPhoto(row) {
  const fotos = Array.isArray(row?.fotos) ? row.fotos : [];
  for (const f of fotos) {
    const u = typeof f === "string" ? f : (f?.url || f?.src || f?.path || f?.href);
    const abs = absUrl(u);
    if (abs) return abs;
  }
  return null;
}

// Cover photo of a public listing: parse the `og:image` meta tag out of its live
// property page. The site uses two unrelated media systems (code-folders like
// bsv-om-NN and hashed /fotos/<codigo>/<hash>.webp), neither derivable from `codigo`,
// but BOTH expose the official cover via og:image — so this is the one reliable source.
// Pure parser (the fetch itself lives in brandon-store's cached properties op). Handles
// both attribute orders (property before/after content), single/double quotes, and
// `name=` as well as `property=`. The site's generic fallback (…/og.jpg, served on a
// 404 page) is treated as "no cover" so unresolved slugs fall back to the placeholder.
export function parseOgImage(html) {
  const s = typeof html === "string" ? html : "";
  // Find a <meta> whose property/name is og:image (or og:image:url / twitter:image).
  const tagRe = /<meta\b[^>]*>/gi;
  let m;
  while ((m = tagRe.exec(s))) {
    const tag = m[0];
    if (!/\b(?:property|name)\s*=\s*["']\s*(?:og:image(?::url)?|twitter:image)\s*["']/i.test(tag)) continue;
    const c = tag.match(/\bcontent\s*=\s*["']([^"']+)["']/i);
    if (!c) continue;
    const url = c[1].trim();
    if (!url) continue;
    if (/(?:^|\/)og\.jpg(?:[?#]|$)/i.test(url)) return null; // site's generic fallback → no cover
    return absUrl(url);
  }
  return null;
}

export function listingTitle(row) {
  return String(row?.nome_comercial || row?.titulo_en || row?.titulo_pt || row?.propriedade || row?.codigo || "Untitled").trim();
}

// Area band key (qdl / vdl / vilamoura / unknown) — reuses the SAME area logic as the
// email segments, fed the listing's `zona`, so listings and segments share one notion
// of area (QDL / VDL are their own buckets; other named Algarve zones → vilamoura).
export function listingArea(row) {
  return areaBand({ area: row?.zona });
}

// One raw row → the normalized listing used everywhere in the UI + matching.
export function normalizeListing(row) {
  const rawPrice = row?.preco_anunciado;
  const price = rawPrice != null && rawPrice !== "" && isFinite(Number(rawPrice)) ? Number(rawPrice) : null;
  const status = marketStatus(row);
  const directPhoto = listingPhoto(row);
  // Cover: a real `fotos` URL when the column is populated. Otherwise null here — the
  // properties op enriches public listings from their page's og:image (see brandon-store).
  const coverPhoto = directPhoto;
  return {
    id: String(row?.id ?? ""),
    code: row?.codigo || null,                 // e.g. BSV-001
    title: listingTitle(row),
    zona: row?.zona || null,                   // raw area label from the DB
    area: listingArea(row),                    // band key (qdl/vdl/vilamoura/unknown)
    type: row?.tipo || null,                   // Villa / Apartment / Townhouse / Plot …
    price,                                      // number EUR, or null
    priceOnRequest: !!row?.preco_sob_consulta,
    currency: row?.moeda || "EUR",
    bedrooms: row?.quartos ?? null,
    bathrooms: row?.casas_banho ?? null,
    suites: row?.suites ?? null,
    areaBuilt: row?.area_construida ?? null,    // m² built
    exclusive: !!row?.exclusivo,
    status,                                     // on_market | under_offer | off_market — CRM context for badges only
    // Public/private is decided by the SITE, not the CRM `estado` (which over-reports).
    // classifyListing (below) sets these after the store probes the live page:
    isPublic: false,                            // true only when the slug is in the site's /properties index
    visibility: null,                           // "public" | "private" | null (null = no live page → dropped)
    budgetBand: price != null ? budgetBandForAmount(price) : "unknown",
    photo: directPhoto,                         // direct `fotos` URL, or null
    coverPhoto,                                 // `fotos` URL, else null → enriched via og:image (public AND private pages)
    slug: listingSlug(row),                     // derived kebab slug; the store probes /property/<slug>
    onSite: false,                              // set by classifyListing: does a live /property/<slug> page exist?
    siteUrl: null,                              // SITE_BASE/property/<slug> once the page exists (public OR private)
  };
}

export function normalizeListings(rows) {
  return (rows || []).map(normalizeListing).filter((l) => l.id);
}

// Classify a normalized listing against the live site, from the result of probing its
// /property/<slug> page (the probe + HTTP fetch live in the store). The SITE is the
// source of truth for public/private — the CRM `estado` is NOT used:
//   • inIndex true  → the slug is in the /properties index           → ON SITE, PUBLIC
//   • inIndex false → private pages exist but are absent from the index; a non-generic
//                     og:image (cover != null) proves the page is live → ON SITE, PRIVATE
//   • otherwise     → no live page (404 / generic og:image)          → NOT on site
// The store drops not-on-site rows from the payload. On-site listings (public AND private)
// get their siteUrl so every card links to its real page; a row with no `fotos` cover
// adopts the og:image. Pure — mutates and returns the listing for convenience.
export function classifyListing(listing, { slug, inIndex, cover } = {}) {
  if (!listing) return listing;
  const exists = !!inIndex || cover != null;
  listing.onSite = exists;
  listing.isPublic = !!inIndex;
  listing.visibility = exists ? (inIndex ? "public" : "private") : null;
  if (exists) {
    if (slug) listing.slug = slug;
    listing.siteUrl = `${SITE_BASE}/property/${listing.slug}`;
    if (!listing.coverPhoto && cover) listing.coverPhoto = cover;
  } else {
    listing.siteUrl = null;
  }
  return listing;
}

// ── segment → target band + area ─────────────────────────────────────────────
// Derive the budget band + area a campaign segment targets, for auto-matching. Works
// for built-in keys (budget:<band> / area:<key> / list:*) AND custom segments (reads
// the first `budget is X` / `area is X` conditions). A band/area of "unknown" imposes
// NO constraint on that dimension (so an unknown-budget segment matches on area only,
// and an area-unknown segment on budget only — the task's rule).
export function segmentTargets(segment) {
  let band = null;
  let area = null;
  const key = String(segment?.key || "");
  if (key.startsWith("budget:")) band = key.slice("budget:".length);
  else if (key.startsWith("area:")) area = key.slice("area:".length);

  const conds = Array.isArray(segment?.conditions) ? segment.conditions : [];
  for (const c of conds) {
    if (!c) continue;
    if (c.field === "budget" && c.op === "is" && band == null) band = String(c.value);
    if (c.field === "area" && c.op === "is" && area == null) area = String(c.value);
  }
  if (band === "unknown") band = null; // "Budget unknown" → no band constraint
  if (area === "unknown") area = null; // "Area unknown"   → no area constraint
  return { band, area };
}

// Auto-match PUBLIC listings to a segment. "Public" means the listing has a live page in
// the site's /properties index (isPublic) — the only ones we'll feature automatically.
// PRIVATE (off-index) listings are never auto-matched; they can still be added manually in
// the UI and carry their real page link. By default under-offer public listings are also
// excluded (don't auto-blast a home that's under offer); pass `includeUnderOffer: true` to
// let the user opt them in per-campaign. HARD RULE: a listing whose price band differs from
// the segment's band is NEVER returned (price out of band). Deterministic order: priced
// before price-on-request, then by price descending (showcase the headline homes first),
// then by code. Returns up to `limit` matches (the UI lets the user top up manually).
export function autoMatchListings(listings, segment, { limit = 5, includeUnderOffer = false } = {}) {
  const { band, area } = segmentTargets(segment);
  const pool = (listings || []).filter((l) =>
    l && l.isPublic &&                  // PUBLIC only (on the site's published index); private is manual-add
    l.siteUrl &&                        // always set for public — guards against a dead link regardless
    (includeUnderOffer || l.status !== "under_offer") && // under-offer homes are opt-in per campaign
    (band == null || l.budgetBand === band) &&
    (area == null || l.area === area)
  );
  pool.sort((a, b) => {
    const ap = a.price == null ? -1 : a.price;
    const bp = b.price == null ? -1 : b.price;
    if (ap !== bp) return bp - ap;
    return String(a.code || "").localeCompare(String(b.code || ""));
  });
  return pool.slice(0, Math.max(0, limit));
}

// A normalized listing → the property-card shape the email template expects.
export function listingToCampaignProperty(l) {
  return {
    title: l?.title || "",
    price: l?.priceOnRequest ? "Price on request" : (l?.price != null ? formatEuro(l.price) : ""),
    location: l?.zona || "",
    photo: l?.coverPhoto || l?.photo || "",
    link: l?.siteUrl || "",                     // only on-site listings carry a link (no dead links in email)
  };
}

export function formatEuro(n) {
  const num = Number(n);
  if (!isFinite(num)) return "";
  // Manual thousands grouping — toLocaleString omits separators on a serverless Node
  // built without full ICU, which would render "€2495000" instead of "€2,495,000".
  return "€" + String(Math.round(num)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
