// Prospective, supervised token-tape research. Pure functions; no orders.
// This measures sparse trades AFTER a monitored wallet BUY, from OTHER wallets.
// It does not measure executable price, order fill, or a continuous price stream.
export const PROSPECTIVE_WINDOW_MS=70000;
export const PROSPECTIVE_SIGNAL_CUTOFF_MS=30000;
export const PROSPECTIVE_TARGETS_MS=Object.freeze([5000,15000,30000]);
export const PROSPECTIVE_MAX_MARK_LAG_MS=10000;
export const PROSPECTIVE_MAX_WALLETS=2;
export const PROSPECTIVE_MAX_TOKEN_STREAMS=2;
export const PROSPECTIVE_MAX_SIGNALS=2;
// Only baselines and FIRST eligible price ticks are retained, not the entire
// high-rate account feed. All ignored messages are counted, not silently lost.
export const PROSPECTIVE_MAX_EVENTS=24;
export const PROSPECTIVE_MAX_SEEN_SIGNATURES=15000;
export const PROSPECTIVE_WINDOW_TOLERANCE_MS=100;
export function eligibleProspectiveSignal({event,selectedWallets,signals,now,startedAt}){
 if(!event||event.side!=="BUY"||!Array.isArray(selectedWallets)||!Array.isArray(signals)||
   !Number.isFinite(now)||!Number.isFinite(startedAt)||now<startedAt)return false;
 if(now-startedAt>PROSPECTIVE_SIGNAL_CUTOFF_MS||signals.length>=PROSPECTIVE_MAX_SIGNALS||
   !selectedWallets.some(w=>w.address===event.wallet)||signals.some(s=>s.wallet===event.wallet))
  return false;
 return strictCurvePrice(event.raw)!=null;
}
export const WSOL="So11111111111111111111111111111111111111112";
const BASE58=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const finite=v=>v!==null&&v!==undefined&&v!==""&&Number.isFinite(Number(v));
const positive=v=>finite(v)&&Number(v)>0;
export function selectProspectiveWallets(rows,registry){
 if(!Array.isArray(rows)||!Array.isArray(registry))throw new TypeError("PROSPECTIVE_SELECTION_INVALID");
 const registered=new Map(registry.filter(r=>r&&typeof r.address==="string").map(r=>[r.address,r]));
 const seen=new Set();
 return [...rows].filter(r=>{
   const a=String(r?.address||"");
   if(!BASE58.test(a)||seen.has(a)||!Number.isInteger(Number(r?.scan_count))||
    Number(r.scan_count)<2||!Number.isInteger(Number(r?.distinct_mints))||
    Number(r.distinct_mints)<2)return false;
   const current=registered.get(a);
   if(current&&(current.category==="BLOCKED"||current.enabled===false))return false;
   seen.add(a);return true;
 }).sort((a,b)=>Number(b.scan_count)-Number(a.scan_count)||
    Number(b.distinct_mints)-Number(a.distinct_mints)||
    String(a.address).localeCompare(String(b.address)))
 .slice(0,PROSPECTIVE_MAX_WALLETS)
 .map(x=>({address:String(x.address),scan_count:Number(x.scan_count),
    distinct_mints:Number(x.distinct_mints),category:"C",observation_only:true}));
}
export function strictCurvePrice(raw){
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||raw.quoteMint!==WSOL||
  Number(raw.quoteTokenDecimals)!==9||
  raw.poolBaseReserves!==undefined||raw.poolQuoteReserves!==undefined||
  String(raw.source||"").toLowerCase().includes("pumpswap"))return null;
 const vSol=raw.vSolInBondingCurve??raw.vQuoteInBondingCurve;
 if(!positive(vSol)||!positive(raw.vTokensInBondingCurve))return null;
 if(raw.vSolInBondingCurve!=null&&raw.vQuoteInBondingCurve!=null&&
   Number(raw.vSolInBondingCurve)!==Number(raw.vQuoteInBondingCurve))return null;
 const sol=Number(vSol),tokens=Number(raw.vTokensInBondingCurve);
 const spot=sol/tokens;
 return Number.isFinite(spot)&&spot>0?spot:null;
}
export function normalizeProspectiveTrade(raw,nowMs){
 if(!raw||typeof raw!=="object"||!Number.isFinite(nowMs))return null;
 const signature=String(raw.signature||raw.txSignature||"");
 const wallet=String(raw.traderPublicKey||"");
 const mint=String(raw.mint||"");
 const type=String(raw.txType||"").toLowerCase();
 const side=type==="buy"?"BUY":type==="sell"?"SELL":null;
 if(!BASE58.test(wallet)||!BASE58.test(mint)||!signature||!side)return null;
 const quote=raw.quoteMint===WSOL?Number(raw.quoteAmount):null;
 return {provider:"pumpdev",signature,wallet,mint,side,
  receivedTsMs:nowMs,sourceEventTsMs:null,
  solAmount:finite(raw.solAmount)?Number(raw.solAmount):
   (positive(quote)?quote:null),
  tokenAmount:finite(raw.tokenAmount)?Number(raw.tokenAmount):null,
  pool:raw.pool==null?null:String(raw.pool),raw};
}
export function prospectivePriceReport(signals,events,{
 startedAt,closedAt,connected,subscribed,errors=[],truncated=false,
 seenTradeMessages=0,ignoredTradeMessages=0,seenByWallet=[],oversizedSignatureSet=false
}){
 if(!Array.isArray(signals)||!Array.isArray(events)||!Number.isFinite(startedAt)||
  !Number.isFinite(closedAt)||closedAt<startedAt)
  throw new TypeError("PROSPECTIVE_REPORT_INVALID");
 const uniq=new Map();
 for(const e of events)if(e?.signature&&e?.provider==="pumpdev"&&!uniq.has(e.signature))uniq.set(e.signature,e);
 const tape=[...uniq.values()].sort((a,b)=>a.receivedTsMs-b.receivedTsMs||
  a.signature.localeCompare(b.signature));
 const output=signals.map(sig=>{
  const out={signal_signature:sig.signature,wallet:sig.wallet,mint:sig.mint,
   signal_received_ts:new Date(sig.at).toISOString(),
   baseline_method:"POST_OBSERVED_WALLET_BUY_VIRTUAL_CURVE_RESERVES",
   baseline_valid:positive(sig.price),token_subscription_requested:Boolean(sig.subscription_requested),
   signal_eligible_for_followup:Boolean(sig.subscription_requested),
   followups:[],complete_exit_price_path:false,executable_fill:false,net_pnl_sol:null};
  for(const target of PROSPECTIVE_TARGETS_MS){
   let status="NO_INDEPENDENT_TRADE_QUOTE",tick=null;
   if(!out.signal_eligible_for_followup)status="NO_TOKEN_STREAM_SLOT";
   else if(sig.at+target+PROSPECTIVE_MAX_MARK_LAG_MS>closedAt)status="WINDOW_CENSORED_BEFORE_TARGET";
   else {
    tick=tape.find(e=>e.mint===sig.mint&&e.wallet!==sig.wallet&&
     e.signature!==sig.signature&&e.receivedTsMs>=sig.at+target&&
     e.receivedTsMs<=sig.at+target+PROSPECTIVE_MAX_MARK_LAG_MS&&
     e.receivedTsMs<=closedAt&&strictCurvePrice(e.raw)!=null);
    if(tick)status="OBSERVED_OTHER_WALLET_TRADE";
   }
   const px=tick?strictCurvePrice(tick.raw):null;
   out.followups.push({target_delay_ms:target,status,
    observed_delay_ms:tick?tick.receivedTsMs-sig.at:null,
    observed_ts:tick?new Date(tick.receivedTsMs).toISOString():null,
    observed_signature:tick?tick.signature:null,observed_wallet:tick?tick.wallet:null,
    markout_pct:px!=null&&positive(sig.price)?Number(((px/sig.price-1)*100).toFixed(4)):null,
    // Never use "0%" for absent price observations.
    source:"PUMPDEV_SUBSCRIBED_TOKEN_TRADE_UNVERIFIED_ACK",
    execution_proven:false});
  }
  return out;
 });
 const observed=output.reduce((n,s)=>n+s.followups.filter(f=>f.status==="OBSERVED_OTHER_WALLET_TRADE").length,0);
 const measuredMs=closedAt-startedAt;
 const fullWindow=measuredMs>=PROSPECTIVE_WINDOW_MS-PROSPECTIVE_WINDOW_TOLERANCE_MS;
 const walletsInSignals=new Set(output.map(s=>s.wallet));
 const byWallet=seenByWallet.map(row=>({
  address:String(row.address),buys_seen:Number(row.buys_seen||0),
  sells_seen:Number(row.sells_seen||0),invalid_buy_quotes:Number(row.invalid_buy_quotes||0),
  selected_for_followup:walletsInSignals.has(String(row.address))
 }));
 return {status:!connected||!subscribed||errors.length||truncated||!fullWindow||oversizedSignatureSet?
    "INCOMPLETE_PROSPECTIVE_COLLECTION":"PROSPECTIVE_SPARSE_TAPE_RESEARCH",
  policy_revision:"FAIR_ONE_SIGNAL_PER_WALLET_SPARSE_EVIDENCE_V2",
  full_window_elapsed:fullWindow,measured_window_ms:measuredMs,
  source_trade_messages_seen:seenTradeMessages,
  intentionally_unsampled_trade_messages:ignoredTradeMessages,
  seen_by_wallet:byWallet,
  signature_dedupe_cap_reached:Boolean(oversizedSignatureSet),
  bounded_evidence_policy:"BASELINE_AND_FIRST_VALID_OTHER_WALLET_TRADE_PER_TARGET",
  signals:output.length,observed_markouts:observed,targets_per_signal:PROSPECTIVE_TARGETS_MS.length,
  wallets_observed:[...new Set(output.map(s=>s.wallet))].length,
  followups:output,raw_event_count:events.length,unique_event_count:tape.length,
  provider_connected:Boolean(connected),provider_subscription_sent:Boolean(subscribed),
  provider_errors:errors.slice(0,10),event_cap_reached:Boolean(truncated),
  scope:"OTHER_WALLET_TRADE_RESERVE_UPDATES_AFTER_SIGNAL_NOT_ORDER_BOOK",
  not_continuous:true,subscription_ack_not_verified:true,
  price_derived_from_trades_not_executable:true,
  model_costs_complete:false,latency_to_onchain_inclusion_unknown:true,
  no_real_trades:true,automatic_promotion:false,proof_of_edge:false,
  note:"Fixed 5s/15s/30s targets with first subsequent other-wallet trade within 10s tolerance. Missing mark is censored, not zero, and later trades are not necessarily executable."};
}
