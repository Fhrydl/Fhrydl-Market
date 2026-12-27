-- Jalankan SQL ini di Supabase SQL Editor untuk mengaktifkan MT5 Real-Time & Live Quotes

create table if not exists public.mt5_accounts (
  login text primary key,
  user_id uuid references auth.users(id) on delete set null,
  server text not null default '',
  name text not null default '',
  currency text not null default 'USD',
  leverage integer not null default 0,
  account_type text not null default 'REAL',
  balance numeric not null default 0,
  equity numeric not null default 0,
  margin numeric not null default 0,
  free_margin numeric not null default 0,
  profit numeric not null default 0,
  positions jsonb not null default '[]'::jsonb,
  connected boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.mt5_accounts add column if not exists user_id uuid;
alter table public.mt5_accounts add column if not exists name text not null default '';
alter table public.mt5_accounts add column if not exists currency text not null default 'USD';
alter table public.mt5_accounts add column if not exists leverage integer not null default 0;
alter table public.mt5_accounts add column if not exists account_type text not null default 'REAL';
alter table public.mt5_accounts add column if not exists profit numeric not null default 0;
alter table public.mt5_accounts add column if not exists connected boolean not null default true;
alter table public.mt5_accounts add column if not exists metaapi_account_id text not null default '';
alter table public.mt5_accounts add column if not exists metaapi_region text not null default '';

create table if not exists public.market_quotes (
  symbol text primary key,
  bid numeric not null default 0,
  ask numeric not null default 0,
  spread numeric not null default 0,
  digits integer not null default 5,
  updated_at timestamptz not null default now()
);

alter table public.mt5_accounts enable row level security;
alter table public.market_quotes enable row level security;

drop policy if exists "Authenticated users can read mt5_accounts" on public.mt5_accounts;
create policy "Authenticated users can read mt5_accounts"
  on public.mt5_accounts for select
  to authenticated
  using (true);

drop policy if exists "Authenticated users can read market_quotes" on public.market_quotes;
create policy "Authenticated users can read market_quotes"
  on public.market_quotes for select
  to authenticated
  using (true);

-- Aktifkan Supabase Realtime
alter publication supabase_realtime add table public.mt5_accounts;
alter publication supabase_realtime add table public.market_quotes;
