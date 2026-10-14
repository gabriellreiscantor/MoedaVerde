-- Solana research-only public keys, distinct from observed big-player pulse_wallets.
-- Never stores seeds, private keys, signatures, trading credentials or funds.
create table if not exists public.pulse_research_wallets (
 user_id uuid not null references auth.users(id) on delete cascade,
 address text not null check (address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
 label text not null check (length(btrim(label)) between 1 and 60),
 network text not null default 'solana' check (network='solana'),
 is_default boolean not null default false,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key (user_id,address)
);
create unique index if not exists pulse_research_wallets_one_default_per_user
 on public.pulse_research_wallets(user_id) where is_default;
alter table public.pulse_research_wallets enable row level security;
create policy pulse_research_wallets_select_own
 on public.pulse_research_wallets for select to authenticated using ((select auth.uid())=user_id);
create policy pulse_research_wallets_insert_own
 on public.pulse_research_wallets for insert to authenticated with check ((select auth.uid())=user_id);
create policy pulse_research_wallets_update_own
 on public.pulse_research_wallets for update to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
create policy pulse_research_wallets_delete_own
 on public.pulse_research_wallets for delete to authenticated using ((select auth.uid())=user_id);
grant select,insert,update,delete on public.pulse_research_wallets to authenticated;
