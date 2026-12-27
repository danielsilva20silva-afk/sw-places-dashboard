import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeListing, normalizeListings, marketStatus, listingSlug, listingUrl,
  listingPhoto, listingArea, segmentTargets, autoMatchListings, listingToCampaignProperty,
  coverPhotoFromCode,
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

const pool = normalizeListings([villaOrion, apartmentLeo, casaCorvus, villaTaurus, villaAries, villaJasmine, sutaya]);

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

test("autoMatch limit + ordering (price desc), list segment returns any public on-market", () => {
  const all = autoMatchListings(pool, { key: "list:all" }, { limit: 3 });
  assert.equal(all.length, 3);
  // priced descending
  assert.ok(all[0].price >= all[1].price && all[1].price >= all[2].price);
  assert.equal(all[0].code, "BSV-003"); // Villa Orion, the most expensive on-market
});

test("listingToCampaignProperty maps to the email template property shape", () => {
  const p = listingToCampaignProperty(normalizeListing(apartmentLeo));
  assert.equal(p.title, "Apartment Leo");
  assert.equal(p.price, "€1,100,000");
  assert.equal(p.location, "Quarteira");
  assert.equal(p.link, "https://sales.blue-sky-villas.com/property/apartment-leo");
  assert.equal(listingToCampaignProperty(normalizeListing(sutaya)).price, "Price on request");
});

// ── cover photos (derived from the listing code when fotos is empty) ─────────────

test("coverPhotoFromCode builds the verified live-site cover path (lowercase, -01-1600)", () => {
  assert.equal(coverPhotoFromCode("BSV-OM-03"), "https://sales.blue-sky-villas.com/images/properties/bsv-om-03/bsv-om-03-01-1600.webp");
  assert.equal(coverPhotoFromCode("  bsv-om-05 "), "https://sales.blue-sky-villas.com/images/properties/bsv-om-05/bsv-om-05-01-1600.webp");
  assert.equal(coverPhotoFromCode("BSV-OM-03", 2400), "https://sales.blue-sky-villas.com/images/properties/bsv-om-03/bsv-om-03-01-2400.webp");
  assert.equal(coverPhotoFromCode(""), null);
  assert.equal(coverPhotoFromCode(null), null);
});

test("normalizeListing: coverPhoto falls back to the code-derived cover when fotos empty", () => {
  // fotos empty → derive from codigo
  assert.equal(normalizeListing(villaOrion).coverPhoto, "https://sales.blue-sky-villas.com/images/properties/bsv-003/bsv-003-01-1600.webp");
  // a real fotos URL wins over the derived cover (first choice preserved)
  const withPhoto = normalizeListing({ ...villaOrion, fotos: ["https://cdn.x/hero.jpg"] });
  assert.equal(withPhoto.photo, "https://cdn.x/hero.jpg");
  assert.equal(withPhoto.coverPhoto, "https://cdn.x/hero.jpg");
  // no code and no fotos → null (card shows placeholder)
  assert.equal(normalizeListing({ id: 9, codigo: null, fotos: [] }).coverPhoto, null);
});

test("listingToCampaignProperty carries the cover photo for the email card", () => {
  assert.equal(listingToCampaignProperty(normalizeListing(apartmentLeo)).photo,
    "https://sales.blue-sky-villas.com/images/properties/bsv-002/bsv-002-01-1600.webp");
});
