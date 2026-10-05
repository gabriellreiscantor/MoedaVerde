alter table public.mv_settings
  add column if not exists operating_enabled boolean not null default false,
  add column if not exists operating_mode text not null default 'SIMULATION';

alter table public.mv_settings
  drop constraint if exists mv_settings_operating_mode_check;

alter table public.mv_settings
  add constraint mv_settings_operating_mode_check
  check (operating_mode in ('SIMULATION','DEMO_AUTO'));

create table if not exists public.mv_trade_decisions (
  id uuid primary key default gen_random_uuid(),
  client_event_id text not null unique,
  user_id uuid not null,
  install_id text not null,
  mode text not null default 'SIMULATION',
  symbol text not null,
  direction text not null,
  probability numeric,
  margin numeric,
  model_key text,
  regime text,
  reference_price numeric,
  eligible boolean not null default false,
  decision text not null,
  block_reason text,
  executed_command_id uuid,
  risk_state jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint mv_trade_decisions_mode_check check (mode in ('SIMULATION','DEMO_AUTO')),
  constraint mv_trade_decisions_direction_check check (direction in ('BUY','SELL','HOLD')),
  constraint mv_trade_decisions_decision_check check (decision in ('WOULD_TRADE','BLOCKED','EXECUTE_DEMO','EXECUTED_DEMO','EXECUTION_FAILED'))
);

create index if not exists mv_trade_decisions_user_created_idx on public.mv_trade_decisions(user_id,created_at desc);
create index if not exists mv_trade_decisions_install_created_idx on public.mv_trade_decisions(install_id,created_at desc);
alter table public.mv_trade_decisions enable row level security;

drop policy if exists mv_trade_decisions_select_own on public.mv_trade_decisions;
create policy mv_trade_decisions_select_own on public.mv_trade_decisions for select to authenticated
using ((select auth.uid())=user_id);

drop policy if exists mv_trade_decisions_insert_own on public.mv_trade_decisions;
create policy mv_trade_decisions_insert_own on public.mv_trade_decisions for insert to authenticated
with check ((select auth.uid())=user_id and exists (
  select 1 from public.mv_installations i
  where i.install_id=mv_trade_decisions.install_id and i.user_id=(select auth.uid())
));

drop policy if exists mv_trade_decisions_update_own on public.mv_trade_decisions;
create policy mv_trade_decisions_update_own on public.mv_trade_decisions for update to authenticated
using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
