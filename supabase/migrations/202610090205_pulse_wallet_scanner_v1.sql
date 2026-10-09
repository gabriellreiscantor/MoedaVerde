-- MoedaVerde Pulse — automatic wallet scanner V1

create table if not exists public.pulse_scans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source text not null default 'pumpdev',
  mode text not null default 'shadow' check (mode = 'shadow'),
  duration_ms integer not null check (duration_ms >= 0),
  tokens_watched integer not null default 0 check (tokens_watched >= 0),
  trades_seen integer not null default 0 check (trades_seen >= 0),
  candidate_count integer not null default 0 check (candidate_count >= 0),
  status text not null default 'complete' check (status in ('complete','partial','error')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.pulse_wallet_candidates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  scan_id uuid not null references public.pulse_scans(id) on delete cascade,
  address text not null,
  buy_count integer not null default 0 check (buy_count >= 0),
  sell_count integer not null default 0 check (sell_count >= 0),
  buy_sol_total numeric not null default 0 check (buy_sol_total >= 0),
  max_buy_sol numeric not null default 0 check (max_buy_sol >= 0),
  unique_mints integer not null default 0 check (unique_mints >= 0),
  activity_score numeric not null default 0 check (activity_score >= 0),
  category_suggestion text not null default 'C' check (category_suggestion in ('B','C')),
  raw_summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(scan_id,address)
);

create index if not exists pulse_scans_user_created_idx
  on public.pulse_scans(user_id, created_at desc);
create index if not exists pulse_candidates_user_scan_score_idx
  on public.pulse_wallet_candidates(user_id, scan_id, activity_score desc);

alter table public.pulse_scans enable row level security;
alter table public.pulse_wallet_candidates enable row level security;

drop policy if exists pulse_scans_owner_select on public.pulse_scans;
create policy pulse_scans_owner_select on public.pulse_scans
for select using (auth.uid() = user_id);

drop policy if exists pulse_candidates_owner_select on public.pulse_wallet_candidates;
create policy pulse_candidates_owner_select on public.pulse_wallet_candidates
for select using (auth.uid() = user_id);

comment on table public.pulse_scans is
'Manual shadow discovery scans for candidate big-player wallets. No trade execution.';
comment on table public.pulse_wallet_candidates is
'Per-scan candidate wallets ranked by observed live buy size/activity. Triage only, not approval.';
