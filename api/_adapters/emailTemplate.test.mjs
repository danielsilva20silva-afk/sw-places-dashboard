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
