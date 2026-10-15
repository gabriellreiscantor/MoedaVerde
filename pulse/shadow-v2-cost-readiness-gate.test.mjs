import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {evaluateShadowCostReadiness} from '../supabase/functions/pulse-independent-quote/v2-shadow-cost-readiness-gate.mjs';
const sample=JSON.parse(fs.readFileSync(new URL('./fixtures/shadow-v2-v9-cost-readiness-evidence.json',import.meta.url),'utf8'));
const fresh=()=>structuredClone(sample.evidence);
const evaluate=(e=fresh(),extra={})=>evaluateShadowCostReadiness(e,{sourceVerified:true,observedAt:sample.observed_at,...extra});
const pending=e=>{const r=evaluate(e);assert.equal(r.research_points,4);assert.equal(r.fifth_point_validated,false);assert.ok(r.pending_checks.length);return r;};
test('authenticated production V9 evidence closes research scope while execution and all trading flags remain false',()=>{
 const r=evaluate();assert.equal(r.status,'SHADOW_COST_READINESS_VALIDATED');
 assert.equal(r.research_points,5);assert.equal(r.passed_checks,5);assert.deepEqual(r.pending_checks,[]);
 assert.equal(r.sample_observed_at,'2026-10-15T04:57:10.901Z');
 assert.equal(r.scope,'METIS_BUILD_OBSERVED_ROUTE_AT_SIMULATION_TIME');
 assert.ok(r.execution_blockers.includes('INDEPENDENT_SELL_NOT_EXECUTED'));
 assert.ok(r.limits.includes('METIS_BUILD_NOT_ORDER_META_AGGREGATOR'));
 for(const flag of ['execution_proven','costsComplete','approvedForTrading','fillVerified','actual_paid','signed','broadcast'])assert.equal(r[flag],false);
 assert.equal(sample.evidence.fee_lamports,'8136');
 assert.equal(sample.evidence.vm_remainder_after_funded_address_deltas_lamports,'327099');
});
test('provenance, supported guard version, source time and verified BUY/SELL route pair are mandatory',()=>{
 for(const extra of [{sourceVerified:false},{observedAt:null},{observedAt:'invalid'}])assert.equal(evaluate(fresh(),extra).research_points,4);
 for(const change of [e=>e.version='UNKNOWN',e=>e.builds_verified=1,e=>e.build_attempts=[],
  e=>e.build_attempts=e.build_attempts.filter(a=>a.stage!=='SELL'),e=>e.build_attempts=[null]]){
  const e=fresh();change(e);pending(e);
 }
 assert.equal(evaluate(undefined,{sourceVerified:false}).research_points,4);
 assert.equal(evaluateShadowCostReadiness(null).research_points,4);
});
test('compile, packet limits, successful joint simulation and internally reconciled fee cannot be replaced by quote-only data',()=>{
 for(const change of [e=>e.message_built=false,e=>e.compiler_status='ATOMIC_MESSAGE_ACCOUNT_LIMIT',
  e=>e.simulation='ATOMIC_SIMULATION_RPC_ERROR',e=>e.failed_stage='FINAL_SIMULATION',
  e=>e.composition.total_accounts=65,e=>e.composition.transaction_bytes=1233,
  e=>e.composition.loaded_accounts++,e=>e.composition.message_bytes--,
  e=>e.fee_lamports=null,e=>e.fee_lamports='8137',e=>e.fee_lamports='1',
  e=>e.message_cost_summary.priority_is_part_of_network_total=false,
  e=>e.message_cost_summary.additional_venue_fees_subtracted_from_quotes=true,
  e=>e.message_cost_summary.isolated_sell_fee_added_to_atomic_fee=true,
  e=>e.message_cost_summary.prior_native_snapshot_covers_known_components=false]){
  const e=fresh();change(e);pending(e);
 }
});
test('missing rent, payer, mint-size, epoch or transfer-fee proof keeps the fifth point open',()=>{
 for(const change of [e=>e.cost_audit_status='ATOMIC_COST_SCOPE_PARTIAL',
  e=>e.conditional_ata_reserve_lamports=null,e=>e.conditional_ata_reserve_lamports='1',
  e=>e.cost_diagnostics.unresolved_calls=1,e=>e.cost_diagnostics.unverified_payer_accounts=1,
  e=>e.cost_diagnostics.ata_sizes_unverified=1,e=>e.cost_diagnostics.ata_sizes_verified=3,
  e=>e.cost_diagnostics.rent_sizes_verified.pop(),e=>e.cost_diagnostics.ata_rpc_status='RPC_ERROR',
  e=>e.cost_diagnostics.epoch_rpc_status='RPC_ERROR',e=>e.route_mint_fees_verified=3,
  e=>e.transfer_fee_status='EPOCH_CONFIGS_VERIFIED_ROUTE_DEBITS_UNRECONCILED',
  e=>e.simulation_accounts_status='SIMULATION_ACCOUNTS_PARTIAL',e=>delete e.cost_diagnostics.invalid_prestate_accounts]){
  const e=fresh();change(e);pending(e);
 }
});
test('the cash trace must reconcile amounts and all diagnostics; unclassified native movement cannot be graded complete',()=>{
 for(const change of [e=>e.vm_cash_status='VM_CASH_DATA_UNVERIFIED',
  e=>e.vm_cash_trace_status='NATIVE_MOVEMENT_TRACE_PARTIAL',e=>e.vm_trace_diagnostics.unmatched_balance_accounts=1,
  e=>e.vm_trace_diagnostics.unmatched_accounts=[{account_index:0}],
  e=>e.vm_trace_diagnostics.invalid_inner_instructions=1,e=>delete e.vm_trace_diagnostics.token_identity_conflicts,
  e=>e.vm_native_movements.unsupported_or_invalid_movements=1,e=>e.vm_owner_cash_debit_lamports='6243276',
  e=>e.vm_other_funded_address_delta_lamports='0',e=>e.vm_native_movements.owner_incoming_lamports=null,
  e=>e.vm_native_movements.owner_close_return_beyond_message_ata_funding_lamports='1',
  e=>e.vm_native_movements.owner_message_funded_ata_returns_lamports='99999999',
  e=>e.vm_native_movements.reconstructed_owner_peak_debit_lamports=null]){
  const e=fresh();change(e);pending(e);
 }
 // Bounded opaque event instructions are not false transfer evidence.
 assert.equal(evaluate().research_points,5);
 assert.equal(sample.evidence.vm_trace_diagnostics.opaque_program_instructions,14);
});
test('own SELL costs and an explicit blocked execution are required; hypothetical success with initial zero inventory needs review',()=>{
 for(const change of [e=>e.isolated_sell_status='ISOLATED_SELL_INVENTORY_SNAPSHOTS_REQUIRE_REVIEW',
  e=>e.isolated_sell_fee_lamports=null,e=>e.isolated_sell_cost_status='ATOMIC_COST_SCOPE_PARTIAL',
  e=>e.isolated_sell_conditional_reserve_lamports=null,e=>e.isolated_sell_simulation='NOT_ATTEMPTED',
  e=>e.isolated_sell_simulation='SIMULATED_WITHOUT_RPC_ERROR',e=>e.isolated_sell_simulation_error=null,
  e=>e.isolated_sell_cash_status='VM_NATIVE_BALANCES_RECONCILED',e=>e.standalone_sell_verified=true]){
  const e=fresh();change(e);pending(e);
 }
 const distinct=fresh();distinct.isolated_sell_fee_lamports='9050';
 assert.equal(evaluate(distinct).research_points,5); // Never force equality to the atomic fee.
});
test('missing or unsafe amounts never become zero and input is not mutated',()=>{
 for(const x of [undefined,null,1,NaN,'-1','1.5','900000000000000000000','not-a-number']){
  const e=fresh();e.fee_lamports=x;pending(e);
 }
 const e=fresh(),copy=structuredClone(e);evaluate(e);assert.deepEqual(e,copy);
});
test('the V10 log contract requires explicit no-trading flags; V9 compatibility is version-bounded',()=>{
 const e=fresh();e.version='JUPITER_V2_ATOMIC_ROUNDTRIP_LAB_V10';pending(e);
 e.approvedForTrading=false;e.fillVerified=false;assert.equal(evaluate(e).research_points,5);
 delete e.broadcast;pending(e);
});
test('no supplied grade or claim of live approval can override the evidence checks',()=>{
 for(const flag of ['signed','broadcast','approvedForTrading','fillVerified','costsComplete']){
  const e=fresh();e[flag]=true;pending(e);
 }
 const e=fresh();e.research_gate={research_points:5};e.vm_cash_trace_status='NATIVE_MOVEMENT_TRACE_PARTIAL';pending(e);
 const output=JSON.stringify(evaluate());
 for(const word of ['signature','privateKey','transactionBase64','accountKeys'])assert.equal(output.includes(word),false);
});
function render(gate){
 const source=fs.readFileSync(new URL('./dashboard.js',import.meta.url),'utf8');
 const start=source.indexOf('function renderAtomicRoundtrip('),end=source.indexOf('async function loadAtomicRoundtripResearch(',start);
 const out={textContent:''},button={};
 const context={state:{session:{user:{id:'u'}},atomicBuysUser:'u',atomicWalletsUser:'u',atomicBusy:false,
  researchWallets:[{network:'solana',is_default:true}],atomicRoundtrip:{status:sample.evidence.status,research_gate:gate}},
  el:id=>id==='atomicRoundtripResult'?out:button,atomicSelectedBuy:()=>({category:'B'})};
 vm.createContext(context);vm.runInContext(source.slice(start,end)+'\nrenderAtomicRoundtrip();',context);return out.textContent;
}
test('UI labels a validated sample as 5/5 SHADOW research with execution blocked and falls back for missing or contradicted gates',()=>{
 const shown=render(evaluate());assert.match(shown,/pesquisa SHADOW: 5\/5/);
 assert.match(shown,/5\/5 PESQUISA DE CUSTO\/READINESS/);assert.match(shown,/Operação real bloqueada/);
 assert.match(shown,/2026-10-15T04:57:10.901Z/);assert.match(shown,/não comprova uma venda separada/i);
 for(const gate of [undefined,{...evaluate(),scope:'LIVE'},{...evaluate(),approvedForTrading:true},
  {...evaluate(),execution_proven:true},{...evaluate(),status:'SHADOW_COST_READINESS_PENDING'}])assert.match(render(gate),/pesquisa SHADOW: 4\/5/);
 for(const gate of [{...evaluate(),passed_checks:4},{...evaluate(),pending_checks:['MISSING']},
  {...evaluate(),costsComplete:true},{...evaluate(),fillVerified:true},{...evaluate(),signed:true}])assert.match(render(gate),/pesquisa SHADOW: 4\/5/);
});
test('only the authenticated server branch evaluates the gate; request body cannot provide provenance or grade',()=>{
 const code=fs.readFileSync(new URL('../supabase/functions/pulse-independent-quote/index.ts',import.meta.url),'utf8');
 const branch=code.slice(code.indexOf('if(atomicV2Research){'),code.indexOf('if(venueProbe){'));
 assert.ok(branch.includes('user_id:"eq."+user.id'));assert.ok(branch.includes('event?.signature'));
 assert.ok(branch.indexOf('if(!Array.isArray(rows)')<branch.indexOf('evaluateShadowCostReadiness(evidence'));
 assert.ok(branch.includes('sourceVerified:true,observedAt:result.checked_at'));
 assert.equal(/body\??\.(sourceVerified|research_gate|research_points)/.test(branch),false);
 assert.equal(/\.sign\s*\(|sendRawTransaction|sendTransaction|\/execute|\/submit/.test(branch),false);
});
