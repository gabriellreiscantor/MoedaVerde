-- MoedaVerde Pulse — shadow entry V1
create table if not exists public.pulse_shadow_trades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  signal_signature text not null,
  wallet text not null,
  mint text not null,
  status text not null default 'OPEN' check (status in ('OPEN','CLOSED','INVALID')),
  quote_provider text not null,
  quote_method text not null,
  shadow_stake_sol numeric not null check (shadow_stake_sol > 0),
  entry_event_received_ts timestamptz not null,
  entry_ts timestamptz not null,
  entry_delay_ms numeric not null default 0 check (entry_delay_ms >= 0),
  entry_tokens numeric not null check (entry_tokens > 0),
  entry_spot_price_sol numeric not null check (entry_spot_price_sol > 0),
  entry_simulated_price_sol numeric not null check (entry_simulated_price_sol > 0),
  entry_protocol_fee_rate numeric not null default 0.0125 check (entry_protocol_fee_rate >= 0),
  entry_protocol_fee_sol numeric not null default 0 check (entry_protocol_fee_sol >= 0),
  entry_price_impact_pct numeric,
  entry_vsol_raw numeric,
  entry_vtokens_raw numeric,
  cost_model_status text not null default 'PARTIAL' check (cost_model_status in ('PARTIAL','COMPLETE')),
  exit_reason text,
  exit_simulated_price_sol numeric,
  exit_ts timestamptz,
  gross_pnl_sol numeric,
  net_pnl_sol numeric,
  max_favorable_excursion_pct numeric,
  max_adverse_excursion_pct numeric,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, signal_signature)
);
create index if not exists pulse_shadow_trades_user_created_idx on public.pulse_shadow_trades(user_id, created_at desc);
create index if not exists pulse_shadow_trades_open_mint_idx on public.pulse_shadow_trades(user_id, status, mint);
alter table public.pulse_shadow_trades enable row level security;
drop policy if exists pulse_shadow_trades_owner_select on public.pulse_shadow_trades;
create policy pulse_shadow_trades_owner_select on public.pulse_shadow_trades for select using (auth.uid() = user_id);
comment on table public.pulse_shadow_trades is 'Pulse shadow-only simulated entries/exits. Never represents a real-money transaction.';
