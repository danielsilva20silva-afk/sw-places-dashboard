import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fetchNewsletterList, groupByLanguage, filterByLang, newsletterRecipients,
  audienceLabel, normalizeLang, parseSubscriber, reasonForStatus, newsletterFooter,
  NEWSLETTER_LANGS, TEST_UNSUBSCRIBE_URL, NEWSLETTER_FOOTER_NOTE, NEWSLETTER_UNSUBSCRIBE_LABEL,
} from "./newsletterList.js";
import { renderCampaignEmail } from "./emailTemplate.js";

// A fake Response good enough for the adapter (status, ok, json()).
function resp(status, body, { throwJson = false } = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => {
      if (throwJson) throw new SyntaxError("Unexpected token < in JSON");
      return body;
    },
  };
}
// A fetch stub that records the call and returns the given response (or throws).
function stubFetch(response, { reject = false } = {}) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, opts });
    if (reject) throw new Error("ECONNREFUSED");
    return response;
  };
  return Object.assign(fn, { calls });
}

const OK_BODY = {
  estado: "ok",
  total: 4,
  subscritores: [
    { email: "a@x.com", lingua: "en", cancelar: "https://sales.blue-sky-villas.com/api/subscricao?cancelar=TA&l=en" },
    { email: "b@x.com", lingua: "pt", cancelar: "https://sales.blue-sky-villas.com/api/subscricao?cancelar=TB&l=pt" },
    { email: "c@x.com", lingua: "en", cancelar: "https://sales.blue-sky-villas.com/api/subscricao?cancelar=TC&l=en" },
    { email: "d@x.com", lingua: "de", cancelar: "https://sales.blue-sky-villas.com/api/subscricao?cancelar=TD&l=de" },
  ],
};

// ── fetch: success ──
test("fetchNewsletterList parses a successful response and sends the secret header", async () => {
  const f = stubFetch(resp(200, OK_BODY));
  const out = await fetchNewsletterList(f, { url: "https://host/api/lista", secret: "SEKRET" });
  assert.equal(out.ok, true);
  assert.equal(out.reason, null);
  assert.equal(out.subscribers.length, 4);
  assert.deepEqual(out.subscribers[0], { email: "a@x.com", lingua: "en", cancelar: "https://sales.blue-sky-villas.com/api/subscricao?cancelar=TA&l=en" });
  // Secret travels only in the documented header, never in the URL.
  assert.equal(f.calls[0].opts.headers["x-lista-secret"], "SEKRET");
  assert.ok(!f.calls[0].url.includes("SEKRET"));
});

test("fetchNewsletterList drops entries missing an email or a cancelar link", async () => {
  const body = { estado: "ok", total: 3, subscritores: [
    { email: "ok@x.com", lingua: "en", cancelar: "https://s/c?x=1" },
    { email: "", lingua: "en", cancelar: "https://s/c?x=2" },      // no email
    { email: "no-token@x.com", lingua: "pt", cancelar: "" },        // no cancelar
  ] };
  const out = await fetchNewsletterList(stubFetch(resp(200, body)), { url: "u", secret: "s" });
  assert.equal(out.ok, true);
  assert.deepEqual(out.subscribers.map((s) => s.email), ["ok@x.com"]);
});

// ── fetch: error states, each by its own HTTP code ──
test("fetchNewsletterList classifies 401 → nao-autorizado", async () => {
  const out = await fetchNewsletterList(stubFetch(resp(401, { estado: "nao-autorizado" })), { url: "u", secret: "s" });
  assert.deepEqual(out, { ok: false, reason: "nao-autorizado", status: 401, subscribers: [] });
});
test("fetchNewsletterList classifies 500 → sem-base", async () => {
  const out = await fetchNewsletterList(stubFetch(resp(500, { estado: "sem-base" })), { url: "u", secret: "s" });
  assert.deepEqual(out, { ok: false, reason: "sem-base", status: 500, subscribers: [] });
});
test("fetchNewsletterList classifies 503 → base-indisponivel", async () => {
  const out = await fetchNewsletterList(stubFetch(resp(503, { estado: "base-indisponivel" })), { url: "u", secret: "s" });
  assert.deepEqual(out, { ok: false, reason: "base-indisponivel", status: 503, subscribers: [] });
});
test("fetchNewsletterList maps a network error → network, no throw", async () => {
  const out = await fetchNewsletterList(stubFetch(null, { reject: true }), { url: "u", secret: "s" });
  assert.deepEqual(out, { ok: false, reason: "network", status: 0, subscribers: [] });
});
test("fetchNewsletterList maps malformed JSON (parse throws) → malformed", async () => {
  const out = await fetchNewsletterList(stubFetch(resp(200, null, { throwJson: true })), { url: "u", secret: "s" });
  assert.deepEqual(out, { ok: false, reason: "malformed", status: 200, subscribers: [] });
});
test("fetchNewsletterList treats a wrong-shape 200 body as malformed", async () => {
  const out = await fetchNewsletterList(stubFetch(resp(200, { estado: "ok", subscritores: "nope" })), { url: "u", secret: "s" });
  assert.equal(out.ok, false);
  assert.equal(out.reason, "malformed");
});
test("fetchNewsletterList short-circuits when url or secret is missing (never calls fetch)", async () => {
  const f = stubFetch(resp(200, OK_BODY));
  const out = await fetchNewsletterList(f, { url: "", secret: "s" });
  assert.deepEqual(out, { ok: false, reason: "not-configured", status: 0, subscribers: [] });
  assert.equal(f.calls.length, 0);
});
test("reasonForStatus falls back to http-<status> for undocumented codes", () => {
  assert.equal(reasonForStatus(418), "http-418");
  assert.equal(reasonForStatus(404), "http-404");
});

// ── language grouping ──
test("groupByLanguage counts the four known languages and a total", () => {
  const { subscribers } = { subscribers: OK_BODY.subscritores.map(parseSubscriber) };
  assert.deepEqual(groupByLanguage(subscribers), { total: 4, byLanguage: { en: 2, pt: 1, fr: 0, de: 1 } });
});
test("groupByLanguage counts unknown languages in total but in no bucket", () => {
  const subs = [
    { email: "a", lingua: "en", cancelar: "c" },
    { email: "b", lingua: "es", cancelar: "c" }, // unknown → total only
  ];
  assert.deepEqual(groupByLanguage(subs), { total: 2, byLanguage: { en: 1, pt: 0, fr: 0, de: 0 } });
});
test("groupByLanguage tolerates empty / missing input", () => {
  assert.deepEqual(groupByLanguage([]), { total: 0, byLanguage: { en: 0, pt: 0, fr: 0, de: 0 } });
  assert.deepEqual(groupByLanguage(undefined), { total: 0, byLanguage: { en: 0, pt: 0, fr: 0, de: 0 } });
});

test("normalizeLang accepts the four, rejects anything else", () => {
  for (const l of NEWSLETTER_LANGS) assert.equal(normalizeLang(l.toUpperCase()), l);
  assert.equal(normalizeLang(""), null);
  assert.equal(normalizeLang("all"), null);
  assert.equal(normalizeLang("es"), null);
  assert.equal(normalizeLang(undefined), null);
});

// ── send-path rule: own cancelar link, no suppression, correct filtering ──
test("newsletterRecipients gives each recipient its OWN cancelar link, verbatim", () => {
  const subs = OK_BODY.subscritores.map(parseSubscriber);
  const recips = newsletterRecipients(subs);
  assert.equal(recips.length, 4);
  for (const sub of subs) {
    const r = recips.find((x) => x.email === sub.email);
    assert.equal(r.unsubscribeUrl, sub.cancelar); // verbatim, per recipient
  }
});

test("newsletterRecipients does NOT run recipients through any suppression list", () => {
  // Even if some subscriber emails coincide with 'suppressed' dashboard leads, the
  // newsletter path has no suppression step: all subscribers come through. The site DB
  // is the single source of truth — our suppression table is irrelevant here.
  const subs = OK_BODY.subscritores.map(parseSubscriber);
  const recips = newsletterRecipients(subs, { lang: "" });
  assert.deepEqual(recips.map((r) => r.email).sort(), ["a@x.com", "b@x.com", "c@x.com", "d@x.com"]);
  // Passing a would-be suppression set as a stray arg changes nothing — the signature
  // only reads { lang }, so there is nowhere for suppression to enter.
  const withStray = newsletterRecipients(subs, { lang: "", suppressed: new Set(["a@x.com", "b@x.com"]) });
  assert.equal(withStray.length, 4);
});

test("newsletterRecipients filters by language when one is given", () => {
  const subs = OK_BODY.subscritores.map(parseSubscriber);
  assert.deepEqual(newsletterRecipients(subs, { lang: "en" }).map((r) => r.email), ["a@x.com", "c@x.com"]);
  assert.deepEqual(newsletterRecipients(subs, { lang: "de" }).map((r) => r.email), ["d@x.com"]);
  assert.deepEqual(newsletterRecipients(subs, { lang: "fr" }).map((r) => r.email), []);
});

test("newsletterRecipients carries each subscriber's language (for the localized footer)", () => {
  const subs = OK_BODY.subscritores.map(parseSubscriber);
  const recips = newsletterRecipients(subs);
  assert.deepEqual(recips.find((r) => r.email === "b@x.com"), {
    email: "b@x.com", unsubscribeUrl: "https://sales.blue-sky-villas.com/api/subscricao?cancelar=TB&l=pt", lingua: "pt",
  });
});

// ── localized newsletter footer, all four languages ──
test("newsletterFooter returns the right reason line + unsubscribe label per language", () => {
  for (const l of NEWSLETTER_LANGS) {
    assert.deepEqual(newsletterFooter(l), { footerNote: NEWSLETTER_FOOTER_NOTE[l], unsubscribeLabel: NEWSLETTER_UNSUBSCRIBE_LABEL[l] });
  }
  // Spot-check the exact strings.
  assert.equal(newsletterFooter("en").footerNote, "You're receiving this because you subscribed to updates from Blue Sky Villas.");
  assert.equal(newsletterFooter("pt").footerNote, "Recebe este email porque subscreveu as novidades da Blue Sky Villas.");
  assert.equal(newsletterFooter("fr").footerNote, "Vous recevez cet email car vous êtes inscrit aux nouvelles de Blue Sky Villas.");
  assert.equal(newsletterFooter("de").footerNote, "Sie erhalten diese E-Mail, weil Sie die Neuigkeiten von Blue Sky Villas abonniert haben.");
  assert.deepEqual(NEWSLETTER_UNSUBSCRIBE_LABEL, { en: "Unsubscribe", pt: "Cancelar subscrição", fr: "Se désinscrire", de: "Abbestellen" });
});

test("newsletterFooter falls back to English for unknown/missing language", () => {
  assert.equal(newsletterFooter("es").footerNote, NEWSLETTER_FOOTER_NOTE.en);
  assert.equal(newsletterFooter("").unsubscribeLabel, "Unsubscribe");
  assert.equal(newsletterFooter(undefined).footerNote, NEWSLETTER_FOOTER_NOTE.en);
});

// ── end-to-end rendering: newsletter footer localized, lead footer unchanged ──
test("rendered newsletter email localizes the footer and keeps each recipient's cancelar href", () => {
  const subs = OK_BODY.subscritores.map(parseSubscriber);
  for (const r of newsletterRecipients(subs)) {
    const { html, text } = renderCampaignEmail({ subject: "s", unsubscribeUrl: r.unsubscribeUrl, ...newsletterFooter(r.lingua) });
    const { footerNote, unsubscribeLabel } = newsletterFooter(r.lingua);
    assert.ok(html.includes(footerNote), `HTML footer for ${r.lingua}`);
    assert.ok(text.includes(footerNote), `text footer for ${r.lingua}`);
    assert.ok(html.includes(`>${unsubscribeLabel}</a>`), `HTML unsubscribe label for ${r.lingua}`);
    // Never the lead-segment wording, and the href is the subscriber's own cancelar URL.
    assert.ok(!html.includes("enquired about properties"));
    assert.ok(html.includes(`href="${r.unsubscribeUrl}"`));
  }
});

test("a newsletter test send uses the EN wording with the token-free site link", () => {
  // Test path: lingua is absent → EN fallback; link is the safe site root (no token).
  const { html } = renderCampaignEmail({ subject: "s", unsubscribeUrl: TEST_UNSUBSCRIBE_URL, ...newsletterFooter(undefined) });
  assert.ok(html.includes(NEWSLETTER_FOOTER_NOTE.en));
  assert.ok(html.includes(">Unsubscribe</a>"));
  assert.ok(html.includes(`href="${TEST_UNSUBSCRIBE_URL}"`));
  assert.ok(!/cancelar=/.test(html));
});

test("a lead-segment email keeps the original wording (no newsletter footer applied)", () => {
  const { html, text } = renderCampaignEmail({ subject: "s", unsubscribeUrl: "https://dash/api/brandon-store?resource=unsubscribe&id=42&t=abc" });
  assert.ok(html.includes("enquired about properties with Brandon van Riet"));
  assert.ok(text.includes("enquired about properties with Brandon van Riet"));
  // And none of the newsletter reason lines leak in.
  for (const l of NEWSLETTER_LANGS) assert.ok(!html.includes(NEWSLETTER_FOOTER_NOTE[l]));
});

test("filterByLang treats blank/unknown language as 'all'", () => {
  const subs = OK_BODY.subscritores.map(parseSubscriber);
  assert.equal(filterByLang(subs, "").length, 4);
  assert.equal(filterByLang(subs, "xx").length, 4);
  assert.equal(filterByLang(subs, "pt").length, 1);
});

test("TEST_UNSUBSCRIBE_URL is the site root, carries no token", () => {
  assert.equal(TEST_UNSUBSCRIBE_URL, "https://sales.blue-sky-villas.com");
  assert.ok(!/cancelar=/.test(TEST_UNSUBSCRIBE_URL));
});

test("audienceLabel names the language or 'All languages'", () => {
  assert.equal(audienceLabel("en"), "Newsletter — EN");
  assert.equal(audienceLabel("DE"), "Newsletter — DE");
  assert.equal(audienceLabel(""), "Newsletter — All languages");
  assert.equal(audienceLabel("es"), "Newsletter — All languages");
});
