-- MoedaVerde Pulse — Exit Engine V1 telemetry
alter table public.pulse_shadow_trades
  add column if not exists exit_gross_proceeds_sol numeric,
  add column if not exists exit_protocol_fee_sol numeric,
  add column if not exists exit_price_impact_pct numeric,
  add column if not exists hold_ms bigint,
  add column if not exists exit_rule_version text,
  add column if not exists last_mark_ts timestamptz,
  add column if not exists last_mark_net_pnl_pct numeric;

comment on column public.pulse_shadow_trades.exit_rule_version is
'Shadow exit ruleset version. V1 is experimental and not a real-money trading instruction.';
