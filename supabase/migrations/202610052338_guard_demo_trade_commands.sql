drop policy if exists mv_commands_insert_own on public.mv_commands;

create policy mv_commands_insert_own
on public.mv_commands
for insert
to authenticated
with check (
  (select auth.uid()) = user_id
  and exists (
    select 1
    from public.mv_installations i
    where i.install_id = mv_commands.install_id
      and i.user_id = (select auth.uid())
  )
  and command_type = any (array[
    'START_DEMO'::text,
    'STOP_DEMO'::text,
    'SCAN_NOW'::text,
    'SWITCH_ASSET'::text,
    'PREPARE_DEMO_TRADE'::text
  ])
  and (
    command_type <> 'PREPARE_DEMO_TRADE'
    or coalesce(payload->>'source','') = 'manual_shell_test'
    or (
      coalesce(payload->>'source','') = 'moedaverde_operate'
      and exists (
        select 1
        from public.mv_settings s
        where s.user_id = (select auth.uid())
          and s.operating_enabled = true
          and s.operating_mode = 'DEMO_AUTO'
      )
    )
  )
);
