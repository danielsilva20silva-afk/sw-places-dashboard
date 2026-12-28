// Server-side client config, selected by process.env.CLIENT (default "swplaces").
// NOTE: this is a SEPARATE variable from the frontend's VITE_CLIENT. Both must be
// set to the same client key per deployment (VITE_CLIENT drives the built UI,
// CLIENT drives the API). An unknown CLIENT throws so a misconfig fails loud.
const CLIENT = process.env.CLIENT || "swplaces";

const CONFIGS = {
  swplaces: { dataSource: "sheets", followups: false, dedupe: false, templates: false, actions: false, archive: false, classSuggest: false, followupCadence: false, adsInsights: false, notifications: true },
  // Brandon merges two lead sources: Supabase (landing page) is primary; the
  // Meta Ads Instant Forms Google Sheet is secondary. Order matters — the first
  // source is the primary (owns addLead). See api/_adapters/composite.js.
  // followups: Google Calendar "Schedule follow-up" feature (api/follow-ups.js).
  // dedupe + templates: brandon-only Supabase features served by one function,
  // api/brandon-store.js (?resource=links | ?resource=templates), to stay within
  // Vercel's 12-function cap. templates powers the "Meta Leads Notifier" Apps
  // Script, which reads active templates via a token.
  // actions: per-lead next-action tracking (api/brandon-store.js?resource=actions).
  // archive: hide leads from the working list without deleting — works for Meta
  // leads too (Meta owns those rows) (api/brandon-store.js?resource=archive).
  // classSuggest: frontend-only — suggested A/B/C from the Meta form's Intent
  // answer (the Meta adapter maps Area/Intent unconditionally; this flag just
  // gates the suggestion UI so other clients stay untouched). Kept here too so
  // both config systems declare it.
  // followupCadence: frontend-only — derived follow-up cadence engine + "Due today"
  // panel (src/followups.js). Separate from `followups` (legacy calendar scheduler)
  // so the two toggle independently; when on, it also hides the legacy Upcoming card.
  // adsInsights: the "Ads" page — Meta Ads creative performance joined with our
  // lead-quality data (api/brandon-store.js?resource=ads-insights). Reads the Meta
  // token from Supabase app_config; off for every other client.
  // emailsEnabled: the Emails feature (audience segments + manual broadcast
  // campaigns via Resend + one-click unsubscribe/suppression), served by
  // api/brandon-store.js (?resource=email-campaigns | email-suppression |
  // email-send | email-segments | unsubscribe). Off for every other client.
  // propertiesEnabled: the "Properties" page — live Blue Sky Villas listings from the
  // external read-only Neon DB (api/brandon-store.js?resource=properties, SELECT-only).
  // Needs env NEON_LISTINGS_URL; degrades gracefully when unset. Off for other clients.
  // contentEnabled: the "Content" page — Brandon's posting calendar proxied
  // from Silva OS (api/brandon-store.js?resource=content-calendar; edits: content-update). Needs env
  // SILVA_OS_FEED_URL + SILVA_OS_FEED_TOKEN; degrades gracefully. Off for other clients.
  brandon: { dataSource: "composite", sources: ["supabase", "metaLeadsSheet"], followups: true, dedupe: true, templates: true, actions: true, archive: true, classSuggest: true, followupCadence: true, adsInsights: true, emailsEnabled: true, propertiesEnabled: true, contentEnabled: true, notifications: false },
};

const serverConfig = CONFIGS[CLIENT];
if (!serverConfig) throw new Error(`Unknown CLIENT: ${CLIENT}`);

export default serverConfig;
export { CLIENT };
