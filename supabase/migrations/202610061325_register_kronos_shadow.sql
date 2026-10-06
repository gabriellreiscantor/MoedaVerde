-- Kronos is a research-only fifth model. It must never influence execution in this stage.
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
    'model_id','NeoQuasar/Kronos-small',
    'tokenizer_id','NeoQuasar/Kronos-Tokenizer-base',
    'max_context',512,
    'shadow_only',true,
    'source_repo','shiyu-coder/Kronos',
    'source_commit','67b630e67f6a18c9e9be918d9b4337c960db1e9a',
    'model_revision','901c26c1332695a2a8f243eb2f37243a37bea320',
    'tokenizer_revision','0e0117387f39004a9016484a186a908917e22426',
    'sample_paths',3,
    'decision_weight',0,
    'horizon_minutes',5
  ),
  null,
  now()
)
on conflict (model_key) do update set
  name=excluded.name,
  family=excluded.family,
  slot='shadow',
  version=excluded.version,
  enabled=true,
  params=public.mv_model_registry.params || excluded.params,
  promoted_at=null,
  updated_at=now();
