import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeListing, normalizeListings, marketStatus, listingSlug, listingUrl,
  listingPhoto, listingArea, segmentTargets, autoMatchListings, listingToCampaignProperty,
  parseOgImage, extractPublishedSlugs, matchPublishedSlug, kebab,
} from "./listings.js";

// Fixtures mirroring real public.listings rows (Portuguese columns, from introspection).
const villaOrion = { id: 3, codigo: "BSV-003", estado: "Listing signed", nome_comercial: "Villa Orion", zona: "Parque Atlântico, QDL", tipo: "Villa", moeda: "EUR", preco_anunciado: "15750000.00", quartos: 7, casas_banho: 8, exclusivo: false, fotos: [] };
const apartmentLeo = { id: 2, codigo: "BSV-002", estado: "Listing signed", nome_comercial: "Apartment Leo", zona: "Quarteira", tipo: "Apartment", preco_anunciado: "1100000.00", quartos: 2, fotos: [] };
const casaCorvus = { id: 23, codigo: "BSV-023", estado: "Listing signed", nome_comercial: "Casa Corvus", zona: "Loulé", preco_anunciado: "820000.00", fotos: [] };
const villaTaurus = { id: 16, codigo: "BSV-016", estado: "Listing signed", nome_comercial: "Villa Taurus", zona: "Vilamoura", preco_anunciado: "1850000.00", fotos: [] };
const villaAries = { id: 18, codigo: "BSV-018", estado: "Offer accepted", nome_comercial: "Villa Aries", zona: "Vale do Garrão", preco_anunciado: "1400000.00", exclusivo: true, fotos: [] };
const villaJasmine = { id: 55, codigo: "BSV-055", estado: "Prospect", nome_comercial: "Villa Jasmine", zona: "Quinta do Lago", preco_anunciado: "13750000.00", fotos: [] };
const sutaya = { id: 54, codigo: "BSV-054", estado: "Prospect", nome_comercial: "SUTAYA", zona: "Quinta do Lago", preco_anunciado: null, preco_sob_consulta: true, fotos: [] };

test("marketStatus maps estado to on_market / under_offer / off_market", () => {
  assert.equal(marketStatus(villaOrion), "on_market");
  assert.equal(marketStatus(villaAries), "under_offer");
  assert.equal(marketStatus(villaJasmine), "off_market");
  assert.equal(marketStatus({ estado: "" }), "off_market");
});

test("listingSlug + listingUrl derive the live /property/<slug> path from the name", () => {
  assert.equal(listingSlug(villaOrion), "villa-orion");
  assert.equal(listingSlug({ nome_comercial: "Casa no Monte" }), "casa-no-monte");
  assert.equal(listingSlug({ nome_comercial: "Vila Façade & Co." }), "vila-facade-co");
  assert.equal(listingUrl(villaOrion), "https://sales.blue-sky-villas.com/property/villa-orion");
  // a DB slug wins over the derived one
  assert.equal(listingSlug({ slug: "custom-slug", nome_comercial: "Ignored" }), "custom-slug");
});

test("listingPhoto handles string + object fotos and absolutises paths; null when empty", () => {
  assert.equal(listingPhoto({ fotos: [] }), null);
  assert.equal(listingPhoto({ fotos: ["https://cdn.x/a.jpg"] }), "https://cdn.x/a.jpg");
  assert.equal(listingPhoto({ fotos: [{ url: "/img/b.jpg" }] }), "https://sales.blue-sky-villas.com/img/b.jpg");
  assert.equal(listingPhoto({ fotos: [{ src: "c.jpg" }] }), "https://sales.blue-sky-villas.com/c.jpg");
});

test("listingArea reuses the segment area bands via zona", () => {
  assert.equal(listingArea(villaOrion), "qdl");        // "Parque Atlântico, QDL"
  assert.equal(listingArea({ zona: "Vale do Lobo" }), "vdl");
  assert.equal(listingArea(villaTaurus), "vilamoura"); // Vilamoura
  assert.equal(listingArea(casaCorvus), "vilamoura");  // Loulé → named-but-other → vilamoura
  assert.equal(listingArea({ zona: null }), "unknown");
});

test("normalizeListing produces the dashboard shape with the right budget band", () => {
  const l = normalizeListing(villaOrion);
  assert.equal(l.id, "3");
  assert.equal(l.code, "BSV-003");
  assert.equal(l.title, "Villa Orion");
  assert.equal(l.price, 15750000);
  assert.equal(l.budgetBand, "o5");       // €5M+
  assert.equal(l.area, "qdl");
  assert.equal(l.status, "on_market");
  assert.equal(l.isPublic, true);
  assert.equal(l.bedrooms, 7);
  assert.equal(normalizeListing(apartmentLeo).budgetBand, "b1_25"); // €1.1M
  assert.equal(normalizeListing(casaCorvus).budgetBand, "u1");      // €820k
});

test("normalizeListing handles price-on-request and off-market rows", () => {
  const l = normalizeListing(sutaya);
  assert.equal(l.price, null);
  assert.equal(l.priceOnRequest, true);
  assert.equal(l.budgetBand, "unknown");
  assert.equal(l.isPublic, false);        // Prospect
});

test("segmentTargets reads band/area from built-in keys and custom conditions", () => {
  assert.deepEqual(segmentTargets({ key: "budget:b1_25" }), { band: "b1_25", area: null });
  assert.deepEqual(segmentTargets({ key: "area:qdl" }), { band: null, area: "qdl" });
  assert.deepEqual(segmentTargets({ key: "list:all" }), { band: null, area: null });
  // custom segment conditions
  assert.deepEqual(segmentTargets({ key: "custom:x", conditions: [
    { field: "budget", op: "is", value: "b1_25" }, { field: "area", op: "is", value: "vilamoura" },
  ] }), { band: "b1_25", area: "vilamoura" });
  // "unknown" imposes no constraint on that dimension
  assert.deepEqual(segmentTargets({ key: "custom:y", conditions: [
    { field: "budget", op: "is", value: "unknown" }, { field: "area", op: "is", value: "qdl" },
  ] }), { band: null, area: "qdl" });
});

// The store sets siteUrl on listings that matched the published index; simulate that
// here (all these fixtures are "on the site") so auto-match has candidates.
const onSite = (l) => ({ ...l, onSite: true, siteUrl: `https://sales.blue-sky-villas.com/property/${l.slug}` });
const pool = normalizeListings([villaOrion, apartmentLeo, casaCorvus, villaTaurus, villaAries, villaJasmine, sutaya]).map(onSite);

test("autoMatch HARD RULE: never returns a listing out of the segment's budget band", () => {
  const got = autoMatchListings(pool, { key: "budget:b1_25" });
  const codes = got.map((l) => l.code);
  assert.ok(codes.includes("BSV-002")); // Apartment Leo €1.1M → b1_25 ✓
  assert.ok(codes.includes("BSV-016")); // Villa Taurus €1.85M → b1_25 ✓
  assert.ok(!codes.includes("BSV-023")); // Casa Corvus €820k → u1, out of band
  assert.ok(!codes.includes("BSV-003")); // Villa Orion €15.75M → o5, out of band
  for (const l of got) assert.equal(l.budgetBand, "b1_25");
});

test("autoMatch excludes under-offer, off-market, and respects area", () => {
  // Villa Aries (under_offer, b1_25) must NOT be auto-matched even though in band.
  assert.ok(!autoMatchListings(pool, { key: "budget:b1_25" }).some((l) => l.code === "BSV-018"));
  // Prospect (off_market) never auto-matched.
  assert.ok(!autoMatchListings(pool, { key: "budget:o5" }).some((l) => l.code === "BSV-055"));
  // area:qdl → only on-market QDL listings
  const qdl = autoMatchListings(pool, { key: "area:qdl" }).map((l) => l.code);
  assert.deepEqual(qdl, ["BSV-003"]); // Villa Orion is the only on-market QDL
});

test("autoMatch never picks a listing with no siteUrl (would be a dead link)", () => {
  // Same pool but Villa Taurus is off-site (no live page) → excluded even though in band.
  const mixed = pool.map((l) => l.code === "BSV-016" ? { ...l, onSite: false, siteUrl: null } : l);
  const codes = autoMatchListings(mixed, { key: "budget:b1_25" }).map((l) => l.code);
  assert.ok(codes.includes("BSV-002"));  // Apartment Leo still matches (on-site, in band)
  assert.ok(!codes.includes("BSV-016")); // Villa Taurus excluded — off-site
});

test("autoMatch limit + ordering (price desc), list segment returns any public on-market", () => {
  const all = autoMatchListings(pool, { key: "list:all" }, { limit: 3 });
  assert.equal(all.length, 3);
  // priced descending
  assert.ok(all[0].price >= all[1].price && all[1].price >= all[2].price);
  assert.equal(all[0].code, "BSV-003"); // Villa Orion, the most expensive on-market
});

test("listingToCampaignProperty maps to the email card shape; link only when on-site", () => {
  const base = normalizeListing(apartmentLeo);
  // off-site (no siteUrl) → no link, so the email card renders without the dead CTA
  assert.equal(listingToCampaignProperty(base).link, "");
  // on-site → the siteUrl carries through as the link
  const p = listingToCampaignProperty({ ...base, siteUrl: "https://sales.blue-sky-villas.com/property/apartment-leo" });
  assert.equal(p.title, "Apartment Leo");
  assert.equal(p.price, "€1,100,000");
  assert.equal(p.location, "Quarteira");
  assert.equal(p.link, "https://sales.blue-sky-villas.com/property/apartment-leo");
  assert.equal(listingToCampaignProperty(normalizeListing(sutaya)).price, "Price on request");
});

// ── published-slug matching (site index is the source of truth for what's live) ──

test("extractPublishedSlugs pulls /property/<slug> links from index HTML, deduped", () => {
  const html = `<a href="/property/villa-orion">x</a> <a href='https://sales.blue-sky-villas.com/property/villa-orion'>dup</a>
    <a href="/property/casa-no-monte/">y</a> <a href="/properties">index, not a slug</a> <a href="/about">z</a>`;
  const slugs = extractPublishedSlugs(html);
  assert.ok(slugs instanceof Set);
  assert.deepEqual([...slugs].sort(), ["casa-no-monte", "villa-orion"]);
  assert.equal(extractPublishedSlugs("").size, 0);
  assert.equal(extractPublishedSlugs(null).size, 0);
});

test("matchPublishedSlug matches by normalized name (accents/case/spaces), else null", () => {
  const published = extractPublishedSlugs(`<a href="/property/villa-orion">o</a><a href="/property/casa-no-monte">c</a>`);
  assert.equal(matchPublishedSlug("Villa Orion", published), "villa-orion");
  assert.equal(matchPublishedSlug("  Vílla   Órion  ", published), "villa-orion"); // accents + extra spaces
  assert.equal(matchPublishedSlug("villa-orion", published), "villa-orion");         // already a slug
  assert.equal(matchPublishedSlug("Villa Carina", published), null);                 // not published
  assert.equal(matchPublishedSlug("", published), null);
  assert.equal(matchPublishedSlug("Villa Orion", ["villa-orion"]), "villa-orion");   // array also accepted
});

test("kebab normalizes case, accents, punctuation and spacing", () => {
  assert.equal(kebab("  Vila Façade & Co. "), "vila-facade-co");
  assert.equal(kebab("Quinta do Lago"), "quinta-do-lago");
  assert.equal(kebab(null), "");
});

// ── cover photos (og:image parsed from the live property page; fetch lives in store) ──

test("parseOgImage reads og:image across attribute orders and quote styles", () => {
  // property before content
  assert.equal(parseOgImage(`<meta property="og:image" content="https://sales.blue-sky-villas.com/og/bsv-om-01-01.jpg">`),
    "https://sales.blue-sky-villas.com/og/bsv-om-01-01.jpg");
  // content before property
  assert.equal(parseOgImage(`<meta content='https://sales.blue-sky-villas.com/og/51b87dc0f11ce6fbm2.jpg' property='og:image'/>`),
    "https://sales.blue-sky-villas.com/og/51b87dc0f11ce6fbm2.jpg");
  // extra attributes interleaved, plus a non-matching meta before it
  const html = `<head><meta charset="utf-8"><meta name="description" content="x">
    <meta data-rh="true" property="og:image" data-x="1" content="/og/bsv-om-03-01.jpg"></head>`;
  assert.equal(parseOgImage(html), "https://sales.blue-sky-villas.com/og/bsv-om-03-01.jpg"); // relative → absolutized
});

test("parseOgImage: name= and twitter:image fallbacks, and misses", () => {
  assert.equal(parseOgImage(`<meta name="og:image" content="https://x.test/a.jpg">`), "https://x.test/a.jpg");
  assert.equal(parseOgImage(`<meta name="twitter:image" content="https://x.test/t.jpg">`), "https://x.test/t.jpg");
  assert.equal(parseOgImage(`<meta property="og:title" content="no image here">`), null);
  assert.equal(parseOgImage(``), null);
  assert.equal(parseOgImage(null), null);
});

test("parseOgImage treats the site's generic /og.jpg fallback as no cover", () => {
  assert.equal(parseOgImage(`<meta property="og:image" content="https://sales.blue-sky-villas.com/og.jpg">`), null);
  assert.equal(parseOgImage(`<meta property="og:image" content="/og.jpg">`), null);
});

test("normalizeListing: coverPhoto is the fotos URL, else null (og:image enriches later)", () => {
  // fotos empty → null here (the store fills it from og:image for public listings)
  assert.equal(normalizeListing(villaOrion).coverPhoto, null);
  // a real fotos URL is used directly
  const withPhoto = normalizeListing({ ...villaOrion, fotos: ["https://cdn.x/hero.jpg"] });
  assert.equal(withPhoto.photo, "https://cdn.x/hero.jpg");
  assert.equal(withPhoto.coverPhoto, "https://cdn.x/hero.jpg");
});
