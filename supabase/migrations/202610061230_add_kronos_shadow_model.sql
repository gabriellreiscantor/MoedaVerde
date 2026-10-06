alter table public.mv_commands drop constraint if exists mv_commands_command_type_check;
alter table public.mv_commands
  add constraint mv_commands_command_type_check
  check (command_type = any (array[
    'START_DEMO'::text,
    'STOP_DEMO'::text,
    'SCAN_NOW'::text,
    'SWITCH_ASSET'::text,
    'PREPARE_DEMO_TRADE'::text,
    'KRONOS_PREDICT'::text,
    'INSTALL_KRONOS'::text
  ]));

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
  )
  and command_type = any (array[
    'START_DEMO'::text,
    'STOP_DEMO'::text,
    'SCAN_NOW'::text,
    'SWITCH_ASSET'::text,
    'PREPARE_DEMO_TRADE'::text,
    'KRONOS_PREDICT'::text,
    'INSTALL_KRONOS'::text
  ])
  and (
    command_type <> 'PREPARE_DEMO_TRADE'
    or coalesce(payload->>'source','') = 'manual_shell_test'
    or (
      coalesce(payload->>'source','') = 'moedaverde_operate'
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
    command_type <> 'KRONOS_PREDICT'
    or (
      coalesce(payload->>'source','') = 'kronos_shadow'
      and coalesce(payload->>'shadow_only','false') = 'true'
    )
  )
  and (
    command_type <> 'INSTALL_KRONOS'
    or (
      coalesce(payload->>'source','') = 'kronos_install'
      and coalesce(payload->>'shadow_only','false') = 'true'
    )
  )
);

alter table public.mv_model_registry drop constraint if exists mv_model_registry_slot_check;
alter table public.mv_model_registry
  add constraint mv_model_registry_slot_check
  check (slot = any (array['champion'::text,'challenger'::text,'shadow'::text]));

insert into public.mv_model_registry(
  model_key,name,family,slot,version,enabled,params,promoted_at,updated_at
) values (
  'kronos_small_v1',
  'Kronos Small',
  'kronos_foundation',
  'shadow',
  1,
  true,
  jsonb_build_object(
    'shadow_only', true,
    'model_id', 'NeoQuasar/Kronos-small',
    'model_revision', '901c26c1332695a2a8f243eb2f37243a37bea320',
    'tokenizer_id', 'NeoQuasar/Kronos-Tokenizer-base',
    'tokenizer_revision', '0e0117387f39004a9016484a186a908917e22426',
    'source_repo', 'shiyu-coder/Kronos',
    'source_commit', '67b630e67f6a18c9e9be918d9b4337c960db1e9a',
    'horizon_minutes', 5,
    'sample_paths', 3,
    'max_context', 512,
    'decision_weight', 0
  ),
  null,
  now()
)
on conflict (model_key) do update
set name=excluded.name,
    family=excluded.family,
    slot=excluded.slot,
    version=excluded.version,
    enabled=excluded.enabled,
    params=excluded.params,
    updated_at=now();
