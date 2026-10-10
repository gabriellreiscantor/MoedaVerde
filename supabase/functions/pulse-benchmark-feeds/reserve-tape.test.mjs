import test from "node:test";
import assert from "node:assert/strict";
import {createReserveTape,appendReserveTick,MAX_RESERVE_TICKS} from "./reserve-tape.mjs";
import {replayDelayedExit,auditDelayedExits} from "../pulse-shadow-report/delayed-exit-replay.mjs";
const time=(d)=>new Date(Date.parse("2026-10-09T20:00:00Z")+d).toISOString();
const makeTick=(delay_ms,v_sol_raw,v_tokens_raw)=>({delay_ms,observed_ts:time(delay_ms),v_sol_raw,v_tokens_raw});
function mkTrade(ticks){
 const tape=createReserveTape();
 for(const p of ticks)appendReserveTick(tape,p);
 const originalExitTick=tape.ticks.at(-1);
 return {id:"1",status:"CLOSED",shadow_stake_sol:.1,entry_protocol_fee_rate:.0125,net_pnl_sol:-.012,
  entry_ts:time(0),exit_ts:originalExitTick?.observed_ts||null,
  metadata:{reserve_tape_v1:tape,exit_reserve_snapshot_v1:{
    execution_status:"SHADOW_OBSERVED_RESERVES",
    observed_ts:originalExitTick?.observed_ts||null,
    v_sol_raw:originalExitTick?.v_sol_raw||null,
    v_tokens_raw:originalExitTick?.v_tokens_raw||null
  }}};
}
test("bounded reserve tape is chronological, rejects invalid states and limits memory",()=>{
 const tape=createReserveTape();
 assert.equal(appendReserveTick(tape,makeTick(0,30e9,1e12)),true);
 assert.equal(appendReserveTick(tape,makeTick(0,30e9,1e12)),false);
 assert.equal(appendReserveTick(tape,makeTick(-1,30e9,1e12)),false);
 assert.equal(appendReserveTick(tape,makeTick(100,31e9,1e12)),true);
 assert.equal(appendReserveTick(tape,makeTick(50,31e9,1e12)),false);
 assert.equal(tape.ticks.length,2);
 const over=createReserveTape();
 for(let i=0;i<MAX_RESERVE_TICKS+1;i++)appendReserveTick(over,makeTick(i*10,30e9+i*1e6,1e12));
 assert.equal(over.ticks.length,MAX_RESERVE_TICKS);assert.equal(over.truncated,true);
});
test("STOP re-trigger can change original profitable exit to delayed loss on real ticks",()=>{
 const t=mkTrade([makeTick(0,30e9,1e12),
  makeTick(175,31e9,1e12),makeTick(250,28e9,1e12)]);
 const x=replayDelayedExit(t,50);
 assert.equal(x.status,"TRIGGER_OBSERVED_SPARSE_TICK");
 assert.equal(x.modeled_exit_reason,"HARD_STOP");
 assert.ok(x.modeled_pnl_sol<0);
 assert.equal(x.observed_entry_delay_ms,175);
 assert.equal(x.observed_exit_delay_ms,250);
 assert.equal(x.execution_proven,false);
});
test("TAKE PROFIT only when later observed price crosses threshold",()=>{
 const t=mkTrade([makeTick(0,30e9,1e12),makeTick(100,30e9,1e12),
  makeTick(200,40e9,1e12)]);
 const x=replayDelayedExit(t,50);
 assert.equal(x.status,"TRIGGER_OBSERVED_SPARSE_TICK");
 assert.equal(x.modeled_exit_reason,"TAKE_PROFIT");
 assert.ok(x.modeled_pnl_sol>0);
});
test("missing later tick is CENSORED and does not invent an exit",()=>{
 const t=mkTrade([makeTick(0,30e9,1e12),makeTick(100,30e9,1e12)]);
 const x=replayDelayedExit(t,50);
 assert.equal(x.status,"CENSORED_NO_POST_ENTRY_TICK");
 assert.equal(x.modeled_pnl_sol,null);
 const audit=auditDelayedExits([t]);
 assert.equal(audit.summary[0].observed_exit_count,0);
 assert.equal(audit.summary[0].censored_count,1);
 assert.equal(audit.summary[0].modeled_pnl_sol,null);
});
test("missing historical tape is excluded without invented gains",()=>{
 const t=mkTrade([makeTick(0,30e9,1e12),makeTick(100,30e9,1e12)]);
 delete t.metadata.reserve_tape_v1;
 assert.equal(replayDelayedExit(t,50).status,"NO_RESERVE_TAPE");
 const a=auditDelayedExits([t]);
 assert.equal(a.summary[0].no_reserve_tape_count,1);
});
test("delay must be first valid observed tick, never quote before requested horizon",()=>{
 const t=mkTrade([makeTick(0,30e9,1e12),makeTick(25,31e9,1e12),makeTick(320,28e9,1e12),
 makeTick(370,29e9,1e12)]);
 const x=replayDelayedExit(t,50);
 assert.equal(x.status,"NO_DELAYED_ENTRY_TICK");
});
test("truncated or nonchronological tape never yields profitable proof",()=>{
 const t=mkTrade([makeTick(0,30e9,1e12),makeTick(100,31e9,1e12),makeTick(200,40e9,1e12)]);
 t.metadata.reserve_tape_v1.truncated=true;
 assert.equal(replayDelayedExit(t,50).status,"TRUNCATED_TAPE");
 t.metadata.reserve_tape_v1.truncated=false;
 t.metadata.reserve_tape_v1.ticks[2].delay_ms=50;
 assert.equal(replayDelayedExit(t,50).status,"INVALID_TAPE_ORDER_OR_RESERVES");
});
