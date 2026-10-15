// Acceptance of SHADOW cost/readiness research only. No network, signing,
// balance overrides or trading. Input is a trusted server audit envelope.
const VERSIONS=new Set(['JUPITER_V2_ATOMIC_ROUNDTRIP_LAB_V9','JUPITER_V2_ATOMIC_ROUNDTRIP_LAB_V10']);
const LIMIT=18446744073709551615n;
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const value=s=>typeof s==='string'&&/^-?(0|[1-9][0-9]{0,19})$/.test(s)&&
 BigInt(s)>=-LIMIT&&BigInt(s)<=LIMIT?BigInt(s):null;
const unsigned=s=>{const n=value(s);return n!==null&&n>=0n?n:null;};
const fee=s=>{const n=unsigned(s);return n!==null&&n>=5000n&&n<=10000000n?n:null;};
const zeroFields=(x,names)=>!!x&&names.every(k=>x[k]===0);
const sameSizes=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length<=8&&b.length===a.length&&
 new Set(a).size===a.length&&new Set(b).size===b.length&&
 a.every(n=>integer(n)&&n>=165&&n<=2000&&b.includes(n));
export function evaluateShadowCostReadiness(e,{sourceVerified=false,observedAt=null}={}){
 const pending=[],pass=(name,ok)=>{if(!ok)pending.push(name);};
 const t=typeof observedAt==='string'?Date.parse(observedAt):NaN;
 const supported=VERSIONS.has(e?.version),success=e?.status==='ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR';
 const attempts=e?.build_attempts;
 pass('OBSERVED_SOURCE_AND_TWO_VERIFIED_ROUTES',sourceVerified===true&&Number.isFinite(t)&&supported&&success&&
  e.builds_verified===2&&Array.isArray(attempts)&&attempts.length<=8&&['BUY','SELL'].every(stage=>
   attempts.some(a=>a?.stage===stage&&a?.status==='ATOMIC_BUILD_VERIFIED'&&a?.http_status===200)));
 const c=e?.composition,s=e?.message_cost_summary,network=fee(e?.fee_lamports);
 const legacy=e?.version==='JUPITER_V2_ATOMIC_ROUNDTRIP_LAB_V9';
 const safeFlags=e&&['costsComplete','signed','broadcast'].every(k=>e[k]===false)&&
  (e.approvedForTrading===false||legacy&&e.approvedForTrading===undefined)&&
  (e.fillVerified===false||legacy&&e.fillVerified===undefined)&&e.standalone_sell_verified===false;
 // Supported success statuses occur only after SDK authority, quote amount
 // linkage, 35-second freshness and RPC fee reconciliation guards pass.
 // V9's deployed log omitted those already-guarded intermediate objects.
 pass('COMPOSED_MESSAGE_SIMULATION_AND_FEE',supported&&success&&safeFlags&&e.message_built===true&&
  e.failed_stage===null&&e.compiler_status==='ATOMIC_MESSAGE_COMPILED'&&
  e.simulation==='SIMULATED_WITHOUT_RPC_ERROR'&&c&&c.account_limit===64&&c.transaction_byte_limit===1232&&
  integer(c.total_accounts)&&c.total_accounts>0&&c.total_accounts<=64&&
  integer(c.static_accounts)&&integer(c.loaded_accounts)&&c.static_accounts+c.loaded_accounts===c.total_accounts&&
  integer(c.message_bytes)&&c.message_bytes>0&&c.transaction_bytes===c.message_bytes+65&&c.transaction_bytes<=1232&&
  network!==null&&s?.network_total_lamports===e.fee_lamports&&s.priority_is_part_of_network_total===true&&
  s.additional_venue_fees_subtracted_from_quotes===false&&s.isolated_sell_fee_added_to_atomic_fee===false&&
  s.prior_native_snapshot_covers_known_components===true&&s.costsComplete===false&&s.actual_paid===false);
 const d=e?.cost_diagnostics,n=d?.unique_atas,routeMints=e?.route_mints_inspected;
 pass('CONDITIONAL_RENT_PAYERS_AND_ROUTE_TRANSFER_CONFIGS',e?.cost_audit_status==='ATOMIC_COST_SCOPE_ESTIMATED'&&
  integer(n)&&n<=16&&zeroFields(d,['unresolved_calls','invalid_prestate_accounts','unverified_payer_accounts','ata_sizes_unverified'])&&
  d.ata_sizes_verified===n&&d.ata_rpc_status===(n===0?'NO_ATAS_REQUIRED':'SNAPSHOT_VERIFIED')&&
  d.mint_rpc_status==='SNAPSHOT_VERIFIED'&&d.epoch_rpc_status==='SNAPSHOT_VERIFIED'&&
  sameSizes(d.rent_sizes_requested,d.rent_sizes_verified)&&
  unsigned(e.conditional_ata_reserve_lamports)!==null&&unsigned(e.conditional_rent_peak_lamports)!==null&&
  unsigned(e.conditional_rent_retained_lamports)!==null&&
  e.conditional_ata_reserve_lamports===s?.conditional_unique_ata_reserve_lamports&&
  e.conditional_rent_peak_lamports===s?.conditional_rent_peak_lamports&&
  unsigned(e.conditional_rent_retained_lamports)<=unsigned(e.conditional_rent_peak_lamports)&&
  network!==null&&s?.stake_plus_network_and_conditional_rent_lamports===String(10000000n+network+unsigned(e.conditional_rent_peak_lamports))&&
  s.budget_scope==='SUM_OF_KNOWN_COMPONENTS_NOT_COMPLETE_CAPITAL_REQUIREMENT'&&
  (n===0||e.simulation_accounts_status==='SIMULATION_ACCOUNTS_OBSERVED')&&
  e.transfer_fee_status==='NO_TRANSFER_FEE_CONFIG_FOR_VERIFIED_ROUTE_MINTS'&&
  integer(routeMints)&&routeMints>0&&routeMints<=16&&e.route_mint_fees_verified===routeMints);
 const trace=e?.vm_trace_diagnostics,m=e?.vm_native_movements;
 const debit=value(e?.vm_owner_cash_debit_lamports),ataDelta=value(e?.vm_owned_ata_delta_lamports),
  remainder=value(e?.vm_cash_remainder_lamports),otherDelta=value(e?.vm_other_funded_address_delta_lamports),
  rest=value(e?.vm_remainder_after_funded_address_deltas_lamports);
 const outgoing=unsigned(m?.owner_outgoing_lamports),incoming=unsigned(m?.owner_incoming_lamports),
  funded=unsigned(m?.owner_ata_funding_lamports),fundedReturn=unsigned(m?.owner_message_funded_ata_returns_lamports),
  close=unsigned(m?.owner_close_account_returns_lamports),beyond=unsigned(m?.owner_close_return_beyond_message_ata_funding_lamports),
  peak=unsigned(m?.reconstructed_owner_peak_debit_lamports);
 const sums=[network,debit,ataDelta,remainder,otherDelta,rest,outgoing,incoming,funded,fundedReturn,close,beyond,peak].every(x=>x!==null);
 pass('SAME_VM_NATIVE_MOVEMENTS_AND_CASH_RECONCILED',e?.vm_cash_status==='VM_NATIVE_BALANCES_RECONCILED'&&
  e.vm_cash_trace_status==='KNOWN_NATIVE_MOVEMENTS_RECONCILE_TO_VM'&&
  zeroFields(trace,['invalid_top_instructions','invalid_inner_instructions','invalid_inner_groups','invalid_stack_heights',
   'invalid_ata_calls','token_identity_conflicts','unmatched_balance_accounts'])&&
  Array.isArray(trace.unmatched_accounts)&&trace.unmatched_accounts.length===0&&
  m?.unsupported_or_invalid_movements===0&&sums&&outgoing-incoming+network===debit&&
  debit-network-ataDelta===remainder&&remainder-otherDelta===rest&&
  fundedReturn<=funded&&fundedReturn<=close&&close<=incoming&&close-fundedReturn===beyond&&peak>=network&&
  m.peak_scope==='KNOWN_MOVEMENTS_ONLY_INTERMEDIATE_DIRECT_PROGRAM_WRITES_NOT_OBSERVED');
 // An explicit inventory block is a researched condition, never a SELL fill.
 pass('ISOLATED_SELL_OWN_COSTS_AND_EXPLICIT_EXECUTION_BLOCK',
  e?.isolated_sell_status==='ISOLATED_SELL_FEE_ESTIMATED_EXECUTION_BLOCKED'&&
  fee(e.isolated_sell_fee_lamports)!==null&&e.isolated_sell_cost_status==='ATOMIC_COST_SCOPE_ESTIMATED'&&
  unsigned(e.isolated_sell_conditional_reserve_lamports)!==null&&
  e.isolated_sell_simulation==='ATOMIC_SIMULATION_RPC_ERROR'&&
  e.isolated_sell_simulation_error?.kind==='INSTRUCTION_ERROR'&&
  e.isolated_sell_cash_status==='VM_CASH_FAILED_SIMULATION_NOT_A_COMPLETED_SELL'&&
  // In the supported versions the status follows verified ZERO initial token
  // inventory, the independently compiled SELL and its own fee audit.
  supported&&e.standalone_sell_verified===false);
 const complete=pending.length===0;
 return {version:'SHADOW_COST_READINESS_GATE_V1',
  status:complete?'SHADOW_COST_READINESS_VALIDATED':'SHADOW_COST_READINESS_PENDING',
  scope:'METIS_BUILD_OBSERVED_ROUTE_AT_SIMULATION_TIME',
  research_points:complete?5:4,total_points:5,fifth_point_validated:complete,
  previous_four_points_basis:'PROJECT_RESEARCH_MILESTONES_ALREADY_RECORDED',
  sample_observed_at:Number.isFinite(t)?new Date(t).toISOString():null,
  passed_checks:5-pending.length,total_checks:5,pending_checks:pending,
  execution_status:'BLOCKED_NOT_APPROVED_FOR_TRADING',
  execution_blockers:['NO_PERSISTED_TOKEN_INVENTORY_PROVEN','INDEPENDENT_SELL_NOT_EXECUTED'],
  limits:['METIS_BUILD_NOT_ORDER_META_AGGREGATOR','KNOWN_MOVEMENTS_NOT_FULL_INTERMEDIATE_CAPITAL_PEAK',
   'ISOLATED_SELL_COSTS_CONDITIONAL_ON_INVENTORY_AND_CHAIN_STATE','RESIDUAL_TOKENS_NOT_VALUED_NO_REALIZED_PNL',
   'FRESH_QUOTE_AND_SIMULATION_REQUIRED_FOR_ANY_FUTURE_SELL'],
  costsComplete:false,execution_proven:false,fillVerified:false,approvedForTrading:false,
  actual_paid:false,signed:false,broadcast:false};
}
