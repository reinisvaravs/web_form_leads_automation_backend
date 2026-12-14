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
  )
);

alter table private.leads enable row level security;
revoke all on private.leads from public;

create index if not exists leads_created_at_idx
  on private.leads (created_at desc);

create table if not exists private.inbox_sessions (
  sid text primary key,
  sess json not null,
  expire timestamp(6) not null
);

alter table private.inbox_sessions enable row level security;
revoke all on private.inbox_sessions from public;

create index if not exists inbox_sessions_expire_idx
  on private.inbox_sessions (expire);
