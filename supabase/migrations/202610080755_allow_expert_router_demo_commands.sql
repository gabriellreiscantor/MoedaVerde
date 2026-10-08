-- Allow the authenticated Expert Router to enqueue DEMO-only trade commands.
-- Scope remains restricted to the user's own active installation and DEMO_AUTO mode.

drop policy if exists mv_commands_insert_own on public.mv_commands;

create policy mv_commands_insert_own
on public.mv_commands
for insert
to authenticated
with check (
  auth.uid() = user_id
  and exists (
    select 1
    from public.mv_installations i
    where i.install_id = mv_commands.install_id
      and i.user_id = auth.uid()
      and i.active = true
  )
  and command_type = any(array[
    'START_DEMO'::text,
    'STOP_DEMO'::text,
    'SCAN_NOW'::text,
    'SWITCH_ASSET'::text,
    'PREPARE_DEMO_TRADE'::text,
    'KRONOS_PREDICT'::text
  ])
  and (
    command_type <> 'PREPARE_DEMO_TRADE'::text
    or coalesce(payload->>'source','') = 'manual_shell_test'
    or (
      coalesce(payload->>'source','') in ('moedaverde_operate','moedaverde_expert_router_v1')
      and exists (
        select 1
        from public.mv_settings s
        where s.user_id = auth.uid()
          and s.operating_enabled = true
          and s.operating_mode = 'DEMO_AUTO'
      )
    )
  )
  and (
    command_type <> 'KRONOS_PREDICT'::text
    or (
      coalesce(payload->>'source','') = 'kronos_shadow'
      and coalesce(payload->>'shadow_only','false') = 'true'
    )
  )
);
