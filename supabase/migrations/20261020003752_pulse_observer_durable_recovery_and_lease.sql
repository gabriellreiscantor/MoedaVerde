-- One SHADOW observer lease per owner/provider. No client policies or grants.
create table public.pulse_observer_leases (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null default 'pumpdev' check (provider='pumpdev'),
  holder_id uuid not null,
  fencing_token bigint not null check (fencing_token>=0),
  expires_at timestamptz not null,
  acquired_at timestamptz not null default clock_timestamp(),
  renewed_at timestamptz not null default clock_timestamp(),
  primary key(user_id,provider)
);
create table public.pulse_observer_commits (
  user_id uuid not null references auth.users(id) on delete cascade,
  batch_id uuid not null,
  holder_id uuid not null,
  fencing_token bigint not null,
  payload_hash text not null,
  record_count integer not null check (record_count between 1 and 100),
  inserted_events integer not null,
  inserted_signals integer not null,
  committed_at timestamptz not null default clock_timestamp(),
  primary key(user_id,batch_id)
);
create index pulse_observer_commits_time_idx on public.pulse_observer_commits(user_id,committed_at desc);
alter table public.pulse_observer_leases enable row level security;
alter table public.pulse_observer_commits enable row level security;
revoke all on public.pulse_observer_leases,public.pulse_observer_commits from public,anon,authenticated,service_role;
grant select,insert,update on public.pulse_observer_leases to service_role;
grant select,insert on public.pulse_observer_commits to service_role;
-- Intentionally no policies: service_role is the only permitted Data API caller.

create function public.pulse_observer_lease_v1(
  p_user_id uuid,p_holder_id uuid,p_action text,p_fencing_token bigint default null
) returns jsonb language plpgsql security invoker set search_path=''
as $$
declare v_lease public.pulse_observer_leases%rowtype; v_now timestamptz;
begin
  if current_user<>'service_role' or p_user_id is null or p_holder_id is null
    then raise exception 'OBSERVER_BACKEND_REQUIRED'; end if;
  if p_action not in ('acquire','renew','release') or p_action is null
    then raise exception 'OBSERVER_LEASE_ACTION_INVALID'; end if;
  if p_action='acquire' then
    insert into public.pulse_observer_leases(user_id,holder_id,fencing_token,expires_at)
    values(p_user_id,p_holder_id,0,'-infinity') on conflict(user_id,provider) do nothing;
  end if;
  select * into v_lease from public.pulse_observer_leases
    where user_id=p_user_id and provider='pumpdev' for update;
  v_now:=clock_timestamp();
  if not found then return jsonb_build_object('held',false); end if;
  if p_action='release' then
    if v_lease.holder_id=p_holder_id and v_lease.fencing_token=p_fencing_token then
      update public.pulse_observer_leases set expires_at=v_now
        where user_id=p_user_id and provider='pumpdev';
    end if;
    return jsonb_build_object('held',false);
  elsif p_action='renew' then
    if v_lease.holder_id<>p_holder_id or v_lease.fencing_token is distinct from p_fencing_token
      or v_lease.expires_at<=v_now then return jsonb_build_object('held',false); end if;
  elsif v_lease.expires_at>v_now and v_lease.holder_id<>p_holder_id then
    return jsonb_build_object('held',false);
  elsif v_lease.expires_at<=v_now then
    v_lease.fencing_token:=v_lease.fencing_token+1;
    update public.pulse_observer_leases set acquired_at=v_now
      where user_id=p_user_id and provider='pumpdev';
  end if;
  update public.pulse_observer_leases set holder_id=p_holder_id,
    fencing_token=v_lease.fencing_token,renewed_at=v_now,expires_at=v_now+interval '45 seconds'
    where user_id=p_user_id and provider='pumpdev';
  return jsonb_build_object('held',true,'fencing_token',v_lease.fencing_token::text,'ttl_ms',45000);
end $$;
revoke all on function public.pulse_observer_lease_v1(uuid,uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.pulse_observer_lease_v1(uuid,uuid,text,bigint) to service_role;

-- One transaction validates the lease, writes both row types, and saves its ACK.
-- Keeping the lease row locked also fences a concurrent takeover/renewal.
create function public.pulse_observer_commit_v1(
  p_user_id uuid,p_holder_id uuid,p_fencing_token bigint,p_batch_id uuid,
  p_events jsonb,p_signals jsonb
) returns jsonb language plpgsql security invoker set search_path=''
as $$
declare
  v_lease public.pulse_observer_leases%rowtype;
  v_receipt public.pulse_observer_commits%rowtype;
  v_e jsonb; v_s jsonb; v_events int:=0; v_signals int:=0; v_n int; v_total int; v_hash text;
begin
  if current_user<>'service_role' then raise exception 'OBSERVER_BACKEND_REQUIRED'; end if;
  if jsonb_typeof(p_events) is distinct from 'array' or jsonb_typeof(p_signals) is distinct from 'array'
    or p_batch_id is null then raise exception 'OBSERVER_BATCH_INVALID'; end if;
  v_total:=jsonb_array_length(p_events)+jsonb_array_length(p_signals);
  if v_total not between 1 and 100 or octet_length(p_events::text)+octet_length(p_signals::text)>2097152
    then raise exception 'OBSERVER_BATCH_INVALID'; end if;
  select * into v_lease from public.pulse_observer_leases
    where user_id=p_user_id and provider='pumpdev' for update;
  if not found or v_lease.holder_id is distinct from p_holder_id
    or v_lease.fencing_token is distinct from p_fencing_token
    or v_lease.expires_at<=clock_timestamp() then raise exception 'OBSERVER_LEASE_NOT_HELD'; end if;
  v_hash:=md5(p_events::text||'|'||p_signals::text);
  select * into v_receipt from public.pulse_observer_commits where user_id=p_user_id and batch_id=p_batch_id;
  if found then
    if v_receipt.payload_hash<>v_hash then raise exception 'OBSERVER_BATCH_CONFLICT'; end if;
    return jsonb_build_object('accepted',true,'batch_id',p_batch_id,'records',v_total,
      'inserted_events',0,'inserted_signals',0,'replayed_batch',true);
  end if;
  for v_e in select value from jsonb_array_elements(p_events) loop
    if v_e->>'provider' is distinct from 'pumpdev' or
       (v_e->>'user_id')::uuid is distinct from p_user_id then raise exception 'OBSERVER_BATCH_INVALID'; end if;
    insert into public.pulse_events(user_id,provider,signature,wallet,mint,side,sol_amount,token_amount,
      pool,source_event_ts,received_ts,source_to_received_ms,raw_metadata)
    values(p_user_id,'pumpdev',v_e->>'signature',v_e->>'wallet',v_e->>'mint',v_e->>'side',
      (v_e->>'sol_amount')::numeric,(v_e->>'token_amount')::numeric,v_e->>'pool',
      (v_e->>'source_event_ts')::timestamptz,(v_e->>'received_ts')::timestamptz,
      (v_e->>'source_to_received_ms')::numeric,coalesce(v_e->'raw_metadata','{}'::jsonb))
    on conflict(user_id,provider,signature) do nothing;
    get diagnostics v_n=row_count;v_events:=v_events+v_n;
    if not exists(select 1 from public.pulse_events e where e.user_id=p_user_id and e.provider='pumpdev'
      and e.signature=v_e->>'signature' and e.wallet=v_e->>'wallet' and e.mint=v_e->>'mint'
      and e.side=v_e->>'side') then raise exception 'OBSERVER_IDENTITY_CONFLICT'; end if;
  end loop;
  for v_s in select value from jsonb_array_elements(p_signals) loop
    if (v_s->>'user_id')::uuid is distinct from p_user_id or
      v_s#>>'{config_snapshot,mode}' is distinct from 'shadow' then raise exception 'OBSERVER_BATCH_INVALID'; end if;
    insert into public.pulse_signals(user_id,signature,wallet,mint,decision,skip_reason,wallet_category,
      received_to_decision_ms,engine_only_ms,decision_ts,config_snapshot)
    values(p_user_id,v_s->>'signature',v_s->>'wallet',v_s->>'mint',v_s->>'decision',v_s->>'skip_reason',
      v_s->>'wallet_category',(v_s->>'received_to_decision_ms')::numeric,(v_s->>'engine_only_ms')::numeric,
      (v_s->>'decision_ts')::timestamptz,v_s->'config_snapshot')
    on conflict(user_id,signature) do nothing;
    get diagnostics v_n=row_count;v_signals:=v_signals+v_n;
    if not exists(select 1 from public.pulse_signals s where s.user_id=p_user_id
      and s.signature=v_s->>'signature' and s.wallet=v_s->>'wallet' and s.mint=v_s->>'mint'
      and s.config_snapshot->>'mode'='shadow') then raise exception 'OBSERVER_IDENTITY_CONFLICT'; end if;
  end loop;
  -- Slow work must not commit under an already expired generation.
  if v_lease.expires_at<=clock_timestamp() then raise exception 'OBSERVER_LEASE_NOT_HELD'; end if;
  insert into public.pulse_observer_commits(user_id,batch_id,holder_id,fencing_token,payload_hash,
    record_count,inserted_events,inserted_signals)
  values(p_user_id,p_batch_id,p_holder_id,p_fencing_token,v_hash,v_total,v_events,v_signals);
  return jsonb_build_object('accepted',true,'batch_id',p_batch_id,'records',v_total,
    'inserted_events',v_events,'inserted_signals',v_signals,'replayed_batch',false);
end $$;
revoke all on function public.pulse_observer_commit_v1(uuid,uuid,bigint,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.pulse_observer_commit_v1(uuid,uuid,bigint,uuid,jsonb,jsonb) to service_role;
comment on table public.pulse_observer_leases is 'Backend-only SHADOW observer coordination. Not a trading permission.';
comment on table public.pulse_observer_commits is 'Transactional outbox ACKs. Record counts do not prove feed completeness or fills.';
notify pgrst,'reload schema';
