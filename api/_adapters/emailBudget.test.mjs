import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_DAILY_BUDGET, CAMPAIGN_DRAIN_CAP,
  lisbonDayKey, remainingBudget, drainCount, campaignBudgetAfterAutomations,
  newsletterRefusal, estimateDripDays,
} from "./emailBudget.js";

test("constants", () => {
  assert.equal(DEFAULT_DAILY_BUDGET, 80);
  assert.equal(CAMPAIGN_DRAIN_CAP, 40);
});

test("lisbonDayKey — winter (WET = UTC+0), no offset", () => {
  // In January Lisbon is UTC+0, so UTC time == local time.
  assert.equal(lisbonDayKey(Date.parse("2025-01-15T23:30:00Z")), "2025-01-15");
  assert.equal(lisbonDayKey(Date.parse("2025-01-15T00:30:00Z")), "2025-01-15");
});

test("lisbonDayKey — summer (WEST = UTC+1) rolls the day over at LOCAL midnight", () => {
  // In July Lisbon is UTC+1. 22:30Z → 23:30 local (same day); 23:30Z → 00:30 local (next day).
  assert.equal(lisbonDayKey(Date.parse("2025-07-15T22:30:00Z")), "2025-07-15");
  assert.equal(lisbonDayKey(Date.parse("2025-07-15T23:30:00Z")), "2025-07-16");
  // And 23:30 LOCAL in summer is 22:30Z — still the same local day.
  assert.equal(lisbonDayKey(Date.parse("2025-07-16T00:30:00Z")), "2025-07-16");
});

test("lisbonDayKey — invalid input → empty string", () => {
  assert.equal(lisbonDayKey(NaN), "");
  assert.equal(lisbonDayKey("not a number"), "");
});

test("remainingBudget clamps and floors", () => {
  assert.equal(remainingBudget(80, 0), 80);
  assert.equal(remainingBudget(80, 30), 50);
  assert.equal(remainingBudget(80, 80), 0);
  assert.equal(remainingBudget(80, 100), 0); // never negative
  assert.equal(remainingBudget(80.9, 10.9), 70); // floored
  assert.equal(remainingBudget(-5, 0), 0);
});

test("drainCount is the min of queued / remaining / per-run cap", () => {
  assert.equal(drainCount({ queued: 200, remaining: 80, perRunCap: 40 }), 40); // cap binds
  assert.equal(drainCount({ queued: 200, remaining: 10, perRunCap: 40 }), 10); // remaining binds
  assert.equal(drainCount({ queued: 3, remaining: 80, perRunCap: 40 }), 3);    // queue binds
  assert.equal(drainCount({ queued: 0, remaining: 80, perRunCap: 40 }), 0);
  assert.equal(drainCount({ queued: 200, remaining: 0, perRunCap: 40 }), 0);   // budget exhausted
  assert.equal(drainCount({ queued: 50, remaining: 50 }), CAMPAIGN_DRAIN_CAP); // default cap
});

test("campaignBudgetAfterAutomations — automations have priority", () => {
  // 80 left, automations used 25 → 55 left, capped at 40.
  assert.equal(campaignBudgetAfterAutomations({ remaining: 80, automationSent: 25, perRunCap: 40 }), 40);
  // 30 left, automations used 25 → only 5 left for campaigns.
  assert.equal(campaignBudgetAfterAutomations({ remaining: 30, automationSent: 25, perRunCap: 40 }), 5);
  // Automations consumed everything → nothing for campaigns.
  assert.equal(campaignBudgetAfterAutomations({ remaining: 10, automationSent: 25, perRunCap: 40 }), 0);
  assert.equal(campaignBudgetAfterAutomations({ remaining: 0, automationSent: 0, perRunCap: 40 }), 0);
  // No automation sends → full remaining up to the cap.
  assert.equal(campaignBudgetAfterAutomations({ remaining: 100, automationSent: 0, perRunCap: 40 }), 40);
});

test("newsletterRefusal blocks oversized sends with a clear message", () => {
  const blocked = newsletterRefusal({ recipientCount: 100, remaining: 80 });
  assert.equal(blocked.ok, false);
  assert.match(blocked.message, /100 subscribers but only 80 sends left today/);
  assert.match(blocked.message, /smaller language bucket or raise the budget/);
});

test("newsletterRefusal allows a send that fits (incl. exactly at the limit)", () => {
  assert.deepEqual(newsletterRefusal({ recipientCount: 50, remaining: 80 }), { ok: true });
  assert.deepEqual(newsletterRefusal({ recipientCount: 80, remaining: 80 }), { ok: true }); // == is fine
  assert.deepEqual(newsletterRefusal({ recipientCount: 0, remaining: 0 }), { ok: true });
});

test("estimateDripDays — whole days at the daily rate, floored to ≥1", () => {
  assert.equal(estimateDripDays(220, 80), 3);  // ceil(220/80) = 3
  assert.equal(estimateDripDays(80, 80), 1);
  assert.equal(estimateDripDays(81, 80), 2);
  assert.equal(estimateDripDays(0, 80), 1);    // never 0
  assert.equal(estimateDripDays(50, 0), 1);    // guard div-by-zero
});
