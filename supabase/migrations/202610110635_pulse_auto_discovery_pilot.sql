-- A bounded, service-role-only SHADOW discovery pilot. Uses the pre-existing
-- Vault-backed scheduler credential, but a SEPARATE cap/lease and endpoint.
-- Research is limited to 28 attempts, maximum once per 5 hours, and expires.
create table if not exists public.pulse_auto_discovery_pilot(
 user_id uuid primary key references auth.users(id) on delete cascade,
 enabled boolean not null default false,
 max_attempts integer not null default 28 check(max_attempts between 1 and 28),
 attempts_started integer not null default 0 check(attempts_started between 0 and 28),
 windows_verified integer not null default 0 check(windows_verified between 0 and 28),
 last_attempt_at timestamptz,
 last_result text,
 last_scan_id uuid,
 last_candidates integer not null default 0,
 last_trades_seen integer not null default 0,
 lease_id uuid,
 lease_until timestamptz,
 expires_at timestamptz not null default now()+interval '8 days',
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint discovery_verified_within_attempts check(windows_verified<=attempts_started)
);
alter table public.pulse_auto_discovery_pilot enable row level security;
revoke all on public.pulse_auto_discovery_pilot from anon,authenticated;
grant select on public.pulse_auto_discovery_pilot to authenticated;
grant select,insert,update on public.pulse_auto_discovery_pilot to service_role;
drop policy if exists pulse_discovery_pilot_owner_read on public.pulse_auto_discovery_pilot;
create policy pulse_discovery_pilot_owner_read on public.pulse_auto_discovery_pilot
 for select to authenticated using(user_id=(select auth.uid()));

create or replace function public.pulse_discovery_acquire_pilot()
returns table(run_user_id uuid,run_lease_id uuid,run_attempt integer)
language plpgsql security definer set search_path=public,pg_temp
as $$
declare chosen public.pulse_auto_discovery_pilot%rowtype;
begin
 select * into chosen from public.pulse_auto_discovery_pilot
 where enabled=true and attempts_started<max_attempts
  and expires_at>now()
  and (last_attempt_at is null or last_attempt_at<now()-interval '5 hours')
  and (lease_until is null or lease_until<now())
 order by last_attempt_at nulls first,user_id limit 1 for update skip locked;
 if not found then return; end if;
 update public.pulse_auto_discovery_pilot p
 set attempts_started=p.attempts_started+1,
  enabled=(p.attempts_started+1<p.max_attempts),
  last_attempt_at=now(),updated_at=now(),
  lease_id=extensions.gen_random_uuid(),lease_until=now()+interval '3 minutes',
  last_result='RUNNING'
 where p.user_id=chosen.user_id
 returning p.user_id,p.lease_id,p.attempts_started
 into run_user_id,run_lease_id,run_attempt;
 return next;
end;
$$;
revoke all on function public.pulse_discovery_acquire_pilot() from public,anon,authenticated;
grant execute on function public.pulse_discovery_acquire_pilot() to service_role;

create or replace function public.pulse_discovery_finish_pilot(
 p_user_id uuid,p_lease_id uuid,p_verified boolean,p_result text,
 p_scan_id uuid,p_candidates integer,p_trades integer)
returns boolean
language plpgsql security definer set search_path=public,pg_temp
as $$
declare changed integer;
begin
 update public.pulse_auto_discovery_pilot
 set windows_verified=windows_verified+case when p_verified then 1 else 0 end,
  last_result=left(coalesce(p_result,'UNKNOWN'),120),
  last_scan_id=p_scan_id,
  last_candidates=greatest(0,least(coalesce(p_candidates,0),20)),
  last_trades_seen=greatest(0,coalesce(p_trades,0)),
  lease_id=null,lease_until=null,updated_at=now()
 where user_id=p_user_id and lease_id=p_lease_id;
 get diagnostics changed=row_count;
 return changed=1;
end;
$$;
revoke all on function public.pulse_discovery_finish_pilot(uuid,uuid,boolean,text,uuid,integer,integer)
 from public,anon,authenticated;
grant execute on function public.pulse_discovery_finish_pilot(uuid,uuid,boolean,text,uuid,integer,integer)
 to service_role;

-- Fail closed unless the existing SHADOW pilot has exactly one owner.
do $owner$
declare chosen uuid; total integer;
begin
 select count(*),(array_agg(user_id))[1] into total,chosen
 from public.pulse_auto_research_pilot;
 if total<>1 then
  raise exception 'DISCOVERY_REQUIRES_EXACTLY_ONE_EXISTING_PULSE_PILOT_OWNER';
 end if;
 insert into public.pulse_auto_discovery_pilot(user_id,enabled,max_attempts)
 values(chosen,true,28)
 on conflict(user_id) do nothing;
end
$owner$;
