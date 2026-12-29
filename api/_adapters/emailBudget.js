// Pure budget math for the global daily email send budget (campaign drip + automation
// sends + test/newsletter sends, counted per Europe/Lisbon calendar day). No I/O — the
// caller supplies today's send count and the queue depth; these functions decide how
// much may still go out. Unit-tested in emailBudget.test.mjs (incl. DST day rollover).
//
// Why a global daily budget: the Resend account is on the free tier (~100/day) and the
// sending domain is new, so large blasts risk both the daily cap and spam-folder
// reputation. Lead-segment campaigns are queued and drip-fed; automations have priority
// within the day's budget; the website-newsletter audience is refused upfront when it
// would exceed what's left (it is never queued — no subscriber persistence).

export const DEFAULT_DAILY_BUDGET = 80; // emails/day across ALL real sends (Europe/Lisbon)
export const CAMPAIGN_DRAIN_CAP = 40;   // max campaign-drip sends drained per tick run (bounded)

// Europe/Lisbon calendar-day key "YYYY-MM-DD" for a timestamp (ms). Uses Intl so DST
// (WET↔WEST) is handled by the platform tz database — the budget rolls over at LOCAL
// midnight, not UTC midnight. "" for a non-finite input.
export function lisbonDayKey(ms) {
  const t = Number(ms);
  if (!Number.isFinite(t)) return "";
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(t));
}

const clampInt = (v) => Math.max(0, Math.floor(Number(v) || 0));

// How many of today's budget are still available.
export function remainingBudget(dailyBudget, sentToday) {
  return Math.max(0, clampInt(dailyBudget) - clampInt(sentToday));
}

// How many queued campaign emails to drain this run: bounded by what's queued, the
// remaining daily budget, and the per-run cap.
export function drainCount({ queued, remaining, perRunCap = CAMPAIGN_DRAIN_CAP } = {}) {
  return Math.min(clampInt(queued), clampInt(remaining), clampInt(perRunCap));
}

// Campaign-drip budget AFTER automation sends in the same tick run — automations have
// priority, so the campaign queue only gets what's left of today's budget, capped per
// run. (remaining = today's remaining budget BEFORE this run's automation sends.)
export function campaignBudgetAfterAutomations({ remaining, automationSent, perRunCap = CAMPAIGN_DRAIN_CAP } = {}) {
  return Math.max(0, Math.min(clampInt(perRunCap), clampInt(remaining) - clampInt(automationSent)));
}

// The website-newsletter audience is NOT queued (the no-persistence rule for subscribers
// stands) — so it must fit in what's left of today's budget. Refuse upfront otherwise,
// with a message that tells Brandon how to proceed.
export function newsletterRefusal({ recipientCount, remaining } = {}) {
  const n = clampInt(recipientCount);
  const r = clampInt(remaining);
  if (n > r) {
    return { ok: false, message: `${n} subscribers but only ${r} sends left today — try a smaller language bucket or raise the budget.` };
  }
  return { ok: true };
}

// Whole days a queued campaign of `recipientCount` will take at `dailyBudget`/day (≥1),
// for the composer's "Will send over ~N days" line.
export function estimateDripDays(recipientCount, dailyBudget) {
  const n = clampInt(recipientCount);
  const b = clampInt(dailyBudget);
  if (n <= 0 || b <= 0) return 1;
  return Math.max(1, Math.ceil(n / b));
}
