-- Bridge for the running legacy observer: its ignore-duplicates header used the
-- default primary-key conflict target, instead of the existing natural keys.
-- Keep different wallet/mint identities as errors; never silently discard them.
create or replace function public.pulse_legacy_ignore_exact_duplicate()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare v_prefer text;
begin
  if current_user <> 'service_role' then return new; end if;
  v_prefer := coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb ->> 'prefer';
  if coalesce(v_prefer,'') not like '%resolution=ignore-duplicates%' then return new; end if;
  if tg_table_name = 'pulse_events' and new.provider = 'pumpdev' then
    if exists (select 1 from public.pulse_events e
      where e.user_id=new.user_id and e.provider=new.provider and e.signature=new.signature
        and e.wallet=new.wallet and e.mint=new.mint and e.side=new.side)
    then return null; end if;
  elsif tg_table_name = 'pulse_signals' and new.config_snapshot->>'mode' = 'shadow' then
    if exists (select 1 from public.pulse_signals s
      where s.user_id=new.user_id and s.signature=new.signature
        and s.wallet=new.wallet and s.mint=new.mint
        and s.config_snapshot->>'mode'='shadow')
    then return null; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.pulse_legacy_ignore_exact_duplicate() from public,anon,authenticated;
grant execute on function public.pulse_legacy_ignore_exact_duplicate() to service_role;
create trigger pulse_legacy_ignore_exact_duplicate
before insert on public.pulse_events for each row
execute function public.pulse_legacy_ignore_exact_duplicate();
create trigger pulse_legacy_ignore_exact_duplicate
before insert on public.pulse_signals for each row
execute function public.pulse_legacy_ignore_exact_duplicate();
comment on function public.pulse_legacy_ignore_exact_duplicate() is
'Temporary compatibility for legacy backend ignore-duplicates requests. Exact natural-key identities only; no writes granted to clients.';
