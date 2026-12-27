-- ════════════════════════════════════════════════════════════════════════════
-- Brandon Emails (Phase 1) — run ONCE in the Supabase SQL editor (brandon project).
-- Backs api/brandon-store.js (?resource=email-campaigns | email-suppression |
-- email-send | unsubscribe). Until these tables exist the Emails tab still renders
-- live segment counts; sending + history degrade gracefully with a clear UI notice.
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
