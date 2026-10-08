-- MoedaVerde Pulse Phase 1
-- Namespace isolado do MoedaVerde Quant. Shadow/event telemetry only.

create table if not exists public.pulse_wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  address text not null,
  alias text,
  category text not null default 'B' check (category in ('A','B','C','BLOCKED')),
  enabled boolean not null default true,
  stake_multiplier numeric not null default 1 check (stake_multiplier >= 0),
  max_copy_latency_ms integer not null default 1500 check (max_copy_latency_ms >= 0),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,address)
);

create table if not exists public.pulse_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  signature text not null,
  wallet text not null,
  mint text not null,
  side text not null check (side in ('BUY','SELL')),
  sol_amount numeric,
  token_amount numeric,
  pool text,
  source_event_ts timestamptz,
  received_ts timestamptz not null,
  source_to_received_ms numeric,
  raw_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(user_id,provider,signature)
);

create table if not exists public.pulse_signals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  signature text not null,
  wallet text not null,
  mint text not null,
  decision text not null check (decision in ('PASS','SKIP')),
  skip_reason text,
  wallet_category text,
  received_to_decision_ms numeric not null,
  engine_only_ms numeric not null,
  decision_ts timestamptz not null,
  config_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(user_id,signature)
);

create index if not exists pulse_events_user_received_idx
  on public.pulse_events(user_id, received_ts desc);
create index if not exists pulse_events_wallet_received_idx
  on public.pulse_events(user_id, wallet, received_ts desc);
create index if not exists pulse_events_mint_received_idx
  on public.pulse_events(user_id, mint, received_ts desc);
create index if not exists pulse_signals_user_decision_idx
  on public.pulse_signals(user_id, decision_ts desc);
create index if not exists pulse_signals_wallet_decision_idx
  on public.pulse_signals(user_id, wallet, decision_ts desc);

alter table public.pulse_wallets enable row level security;
alter table public.pulse_events enable row level security;
alter table public.pulse_signals enable row level security;

drop policy if exists pulse_wallets_owner_select on public.pulse_wallets;
create policy pulse_wallets_owner_select on public.pulse_wallets
for select using (auth.uid() = user_id);

drop policy if exists pulse_wallets_owner_insert on public.pulse_wallets;
create policy pulse_wallets_owner_insert on public.pulse_wallets
for insert with check (auth.uid() = user_id);

drop policy if exists pulse_wallets_owner_update on public.pulse_wallets;
create policy pulse_wallets_owner_update on public.pulse_wallets
for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists pulse_wallets_owner_delete on public.pulse_wallets;
create policy pulse_wallets_owner_delete on public.pulse_wallets
for delete using (auth.uid() = user_id);

drop policy if exists pulse_events_owner_select on public.pulse_events;
create policy pulse_events_owner_select on public.pulse_events
for select using (auth.uid() = user_id);

drop policy if exists pulse_signals_owner_select on public.pulse_signals;
create policy pulse_signals_owner_select on public.pulse_signals
for select using (auth.uid() = user_id);

comment on table public.pulse_events is
'MoedaVerde Pulse shadow telemetry. Not MoedaVerde Quant trades.';
comment on table public.pulse_signals is
'MoedaVerde Pulse hot-decision PASS/SKIP telemetry. Shadow only in Phase 1.';
