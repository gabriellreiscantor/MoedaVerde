-- Pulse prospective SHADOW-only five-window auto research pilot.
-- Explicitly scoped to the one currently discovered Pulse account. RLS on all
-- exposed tables; privileged scheduler functions are service_role ONLY.
-- Opt-in pilot limited to FIVE attempts; no live orders, no wallet promotion.
create table if not exists public.pulse_auto_research_pilot (
 user_id uuid primary key references auth.users(id) on delete cascade,
 enabled boolean not null default false,
 max_attempts integer not null default 5 check(max_attempts between 1 and 5),
 attempts_started integer not null default 0 check(attempts_started between 0 and 5),
 windows_verified integer not null default 0 check(windows_verified between 0 and 5),
 last_attempt_at timestamptz,
 last_result text,
 lease_id uuid,
 lease_until timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table public.pulse_auto_research_pilot enable row level security;
revoke all on public.pulse_auto_research_pilot from anon,authenticated;
grant select on public.pulse_auto_research_pilot to authenticated;
grant select,insert,update on public.pulse_auto_research_pilot to service_role;
drop policy if exists pulse_auto_pilot_owner_read on public.pulse_auto_research_pilot;
create policy pulse_auto_pilot_owner_read on public.pulse_auto_research_pilot
 for select to authenticated using(user_id=(select auth.uid()));

create table if not exists public.pulse_auto_scheduler_auth (
 id text primary key check(id='cron'),
 sha256_hex text not null check(sha256_hex ~ '^[0-9a-f]{64}$'),
 created_at timestamptz not null default now()
);
alter table public.pulse_auto_scheduler_auth enable row level security;
revoke all on public.pulse_auto_scheduler_auth from anon,authenticated;
grant select on public.pulse_auto_scheduler_auth to service_role;
-- New separate Vault token. No key leaves the database or gets stored in git.
do $bootstrap$
declare token text;
begin
 select decrypted_secret into token from vault.decrypted_secrets
  where name='moedaverde_pulse_auto_cron_secret' limit 1;
 if token is null then
   token:=encode(extensions.gen_random_bytes(32),'hex');
   perform vault.create_secret(token,'moedaverde_pulse_auto_cron_secret',
     'Pulse prospective five-window scheduled SHADOW research; never use for execution');
 end if;
 insert into public.pulse_auto_scheduler_auth(id,sha256_hex)
 values('cron',encode(extensions.digest(token,'sha256'),'hex'))
 on conflict(id) do update set sha256_hex=excluded.sha256_hex;
end
$bootstrap$;

-- SQL RPC leases at most ONE account atomically. PostgREST executes under
-- service_role; untrusted clients cannot call this function.
create or replace function public.pulse_auto_acquire_pilot()
returns table(run_user_id uuid, run_lease_id uuid, run_attempt integer)
language plpgsql security definer set search_path=public,pg_temp
as $$
declare chosen public.pulse_auto_research_pilot%rowtype;
begin
 select * into chosen from public.pulse_auto_research_pilot
 where enabled=true and attempts_started<max_attempts
  and (lease_until is null or lease_until<now())
 order by last_attempt_at nulls first,user_id
 limit 1 for update skip locked;
 if not found then return; end if;
 update public.pulse_auto_research_pilot as a
 set attempts_started=a.attempts_started+1,
     enabled=(a.attempts_started+1<a.max_attempts),
     last_attempt_at=now(),updated_at=now(),
     lease_id=extensions.gen_random_uuid(),
     lease_until=now()+interval '4 minutes',
     last_result='RUNNING'
 where a.user_id=chosen.user_id
 returning a.user_id,a.lease_id,a.attempts_started
 into run_user_id,run_lease_id,run_attempt;
 return next;
end;
$$;
revoke all on function public.pulse_auto_acquire_pilot() from public,anon,authenticated;
grant execute on function public.pulse_auto_acquire_pilot() to service_role;

create or replace function public.pulse_auto_finish_pilot(
 p_user_id uuid,p_lease_id uuid,p_verified boolean,p_result text)
returns boolean
language plpgsql security definer set search_path=public,pg_temp
as $$
declare changed integer;
begin
 update public.pulse_auto_research_pilot
 set windows_verified=windows_verified+case when p_verified then 1 else 0 end,
  last_result=left(coalesce(p_result,'UNKNOWN'),120),
  lease_id=null,lease_until=null,updated_at=now()
 where user_id=p_user_id and lease_id=p_lease_id;
 get diagnostics changed=row_count;
 return changed=1;
end;
$$;
revoke all on function public.pulse_auto_finish_pilot(uuid,uuid,boolean,text)
 from public,anon,authenticated;
grant execute on function public.pulse_auto_finish_pilot(uuid,uuid,boolean,text) to service_role;

-- Fail closed if there is not exactly one unambiguous Pulse account with
-- at least TWO recurring wallets. No other account is enrolled.
do $pilot$
declare selected_id uuid; matching_accounts integer;
begin
 select count(*), (array_agg(user_id))[1] into matching_accounts,selected_id
 from (
  select user_id from public.pulse_wallet_candidate_rollup
  where scan_count>=2 and distinct_mints>=2
  group by user_id having count(*)>=2
 ) qualifying;
 if matching_accounts<>1 then
  raise exception 'PULSE_AUTO_PILOT_REQUIRES_EXACTLY_ONE_QUALIFYING_ACCOUNT';
 end if;
 insert into public.pulse_auto_research_pilot(user_id,enabled,max_attempts)
 values(selected_id,true,5)
 on conflict(user_id) do nothing;
end
$pilot$;
