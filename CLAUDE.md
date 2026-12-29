# CLAUDE.md

Rules an agent must follow before touching this repo. These are hard rules with
reasons — read them first. Verify anything uncertain against the code; do not guess.

## 1. One repo, two deployments — never break either

This single `main` builds **two independent Vercel projects**: `brandon-dashboard`
(client `brandon`, English) and `sw-places-dashboard` (client `swplaces`, Portuguese).
The client is chosen at build/run time by **two separate env vars that must match per
deployment**: `VITE_CLIENT` drives the built UI ([src/config/index.js](src/config/index.js)),
`CLIENT` drives the API ([api/_config.js](api/_config.js)). Both default to `swplaces`;
an unknown value throws on purpose so a misconfig fails loud.

- **Every change must keep BOTH production builds green and leave swplaces behaviorally
  unchanged** unless the task explicitly asks to change swplaces. New behavior is
  brandon-only by default.
- Achieve this by **gating**, never by branching the codebase: `hasFeature("x")` on the
  frontend (missing key = false), `serverConfig.x` on the backend. For styling, use inline
  `var(--token, <literal>)` fallbacks so swplaces renders identically.
- Before every push: full test suite + **both** builds + no new lint errors (see §7).

## 2. `api/` is AT the Vercel Hobby 12-function cap — do not add a function

Every top-level `api/*.js` whose name does **not** start with `_` becomes a serverless
function. There are currently **exactly 12** (`admin-backfill-usernames`, `ai-reply`,
`brandon-store`, `calendar`, `conversations`, `convert-lead`, `follow-ups`,
`generate-newsletter`, `leads`, `log-flow-message`, `recover-conversation`, `toggle-ana`).
Adding a 13th breaks deployment on the Hobby plan.

- **Never add a new file under `api/` that becomes a function.** New backend work = a new
  `?resource=` branch on [api/brandon-store.js](api/brandon-store.js) (the multiplexed
  store) or the right existing function.
- Pure logic goes in **`api/_adapters/*`** with **injected dependencies** (supabase, fetch,
  sheets passed in) and **unit tests**. Leading-underscore files/folders (`_adapters/`,
  `_tests/`, `_config.js`, …) are never functions, so they are safe to add.
- Several adapters are imported by **both** frontend and backend (e.g. `contentUpdate`,
  `contentNotes`, `emailSegments`, `listings`). Keep those pure and browser-safe — no
  `node:` imports, no `process`/`Buffer` at module top. Backend-only helpers (crypto,
  webhooks) stay out of the shared ones.

## 3. FROZEN FILES — do not modify

[api/ai-reply.js](api/ai-reply.js) and [api/_ana-prompt.js](api/_ana-prompt.js) must not be
changed unless the task explicitly says to. They run Ana (the live Instagram auto-reply) and
are tuned in production; an unrelated edit here risks silent breakage of real conversations.

## 4. Client gating, language, theming

- **Feature flags** are declared per client in [src/config/brandon.js](src/config/brandon.js)
  / [src/config/swplaces.js](src/config/swplaces.js) (frontend) and in
  [api/_config.js](api/_config.js) (backend). Both systems must declare a flag for a feature,
  even a frontend-only one. Examples: `emailsEnabled`, `propertiesEnabled`, `contentEnabled`,
  `adsInsights`, `followups`, `dedupe`, `templates`, `actions`, `archive`.
- **UI language**: brandon is **English**, swplaces is **Portuguese**. Brandon text comes from
  the `labels` map in its config (keys mirror [src/labels.js](src/labels.js) defaults). Server
  messages branch on `CLIENT` (see `TEXT` in [api/_session.js](api/_session.js)). New
  user-facing strings must be English on brandon and Portuguese on swplaces.
- **Theming**: never hardcode a color that swplaces shares. Use `var(--token, <literal>)` so
  the literal is the swplaces value and the token overrides it only where brandon sets one.

## 5. Auth model — signed session on everything, except documented public endpoints

Sign-in is `POST /api/brandon-store?resource=session` → a signed 30-day Bearer token
([api/_session.js](api/_session.js)). **Every read and write, on both clients, requires it.**
Start any new function handler with `if (!allowRequest(req, res)) return;`; `brandon-store`
does this once for all resources via its `ownAuth` check. A test in
[api/_tests/session.test.mjs](api/_tests/session.test.mjs) **fails if a function is neither
protected nor on the exempt list** — keep it that way.

The only public endpoints, each with its own proof/secret:
- **`unsubscribe`** (brandon-store) — the per-lead HMAC link token is the proof.
- **`meta-pull`** (brandon-store) — header `x-pull-token` === its secret.
- **`automations-tick`** (brandon-store) — header `x-tick-secret` === `AUTOMATIONS_TICK_SECRET`.
- **`email-events`** (brandon-store) — Resend webhook, **Svix-verified** with
  `RESEND_WEBHOOK_SECRET` ([api/_adapters/resendWebhook.js](api/_adapters/resendWebhook.js)).
  A public receiver must never 500: missing secret → 503, any bad/unsigned request → 401.
- **`templates` GET with `?token=`** (brandon-store) — the Apps Script read token
  (`WA_TEMPLATES_TOKEN`); the POST still needs a session.
- **`ads-insights` GET** (brandon-store) — ad figures only, read-only.
- **swplaces landing-page lead POST** — `POST /api/leads` with no `Authorization` header, only
  on swplaces: contact fields only, add-only, nothing read back ([api/leads.js](api/leads.js)).
- **ManyChat receivers** — `ai-reply` (frozen) and `log-flow-message`, called by ManyChat.
- **`admin-backfill-usernames`** — header `x-admin-token`.

**Secrets are env-only, server-side, never shipped to the browser.** This repo and the built
bundle are public. Never hardcode, log, or leak: `DASHBOARD_SESSION_SECRET`, `DASHBOARD_USERS`,
`RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `AUTOMATIONS_TICK_SECRET`, `DAILY_EMAIL_BUDGET`,
`MANYCHAT_API_TOKEN`, `SILVA_OS_FEED_URL`, `SILVA_OS_FEED_TOKEN`, `NEON_LISTINGS_URL`. The
Silva OS feed's `portalUrl` must always be dropped (Brandon has no portal access). Never put a
user's email or personal details in any outbound request without explicit approval.

## 6. Supabase migrations — idempotent SQL by hand, code degrades gracefully

There is no migration runner. SQL is **appended to [api/_emails.sql](api/_emails.sql) as
idempotent statements** (`create table if not exists`, `alter table … add column if not
exists`) for the project owner to run **by hand** in the Supabase SQL editor. `.sql` files are
never loaded at runtime.

Therefore **code must work before its migration runs**: detect missing schema and degrade, do
not crash or hide data. The store has `isMissingTable()` / `isMissingColumn()` /
`isMissingSchema()` helpers; the pattern is: try the newest columns, fall back to the base
columns on a missing-column error, return `[]` (not an error) on a missing table, and only
reference a new column when a value is actually present. Features show a clear "not migrated"
notice rather than failing.

## 7. Workflow — feature branch, never merge, report; verify before every push

- Work on a **feature branch off `main`**. **Never merge.** Commit, push, and report.
- **Before every push**, all three must pass:
  - Full test suite:
    `node --test api/_adapters/*.test.mjs api/_tests/*.test.mjs src/*.test.mjs`
  - Both builds: `VITE_CLIENT=brandon npx vite build` **and** `VITE_CLIENT=swplaces npx vite build`
  - Lint with **no new errors**: `npx eslint .` (compare against baseline — a few
    pre-existing errors are accepted; do not add any).
- **Report format**: what was built; the **SQL to run** (if any); **env vars** needed; and
  **what to test on the preview** — plus an explicit note that swplaces is unaffected.
- Commit trailer: `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
  PR footer (only if a PR is opened): `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.

## 8. Env var gotcha (Vercel)

**Vercel env vars only apply to deployments created AFTER they are set.** Setting a secret and
expecting the current deployment to pick it up will not work — a new deployment must be
triggered. When a feature needs a new env var, say so in the report and note that a redeploy is
required.

## Lint note

[eslint.config.js](eslint.config.js) sets **browser globals only**. Node globals in `api/`
(`process`, `Buffer`, `crypto` usage) need a `/* global process, Buffer */` comment at the top
of the file, or eslint flags `no-undef`. eslint is **not** a build gate; keep it clean anyway.

## Tests

`node:test` + `node:assert/strict`. Adapter tests live beside the adapter
(`api/_adapters/*.test.mjs`); handler tests use mock `req`/`res`/`supabase`
(`api/_tests/*.test.mjs`); frontend-logic tests are `src/*.test.mjs`. Add tests with any new
adapter or resource.
