import test from "node:test";
import assert from "node:assert/strict";
import { analyze } from "../supabase/functions/pulse-shadow-report/analysis.mjs";

const stake = 0.1, exitSolRaw = 30e9, exitTokenRaw = 2e14;
const feeRate = 0.0125, exitTime = Date.parse("2026-10-09T13:00:01Z");
const gross = tokens => exitSolRaw * (tokens * 1e6) / (exitTokenRaw + tokens * 1e6) / 1e9;
const quote = (delay, tokens, observedMs = exitTime - 800 + delay) => ({
  target_delay_ms: delay, status: "MODELED_QUOTE_FROM_OBSERVED_RESERVES",
  observed_ts: new Date(observedMs).toISOString(), modeled_entry_tokens: tokens,
});
const trade = () => ({
  id: "test", wallet: "test-wallet", status: "CLOSED",
  shadow_stake_sol: stake, entry_tokens: 1e6,
  entry_protocol_fee_rate: feeRate, exit_ts: new Date(exitTime).toISOString(),
  exit_gross_proceeds_sol: gross(1e6), exit_protocol_fee_sol: gross(1e6) * feeRate,
  net_pnl_sol: gross(1e6) * (1 - feeRate) - stake,
  cost_model_status: "PARTIAL",
  metadata: {
    exit_reserve_snapshot_v1: {
      observed_ts: new Date(exitTime).toISOString(),
      v_sol_raw: exitSolRaw, v_tokens_raw: exitTokenRaw,
      token_decimals_assumed: 6, execution_status: "SHADOW_OBSERVED_RESERVES",
    },
    latency_snapshots: [quote(0, 1e6), quote(50, 8e5),
      quote(500, 9e5, exitTime + 50)],
  },
});

test("identical tokens reproduce original partial exit pnl", () => {
  const t = trade(), report = analyze(t);
  assert.equal(report.replay_method, "EXIT_RESERVES_SAME_TICK_V1");
  assert.ok(Math.abs(report.points[0].approximate_pnl_sol - t.net_pnl_sol) < 1e-12);
});

test("smaller positions are repriced through bonding curve, not linearly", () => {
  const t = trade(), report = analyze(t);
  const expected = gross(8e5) * (1 - feeRate) - stake;
  const proportional = gross(1e6) * 0.8 * (1 - feeRate) - stake;
  assert.equal(report.points[1].status, "CURVE_EXIT_REPLAY_SCENARIO");
  assert.ok(Math.abs(report.points[1].approximate_pnl_sol - expected) < 1e-12);
  assert.ok(Math.abs(expected - proportional) > 1e-8);
});

test("unobserved delays stay null", () => {
  const points = analyze(trade()).points;
  assert.equal(points[2].status, "NO_VALID_DATA");
  assert.equal(points[2].approximate_pnl_sol, null);
});

test("entry observation after reference exit cannot be priced", () => {
  const r = analyze(trade());
  assert.equal(r.points[4].status, "ENTRY_AFTER_EXIT");
  assert.equal(r.points[4].approximate_pnl_sol, null);
});

test("missing exit reserves produce no valid scenarios", () => {
  const t = trade(); delete t.metadata.exit_reserve_snapshot_v1;
  const r = analyze(t);
  assert.equal(r.valid_delay_points, 0);
  assert.equal(r.replay_method, "MISSING_VALID_EXIT_RESERVES");
});

test("invalid exit reserves and token decimals are rejected", () => {
  const t = trade();
  t.metadata.exit_reserve_snapshot_v1.v_sol_raw = 0;
  assert.equal(analyze(t).valid_delay_points, 0);
  t.metadata.exit_reserve_snapshot_v1.v_sol_raw = exitSolRaw;
  t.metadata.exit_reserve_snapshot_v1.token_decimals_assumed = 9;
  assert.equal(analyze(t).valid_delay_points, 0);
});

test("output preserves explicitly partial costs", () => {
  const r = analyze(trade());
  assert.equal(r.cost_model_status, "PARTIAL");
  assert.equal(r.scenario_costs, "NETWORK_PRIORITY_TIPS_UNMEASURED");
  assert.equal(r.valid_delay_points, 2);
});
