-- Virtual prediction attribution + bounded contextual self-learning.
-- Every resolved virtual prediction gets a structured post-mortem.
-- Context performance feeds future calibrated probabilities, capped to avoid overfitting.

create table if not exists public.mv_prediction_postmortems (
  id uuid primary key default gen_random_uuid(),
  prediction_client_event_id text not null unique,
  install_id text not null,
  snapshot_client_event_id text,
  symbol text not null,
  model_key text not null,
  direction text not null,
  result text not null check (result in ('WIN','LOSS','DRAW')),
  is_correct boolean,
  predicted_at timestamptz not null,
  expires_at timestamptz not null,
  resolved_at timestamptz,
  pre_snapshot_client_event_id text,
  post_snapshot_client_event_id text,
  entry_price numeric,
  exit_price numeric,
  entry_features jsonb not null default '{}'::jsonb,
  exit_features jsonb not null default '{}'::jsonb,
  deltas jsonb not null default '{}'::jsonb,
  context jsonb not null default '{}'::jsonb,
  tags text[] not null default '{}'::text[],
  hypothesis text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists mv_prediction_postmortems_install_time_idx
  on public.mv_prediction_postmortems(install_id,predicted_at desc);
create index if not exists mv_prediction_postmortems_model_time_idx
  on public.mv_prediction_postmortems(model_key,resolved_at desc);
create index if not exists mv_prediction_postmortems_context_idx
  on public.mv_prediction_postmortems(model_key,symbol,result,resolved_at desc);
create index if not exists mv_prediction_postmortems_tags_gin
  on public.mv_prediction_postmortems using gin(tags);
create index if not exists lab_market_snapshots_install_symbol_time_idx
  on public.lab_market_snapshots(install_id,symbol,observed_at desc);

alter table public.mv_prediction_postmortems enable row level security;
drop policy if exists mv_prediction_postmortems_read_owner on public.mv_prediction_postmortems;
create policy mv_prediction_postmortems_read_owner
on public.mv_prediction_postmortems for select to authenticated
using (
  exists (
    select 1 from public.mv_installations i
    where i.install_id=mv_prediction_postmortems.install_id
      and i.user_id=auth.uid()
  )
);
grant select on public.mv_prediction_postmortems to authenticated;

CREATE OR REPLACE FUNCTION public.mv_build_prediction_postmortem(p_prediction_client_event_id text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p public.lab_predictions%rowtype;
  o public.lab_prediction_outcomes%rowtype;
  pre_row public.lab_market_snapshots%rowtype;
  post_row public.lab_market_snapshots%rowtype;
  v_id uuid;
  v_result text;
  v_model text;
  pre_rsi numeric;
  post_rsi numeric;
  pre_vol numeric;
  post_vol numeric;
  pre_e9 numeric;
  pre_e21 numeric;
  post_e9 numeric;
  post_e21 numeric;
  pre_low numeric;
  pre_high numeric;
  price_change_pct numeric;
  vol_change_pct numeric;
  rsi_delta numeric;
  pre_spread numeric;
  post_spread numeric;
  rsi_bucket text := 'unknown';
  ema_alignment text := 'unknown';
  volatility_bucket text := 'unknown';
  position_bucket text := 'middle';
  movement text := 'unknown';
  tags text[] := '{}'::text[];
  hypothesis text;
begin
  select * into p
  from public.lab_predictions
  where client_event_id=p_prediction_client_event_id
  limit 1;

  if not found then return null; end if;

  select * into o
  from public.lab_prediction_outcomes
  where prediction_client_event_id=p.client_event_id
  limit 1;

  if not found then return null; end if;

  v_result := case
    when o.is_correct is true then 'WIN'
    when o.is_correct is false then 'LOSS'
    else 'DRAW'
  end;
  v_model := regexp_replace(coalesce(p.model_key,''),'_v[0-9]+$','');

  select * into pre_row
  from public.lab_market_snapshots
  where client_event_id=p.snapshot_client_event_id
  limit 1;

  if pre_row.id is null then
    select * into pre_row
    from public.lab_market_snapshots s
    where s.install_id=p.install_id
      and s.symbol=p.symbol
      and s.observed_at between p.predicted_at-interval '2 minutes' and p.predicted_at+interval '15 seconds'
    order by abs(extract(epoch from (s.observed_at-p.predicted_at)))
    limit 1;
  end if;

  select * into post_row
  from public.lab_market_snapshots s
  where s.install_id=p.install_id
    and s.symbol=p.symbol
    and s.observed_at between p.expires_at-interval '15 seconds' and p.expires_at+interval '2 minutes'
  order by
    case when s.observed_at>=p.expires_at then 0 else 1 end,
    abs(extract(epoch from (s.observed_at-p.expires_at)))
  limit 1;

  pre_rsi := nullif(pre_row.features->>'rsi14','')::numeric;
  post_rsi := nullif(post_row.features->>'rsi14','')::numeric;
  pre_vol := nullif(pre_row.features->>'volatility','')::numeric;
  post_vol := nullif(post_row.features->>'volatility','')::numeric;
  pre_e9 := nullif(pre_row.features->>'ema9','')::numeric;
  pre_e21 := nullif(pre_row.features->>'ema21','')::numeric;
  post_e9 := nullif(post_row.features->>'ema9','')::numeric;
  post_e21 := nullif(post_row.features->>'ema21','')::numeric;
  pre_low := nullif(pre_row.features->>'recentLow','')::numeric;
  pre_high := nullif(pre_row.features->>'recentHigh','')::numeric;

  if p.entry_price is not null and o.outcome_price is not null and p.entry_price<>0 then
    price_change_pct := 100*(o.outcome_price-p.entry_price)/p.entry_price;
  end if;
  if pre_vol is not null and post_vol is not null and pre_vol<>0 then
    vol_change_pct := 100*(post_vol-pre_vol)/pre_vol;
  end if;
  if pre_rsi is not null and post_rsi is not null then
    rsi_delta := post_rsi-pre_rsi;
  end if;
  if pre_e9 is not null and pre_e21 is not null then pre_spread:=pre_e9-pre_e21; end if;
  if post_e9 is not null and post_e21 is not null then post_spread:=post_e9-post_e21; end if;

  if pre_rsi is not null then
    rsi_bucket := case when pre_rsi<=35 then 'oversold' when pre_rsi>=65 then 'overbought' else 'neutral' end;
  end if;
  if pre_spread is not null then
    ema_alignment := case when pre_spread>0 then 'bullish' when pre_spread<0 then 'bearish' else 'flat' end;
  end if;
  if pre_vol is not null then
    volatility_bucket := case when pre_vol<0.001 then 'low' when pre_vol<0.003 then 'normal' else 'high' end;
  end if;

  if p.entry_price is not null and pre_low is not null and pre_high is not null and pre_high>pre_low then
    if p.entry_price <= pre_low + (pre_high-pre_low)*0.2 then position_bucket:='near_low';
    elsif p.entry_price >= pre_high - (pre_high-pre_low)*0.2 then position_bucket:='near_high';
    else position_bucket:='middle';
    end if;
  end if;

  if price_change_pct is not null then
    if (p.direction='BUY' and price_change_pct>0) or (p.direction='SELL' and price_change_pct<0) then
      movement:='favor'; tags:=array_append(tags,'MOVIMENTO_A_FAVOR');
    elsif price_change_pct<>0 then
      movement:='contra'; tags:=array_append(tags,'MOVIMENTO_CONTRA');
    else
      movement:='flat';
    end if;
  end if;

  if pre_row.regime='RANGE' and post_row.regime='RANGE' then tags:=array_append(tags,'RANGE_PERSISTIU'); end if;
  if pre_row.regime='RANGE' and post_row.regime is not null and post_row.regime<>'RANGE' then tags:=array_append(tags,'RANGE_ROMPEU'); end if;
  if rsi_bucket='oversold' then tags:=array_append(tags,'RSI_SOBREVENDIDO_ENTRADA'); end if;
  if rsi_bucket='overbought' then tags:=array_append(tags,'RSI_SOBRECOMPRADO_ENTRADA'); end if;
  if rsi_delta is not null and rsi_delta>=5 then tags:=array_append(tags,'RSI_SUBIU'); end if;
  if rsi_delta is not null and rsi_delta<=-5 then tags:=array_append(tags,'RSI_CAIU'); end if;
  if vol_change_pct is not null and vol_change_pct>=15 then tags:=array_append(tags,'VOLATILIDADE_ACELEROU'); end if;
  if vol_change_pct is not null and vol_change_pct<=-15 then tags:=array_append(tags,'VOLATILIDADE_CAIU'); end if;
  if pre_spread is not null and post_spread is not null and pre_spread*post_spread<0 then tags:=array_append(tags,'CRUZAMENTO_EMA'); end if;
  if p.entry_price is not null and pre_high is not null and p.entry_price>pre_high then tags:=array_append(tags,'ENTRADA_ACIMA_MAXIMA_RECENTE'); end if;
  if p.entry_price is not null and pre_low is not null and p.entry_price<pre_low then tags:=array_append(tags,'ENTRADA_ABAIXO_MINIMA_RECENTE'); end if;

  if v_model='mean_reversion' then
    tags:=array_append(tags,case when v_result='WIN' then 'REVERSAO_FUNCIONOU' when v_result='LOSS' then 'REVERSAO_FALHOU' else 'REVERSAO_NEUTRA' end);
  elsif v_model='trend_momentum' then
    tags:=array_append(tags,case when v_result='WIN' then 'TENDENCIA_CONFIRMOU' when v_result='LOSS' then 'TENDENCIA_FALHOU' else 'TENDENCIA_NEUTRA' end);
  elsif v_model='breakout' then
    tags:=array_append(tags,case when v_result='WIN' then 'ROMPIMENTO_FUNCIONOU' when v_result='LOSS' then 'ROMPIMENTO_FALHOU' else 'ROMPIMENTO_NEUTRO' end);
  elsif v_model='ensemble' then
    tags:=array_append(tags,case when v_result='WIN' then 'CONSENSO_FUNCIONOU' when v_result='LOSS' then 'CONSENSO_FALHOU' else 'CONSENSO_NEUTRO' end);
  elsif v_model='kronos_small' then
    tags:=array_append(tags,case when v_result='WIN' then 'KRONOS_ACERTOU' when v_result='LOSS' then 'KRONOS_ERROU' else 'KRONOS_NEUTRO' end);
  end if;

  hypothesis := v_result || ' · ' ||
    case when array_length(tags,1)>0 then array_to_string(tags,' · ') else 'SEM_PADRAO_CLASSIFICADO' end;

  insert into public.mv_prediction_postmortems(
    prediction_client_event_id,install_id,snapshot_client_event_id,symbol,model_key,direction,
    result,is_correct,predicted_at,expires_at,resolved_at,
    pre_snapshot_client_event_id,post_snapshot_client_event_id,
    entry_price,exit_price,entry_features,exit_features,deltas,context,tags,hypothesis,updated_at
  ) values (
    p.client_event_id,p.install_id,p.snapshot_client_event_id,p.symbol,p.model_key,p.direction,
    v_result,o.is_correct,p.predicted_at,p.expires_at,o.resolved_at,
    pre_row.client_event_id,post_row.client_event_id,
    p.entry_price,o.outcome_price,
    coalesce(pre_row.features,'{}'::jsonb),coalesce(post_row.features,'{}'::jsonb),
    jsonb_build_object(
      'price_change_pct',price_change_pct,
      'rsi_delta',rsi_delta,
      'volatility_change_pct',vol_change_pct,
      'ema_spread_entry',pre_spread,
      'ema_spread_exit',post_spread,
      'expiry_observation_delay_seconds',
        case when o.resolved_at is not null then extract(epoch from (o.resolved_at-p.expires_at)) else null end
    ),
    jsonb_build_object(
      'rsi_bucket',rsi_bucket,
      'ema_alignment',ema_alignment,
      'volatility_bucket',volatility_bucket,
      'position_bucket',position_bucket,
      'movement',movement,
      'entry_regime',coalesce(pre_row.regime,p.regime),
      'exit_regime',post_row.regime
    ),
    tags,hypothesis,now()
  )
  on conflict (prediction_client_event_id) do update set
    result=excluded.result,
    is_correct=excluded.is_correct,
    resolved_at=excluded.resolved_at,
    post_snapshot_client_event_id=coalesce(excluded.post_snapshot_client_event_id,mv_prediction_postmortems.post_snapshot_client_event_id),
    exit_price=coalesce(excluded.exit_price,mv_prediction_postmortems.exit_price),
    entry_features=case when excluded.entry_features<>'{}'::jsonb then excluded.entry_features else mv_prediction_postmortems.entry_features end,
    exit_features=case when excluded.exit_features<>'{}'::jsonb then excluded.exit_features else mv_prediction_postmortems.exit_features end,
    deltas=excluded.deltas,
    context=excluded.context,
    tags=excluded.tags,
    hypothesis=excluded.hypothesis,
    updated_at=now()
  returning id into v_id;

  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.mv_prediction_postmortem_on_outcome()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.mv_build_prediction_postmortem(new.prediction_client_event_id);
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.mv_prediction_postmortem_on_snapshot()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record;
begin
  for r in
    select p.client_event_id
    from public.lab_predictions p
    join public.lab_prediction_outcomes o on o.prediction_client_event_id=p.client_event_id
    where p.install_id=new.install_id
      and p.symbol=new.symbol
      and new.observed_at between p.expires_at-interval '15 seconds' and p.expires_at+interval '2 minutes'
      and p.predicted_at>=now()-interval '2 days'
  loop
    perform public.mv_build_prediction_postmortem(r.client_event_id);
  end loop;
  return new;
end;
$function$;

drop trigger if exists trg_mv_prediction_postmortem_on_outcome on public.lab_prediction_outcomes;
create trigger trg_mv_prediction_postmortem_on_outcome
after insert or update of outcome_price,is_correct,resolved_at on public.lab_prediction_outcomes
for each row execute function public.mv_prediction_postmortem_on_outcome();

drop trigger if exists trg_mv_prediction_postmortem_on_snapshot on public.lab_market_snapshots;
create trigger trg_mv_prediction_postmortem_on_snapshot
after insert on public.lab_market_snapshots
for each row execute function public.mv_prediction_postmortem_on_snapshot();

create or replace view public.mv_prediction_pattern_stats
with (security_invoker=true) as
SELECT install_id,
    regexp_replace(model_key, '_v[0-9]+$'::text, ''::text) AS model_key,
    symbol,
    COALESCE(context ->> 'entry_regime'::text, 'UNKNOWN'::text) AS regime,
    direction,
    COALESCE(context ->> 'rsi_bucket'::text, 'unknown'::text) AS rsi_bucket,
    COALESCE(context ->> 'ema_alignment'::text, 'unknown'::text) AS ema_alignment,
    COALESCE(context ->> 'volatility_bucket'::text, 'unknown'::text) AS volatility_bucket,
    count(*)::integer AS n,
    count(*) FILTER (WHERE result = 'WIN'::text)::integer AS wins,
    count(*) FILTER (WHERE result = 'LOSS'::text)::integer AS losses,
    round(100.0 * count(*) FILTER (WHERE result = 'WIN'::text)::numeric / NULLIF(count(*) FILTER (WHERE result = ANY (ARRAY['WIN'::text, 'LOSS'::text])), 0)::numeric, 2) AS win_rate,
    max(resolved_at) AS latest_resolved_at
   FROM mv_prediction_postmortems p
  WHERE (result = ANY (ARRAY['WIN'::text, 'LOSS'::text])) AND resolved_at >= (now() - '14 days'::interval)
  GROUP BY install_id, (regexp_replace(model_key, '_v[0-9]+$'::text, ''::text)), symbol, (COALESCE(context ->> 'entry_regime'::text, 'UNKNOWN'::text)), direction, (COALESCE(context ->> 'rsi_bucket'::text, 'unknown'::text)), (COALESCE(context ->> 'ema_alignment'::text, 'unknown'::text)), (COALESCE(context ->> 'volatility_bucket'::text, 'unknown'::text));

grant select on public.mv_prediction_pattern_stats to authenticated;

CREATE OR REPLACE FUNCTION public.mv_get_adaptive_model_state()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
with mine as (
  select
    regexp_replace(p.model_key,'_v[0-9]+$','') as model_key,
    p.symbol,
    coalesce(p.context->>'entry_regime','UNKNOWN') as regime,
    p.direction,
    coalesce(p.context->>'rsi_bucket','unknown') as rsi_bucket,
    coalesce(p.context->>'ema_alignment','unknown') as ema_alignment,
    coalesce(p.context->>'volatility_bucket','unknown') as volatility_bucket,
    p.result,
    p.resolved_at
  from public.mv_prediction_postmortems p
  join public.mv_installations i on i.install_id=p.install_id
  where i.user_id=auth.uid()
    and p.result in ('WIN','LOSS')
    and p.resolved_at>=now()-interval '14 days'
),
exact_stats as (
  select
    'exact'::text as level,model_key,symbol,regime,direction,rsi_bucket,ema_alignment,volatility_bucket,
    count(*)::int n,
    count(*) filter(where result='WIN')::int wins,
    count(*) filter(where result='LOSS')::int losses,
    max(resolved_at) latest_resolved_at
  from mine
  group by model_key,symbol,regime,direction,rsi_bucket,ema_alignment,volatility_bucket
  having count(*)>=15
),
broad_stats as (
  select
    'broad'::text as level,model_key,symbol,regime,direction,
    null::text as rsi_bucket,null::text as ema_alignment,null::text as volatility_bucket,
    count(*)::int n,
    count(*) filter(where result='WIN')::int wins,
    count(*) filter(where result='LOSS')::int losses,
    max(resolved_at) latest_resolved_at
  from mine
  group by model_key,symbol,regime,direction
  having count(*)>=25
),
regime_stats as (
  select
    'regime'::text as level,model_key,null::text as symbol,regime,direction,
    null::text as rsi_bucket,null::text as ema_alignment,null::text as volatility_bucket,
    count(*)::int n,
    count(*) filter(where result='WIN')::int wins,
    count(*) filter(where result='LOSS')::int losses,
    max(resolved_at) latest_resolved_at
  from mine
  group by model_key,regime,direction
  having count(*)>=40
),
all_stats as (
  select * from exact_stats
  union all select * from broad_stats
  union all select * from regime_stats
),
scored as (
  select *,
    round(100.0*wins/nullif(wins+losses,0),2) as win_rate,
    (wins+10.0)/(n+20.0) as posterior,
    least(1.0,n/75.0) as sample_weight
  from all_stats
),
final as (
  select *,
    greatest(
      case when level='exact' then -0.08 when level='broad' then -0.06 else -0.04 end,
      least(
        case when level='exact' then 0.08 when level='broad' then 0.06 else 0.04 end,
        (posterior-0.5)*0.5*sample_weight
      )
    ) as probability_adjustment
  from scored
)
select coalesce(jsonb_agg(to_jsonb(final) order by model_key,level,n desc),'[]'::jsonb)
from final;
$function$;

CREATE OR REPLACE FUNCTION public.mv_get_prediction_learning_summary()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
select jsonb_build_object(
  'postmortems',count(*),
  'wins',count(*) filter(where p.result='WIN'),
  'losses',count(*) filter(where p.result='LOSS'),
  'latest',max(p.resolved_at),
  'models',count(distinct regexp_replace(p.model_key,'_v[0-9]+$',''))
)
from public.mv_prediction_postmortems p
join public.mv_installations i on i.install_id=p.install_id
where i.user_id=auth.uid();
$function$;

CREATE OR REPLACE FUNCTION public.mv_backfill_prediction_postmortems(p_limit integer DEFAULT 2000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record;
declare n integer:=0;
begin
  for r in
    select o.prediction_client_event_id
    from public.lab_prediction_outcomes o
    left join public.mv_prediction_postmortems pm
      on pm.prediction_client_event_id=o.prediction_client_event_id
    where pm.prediction_client_event_id is null
    order by o.resolved_at desc
    limit greatest(1,least(coalesce(p_limit,2000),5000))
  loop
    perform public.mv_build_prediction_postmortem(r.prediction_client_event_id);
    n:=n+1;
  end loop;
  return n;
end;
$function$;

grant execute on function public.mv_get_adaptive_model_state() to authenticated;
grant execute on function public.mv_get_prediction_learning_summary() to authenticated;

update public.mv_model_registry
set params=coalesce(params,'{}'::jsonb)||jsonb_build_object(
  'adaptive_learning',true,
  'adaptive_learning_revision',1,
  'adaptive_context_days',14,
  'adaptive_min_exact_sample',15,
  'adaptive_min_broad_sample',25,
  'adaptive_max_probability_adjustment',0.08
),updated_at=now()
where model_key in ('mean_reversion_v3','trend_momentum_v3','breakout_v3','ensemble_v3');

CREATE OR REPLACE FUNCTION public.mv_run_model_competition(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := now();
  v_last_run timestamptz;
  v_min_prob numeric := 0.62;
  v_min_margin numeric := 12;
  v_min_sample integer := 75;
  v_min_accuracy numeric := 0.55;
  v_min_edge numeric := 0.05;
  v_champion_key text;
  v_champion_base text;
  v_champion_n integer := 0;
  v_champion_acc numeric := null;
  v_candidate_key text;
  v_candidate_base text;
  v_candidate_slot text;
  v_candidate_n integer := 0;
  v_candidate_acc numeric := null;
  v_shadow_promoted jsonb := '[]'::jsonb;
  v_stats jsonb := '{}'::jsonb;
  v_promoted boolean := false;
begin
  if p_user_id is null then return jsonb_build_object('ok',false,'error','missing_user_id'); end if;
  insert into public.mv_learning_state(user_id) values (p_user_id) on conflict (user_id) do nothing;
  select last_run_at into v_last_run from public.mv_learning_state where user_id=p_user_id;
  if v_last_run is not null and v_last_run > v_now-interval '5 minutes' then
    return jsonb_build_object('ok',true,'skipped',true,'reason','cooldown','next_after',v_last_run+interval '5 minutes');
  end if;
  select coalesce(min_probability,0.62),coalesce(min_margin,12)
    into v_min_prob,v_min_margin from public.mv_settings where user_id=p_user_id limit 1;
  update public.mv_learning_state set last_run_at=v_now,last_error=null,updated_at=v_now where user_id=p_user_id;

  with qualified as (
    select regexp_replace(p.model_key,'_v[0-9]+$','') model_base,o.is_correct,o.resolved_at,
           row_number() over(partition by regexp_replace(p.model_key,'_v[0-9]+$','') order by o.resolved_at desc) rn
    from public.lab_prediction_outcomes o
    join public.lab_predictions p on p.client_event_id=o.prediction_client_event_id
    join public.lab_market_snapshots s on s.client_event_id=p.snapshot_client_event_id
    join public.mv_installations i on i.install_id=p.install_id
    where i.user_id=p_user_id and s.market_source='hezilex_dom'
      and p.predicted_at>=timestamptz '2026-10-06 22:44:40+00'
      and o.is_correct is not null
      and coalesce(p.calibrated_probability,p.confidence_score)>=v_min_prob
      and abs(coalesce(p.buy_score,50)-coalesce(p.sell_score,50))>=v_min_margin
  ), stats as (
    select model_base,count(*)::int n,count(*) filter(where is_correct)::int wins,
           avg(case when is_correct then 1.0 else 0.0 end)::numeric accuracy,max(resolved_at) last_result
    from qualified where rn<=200 group by model_base
  )
  select coalesce(jsonb_object_agg(model_base,jsonb_build_object(
    'n',n,'wins',wins,'accuracy',round(accuracy*100,2),'last_result',last_result
  )),'{}'::jsonb) into v_stats from stats;

  select model_key,regexp_replace(model_key,'_v[0-9]+$','')
    into v_champion_key,v_champion_base
  from public.mv_model_registry where enabled=true and slot='champion'
  order by updated_at desc limit 1;

  if v_champion_key is null then
    select model_key,regexp_replace(model_key,'_v[0-9]+$','')
      into v_champion_key,v_champion_base
    from public.mv_model_registry where enabled=true and slot in ('challenger','shadow')
    order by case when slot='challenger' then 0 else 1 end,updated_at desc limit 1;
    if v_champion_key is not null then
      update public.mv_model_registry set slot='champion',promoted_at=v_now,updated_at=v_now where model_key=v_champion_key;
    end if;
  end if;

  for v_candidate_key,v_candidate_base,v_candidate_n,v_candidate_acc in
    with qualified as (
      select regexp_replace(p.model_key,'_v[0-9]+$','') model_base,o.is_correct,o.resolved_at,
             row_number() over(partition by regexp_replace(p.model_key,'_v[0-9]+$','') order by o.resolved_at desc) rn
      from public.lab_prediction_outcomes o
      join public.lab_predictions p on p.client_event_id=o.prediction_client_event_id
      join public.lab_market_snapshots s on s.client_event_id=p.snapshot_client_event_id
      join public.mv_installations i on i.install_id=p.install_id
      where i.user_id=p_user_id and s.market_source='hezilex_dom' and o.is_correct is not null
        and coalesce(p.calibrated_probability,p.confidence_score)>=v_min_prob
        and abs(coalesce(p.buy_score,50)-coalesce(p.sell_score,50))>=v_min_margin
    ), stats as (
      select model_base,count(*)::int n,avg(case when is_correct then 1.0 else 0.0 end)::numeric accuracy
      from qualified where rn<=200 group by model_base
    )
    select r.model_key,regexp_replace(r.model_key,'_v[0-9]+$',''),s.n,s.accuracy
    from public.mv_model_registry r join stats s on s.model_base=regexp_replace(r.model_key,'_v[0-9]+$','')
    where r.enabled=true and r.slot='shadow' and s.n>=v_min_sample and s.accuracy>=v_min_accuracy
  loop
    update public.mv_model_registry
    set slot='challenger',promoted_at=v_now,
        params=case when v_candidate_key='kronos_small_v1'
          then jsonb_set(jsonb_set(params,'{shadow_only}','false'::jsonb,true),'{decision_weight}','0'::jsonb,true)
          else params end,
        updated_at=v_now
    where model_key=v_candidate_key;
    v_shadow_promoted=v_shadow_promoted||jsonb_build_array(jsonb_build_object(
      'model_key',v_candidate_key,'from','shadow','to','challenger','n',v_candidate_n,'accuracy',round(v_candidate_acc*100,2)
    ));
  end loop;

  select model_key,regexp_replace(model_key,'_v[0-9]+$','')
    into v_champion_key,v_champion_base
  from public.mv_model_registry where enabled=true and slot='champion'
  order by updated_at desc limit 1;

  with qualified as (
    select regexp_replace(p.model_key,'_v[0-9]+$','') model_base,o.is_correct,o.resolved_at,
           row_number() over(partition by regexp_replace(p.model_key,'_v[0-9]+$','') order by o.resolved_at desc) rn
    from public.lab_prediction_outcomes o
    join public.lab_predictions p on p.client_event_id=o.prediction_client_event_id
    join public.lab_market_snapshots s on s.client_event_id=p.snapshot_client_event_id
    join public.mv_installations i on i.install_id=p.install_id
    where i.user_id=p_user_id and s.market_source='hezilex_dom'
      and p.predicted_at>=timestamptz '2026-10-06 22:44:40+00'
      and o.is_correct is not null
      and coalesce(p.calibrated_probability,p.confidence_score)>=v_min_prob
      and abs(coalesce(p.buy_score,50)-coalesce(p.sell_score,50))>=v_min_margin
  ), stats as (
    select model_base,count(*)::int n,avg(case when is_correct then 1.0 else 0.0 end)::numeric accuracy
    from qualified where rn<=200 group by model_base
  )
  select coalesce(s.n,0),s.accuracy into v_champion_n,v_champion_acc
  from stats s where s.model_base=v_champion_base;

  with qualified as (
    select regexp_replace(p.model_key,'_v[0-9]+$','') model_base,o.is_correct,o.resolved_at,
           row_number() over(partition by regexp_replace(p.model_key,'_v[0-9]+$','') order by o.resolved_at desc) rn
    from public.lab_prediction_outcomes o
    join public.lab_predictions p on p.client_event_id=o.prediction_client_event_id
    join public.lab_market_snapshots s on s.client_event_id=p.snapshot_client_event_id
    join public.mv_installations i on i.install_id=p.install_id
    where i.user_id=p_user_id and s.market_source='hezilex_dom'
      and p.predicted_at>=timestamptz '2026-10-06 22:44:40+00'
      and o.is_correct is not null
      and coalesce(p.calibrated_probability,p.confidence_score)>=v_min_prob
      and abs(coalesce(p.buy_score,50)-coalesce(p.sell_score,50))>=v_min_margin
  ), stats as (
    select model_base,count(*)::int n,avg(case when is_correct then 1.0 else 0.0 end)::numeric accuracy
    from qualified where rn<=200 group by model_base
  )
  select r.model_key,regexp_replace(r.model_key,'_v[0-9]+$',''),r.slot,s.n,s.accuracy
    into v_candidate_key,v_candidate_base,v_candidate_slot,v_candidate_n,v_candidate_acc
  from public.mv_model_registry r join stats s on s.model_base=regexp_replace(r.model_key,'_v[0-9]+$','')
  where r.enabled=true and r.slot='challenger'
    and s.n>=v_min_sample and s.accuracy>=v_min_accuracy
    and (r.promoted_at is null or r.promoted_at<=v_now-interval '30 minutes')
  order by s.accuracy desc,s.n desc limit 1;

  if v_candidate_key is not null and v_champion_n>=v_min_sample and v_champion_acc is not null
     and v_candidate_acc>=v_champion_acc+v_min_edge then
    update public.mv_model_registry
    set slot='challenger',
        params=case when model_key='kronos_small_v1'
          then jsonb_set(jsonb_set(params,'{shadow_only}','false'::jsonb,true),'{decision_weight}','0'::jsonb,true)
          else params end,
        updated_at=v_now
    where model_key=v_champion_key;

    update public.mv_model_registry
    set slot='champion',promoted_at=v_now,
        params=case when model_key='kronos_small_v1'
          then jsonb_set(jsonb_set(params,'{shadow_only}','false'::jsonb,true),'{decision_weight}','1'::jsonb,true)
          else params end,
        updated_at=v_now
    where model_key=v_candidate_key;

    v_promoted:=true;
    update public.mv_learning_state
    set champion_key=v_candidate_key,
        last_promotion=jsonb_build_object(
          'at',v_now,'from',v_champion_key,'to',v_candidate_key,
          'champion_sample',v_champion_n,'champion_accuracy',round(v_champion_acc*100,2),
          'candidate_sample',v_candidate_n,'candidate_accuracy',round(v_candidate_acc*100,2),
          'edge_pp',round((v_candidate_acc-v_champion_acc)*100,2),
          'rules',jsonb_build_object(
            'min_sample',v_min_sample,'min_accuracy_pct',v_min_accuracy*100,'min_edge_pp',v_min_edge*100,
            'market_source','hezilex_dom','clean_since','2026-10-06T22:44:40Z',
            'qualified_only',true,'adaptive_probability',true
          )
        ),updated_at=v_now
    where user_id=p_user_id;
    v_champion_key:=v_candidate_key;
  end if;

  update public.mv_learning_state
  set champion_key=coalesce(v_champion_key,champion_key),
      model_recent=v_stats,
      resolved_count=(
        select count(*)::int
        from public.lab_prediction_outcomes o
        join public.lab_predictions p on p.client_event_id=o.prediction_client_event_id
        join public.lab_market_snapshots s on s.client_event_id=p.snapshot_client_event_id
        join public.mv_installations i on i.install_id=p.install_id
        where i.user_id=p_user_id and s.market_source='hezilex_dom'
          and p.predicted_at>=timestamptz '2026-10-06 22:44:40+00'
      ),
      last_success_at=v_now,last_error=null,updated_at=v_now
  where user_id=p_user_id;

  return jsonb_build_object(
    'ok',true,'promoted',v_promoted,'champion_key',v_champion_key,
    'shadow_to_challenger',v_shadow_promoted,
    'rules',jsonb_build_object(
      'min_sample',v_min_sample,'min_accuracy_pct',v_min_accuracy*100,'min_edge_pp',v_min_edge*100,
      'market_source','hezilex_dom','clean_since','2026-10-06T22:44:40Z',
      'min_probability',v_min_prob,'min_margin',v_min_margin,'window',200,'adaptive_probability',true
    ),
    'stats',v_stats
  );
exception when others then
  update public.mv_learning_state set last_error=sqlerrm,updated_at=now() where user_id=p_user_id;
  return jsonb_build_object('ok',false,'error',sqlerrm);
end;
$function$;

