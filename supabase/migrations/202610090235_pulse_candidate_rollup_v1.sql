-- MoedaVerde Pulse — cumulative candidate qualification
create or replace view public.pulse_wallet_candidate_rollup
with (security_invoker = true)
as
with base as (
  select
    user_id,
    address,
    count(distinct scan_id) as scan_count,
    sum(buy_count)::bigint as buy_count_total,
    sum(sell_count)::bigint as sell_count_total,
    sum(buy_sol_total)::numeric as buy_sol_total,
    max(max_buy_sol)::numeric as max_buy_sol,
    max(activity_score)::numeric as max_activity_score,
    max(created_at) as last_seen_at
  from public.pulse_wallet_candidates
  group by user_id, address
),
mint_counts as (
  select
    c.user_id,
    c.address,
    count(distinct m.mint)::bigint as distinct_mints
  from public.pulse_wallet_candidates c
  cross join lateral jsonb_array_elements_text(coalesce(c.raw_summary->'mints','[]'::jsonb)) as m(mint)
  group by c.user_id, c.address
)
select
  b.user_id,
  b.address,
  b.scan_count,
  coalesce(mc.distinct_mints,0)::bigint as distinct_mints,
  b.buy_count_total,
  b.sell_count_total,
  b.buy_sol_total,
  b.max_buy_sol,
  b.max_activity_score,
  b.last_seen_at,
  case
    when b.scan_count >= 3
      and coalesce(mc.distinct_mints,0) >= 2
      and b.buy_sol_total >= 3
      then 'READY_FOR_REGISTRY_C'
    when b.scan_count >= 2
      then 'REPEAT_CANDIDATE'
    else 'ONE_SCAN_ONLY'
  end as qualification
from base b
left join mint_counts mc
  on mc.user_id = b.user_id and mc.address = b.address;

comment on view public.pulse_wallet_candidate_rollup is
'Cumulative shadow discovery rollup. A wallet is only ready for registry C after recurrence across >=3 scans, >=2 mints, and >=3 SOL observed buys. This does not approve real execution.';
