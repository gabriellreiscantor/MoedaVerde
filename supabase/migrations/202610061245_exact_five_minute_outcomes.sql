alter table public.lab_prediction_outcomes
  add column if not exists target_at timestamptz,
  add column if not exists price_at timestamptz,
  add column if not exists outcome_method text not null default 'legacy_scan_price';

create index if not exists lab_prediction_outcomes_method_resolved_idx
  on public.lab_prediction_outcomes(outcome_method, resolved_at desc);

create or replace function public.mv_get_learning_summary()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $fn$
with owned as (
  select
    regexp_replace(o.model_key, '_v[0-9]+$', '') as model_key,
    o.symbol,
    o.is_correct,
    o.resolved_at,
    o.outcome_method
  from public.lab_prediction_outcomes o
  join public.mv_installations i
    on i.install_id = o.install_id
  where i.user_id = auth.uid()
),
mine as (
  select *
  from owned
  where outcome_method = 'exact_5m_candle_close_v2'
),
totals as (
  select
    count(*)::bigint as resolved,
    count(*) filter (where is_correct is true)::bigint as correct,
    count(*) filter (where is_correct is false)::bigint as wrong,
    count(*) filter (where resolved_at >= now() - interval '24 hours')::bigint as resolved_24h,
    max(resolved_at) as latest_resolved_at
  from mine
),
legacy as (
  select count(*)::bigint as legacy_resolved
  from owned
  where outcome_method <> 'exact_5m_candle_close_v2'
),
all_totals as (
  select count(*)::bigint as all_resolved
  from owned
),
by_model as (
  select
    model_key,
    count(*)::bigint as resolved,
    count(*) filter (where is_correct is true)::bigint as correct,
    count(*) filter (where is_correct is false)::bigint as wrong,
    round(
      100.0 * count(*) filter (where is_correct is true)
      / nullif(count(*) filter (where is_correct is not null), 0),
      2
    ) as accuracy_pct,
    max(resolved_at) as latest_resolved_at
  from mine
  group by model_key
),
by_symbol as (
  select
    symbol,
    count(*)::bigint as resolved,
    count(*) filter (where is_correct is true)::bigint as correct,
    count(*) filter (where is_correct is false)::bigint as wrong,
    round(
      100.0 * count(*) filter (where is_correct is true)
      / nullif(count(*) filter (where is_correct is not null), 0),
      2
    ) as accuracy_pct,
    max(resolved_at) as latest_resolved_at
  from mine
  group by symbol
),
learning_state as (
  select
    champion_key,
    resolved_count,
    last_promotion,
    last_run_at,
    last_success_at,
    last_error,
    updated_at
  from public.mv_learning_state
  where user_id = auth.uid()
  limit 1
)
select jsonb_build_object(
  'resolved', coalesce(t.resolved, 0),
  'correct', coalesce(t.correct, 0),
  'wrong', coalesce(t.wrong, 0),
  'accuracy_pct',
    case when coalesce(t.resolved, 0) > 0
      then round(100.0 * t.correct / nullif(t.correct + t.wrong, 0), 2)
      else null
    end,
  'resolved_24h', coalesce(t.resolved_24h, 0),
  'latest_resolved_at', t.latest_resolved_at,
  'legacy_resolved', coalesce(l.legacy_resolved, 0),
  'all_resolved', coalesce(a.all_resolved, 0),
  'evaluation_method', 'exact_5m_candle_close_v2',
  'by_model', coalesce((
    select jsonb_agg(to_jsonb(m) order by m.resolved desc, m.model_key)
    from by_model m
  ), '[]'::jsonb),
  'by_symbol', coalesce((
    select jsonb_agg(to_jsonb(s) order by s.resolved desc, s.symbol)
    from by_symbol s
  ), '[]'::jsonb),
  'learning_state', (
    select to_jsonb(ls)
    from learning_state ls
  )
)
from totals t
cross join legacy l
cross join all_totals a;
$fn$;

grant execute on function public.mv_get_learning_summary() to authenticated;
