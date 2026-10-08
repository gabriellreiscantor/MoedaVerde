-- Post-trade attribution and pattern mining for MoedaVerde DEMO trades.
-- Stores evidence-backed hypotheses for why a trade won/lost, based on
-- the market snapshot before entry and around the +5m horizon.

create table if not exists public.mv_trade_postmortems (
  id uuid primary key default gen_random_uuid(),
  demo_action_id uuid not null unique references public.lab_demo_actions(id) on delete cascade,
  install_id text not null,
  decision_event_id text,
  command_id text,
  symbol text not null,
  direction text not null,
  model_key text,
  regime_at_entry text,
  regime_at_exit text,
  result text not null,
  pnl numeric,
  opened_at timestamptz not null,
  expires_at timestamptz,
  settled_at timestamptz,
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

create index if not exists mv_trade_postmortems_install_time_idx
  on public.mv_trade_postmortems(install_id, opened_at desc);
create index if not exists mv_trade_postmortems_model_result_idx
  on public.mv_trade_postmortems(model_key, result, opened_at desc);
create index if not exists mv_trade_postmortems_tags_gin
  on public.mv_trade_postmortems using gin(tags);

alter table public.mv_trade_postmortems enable row level security;

drop policy if exists mv_trade_postmortems_read_owner on public.mv_trade_postmortems;
create policy mv_trade_postmortems_read_owner
on public.mv_trade_postmortems
for select to authenticated
using (
  exists (
    select 1 from public.mv_installations i
    where i.install_id = mv_trade_postmortems.install_id
      and i.user_id = auth.uid()
  )
);

grant select on public.mv_trade_postmortems to authenticated;

create or replace function public.mv_build_trade_postmortem(p_demo_action_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.lab_demo_actions%rowtype;
  pre_row public.lab_market_snapshots%rowtype;
  post_row public.lab_market_snapshots%rowtype;
  v_id uuid;
  v_model text;
  v_decision_event text;
  v_command_id text;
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
  tags text[] := '{}'::text[];
  rsi_bucket text := 'unknown';
  ema_alignment text := 'unknown';
  movement text := 'unknown';
  hypothesis text;
begin
  select * into t from public.lab_demo_actions where id=p_demo_action_id;
  if not found or t.result is null then return null; end if;

  v_decision_event := t.metadata#>>'{command_payload,decision_event_id}';
  v_command_id := t.metadata->>'command_id';
  v_model := coalesce(t.metadata#>>'{command_payload,specialist}',t.metadata#>>'{command_payload,model}');

  select ms.* into pre_row
  from public.lab_market_snapshots ms
  where ms.install_id=t.install_id
    and ms.symbol=t.symbol
    and ms.observed_at <= t.opened_at + interval '10 seconds'
    and ms.observed_at >= t.opened_at - interval '4 minutes'
  order by abs(extract(epoch from (ms.observed_at-t.opened_at)))
  limit 1;

  select ms.* into post_row
  from public.lab_market_snapshots ms
  where ms.install_id=t.install_id
    and ms.symbol=t.symbol
    and ms.observed_at >= coalesce(t.expires_at,t.opened_at+interval '5 minutes') - interval '15 seconds'
    and ms.observed_at <= coalesce(t.expires_at,t.opened_at+interval '5 minutes') + interval '4 minutes'
  order by abs(extract(epoch from (ms.observed_at-coalesce(t.expires_at,t.opened_at+interval '5 minutes'))))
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

  if pre_row.current_price is not null and post_row.current_price is not null and pre_row.current_price<>0 then
    price_change_pct := ((post_row.current_price-pre_row.current_price)/pre_row.current_price)*100;
  end if;
  if pre_vol is not null and post_vol is not null and pre_vol<>0 then
    vol_change_pct := ((post_vol-pre_vol)/pre_vol)*100;
  end if;
  if pre_rsi is not null and post_rsi is not null then rsi_delta := post_rsi-pre_rsi; end if;
  if pre_e9 is not null and pre_e21 is not null then pre_spread := pre_e9-pre_e21; end if;
  if post_e9 is not null and post_e21 is not null then post_spread := post_e9-post_e21; end if;

  if pre_row.regime='RANGE' and post_row.regime='RANGE' then tags:=array_append(tags,'RANGE_PERSISTIU'); end if;
  if pre_row.regime='RANGE' and post_row.regime is not null and post_row.regime<>'RANGE' then tags:=array_append(tags,'RANGE_ROMPEU'); end if;

  if pre_rsi is not null then
    if pre_rsi<35 then rsi_bucket:='oversold'; tags:=array_append(tags,'RSI_SOBREVENDIDO_ENTRADA');
    elsif pre_rsi>65 then rsi_bucket:='overbought'; tags:=array_append(tags,'RSI_SOBRECOMPRADO_ENTRADA');
    else rsi_bucket:='neutral'; end if;
  end if;

  if rsi_delta <= -2 then tags:=array_append(tags,'RSI_CONTINUOU_CAINDO'); end if;
  if rsi_delta >= 2 then tags:=array_append(tags,'RSI_SUBIU'); end if;
  if vol_change_pct >= 15 then tags:=array_append(tags,'VOLATILIDADE_ACELEROU'); end if;
  if vol_change_pct <= -15 then tags:=array_append(tags,'VOLATILIDADE_CAIU'); end if;

  if pre_spread is not null then
    ema_alignment := case when pre_spread>0 then 'bullish' when pre_spread<0 then 'bearish' else 'flat' end;
  end if;
  if pre_spread is not null and post_spread is not null and pre_spread*post_spread<0 then
    tags:=array_append(tags,'CRUZAMENTO_EMA');
  end if;

  if post_row.current_price is not null and pre_low is not null and post_row.current_price<pre_low then
    tags:=array_append(tags,'ROMPEU_MINIMA_RECENTE');
  end if;
  if post_row.current_price is not null and pre_high is not null and post_row.current_price>pre_high then
    tags:=array_append(tags,'ROMPEU_MAXIMA_RECENTE');
  end if;

  if price_change_pct is not null then
    if (t.direction='BUY' and price_change_pct>0) or (t.direction='SELL' and price_change_pct<0) then
      movement:='favor'; tags:=array_append(tags,'MOVIMENTO_A_FAVOR');
    elsif price_change_pct<>0 then
      movement:='contra'; tags:=array_append(tags,'MOVIMENTO_CONTRA');
    else movement:='flat'; end if;
  end if;

  if lower(coalesce(v_model,'')) like '%mean_reversion%' then
    if t.result='WIN' then tags:=array_append(tags,'REVERSAO_FUNCIONOU');
    elsif t.result='LOSS' then tags:=array_append(tags,'REVERSAO_NAO_OCORREU'); end if;
  end if;

  hypothesis := t.result || ' · ' ||
    case when array_length(tags,1)>0 then array_to_string(tags,' · ') else 'SEM_PADRAO_CLASSIFICADO' end;

  insert into public.mv_trade_postmortems(
    demo_action_id,install_id,decision_event_id,command_id,symbol,direction,model_key,
    regime_at_entry,regime_at_exit,result,pnl,opened_at,expires_at,settled_at,
    pre_snapshot_client_event_id,post_snapshot_client_event_id,entry_price,exit_price,
    entry_features,exit_features,deltas,context,tags,hypothesis,updated_at
  ) values (
    t.id,t.install_id,v_decision_event,v_command_id,t.symbol,t.direction,v_model,
    pre_row.regime,post_row.regime,t.result,t.pnl,t.opened_at,t.expires_at,t.settled_at,
    pre_row.client_event_id,post_row.client_event_id,
    coalesce(pre_row.current_price,(t.metadata#>>'{command_payload,reference_price}')::numeric),
    post_row.current_price,
    coalesce(pre_row.features,'{}'::jsonb),coalesce(post_row.features,'{}'::jsonb),
    jsonb_build_object(
      'price_change_pct',price_change_pct,
      'rsi_delta',rsi_delta,
      'volatility_change_pct',vol_change_pct,
      'ema_spread_entry',pre_spread,
      'ema_spread_exit',post_spread,
      'entry_candle_count',coalesce(jsonb_array_length(pre_row.candles),0),
      'exit_candle_count',coalesce(jsonb_array_length(post_row.candles),0)
    ),
    jsonb_build_object(
      'rsi_bucket',rsi_bucket,
      'ema_alignment',ema_alignment,
      'movement',movement,
      'entry_regime',pre_row.regime,
      'exit_regime',post_row.regime
    ),
    tags,hypothesis,now()
  )
  on conflict (demo_action_id) do update set
    decision_event_id=excluded.decision_event_id,
    command_id=excluded.command_id,
    model_key=excluded.model_key,
    regime_at_entry=excluded.regime_at_entry,
    regime_at_exit=excluded.regime_at_exit,
    result=excluded.result,
    pnl=excluded.pnl,
    settled_at=excluded.settled_at,
    pre_snapshot_client_event_id=coalesce(excluded.pre_snapshot_client_event_id,mv_trade_postmortems.pre_snapshot_client_event_id),
    post_snapshot_client_event_id=coalesce(excluded.post_snapshot_client_event_id,mv_trade_postmortems.post_snapshot_client_event_id),
    entry_price=coalesce(excluded.entry_price,mv_trade_postmortems.entry_price),
    exit_price=coalesce(excluded.exit_price,mv_trade_postmortems.exit_price),
    entry_features=case when excluded.entry_features<>'{}'::jsonb then excluded.entry_features else mv_trade_postmortems.entry_features end,
    exit_features=case when excluded.exit_features<>'{}'::jsonb then excluded.exit_features else mv_trade_postmortems.exit_features end,
    deltas=excluded.deltas,
    context=excluded.context,
    tags=excluded.tags,
    hypothesis=excluded.hypothesis,
    updated_at=now()
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.mv_trade_postmortem_on_settle()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.result is not null and (old.result is distinct from new.result or old.settled_at is distinct from new.settled_at) then
    perform public.mv_build_trade_postmortem(new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_mv_trade_postmortem_on_settle on public.lab_demo_actions;
create trigger trg_mv_trade_postmortem_on_settle
after update of result,settled_at,pnl on public.lab_demo_actions
for each row execute function public.mv_trade_postmortem_on_settle();

create or replace function public.mv_trade_postmortem_on_snapshot()
returns trigger language plpgsql security definer set search_path=public as $$
declare rec record;
begin
  for rec in
    select d.id
    from public.lab_demo_actions d
    where d.install_id=new.install_id
      and d.symbol=new.symbol
      and d.result is not null
      and d.expires_at is not null
      and new.observed_at between d.expires_at-interval '15 seconds' and d.expires_at+interval '4 minutes'
      and d.opened_at >= now()-interval '2 days'
  loop
    perform public.mv_build_trade_postmortem(rec.id);
  end loop;
  return new;
end;
$$;

drop trigger if exists trg_mv_trade_postmortem_on_snapshot on public.lab_market_snapshots;
create trigger trg_mv_trade_postmortem_on_snapshot
after insert on public.lab_market_snapshots
for each row execute function public.mv_trade_postmortem_on_snapshot();

create or replace view public.mv_trade_pattern_stats
with (security_invoker=true) as
select
  install_id,
  coalesce(model_key,'unknown') as model_key,
  coalesce(regime_at_entry,'UNKNOWN') as regime_at_entry,
  direction,
  coalesce(context->>'rsi_bucket','unknown') as rsi_bucket,
  coalesce(context->>'ema_alignment','unknown') as ema_alignment,
  count(*)::int as n,
  count(*) filter (where result='WIN')::int as wins,
  count(*) filter (where result='LOSS')::int as losses,
  round(100.0 * count(*) filter (where result='WIN') / nullif(count(*) filter (where result in ('WIN','LOSS')),0),2) as win_rate,
  round(avg(pnl)::numeric,4) as avg_pnl
from public.mv_trade_postmortems
group by install_id,coalesce(model_key,'unknown'),coalesce(regime_at_entry,'UNKNOWN'),direction,
         coalesce(context->>'rsi_bucket','unknown'),coalesce(context->>'ema_alignment','unknown');

grant select on public.mv_trade_pattern_stats to authenticated;

do $$
declare r record;
begin
  for r in select id from public.lab_demo_actions where result is not null and settled_at is not null
  loop
    perform public.mv_build_trade_postmortem(r.id);
  end loop;
end $$;
