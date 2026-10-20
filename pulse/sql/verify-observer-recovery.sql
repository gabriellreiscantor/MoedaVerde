-- Administrative verification only. All leases, receipts and fixture rows roll back.
begin;
set local role service_role;
do $$
declare
  u uuid; a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); batch uuid:=gen_random_uuid();
  r jsonb; r2 jsonb; e jsonb; s jsonb; token bigint; next_token bigint;
  probe text:='rollback-only-'||gen_random_uuid()::text; n int;
begin
  select user_id into strict u from public.pulse_wallets where enabled and category in ('B','C') limit 1;
  if exists(select 1 from public.pulse_observer_leases where user_id=u and expires_at>clock_timestamp())
    then raise exception 'ACTIVE_OBSERVER_PRESENT_TEST_REFUSED'; end if;
  r:=public.pulse_observer_lease_v1(u,a,'acquire',null);
  assert (r->>'held')::boolean;token:=(r->>'fencing_token')::bigint;
  r2:=public.pulse_observer_lease_v1(u,b,'acquire',null);assert not (r2->>'held')::boolean;
  r2:=public.pulse_observer_lease_v1(u,a,'renew',token+1);assert not (r2->>'held')::boolean;
  r2:=public.pulse_observer_lease_v1(u,a,'renew',token);assert (r2->>'held')::boolean;
  select to_jsonb(ev)-'id'-'created_at' into strict e from public.pulse_events ev
    where ev.user_id=u and ev.provider='pumpdev' and exists(select 1 from public.pulse_signals sig
      where sig.user_id=u and sig.signature=ev.signature and sig.wallet=ev.wallet and sig.mint=ev.mint
        and sig.config_snapshot->>'mode'='shadow') limit 1;
  select to_jsonb(sig)-'id'-'created_at' into strict s from public.pulse_signals sig
    where sig.user_id=u and sig.signature=e->>'signature';
  r:=public.pulse_observer_commit_v1(u,a,token,batch,jsonb_build_array(e),jsonb_build_array(s));
  assert (r->>'accepted')::boolean and (r->>'records')::int=2;
  assert (r->>'inserted_events')::int=0 and (r->>'inserted_signals')::int=0;
  r:=public.pulse_observer_commit_v1(u,a,token,batch,jsonb_build_array(e),jsonb_build_array(s));
  assert (r->>'replayed_batch')::boolean;
  begin
    perform public.pulse_observer_commit_v1(u,a,token,batch,
      jsonb_build_array(jsonb_set(e,'{side}','"invalid"')),jsonb_build_array(s));
    raise exception 'CHANGED_BATCH_ACCEPTED';
  exception when raise_exception then if sqlerrm<>'OBSERVER_BATCH_CONFLICT' then raise; end if; end;
  begin
    perform public.pulse_observer_commit_v1(u,a,token,gen_random_uuid(),jsonb_build_array(e),
      jsonb_build_array(jsonb_set(s,'{mint}','"rollback-only-collision"')));
    raise exception 'IDENTITY_COLLISION_ACCEPTED';
  exception when raise_exception then if sqlerrm<>'OBSERVER_IDENTITY_CONFLICT' then raise; end if; end;
  -- An invalid signal must roll back the event inserted earlier in the SAME RPC.
  begin
    perform public.pulse_observer_commit_v1(u,a,token,gen_random_uuid(),
      jsonb_build_array(jsonb_set(e,'{signature}',to_jsonb(probe))),
      jsonb_build_array(jsonb_set(jsonb_set(s,'{signature}',to_jsonb(probe)),'{decision}','"INVALID"')));
    raise exception 'INVALID_SIGNAL_ACCEPTED';
  exception when check_violation then null; end;
  select count(*) into n from public.pulse_events where user_id=u and signature=probe;assert n=0;
  update public.pulse_observer_leases set expires_at=clock_timestamp()-interval '1 second' where user_id=u;
  begin
    perform public.pulse_observer_commit_v1(u,a,token,batch,jsonb_build_array(e),jsonb_build_array(s));
    raise exception 'EXPIRED_WRITER_ACCEPTED';
  exception when raise_exception then if sqlerrm<>'OBSERVER_LEASE_NOT_HELD' then raise; end if; end;
  r2:=public.pulse_observer_lease_v1(u,b,'acquire',null);assert (r2->>'held')::boolean;
  next_token:=(r2->>'fencing_token')::bigint;assert next_token>token;
  perform public.pulse_observer_lease_v1(u,a,'release',token);
  assert exists(select 1 from public.pulse_observer_leases where user_id=u and holder_id=b and expires_at>clock_timestamp());
  r:=public.pulse_observer_lease_v1(u,a,'renew',token);assert not (r->>'held')::boolean;
  assert not has_function_privilege('anon','public.pulse_observer_lease_v1(uuid,uuid,text,bigint)','EXECUTE');
  assert not has_function_privilege('authenticated','public.pulse_observer_commit_v1(uuid,uuid,bigint,uuid,jsonb,jsonb)','EXECUTE');
  assert not has_table_privilege('anon','public.pulse_observer_leases','SELECT');
  assert not has_table_privilege('authenticated','public.pulse_observer_commits','INSERT');
end $$;
rollback;
select 'LEASE_EXCLUSION_FENCING_ATOMICITY_IDEMPOTENCY_AND_PRIVATE_GRANTS_VERIFIED_ROLLBACK_ONLY' as verification;
