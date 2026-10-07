-- Run once in the Supabase SQL editor (or any Postgres).

create table public.requests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  date date not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  event_added boolean not null default false,
  ip_hash text,
  created_at timestamptz not null default now(),
  check (not event_added or status = 'accepted')
);

create index requests_status_date_idx on public.requests (status, date);
create index requests_ip_created_idx on public.requests (ip_hash, created_at);

create table public.sessions (
  token_hash text primary key,
  refresh_token text not null,
  expires_at timestamptz not null
);

-- The app talks to the database only with the service-role key, which bypasses RLS.
-- With RLS on and no policies, the public anon key can read and write nothing.
alter table public.requests enable row level security;
alter table public.sessions enable row level security;
