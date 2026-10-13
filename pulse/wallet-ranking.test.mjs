import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildWalletResearchRanking,WALLET_RANKING_VERSION,
 WALLET_RANKING_ROLLUP_LIMIT} from "./wallet-ranking.mjs";

const WALLET_A="A".repeat(44),WALLET_B="B".repeat(44),WALLET_C="C".repeat(44);
const sample=(wallet=WALLET_A)=>({
 provider_status:{
  probe_mode:"PROSPECTIVE_OTHER_WALLET_TAPE",
  prospective_tape:{
   status:"PROSPECTIVE_SPARSE_TAPE_VERIFIED",provider_connected:true,
   feed_event_persistence:{status:"VERIFIED_EVENT_ROWS",missing_event_count:0},
   followups:[{wallet,signal_signature:"sample-source-signature",baseline_valid:true,
     executable_fill:false,signal_received_ts:"2026-10-11T10:00:00.000Z",
     signal_eligible_for_followup:true,token_subscription_requested:true,
     followups:[
      {target_delay_ms:5000,markout_pct:16,execution_proven:false,
       status:"OBSERVED_OTHER_WALLET_TRADE",observed_signature:"later-5",
       observed_wallet:WALLET_C,observed_delay_ms:5050,observed_ts:"2026-10-11T10:00:05.050Z"},
      {target_delay_ms:15000,markout_pct:-31,execution_proven:false,
       status:"OBSERVED_OTHER_WALLET_TRADE",observed_signature:"later-15",
       observed_wallet:WALLET_C,observed_delay_ms:15100,observed_ts:"2026-10-11T10:00:15.100Z"},
      {target_delay_ms:30000,markout_pct:-55,execution_proven:false,
       status:"OBSERVED_OTHER_WALLET_TRADE",observed_signature:"later-30",
       observed_wallet:WALLET_C,observed_delay_ms:30300,observed_ts:"2026-10-11T10:00:30.300Z"}
     ]}]
  }
 }
});
test("ranking is observational and never approves wallets, even with simulated PnL",()=>{
 const res=buildWalletResearchRanking({
  rollups:[
   {address:WALLET_A,scan_count:4,distinct_mints:5,buy_count_total:800,buy_sol_total:1000},
   {address:WALLET_B,scan_count:1,distinct_mints:1,buy_count_total:4,buy_sol_total:5}
  ],
  wallets:[{address:WALLET_A,category:"C",enabled:true,alias:"Research only"}],
  tapes:[sample(),sample()],
  shadowTrades:[
   {wallet:WALLET_A,status:"CLOSED",cost_model_status:"PARTIAL",net_pnl_sol:1000000},
   {wallet:WALLET_A,status:"CLOSED",cost_model_status:"COMPLETE",net_pnl_sol:1000000}
  ]
 });
 assert.equal(res.status,"RESEARCH_ONLY");
 assert.equal(res.version,WALLET_RANKING_VERSION);
 assert.equal(res.totals.approvedForTrading,0);
 assert.equal(res.rows[0].address,WALLET_A);
 assert.equal(res.rows[0].registryCategory,"C");
 assert.equal(res.rows[0].priority,4*10+5*3+4+2);
 assert.equal(res.rows[0].signalCount,1);
 assert.equal(res.rows[0].marks5,1);
 assert.equal(res.rows[0].marks15,1);
 assert.equal(res.rows[0].marks30,1);
 assert.equal(res.rows[0].positiveMarks,1);
 assert.equal(res.rows[0].negativeMarks,2);
 assert.equal(res.rows[0].worstMarkoutPct,-55);
 assert.equal(res.rows[0].shadowCount,2);
 assert.equal(res.rows[0].costIncomplete,1);
 assert.equal(res.rows[0].copyability.sampledSignals,1);
 assert.equal(res.rows[0].copyability.excludedSignals,0);
 assert.equal(res.rows[0].copyability.sampledUtcDays,1);
 assert.equal(res.rows[0].copyability.missingTargets,0);
 assert.equal(res.rows[0].copyability.targets.ms5.medianObservedMarkoutPct,16);
 assert.equal(res.rows[0].copyability.targets.ms15.medianObservedMarkoutPct,-31);
 assert.equal(res.rows[0].copyability.targets.ms30.medianObservedMarkoutPct,-55);
 assert.equal(res.rows[0].copyability.targets.ms30.coveragePct,100);
 assert.equal(res.rows[0].copyability.targets.ms5.medianMarkOvershootMs,50);
 assert.equal(res.rows[0].copyability.targets.ms15.medianMarkOvershootMs,100);
 assert.equal(res.rows[0].copyability.targets.ms30.maxMarkOvershootMs,300);
 assert.equal(res.rows[0].copyability.targets.ms5.illustrativeFriction.haircut2pp.positiveObserved,1);
 assert.equal(res.rows[0].copyability.targets.ms5.illustrativeFriction.haircut5pp.medianObservedAfterHaircutPct,11);
 assert.equal(res.rows[0].copyability.targets.ms30.illustrativeFriction.haircut5pp.positiveObserved,0);
 assert.equal(res.rows[0].copyability.targets.ms30.illustrativeFriction.haircut5pp.nonPositiveObserved,1);
 assert.equal(res.rows[0].copyability.targets.ms30.illustrativeFriction.haircut5pp.costEstimate,false);
 assert.equal(res.rows[0].copyability.observedDaysSufficientForEdge,false);
 assert.ok(res.rows[0].blockers.includes("DIAS_PROSPECTIVOS_INSUFICIENTES"));
 assert.equal(res.rows[0].copyability.executableFillsProven,0);
 assert.equal(res.rows[0].edgeStatus,"NOT_PROVEN");
 assert.equal(res.rows[0].approvedForTrading,false);
 assert.ok(res.rows[0].blockers.includes("CUSTOS_SHADOW_INCOMPLETOS"));
 assert.equal(res.rows[1].stage,"AMOSTRA_INICIAL");
});
test("censored targets stay in the denominator and duplicate windows cannot fabricate evidence",()=>{
 const a=sample();
 a.provider_status.prospective_tape.subscription_ack_not_verified=true;
 const b=sample();
 b.provider_status.prospective_tape.subscription_ack_not_verified=true;
 b.provider_status.prospective_tape.followups[0].signal_signature="distinct-signal";
 b.provider_status.prospective_tape.followups[0].followups=[];
 const res=buildWalletResearchRanking({tapes:[a,a,b]});
 const c=res.rows.find(x=>x.address===WALLET_A).copyability;
 assert.equal(c.sampledSignals,2);
 assert.equal(c.signalsWithObservedMark,1);
 assert.equal(c.missingTargets,3);
 assert.equal(c.targets.ms5.observed,1);
 assert.equal(c.targets.ms5.censored,1);
 assert.equal(c.targets.ms5.coveragePct,50);
 assert.equal(c.targets.ms30.coveragePct,50);
 assert.equal(c.targets.ms30.illustrativeFriction.haircut2pp.positiveObserved,0);
 assert.equal(c.targets.ms30.illustrativeFriction.haircut2pp.nonPositiveObserved,1);
 assert.equal(c.targets.ms30.illustrativeFriction.haircut2pp.censored,1);
 assert.equal(c.unverifiedAckSignalCount,2);
 assert.equal(c.status,"NOT_PROVEN");
 assert.equal(c.executableFillsProven,0);
});
test("incomplete windows are excluded, rather than counted as observed or hidden censoring",()=>{
 const incomplete=sample();
 incomplete.provider_status.prospective_tape.status="INCOMPLETE_PROSPECTIVE_COLLECTION";
 incomplete.provider_status.prospective_tape.followups[0].signal_signature="another-signal";
 const r=buildWalletResearchRanking({tapes:[sample(),incomplete]}).rows.find(x=>x.address===WALLET_A);
 assert.equal(r.signalCount,1);
 assert.equal(r.copyability.sampledSignals,1);
 assert.equal(r.copyability.excludedSignals,1);
 assert.equal(r.copyability.targets.ms30.observed,1);
 assert.equal(r.copyability.targets.ms30.coveragePct,100);
 assert.equal(r.approvedForTrading,false);
});
test("late price marks beyond ten second window are rejected, while censored target remains",()=>{
 const a=sample();
 const m=a.provider_status.prospective_tape.followups[0].followups[0];
 m.observed_delay_ms=15001;
 m.observed_ts="2026-10-11T10:00:15.001Z";
 const r=buildWalletResearchRanking({tapes:[a]}).rows.find(x=>x.address===WALLET_A);
 assert.equal(r.copyability.sampledSignals,1);
 assert.equal(r.marks5,0);
 assert.equal(r.copyability.targets.ms5.censored,1);
 assert.equal(r.marks15,1);
 assert.equal(r.copyability.targets.ms5.medianMarkOvershootMs,null);
 assert.equal(r.copyability.targets.ms5.illustrativeFriction.haircut5pp.medianObservedAfterHaircutPct,null);
 assert.equal(r.approvedForTrading,false);
});
test("missing subscription request and absent missing-event count cannot be called verified",()=>{
 const a=sample(); a.provider_status.prospective_tape.followups[0].token_subscription_requested=false;
 const b=sample(); b.provider_status.prospective_tape.followups[0].signal_signature="other-sig";
 delete b.provider_status.prospective_tape.feed_event_persistence.missing_event_count;
 const r=buildWalletResearchRanking({tapes:[a,b]}).rows.find(x=>x.address===WALLET_A);
 assert.equal(r.copyability.sampledSignals,0);
 assert.equal(r.copyability.excludedSignals,2);
 assert.equal(r.signalCount,0);
});
test("missing provenance, fake fills and invalid marks never count as independent price evidence",()=>{
 const invalid=sample();
 invalid.provider_status.prospective_tape.feed_event_persistence.missing_event_count=2;
 const spoof=sample(WALLET_B);
 spoof.provider_status.prospective_tape.followups[0].followups[0].execution_proven=true;
 spoof.provider_status.prospective_tape.followups[0].followups[1].markout_pct=null;
 const res=buildWalletResearchRanking({tapes:[invalid,spoof]});
 const rejected=res.rows.find(x=>x.address===WALLET_A);
 assert.equal(rejected.signalCount,0);
 assert.equal(rejected.copyability.sampledSignals,0);
 assert.equal(rejected.copyability.excludedSignals,1);
 assert.equal(rejected.approvedForTrading,false);
 const row=res.rows.find(x=>x.address===WALLET_B);
 assert.equal(row.marks5,0);
 assert.equal(row.marks15,0);
 assert.equal(row.marks30,1);
 assert.equal(row.negativeMarks,1);
 assert.equal(row.edgeStatus,"NOT_PROVEN");
});
test("censored, self-traded, inconsistent or mistimed marks do not create price evidence",()=>{
 const censored=sample(WALLET_A);
 censored.provider_status.prospective_tape.followups[0].followups=[];
 const invalid=sample(WALLET_B);
 const marks=invalid.provider_status.prospective_tape.followups[0].followups;
 marks[0].observed_ts="2026-10-11T10:00:30.000Z"; // disagrees with measured delay
 marks[1].observed_wallet=WALLET_B; // source wallet, not third party
 marks[2].observed_delay_ms=2500; // earlier than 30s target
 const res=buildWalletResearchRanking({tapes:[censored,invalid]});
 assert.equal(res.totals.withPriceEvidence,0);
 for(const row of res.rows){
  assert.equal(row.signalCount,0);
  assert.equal(row.marks5+row.marks15+row.marks30,0);
  assert.equal(row.stage,"AMOSTRA_INICIAL");
  assert.equal(row.approvedForTrading,false);
 }
});
test("blocked or new registry wallets remain observable but never change category or receive trading approval",()=>{
 const res=buildWalletResearchRanking({wallets:[
  {address:WALLET_C,category:"BLOCKED",enabled:false},
  {address:WALLET_B,category:"A",enabled:true}
 ],rollups:[{address:WALLET_C,scan_count:8,distinct_mints:8}]});
 assert.equal(res.rows[0].registryCategory,"BLOCKED");
 assert.ok(res.rows.every(x=>x.approvedForTrading===false));
});
test("partial or capped sources fail closed instead of quietly returning an incomplete ranking",()=>{
 const cut=buildWalletResearchRanking({complete:false,rollups:[]});
 assert.equal(cut.status,"DATA_UNAVAILABLE");
 assert.equal(cut.totals,null);
 const full=buildWalletResearchRanking({rollups:Array.from({length:WALLET_RANKING_ROLLUP_LIMIT},()=>({address:WALLET_A}))});
 assert.equal(full.status,"DATA_UNAVAILABLE");
});
test("Home and Big Players render the same authenticated, read-only research ranking",()=>{
 const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 const js=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 const css=readFileSync(new URL("./terminal-reference.css",import.meta.url),"utf8");
 for(const id of ["opRankingHighlights","opRankingRows","walletRankingRows","walletRankingSummary","walletRankingNotice"])
  assert.match(html,new RegExp('id="'+id+'"'));
 assert.match(js,/\.from\("pulse_wallet_candidate_rollup"\)/);
 assert.match(js,/\.from\("pulse_feed_benchmarks"\)/);
 assert.match(js,/\.from\("pulse_shadow_trades"\)/);
 assert.match(js,/buildWalletResearchRanking\(/);
 assert.match(html,/NÃO é ranking de lucro/);
 assert.match(js,/NÃO PROVADO/);
 assert.match(js,/Cobertura 5\/15\/30s/);
 assert.match(js,/alvos censurados/);
 assert.match(js,/sinais excluídos/);
 assert.match(js,/Desvio mediano das marcas/);
 assert.match(js,/desconto ilustrativo de 2\/5 p\.p\./);
 assert.match(css,/\.ref-ranking-panel/);
 assert.doesNotMatch(js,/function renderWalletRanking\([\s\S]*?function renderOperationalHome\(\)\{[\s\S]*?sendTransaction/);
});
