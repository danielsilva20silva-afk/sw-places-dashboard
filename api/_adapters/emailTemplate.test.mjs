import { test } from "node:test";
import assert from "node:assert/strict";
import { renderCampaignEmail } from "./emailTemplate.js";

// Pull the price fragment out of each part so we can assert HTML and text agree.
const prop = (price) => ({ title: "Villa Paradiso", price, location: "Goldra", link: "https://sales.blue-sky-villas.com/property/villa-paradiso" });
const textPriceLine = (text) => text.split("\n").find((l) => l.startsWith("Villa Paradiso")) || "";

test("email price is grouped and identical in HTML and text (the plain-text bug)", () => {
  for (const [input, expected] of [
    [2495000, "€2,495,000"],        // raw number
    ["€2495000", "€2,495,000"],     // separator-less string (the reported symptom)
    ["2495000", "€2,495,000"],      // bare digits
    ["€2,495,000", "€2,495,000"],   // already formatted → unchanged (idempotent)
  ]) {
    const { html, text } = renderCampaignEmail({ subject: "x", properties: [prop(input)], unsubscribeUrl: "https://x/u" });
    assert.ok(html.includes(expected), `HTML should show ${expected} for ${JSON.stringify(input)}`);
    assert.ok(textPriceLine(text).includes(expected), `text should show ${expected} for ${JSON.stringify(input)}`);
    assert.ok(!text.includes("€2495000"), `text must not show the ungrouped price for ${JSON.stringify(input)}`);
  }
});

test("non-numeric prices pass through untouched in both parts", () => {
  const { html, text } = renderCampaignEmail({ subject: "x", properties: [prop("Price on request")], unsubscribeUrl: "https://x/u" });
  assert.ok(html.includes("Price on request"));
  assert.ok(textPriceLine(text).includes("Price on request"));
  // an empty price simply omits the price, no "€" injected
  const blank = renderCampaignEmail({ subject: "x", properties: [prop("")], unsubscribeUrl: "https://x/u" });
  assert.ok(textPriceLine(blank.text).startsWith("Villa Paradiso — Goldra"));
});

test("a property with no link renders without the View property CTA (off-site safe)", () => {
  const { html, text } = renderCampaignEmail({ subject: "x", properties: [{ title: "Casa X", price: 900000, location: "Loulé", link: "" }], unsubscribeUrl: "https://x/u" });
  assert.ok(!html.includes("View property"));
  assert.ok(!text.includes("View property:"));
});

test("default footer keeps the lead-segment wording in HTML and text", () => {
  const { html, text } = renderCampaignEmail({ subject: "x", unsubscribeUrl: "https://x/u" });
  const lead = "You're receiving this because you enquired about properties with Brandon van Riet.";
  assert.ok(html.includes(lead));
  assert.ok(text.includes(lead));
  assert.ok(html.includes(">Unsubscribe</a>"));
  assert.ok(text.includes("Unsubscribe: https://x/u"));
});

test("a custom footerNote + unsubscribeLabel are used verbatim, href unchanged", () => {
  const note = "Vous recevez cet email car vous êtes inscrit aux nouvelles de Blue Sky Villas.";
  const { html, text } = renderCampaignEmail({
    subject: "x", unsubscribeUrl: "https://sales.blue-sky-villas.com/api/subscricao?cancelar=TOK&l=fr",
    footerNote: note, unsubscribeLabel: "Se désinscrire",
  });
  // Reason line localized…
  assert.ok(html.includes(note));
  assert.ok(text.includes(note));
  // …the lead wording is gone…
  assert.ok(!html.includes("enquired about properties"));
  // …the link label localized, and the href stays the recipient's own cancelar URL.
  assert.ok(html.includes(">Se désinscrire</a>"));
  assert.ok(html.includes('href="https://sales.blue-sky-villas.com/api/subscricao?cancelar=TOK&l=fr"'));
  assert.ok(text.includes("Se désinscrire: https://sales.blue-sky-villas.com/api/subscricao?cancelar=TOK&l=fr"));
});

test("footer text is HTML-escaped in the HTML part", () => {
  const { html } = renderCampaignEmail({ subject: "x", unsubscribeUrl: "https://x/u", footerNote: "A & B <ok>", unsubscribeLabel: "Q&A" });
  assert.ok(html.includes("A &amp; B &lt;ok&gt;"));
  assert.ok(html.includes(">Q&amp;A</a>"));
});
