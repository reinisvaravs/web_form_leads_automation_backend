-- Run this once in the Supabase SQL Editor before starting the backend.
-- Leads are backend-only, so keep them outside the exposed public schema.

create schema if not exists private;

revoke all on schema private from public;

create table if not exists private.leads (
  id bigint generated always as identity primary key,
  name text not null,
  phone text not null,
  email text not null,
  company text not null,
  industry text not null,
  monthly_revenue numeric(15, 2) not null,
  goal text not null,
  status text not null default 'new',
  ai_temperature text,
  ai_reason text,
  ai_call_opener text,
  ai_review_status text not null default 'pending',
  ai_reviewed_at timestamptz,
  ai_review_error text,
  created_at timestamptz not null default now(),

  constraint leads_name_length check (char_length(name) between 2 and 100),
  constraint leads_phone_length check (char_length(phone) between 7 and 30),
  constraint leads_email_length check (char_length(email) between 3 and 254),
  constraint leads_email_lowercase check (email = lower(email)),
  constraint leads_company_length check (char_length(company) between 2 and 120),
  constraint leads_industry_length check (char_length(industry) between 2 and 100),
  constraint leads_monthly_revenue_range check (
    monthly_revenue between 0 and 1000000000000
  ),
  constraint leads_goal_length check (char_length(goal) between 10 and 2000),
  constraint leads_status_allowed check (
    status in ('new', 'called', 'meeting_scheduled', 'not_relevant')
  ),
  constraint leads_ai_temperature_cold_warm_hot check (
    ai_temperature is null or ai_temperature in ('cold', 'warm', 'hot')
  ),
  constraint leads_ai_review_status_allowed check (
    ai_review_status in ('pending', 'completed', 'failed')
  ),
  constraint leads_ai_review_consistent check (
    (
      ai_review_status = 'pending'
      and ai_temperature is null
      and ai_reason is null
      and ai_call_opener is null
      and ai_reviewed_at is null
      and ai_review_error is null
    )
    or (
      ai_review_status = 'completed'
      and ai_temperature is not null
      and ai_reason is not null
      and ai_call_opener is not null
      and ai_reviewed_at is not null
      and ai_review_error is null
    )
    or (
      ai_review_status = 'failed'
      and ai_temperature is null
      and ai_reason is null
      and ai_call_opener is null
      and ai_reviewed_at is null
      and ai_review_error is not null
    )
  )
);

alter table private.leads
  add column if not exists ai_temperature text,
  add column if not exists ai_reason text,
  add column if not exists ai_call_opener text,
  add column if not exists ai_review_status text not null default 'pending',
  add column if not exists ai_reviewed_at timestamptz,
  add column if not exists ai_review_error text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'leads_ai_temperature_cold_warm_hot'
      and conrelid = 'private.leads'::regclass
  ) then
    alter table private.leads drop constraint if exists leads_ai_temperature_allowed;

    -- Preserve the ranking of reviews written with the original scale.
    update private.leads
    set ai_temperature = case ai_temperature when 'super_hot' then 'hot' else 'warm' end
    where ai_temperature in ('hot', 'super_hot');

    alter table private.leads
      add constraint leads_ai_temperature_cold_warm_hot check (
        ai_temperature is null or ai_temperature in ('cold', 'warm', 'hot')
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'leads_ai_review_status_allowed'
  ) then
    alter table private.leads
      add constraint leads_ai_review_status_allowed check (
        ai_review_status in ('pending', 'completed', 'failed')
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'leads_ai_review_consistent'
  ) then
    alter table private.leads
      add constraint leads_ai_review_consistent check (
        (
          ai_review_status = 'pending'
          and ai_temperature is null
          and ai_reason is null
          and ai_call_opener is null
          and ai_reviewed_at is null
          and ai_review_error is null
        )
        or (
          ai_review_status = 'completed'
          and ai_temperature is not null
          and ai_reason is not null
          and ai_call_opener is not null
          and ai_reviewed_at is not null
          and ai_review_error is null
        )
        or (
          ai_review_status = 'failed'
          and ai_temperature is null
          and ai_reason is null
          and ai_call_opener is null
          and ai_reviewed_at is null
          and ai_review_error is not null
        )
      );
  end if;
end
$$;

alter table private.leads enable row level security;
revoke all on private.leads from public;

create index if not exists leads_created_at_idx
  on private.leads (created_at desc);

create table if not exists private.notification_destinations (
  id bigint generated always as identity primary key,
  channel text not null,
  destination text not null,
  label text,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint notification_destinations_channel_length check (
    char_length(channel) between 1 and 50
  ),
  constraint notification_destinations_destination_length check (
    char_length(destination) between 1 and 255
  ),
  constraint notification_destinations_label_length check (
    label is null or char_length(label) between 1 and 80
  ),
  constraint notification_destinations_channel_destination_unique unique (
    channel,
    destination
  )
);

alter table private.notification_destinations enable row level security;
revoke all on private.notification_destinations from public;

create index if not exists notification_destinations_enabled_idx
  on private.notification_destinations (channel, destination)
  where enabled = true;

create table if not exists private.notification_deliveries (
  id bigint generated always as identity primary key,
  lead_id bigint not null references private.leads(id) on delete cascade,
  channel text not null,
  destination text not null,
  status text not null default 'pending',
  provider_message_id text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,

  constraint notification_deliveries_channel_length check (
    char_length(channel) between 1 and 50
  ),
  constraint notification_deliveries_destination_length check (
    char_length(destination) between 1 and 255
  ),
  constraint notification_deliveries_status_allowed check (
    status in ('pending', 'sent', 'failed')
  ),
  constraint notification_deliveries_error_length check (
    error_message is null or char_length(error_message) <= 1000
  ),
  constraint notification_deliveries_result_consistent check (
    (status = 'pending' and sent_at is null and error_message is null)
    or (status = 'sent' and sent_at is not null and error_message is null)
    or (status = 'failed' and sent_at is null and error_message is not null)
  ),
  constraint notification_deliveries_lead_destination_unique unique (
    lead_id,
    channel,
    destination
  )
);

alter table private.notification_deliveries enable row level security;
revoke all on private.notification_deliveries from public;

create index if not exists notification_deliveries_lead_id_idx
  on private.notification_deliveries (lead_id);

create index if not exists notification_deliveries_failed_idx
  on private.notification_deliveries (created_at)
  where status = 'failed';

create table if not exists private.inbox_sessions (
  sid text primary key,
  sess json not null,
  expire timestamp(6) not null
);

alter table private.inbox_sessions enable row level security;
revoke all on private.inbox_sessions from public;

create index if not exists inbox_sessions_expire_idx
  on private.inbox_sessions (expire);
