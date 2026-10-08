create or replace function public.mv_get_model_window_stats()
returns jsonb
language sql
stable
set search_path = public
as $$
with mine as (
  select
    regexp_replace(o.model_key, '_v[0-9]+$', '') as model_key,
    o.is_correct,
    o.resolved_at
  from public.lab_prediction_outcomes o
  join public.mv_installations i on i.install_id = o.install_id
  where i.user_id = auth.uid()
    and o.is_correct is not null
),
bounds as (
  select
    (date_trunc('day', timezone('America/Cuiaba', now())) at time zone 'America/Cuiaba') as today_start,
    now() - interval '7 days' as week_start,
    now() - interval '30 days' as month_start
),
agg as (
  select
    m.model_key,
    count(*) filter (where m.resolved_at >= b.today_start and m.is_correct is true)::bigint as today_wins,
    count(*) filter (where m.resolved_at >= b.today_start and m.is_correct is false)::bigint as today_losses,
    count(*) filter (where m.resolved_at >= b.week_start and m.is_correct is true)::bigint as week_wins,
    count(*) filter (where m.resolved_at >= b.week_start and m.is_correct is false)::bigint as week_losses,
    count(*) filter (where m.resolved_at >= b.month_start and m.is_correct is true)::bigint as month_wins,
    count(*) filter (where m.resolved_at >= b.month_start and m.is_correct is false)::bigint as month_losses
  from mine m
  cross join bounds b
  group by m.model_key
)
select coalesce(jsonb_agg(to_jsonb(a) order by a.model_key), '[]'::jsonb)
from agg a;
$$;

grant execute on function public.mv_get_model_window_stats() to authenticated;

create or replace function public.mv_upsert_prediction_outcome(
  p_prediction_client_event_id text,
  p_outcome_price numeric,
  p_observed_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pred record;
  v_outcome_direction text;
  v_is_correct boolean;
  v_row public.lab_prediction_outcomes%rowtype;
begin
  if auth.uid() is null then
    raise exception 'authentication required';
  end if;

  if p_outcome_price is null or p_outcome_price <= 0 or p_observed_at is null then
    raise exception 'invalid outcome observation';
  end if;

  select p.*
    into v_pred
  from public.lab_predictions p
  join public.mv_installations i on i.install_id = p.install_id
  where p.client_event_id = p_prediction_client_event_id
    and i.user_id = auth.uid()
  limit 1;

  if not found then
    raise exception 'prediction not found';
  end if;

  if p_observed_at < v_pred.expires_at - interval '15 seconds'
     or p_observed_at > v_pred.expires_at + interval '120 seconds' then
    raise exception 'outcome observation outside allowed expiry window';
  end if;

  v_outcome_direction :=
    case
      when p_outcome_price > v_pred.entry_price then 'BUY'
      when p_outcome_price < v_pred.entry_price then 'SELL'
      else 'FLAT'
    end;

  v_is_correct :=
    case
      when v_outcome_direction = 'FLAT' then null
      else v_outcome_direction = v_pred.direction
    end;

  insert into public.lab_prediction_outcomes(
    client_event_id,
    install_id,
    prediction_client_event_id,
    symbol,
    model_key,
    predicted_direction,
    outcome_direction,
    entry_price,
    outcome_price,
    is_correct,
    resolved_at
  )
  values(
    'mv-expiry:' || v_pred.client_event_id,
    v_pred.install_id,
    v_pred.client_event_id,
    v_pred.symbol,
    v_pred.model_key,
    v_pred.direction,
    v_outcome_direction,
    v_pred.entry_price,
    p_outcome_price,
    v_is_correct,
    p_observed_at
  )
  on conflict (prediction_client_event_id) do update
    set outcome_direction = excluded.outcome_direction,
        outcome_price = excluded.outcome_price,
        is_correct = excluded.is_correct,
        resolved_at = excluded.resolved_at
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.mv_upsert_prediction_outcome(text,numeric,timestamptz) from public;
grant execute on function public.mv_upsert_prediction_outcome(text,numeric,timestamptz) to authenticated;
