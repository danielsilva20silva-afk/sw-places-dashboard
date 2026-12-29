-- ════════════════════════════════════════════════════════════════════════════
-- Brandon Emails (Phase 1) — run ONCE in the Supabase SQL editor (brandon project).
-- Backs api/brandon-store.js (?resource=email-campaigns | email-suppression |
-- email-send | email-segments | unsubscribe). Until these tables exist the Emails
-- tab still renders live segment counts; sending, history and custom segments
-- degrade gracefully with a clear UI notice.
-- Not loaded at runtime (plain .sql, never a serverless function).
-- ════════════════════════════════════════════════════════════════════════════

-- Past broadcast campaigns (history shown in the Campaigns view).
create table if not exists brandon_email_campaigns (
  id              uuid primary key default gen_random_uuid(),
  subject         text not null,
  segment_key     text,
  segment_name    text,
  intro           text,
  properties      jsonb not null default '[]'::jsonb,
  status          text  not null default 'draft',   -- draft | test | sent
  recipient_count integer not null default 0,
  sent_count      integer not null default 0,
  created_at      timestamptz not null default now(),
  sent_at         timestamptz
);

-- Per-recipient send log (one row per lead per campaign).
create table if not exists brandon_email_events (
  id          uuid primary key default gen_random_uuid(),
  campaign_id uuid references brandon_email_campaigns(id) on delete cascade,
  lead_id     text not null,
  email       text,
  status      text not null default 'sent',          -- sent | failed | test
  error       text,
  created_at  timestamptz not null default now()
);
create index if not exists brandon_email_events_campaign_idx on brandon_email_events(campaign_id);
create index if not exists brandon_email_events_lead_idx     on brandon_email_events(lead_id);

-- Unsubscribe / suppression list. lead_id is the composite id the dashboard uses
-- (a Supabase subscriber uuid, or an "l:"-prefixed Meta-sheet lead id). Primary key
-- so the unsubscribe endpoint can upsert idempotently (onConflict: lead_id).
create table if not exists brandon_email_suppression (
  lead_id    text primary key,
  email      text,
  created_at timestamptz not null default now()
);

-- Custom (user-defined) audience segments. `conditions` is a JSON array of
-- { field, op, value } combined with AND; evaluated server-side by the same pure
-- adapter the UI uses (api/_adapters/emailSegments.js), so a campaign to a segment
-- reaches exactly the leads its card counted.
create table if not exists brandon_email_segments (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  conditions jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- Brandon's content-calendar notes/requests (Content tab). Brandon leaves a note on
-- a post, on a day, or a general note; Daniel gets an email per note (best-effort,
-- see api/brandon-store.js?resource=content-notes) and marks it done with an optional
-- reply. VIEW-ONLY feature otherwise (the calendar itself is proxied from Silva OS).
create table if not exists brandon_content_notes (
  id         uuid primary key default gen_random_uuid(),
  post_id    text,                                   -- feed post id, or null (day / general note)
  post_title text,                                   -- snapshot of the post caption/label, for context in the email + list
  day        date,                                   -- the calendar day a day-note is attached to, or null
  note       text not null,                          -- Brandon's note / request
  reply      text,                                   -- Daniel's optional short reply when marking done
  status     text not null default 'open',           -- open | done
  created_at timestamptz not null default now()
);
create index if not exists brandon_content_notes_status_idx on brandon_content_notes(status);
create index if not exists brandon_content_notes_created_idx on brandon_content_notes(created_at desc);

-- Video review (Content tab): an optional video position (whole seconds) a note was left
-- at. NULL for notes that aren't tied to a point in a video. Safe to re-run.
alter table brandon_content_notes add column if not exists timestamp_seconds integer;

-- ════════════════════════════════════════════════════════════════════════════
-- Email AUTOMATIONS — visual, Klaviyo-style flow builder + engine (Emails tab).
-- Backs api/brandon-store.js (?resource=automations | automation-approvals |
-- automations-tick). All flow logic is the pure api/_adapters/automations.js. Until
-- these tables exist the Automations view still renders; creating/running degrades
-- gracefully with a clear setup notice.
-- ════════════════════════════════════════════════════════════════════════════

-- One automation = a trigger + a flow of blocks (wait / condition / email / action),
-- stored as `definition` jsonb. status: draft | active | paused. approve_before_send
-- DEFAULT true — emails queue as pending approvals until Brandon approves.
create table if not exists brandon_email_automations (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null,
  emoji               text default '🔁',
  status              text not null default 'draft',        -- draft | active | paused
  approve_before_send boolean not null default true,
  definition          jsonb not null default '{}'::jsonb,   -- { trigger, steps[] }
  enrolled_count      integer not null default 0,
  sent_count          integer not null default 0,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- One lead's run through one automation. `cursor` is the serializable path into the
-- flow tree (api/_adapters/automations.js); `next_due_at` is when the engine should
-- next advance it. status: active | waiting_approval | done | cancelled.
create table if not exists brandon_automation_enrollments (
  id            uuid primary key default gen_random_uuid(),
  automation_id uuid references brandon_email_automations(id) on delete cascade,
  lead_id       text not null,
  status        text not null default 'active',
  cursor        jsonb,
  next_due_at   timestamptz,
  history       jsonb not null default '[]'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
-- Hard backstop for "one active enrollment per automation+lead" (the engine also
-- guards this): a partial unique index over the live states only.
create unique index if not exists brandon_automation_enrollments_active_uq
  on brandon_automation_enrollments(automation_id, lead_id)
  where status in ('active', 'waiting_approval');
create index if not exists brandon_automation_enrollments_due_idx
  on brandon_automation_enrollments(next_due_at) where status = 'active';

-- Pending-approval queue (shown in the Automations view when approve_before_send is
-- on). One row per email the engine wants to send; Approve sends it, Reject skips it.
create table if not exists brandon_automation_approvals (
  id            uuid primary key default gen_random_uuid(),
  automation_id uuid references brandon_email_automations(id) on delete cascade,
  enrollment_id uuid references brandon_automation_enrollments(id) on delete cascade,
  lead_id       text not null,
  email         text,
  subject       text,
  intro         text,
  properties    jsonb not null default '[]'::jsonb,
  status        text not null default 'pending',            -- pending | approved | rejected
  created_at    timestamptz not null default now(),
  resolved_at   timestamptz
);
create index if not exists brandon_automation_approvals_pending_idx
  on brandon_automation_approvals(status, created_at);

-- Automation-send log — the source of truth for the GLOBAL "max 1 automation email
-- per lead per 7 days" rail (queried by lead_id, recent first).
create table if not exists brandon_automation_sends (
  id            uuid primary key default gen_random_uuid(),
  automation_id uuid references brandon_email_automations(id) on delete set null,
  enrollment_id uuid references brandon_automation_enrollments(id) on delete set null,
  lead_id       text not null,
  email         text,
  subject       text,
  sent_at       timestamptz not null default now()
);
create index if not exists brandon_automation_sends_lead_idx
  on brandon_automation_sends(lead_id, sent_at desc);

-- ════════════════════════════════════════════════════════════════════════════
-- Email DRIP — a global daily send budget + a per-campaign send queue (Emails tab).
-- Lead-segment campaigns no longer blast: "Send" snapshots recipients into
-- brandon_email_queue and returns immediately; the automations-tick drains the queue
-- oldest-first within what's left of the day's budget (DAILY_EMAIL_BUDGET, Europe/
-- Lisbon), AFTER automation sends (which have priority). Budget math is the pure
-- api/_adapters/emailBudget.js. Both tables degrade gracefully until created.
-- ════════════════════════════════════════════════════════════════════════════

-- One row per campaign recipient, snapshotted at "Send" time. The engine drains the
-- oldest `queued` rows first; suppression is re-checked at drain time (skip → 'skipped').
create table if not exists brandon_email_queue (
  id          uuid primary key default gen_random_uuid(),
  campaign_id uuid references brandon_email_campaigns(id) on delete cascade,
  lead_id     text not null,
  email       text not null,
  status      text not null default 'queued',   -- queued | sent | skipped
  sent_at     timestamptz,
  created_at  timestamptz not null default now()
);
-- Drain oldest-first across all campaigns; and count a campaign's remaining queue.
create index if not exists brandon_email_queue_drain_idx
  on brandon_email_queue(status, created_at);
create index if not exists brandon_email_queue_campaign_idx
  on brandon_email_queue(campaign_id, status);

-- Daily send ledger — the single source of truth for "how many real emails went out
-- today" (campaign drip + automation + test + newsletter). Aggregate counts only, keyed
-- by Europe/Lisbon day; NO recipient identity is stored (the newsletter no-persistence
-- rule is preserved). "Today's sends" = sum(n) where day = <Lisbon today>.
create table if not exists brandon_email_sends (
  id         bigint generated always as identity primary key,
  day        text not null,                     -- Europe/Lisbon 'YYYY-MM-DD'
  source     text not null,                     -- campaign | automation | test | newsletter
  n          integer not null default 1,
  created_at timestamptz not null default now()
);
create index if not exists brandon_email_sends_day_idx on brandon_email_sends(day);

-- ════════════════════════════════════════════════════════════════════════════
-- Email ANALYTICS — open/click tracking via Resend webhooks (Emails tab Overview).
-- Backs api/brandon-store.js (?resource=email-events = the verified Resend webhook
-- receiver; ?resource=email-analytics = the Overview's charts). Verification is the
-- pure api/_adapters/resendWebhook.js (Svix HMAC). SAFE TO RE-RUN — all ALTERs use
-- IF NOT EXISTS and all tables use IF NOT EXISTS.
--
-- brandon_email_events is REPURPOSED here as the webhook event ledger (it used to be a
-- per-recipient send log that newer code no longer writes to). The old columns stay for
-- compatibility; the webhook rows use the new columns below.
-- ════════════════════════════════════════════════════════════════════════════

-- Webhook event ledger. One row per verified Resend event, deduped by Svix id so repeat
-- deliveries are idempotent. For lead campaigns + automations lead_id is set; for the
-- newsletter it is NULL (no subscriber identity is ever stored — only the message id,
-- which is an opaque Resend id, mapped to a campaign).
alter table brandon_email_events add column if not exists svix_id           text;
alter table brandon_email_events add column if not exists event_type        text;      -- delivered|opened|clicked|bounced|complained
alter table brandon_email_events add column if not exists resend_message_id text;
alter table brandon_email_events add column if not exists automation_id     uuid;
alter table brandon_email_events add column if not exists source            text;      -- campaign|automation|newsletter|unknown
alter table brandon_email_events add column if not exists occurred_at       timestamptz;
-- Old columns were NOT NULL; webhook rows don't populate them (newsletter has no lead).
alter table brandon_email_events alter column lead_id drop not null;
alter table brandon_email_events alter column status  drop not null;
-- Idempotency: one row per Svix delivery id (insert … on conflict (svix_id) do nothing).
create unique index if not exists brandon_email_events_svix_uq  on brandon_email_events(svix_id);
create index        if not exists brandon_email_events_type_idx on brandon_email_events(event_type);
create index        if not exists brandon_email_events_auto_idx on brandon_email_events(automation_id);
create index        if not exists brandon_email_events_msg_idx  on brandon_email_events(resend_message_id);
-- (brandon_email_events_campaign_idx + _lead_idx already exist from Phase 1.)

-- Join key: store the Resend message id on each real send so a webhook event can be
-- attributed back to its campaign/automation/lead.
alter table brandon_email_queue      add column if not exists resend_message_id text;
alter table brandon_automation_sends add column if not exists resend_message_id text;
create index if not exists brandon_email_queue_msg_idx      on brandon_email_queue(resend_message_id);
create index if not exists brandon_automation_sends_msg_idx on brandon_automation_sends(resend_message_id);

-- Newsletter message → campaign map. Newsletter keeps the no-persistence rule: we store
-- ONLY the opaque Resend message id and the campaign it belongs to — never the
-- subscriber's email or any identity — so newsletter events roll up to campaign-level
-- aggregate counts.
create table if not exists brandon_newsletter_sends (
  resend_message_id text primary key,
  campaign_id       uuid references brandon_email_campaigns(id) on delete cascade,
  created_at        timestamptz not null default now()
);
