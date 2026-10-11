// Read-only Home v1 state adapter. Financial numbers are unavailable unless
// independent, reconciled LIVE evidence exists. Never use SHADOW trades as P/L.
export const PULSE_MAIN_VIEWS=Object.freeze(["home","wallets","shadow","lab","settings"]);
export const PULSE_LAB_VIEWS=Object.freeze(["overview","scanner","feed","latency"]);
export function pulseViewFromHash(hash){
 const cleaned=String(hash||"").replace(/^#/,"");
 return [...PULSE_MAIN_VIEWS,...PULSE_LAB_VIEWS].includes(cleaned)?cleaned:"home";
}
export function pulseNavGroup(view){
 if(PULSE_LAB_VIEWS.includes(view))return "lab";
 return PULSE_MAIN_VIEWS.includes(view)?view:"home";
}
export function operationalHomeModel({wallets=[],signals=[],events=[],shadowTrades=[],pilot=null,pilotError=null,prospectiveTape=null}={}){
 const active=Array.isArray(wallets)?wallets.filter(w=>w&&w.enabled===true&&w.category!=="BLOCKED"):[];
 const research=active.slice(0,4).map(w=>({
  address:String(w.address||""),
  alias:String(w.alias||""),
  category:String(w.category||"C"),
  monitored:true
 }));
 const last=Array.isArray(events)&&events.length?events[0]:null;
 const at=last?.received_ts?Date.parse(last.received_ts):NaN;
 const observedSignals=Array.isArray(signals)?signals.length:0;
 const recentShadow=Array.isArray(shadowTrades)?shadowTrades.length:0;
 const validPilot=pilot&&Number.isInteger(Number(pilot.max_attempts))&&Number.isInteger(Number(pilot.attempts_started));
 return {
  live:{balanceSol:null,dayPnlSol:null,totalPnlSol:null,openPositions:null,winRatePct:null,
    tradingEnabled:false,hasReconciledExecution:false,mode:"LIVE_LOCKED"},
  wallets:research,activeWalletCount:active.length,
  sampledShadowTrades:recentShadow,
  sampledSignals:observedSignals,
  lastFeedAt:Number.isFinite(at)?new Date(at).toISOString():null,
  pilot:validPilot?{enabled:pilot.enabled===true,
   attempted:Number(pilot.attempts_started),
   max:Number(pilot.max_attempts),
   verified:Number(pilot.windows_verified||0),
   result:String(pilot.last_result||"SEM EXECUÇÃO")}:null,
  pilotError:pilotError?String(pilotError):null,
  tape:prospectiveTape&&typeof prospectiveTape==="object"?{
   status:String(prospectiveTape.status||"INDETERMINADA"),
   marks:Number(prospectiveTape.observed_markouts)||0,
   signals:Number(prospectiveTape.signals)||0
  }:null,
  // No on-chain wallet connection or verified LIVE orders in this application.
  evidence:"PESQUISA_SHADOW_SEM_CONCILIACAO_LIVE"
 };
}
