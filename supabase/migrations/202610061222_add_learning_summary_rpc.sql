create or replace function public.mv_get_learning_summary()
returns jsonb language sql stable security invoker set search_path=public as $fn$
with mine as (
  select regexp_replace(o.model_key,'_v[0-9]+$','') model_key,o.symbol,o.is_correct,o.resolved_at
  from public.lab_prediction_outcomes o join public.mv_installations i on i.install_id=o.install_id
  where i.user_id=auth.uid()
), totals as (
  select count(*)::bigint resolved,count(*) filter(where is_correct is true)::bigint correct,count(*) filter(where is_correct is false)::bigint wrong,count(*) filter(where resolved_at>=now()-interval '24 hours')::bigint resolved_24h,max(resolved_at) latest_resolved_at from mine
), by_model as (
  select model_key,count(*)::bigint resolved,count(*) filter(where is_correct is true)::bigint correct,count(*) filter(where is_correct is false)::bigint wrong,round(100.0*count(*) filter(where is_correct is true)/nullif(count(*) filter(where is_correct is not null),0),2) accuracy_pct,max(resolved_at) latest_resolved_at from mine group by model_key
), by_symbol as (
  select symbol,count(*)::bigint resolved,count(*) filter(where is_correct is true)::bigint correct,count(*) filter(where is_correct is false)::bigint wrong,round(100.0*count(*) filter(where is_correct is true)/nullif(count(*) filter(where is_correct is not null),0),2) accuracy_pct,max(resolved_at) latest_resolved_at from mine group by symbol
), learning_state as (
  select champion_key,resolved_count,last_promotion,last_run_at,last_success_at,last_error,updated_at from public.mv_learning_state where user_id=auth.uid() limit 1
)
select jsonb_build_object(
  'resolved',coalesce(t.resolved,0),'correct',coalesce(t.correct,0),'wrong',coalesce(t.wrong,0),
  'accuracy_pct',case when coalesce(t.resolved,0)>0 then round(100.0*t.correct/nullif(t.correct+t.wrong,0),2) else null end,
  'resolved_24h',coalesce(t.resolved_24h,0),'latest_resolved_at',t.latest_resolved_at,
  'by_model',coalesce((select jsonb_agg(to_jsonb(m) order by m.resolved desc,m.model_key) from by_model m),'[]'::jsonb),
  'by_symbol',coalesce((select jsonb_agg(to_jsonb(s) order by s.resolved desc,s.symbol) from by_symbol s),'[]'::jsonb),
  'learning_state',(select to_jsonb(ls) from learning_state ls)
) from totals t;
$fn$;
grant execute on function public.mv_get_learning_summary() to authenticated;
