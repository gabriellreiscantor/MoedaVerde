import test from "node:test";
import assert from "node:assert/strict";
import {
  summarizeShadowCampaign, shouldContinueShadowCampaign,
  SHADOW_CAMPAIGN_MAX_WINDOWS,SHADOW_CAMPAIGN_TARGET
} from "./shadow-campaign-policy.mjs";

const sample=(id, overrides={})=>({
  trade_id:id,status:"CLOSED",modeled_exit_ready:true,
  valid_delay_points:2,...overrides
});

test("only actual closed trades with exit reserves and valid latency enter 30 goal",()=>{
  const report={ok:true,trades:[
    sample("a"),sample("b",{valid_delay_points:0}),
    sample("c",{modeled_exit_ready:false}),sample("d",{status:"OPEN"}),
    sample("a")
  ]};
  const x=summarizeShadowCampaign(report,4,1);
  assert.equal(x.closedTotal,4);
  assert.equal(x.qualifiedCount,1);
  assert.equal(x.remaining,29);
  assert.equal(x.costsComplete,false);
  assert.equal(x.targetReached,false);
});

test("30 unique auditable trades reach milestone but not proof of profit",()=>{
  const report={ok:true,trades:Array.from({length:30},(_,i)=>sample("trade-"+i))};
  const x=summarizeShadowCampaign(report,30,0);
  assert.equal(x.target,30);assert.equal(x.remaining,0);
  assert.equal(x.targetReached,true);assert.equal(x.costsComplete,false);
});

test("missing or wrong reports cannot invent zero-sample success",()=>{
  assert.throws(()=>summarizeShadowCampaign(null,1,0),TypeError);
  assert.throws(()=>summarizeShadowCampaign({ok:false,trades:[]},1,0),TypeError);
  assert.throws(()=>summarizeShadowCampaign({ok:true,trades:[]},-1,0),RangeError);
});

test("stop, hidden browser, changed auth and completed limit all stop",()=>{
  const base={windowsCompleted:0,stopRequested:false,pageVisible:true,sameUser:true,qualifiedCount:0};
  assert.equal(shouldContinueShadowCampaign(base).continue,true);
  assert.equal(shouldContinueShadowCampaign({...base,stopRequested:true}).reason,"STOP_REQUESTED");
  assert.equal(shouldContinueShadowCampaign({...base,pageVisible:false}).reason,"PAGE_NOT_VISIBLE");
  assert.equal(shouldContinueShadowCampaign({...base,sameUser:false}).reason,"AUTH_SESSION_CHANGED");
  assert.equal(shouldContinueShadowCampaign({...base,windowsCompleted:6}).reason,"BATCH_LIMIT_REACHED");
  assert.equal(shouldContinueShadowCampaign({...base,qualifiedCount:30}).reason,"TARGET_REACHED");
});

test("30-trade goal reached can continue only in explicit bounded replay research mode",()=>{
 const base={windowsCompleted:0,stopRequested:false,pageVisible:true,sameUser:true,qualifiedCount:30};
 assert.equal(shouldContinueShadowCampaign(base).reason,"TARGET_REACHED");
 assert.equal(shouldContinueShadowCampaign({...base,stopOnTarget:false}).reason,"CONTINUE");
 assert.equal(shouldContinueShadowCampaign({...base,stopOnTarget:false,windowsCompleted:6}).reason,"BATCH_LIMIT_REACHED");
 assert.equal(shouldContinueShadowCampaign({...base,stopOnTarget:false,stopRequested:true}).reason,"STOP_REQUESTED");
});

test("batch cannot silently run unlimited 30-second windows",()=>{
  assert.equal(SHADOW_CAMPAIGN_MAX_WINDOWS,6);
  assert.equal(SHADOW_CAMPAIGN_TARGET,30);
  assert.equal(shouldContinueShadowCampaign({
    windowsCompleted:0,maxWindows:0,pageVisible:true,sameUser:true,
    stopRequested:false,qualifiedCount:0
  }).reason,"INVALID_WINDOW_COUNT");
});
