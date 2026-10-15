import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {WSOL,STAKES,SLIPPAGE_BPS,validMint,verifyRoute,evaluatePair,evaluateBuyOnly} from "./quote-guard.mjs";
import {assessQuoteReadiness,assessResearchQuoteAdmission} from "./quote-readiness.mjs";
import {PublicKey,VersionedTransaction,AddressLookupTableAccount,TransactionMessage,TransactionInstruction,ComputeBudgetProgram} from "npm:@solana/web3.js@1.98.4";
import {researchAtomicRoundtrip} from "./v2-atomic-roundtrip-research.mjs";
import {createAtomicCompiler} from "./v2-atomic-roundtrip-compiler.mjs";
import {makeV2TxPreviewUrl,classifyV2PreparedOrder,evaluateV2TransactionResearch}
 from "./v2-tx-preview.mjs";
import {auditUnsignedV0Message} from "./v2-message-cost-audit.mjs";
import {summarizeAtaAccountState,ATA_PROGRAM,LEGACY_TOKEN_PROGRAM,TOKEN_2022_PROGRAM} from "./v2-ata-rent-research.mjs";
import {deriveToken2022AtaSizeFromMintBytes} from "./v2-token2022-rent.mjs";
import {auditAtaPayerResearch} from "./v2-ata-payer-research.mjs";
import {discoverSellInventory} from "./v2-sell-inventory-research.mjs";
import {evaluateShadowCostReadiness} from "./v2-shadow-cost-readiness-gate.mjs";
import {researchSellTransaction} from "./v2-sell-transaction-research.mjs";
import {researchSellReadiness} from "./v2-sell-readiness.mjs";
import {auditHistoricalSellReceipt,summarizeHistoricalSellSamples,fetchHistoricalSellReceipt} from "./v2-historical-sell-evidence.mjs";
import {buildV2TxRoundtripAudit,validateProspectiveMinimumBuyOutput}
 from "./v2-tx-roundtrip-audit.mjs";
import {PUMP,SWAP,SOL,TOKEN_PROGRAMS,classify,curve,pool,vault,gross} from "./venue-observation.mjs";
import {makeV2QuoteUrl,validateV2Price,evaluateV2Roundtrip,classifyV2HttpFailure} from "./jupiter-v2-research.mjs";
import {buildV2CostResearch,auditV2ExecutionReadiness} from "./v2-cost-research.mjs";
import {parseMintAccount,displayRawToken} from "./v2-mint-research.mjs";
// Authenticated READ-ONLY legacy Metis V1 research quotes.
// Swap V1 is deprecated in favor of Swap V2; NEVER a live execution adapter.
// No secret keys, no swap, no signing or order broadcasting.
const USDC="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS"};
const reply=(data:unknown,code=200)=>new Response(JSON.stringify(data),{status:code,headers:{...cors,"Content-Type":"application/json"}});
// Anonymous, safe operational telemetry only. Never log API keys, JWTs,
// private account metadata, signed transactions, quote payloads or token IDs.
// This enables verifying Jupiter HTTP/authentication/route health in server logs.
function logControlProbe(status:string,httpStatus:number|null=null){
 const states=["KEY_NOT_CONFIGURED","UPSTREAM_HTTP_FAILURE","UPSTREAM_NETWORK_FAILURE",
   "UPSTREAM_ROUTE_UNAVAILABLE","CONTROL_ROUTE_VERIFIED","CONTROL_ROUTE_INVALID"];
 const safeStatus=states.includes(status)?status:"UNKNOWN_PROBE_STATUS";
 console.info("PULSE_JUPITER_CONTROL_PROBE",JSON.stringify({
   status:safeStatus,
   http_status:Number.isSafeInteger(httpStatus)&&httpStatus>=100&&httpStatus<=599?httpStatus:null,
   provider:"JUPITER_METIS_V1_LEGACY",read_only:true,trade_executed:false
 }));
}
// The RPC URL is server-controlled, not a user input. Public mainnet fallback
// can rate-limit; a private SOLANA_RPC_URL secret is preferred for reliability.
async function readAccounts(keys:string[]){
 const rpc=Deno.env.get("SOLANA_RPC_URL")?.trim()||"https://api.mainnet-beta.solana.com";
 if(!rpc.startsWith("https://"))return {ok:false,status:"RPC_URL_INVALID"};
 try{
  const r=await fetch(rpc,{method:"POST",headers:{"Content-Type":"application/json"},
   signal:AbortSignal.timeout(9000),
   body:JSON.stringify({jsonrpc:"2.0",id:1,method:"getMultipleAccounts",
    params:[keys,{commitment:"confirmed",encoding:"base64"}]})});
  if(!r.ok)return {ok:false,status:"RPC_HTTP_FAILURE",http_status:r.status};
  const j=await r.json();
  if(j?.error||!Number.isSafeInteger(j?.result?.context?.slot)||
     !Array.isArray(j.result.value)||j.result.value.length!==keys.length)
   return {ok:false,status:"RPC_RESPONSE_INVALID"};
  const accounts=j.result.value.map((v:any)=>{
   if(!v||!Array.isArray(v.data)||v.data[1]!=="base64")return null;
   try{return {owner:v.owner,bytes:Uint8Array.from(atob(v.data[0]),c=>c.charCodeAt(0))};}
   catch{return null;}
  });
  return {ok:true,slot:j.result.context.slot,accounts};
 }catch{return {ok:false,status:"RPC_NETWORK_FAILURE"};}
}
// Filter by the PumpSwap Pool struct's documented base_mint (offset 43)
 // and quote_mint (offset 75). No global unbounded program scan.
// Only signatures read from authenticated wallet BUY events may be used to
// recover PumpSwap accounts. getTransaction is read-only; no client parameters.
async function poolsFromSourceTransaction(signature:string){
 if(!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature))
  return {ok:false,status:"SOURCE_SIGNATURE_INVALID"};
 const rpc=Deno.env.get("SOLANA_RPC_URL")?.trim()||"https://api.mainnet-beta.solana.com";
 if(!rpc.startsWith("https://"))return {ok:false,status:"RPC_URL_INVALID"};
 try{
  const response=await fetch(rpc,{method:"POST",headers:{"Content-Type":"application/json"},
   signal:AbortSignal.timeout(9000),body:JSON.stringify({jsonrpc:"2.0",id:1,
    method:"getTransaction",params:[signature,{encoding:"jsonParsed",commitment:"confirmed",
     maxSupportedTransactionVersion:0}]})});
  if(!response.ok)return {ok:false,status:"SOURCE_TRANSACTION_HTTP_FAILURE",
   http_status:response.status};
  const x=await response.json(),tx=x?.result;
  if(x?.error||!tx?.transaction?.message||tx?.meta?.err)
   return {ok:false,status:"SOURCE_TRANSACTION_UNAVAILABLE"};
  const all=[...(tx.transaction.message.instructions||[]),
   ...(tx.meta?.innerInstructions||[]).flatMap((g:any)=>g.instructions||[])];
  const swapAccounts=all.filter((ix:any)=>ix?.programId===SWAP)
   .flatMap((ix:any)=>ix.accounts||[]).map((key:any)=>
     typeof key==="string"?key:key?.pubkey);
  const candidates=[...new Set(swapAccounts.filter((key:any)=>
   typeof key==="string"&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key)))];
  if(candidates.length>48)return {ok:false,status:"SOURCE_TRANSACTION_TOO_MANY_ACCOUNTS"};
  return {ok:true,addresses:candidates};
 }catch{return {ok:false,status:"SOURCE_TRANSACTION_RPC_NETWORK_FAILURE"};}
}
async function discoverPumpSwapPools(mint:string){
 const rpc=Deno.env.get("SOLANA_RPC_URL")?.trim()||"https://api.mainnet-beta.solana.com";
 if(!rpc.startsWith("https://"))return {ok:false,status:"RPC_URL_INVALID"};
 try{
  const response=await fetch(rpc,{method:"POST",headers:{"Content-Type":"application/json"},
   signal:AbortSignal.timeout(9000),
   body:JSON.stringify({jsonrpc:"2.0",id:1,method:"getProgramAccounts",
    params:[SWAP,{commitment:"confirmed",withContext:true,encoding:"base64",
     dataSlice:{offset:0,length:0},
     filters:[{memcmp:{offset:43,bytes:mint}},
              {memcmp:{offset:75,bytes:SOL}}]}]})});
  if(!response.ok)return {ok:false,status:"PUMPSWAP_DISCOVERY_RPC_HTTP_FAILURE",
   http_status:response.status};
  const result=await response.json();
  const rows=result?.result?.value;
  if(result?.error||!Number.isSafeInteger(result?.result?.context?.slot)||
    !Array.isArray(rows))return {ok:false,status:"PUMPSWAP_DISCOVERY_RPC_UNSUPPORTED"};
  if(rows.length>8)return {ok:false,status:"PUMPSWAP_TOO_MANY_POOLS_TO_COMPARE"};
  const addresses=rows.map((x:any)=>x?.pubkey);
  if(addresses.some((x:any)=>typeof x!=="string"||
    !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x))||
    new Set(addresses).size!==addresses.length)
   return {ok:false,status:"PUMPSWAP_DISCOVERY_UNTRUSTED_ACCOUNT_LIST"};
  return {ok:true,addresses,slot:result.result.context.slot};
 }catch{return {ok:false,status:"PUMPSWAP_DISCOVERY_RPC_NETWORK_FAILURE"};}
}
// Read-only and bounded chain metadata lookup. Failure is never interpreted as 0 fees.
async function readV2MintProfile(mint:string){
 // One mint read is mandatory; rent is an optional second lookup only for
 // validated legacy SPL tokens. Never guess 6 decimals or 0 fees on RPC error.
 const rpc=Deno.env.get("SOLANA_RPC_URL")?.trim()||"https://api.mainnet-beta.solana.com";
 const fail=(status:string,httpStatus:number|null=null)=>({
  profile:{status,decimals_verified:false,transfer_fee_verified:false},
  rent_lamports:null,rpc_http_status:httpStatus,rent_status:"NOT_QUERIED"
 });
 if(!rpc.startsWith("https://"))return fail("MINT_RPC_URL_INVALID");
 const request=async(method:string,params:any[],timeoutMs:number)=>{
  try{
   const response=await fetch(rpc,{method:"POST",
    headers:{"Content-Type":"application/json"},
    signal:AbortSignal.timeout(timeoutMs),
    body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
   if(!response.ok)return {ok:false,
    status:response.status===429?"MINT_RPC_RATE_LIMITED":
      response.status===401||response.status===403?"MINT_RPC_AUTH_DENIED":"MINT_RPC_HTTP_FAILURE",
    http_status:response.status};
   const payload=await response.json().catch(()=>null);
   if(!payload||payload.error||!Object.hasOwn(payload,"result"))
    return {ok:false,status:"MINT_RPC_INVALID_JSON_RESULT",http_status:null};
   return {ok:true,result:payload.result};
  }catch(err){
   return {ok:false,status:err?.name==="TimeoutError"||err?.name==="AbortError"?
    "MINT_RPC_TIMEOUT":"MINT_RPC_NETWORK_FAILURE",http_status:null};
  }
 };
 const observed=await request("getAccountInfo",
  [mint,{commitment:"confirmed",encoding:"jsonParsed"}],3500);
 if(!observed.ok)return fail(observed.status,observed.http_status??null);
 if(!observed.result?.value)return fail("MINT_ACCOUNT_NOT_FOUND");
 const profile=parseMintAccount(observed.result.value);
 if(profile.decimals_verified!==true)return {profile,
  rent_lamports:null,rpc_http_status:null,rent_status:"NOT_QUERIED"};
 if(profile.token_program!=="SPL_TOKEN")return {profile,
  rent_lamports:null,rpc_http_status:null,rent_status:"TOKEN_2022_RENT_NOT_ESTIMATED"};
 const rentResponse=await request("getMinimumBalanceForRentExemption",
  [165,{commitment:"confirmed"}],1800);
 const lamports=rentResponse.ok?rentResponse.result:null;
 return {profile,
  rent_lamports:Number.isSafeInteger(lamports)&&lamports>=0?String(lamports):null,
  rpc_http_status:rentResponse.http_status??null,
  rent_status:Number.isSafeInteger(lamports)&&lamports>=0?
   "RENT_REQUIREMENT_READ_ONLY":rentResponse.status||"RENT_VALUE_INVALID"};
}

async function quoteV2(key:string,inputMint:string,outputMint:string,amount:string){
 const url=makeV2QuoteUrl(inputMint,outputMint,amount);
 if(!url)return {ok:false,status:"V2_INVALID_QUOTE_PAIR"};
 const start=performance.now();
 try{
  // Jupiter /swap/v2/order without taker is quote-only: no transaction.
  const response=await fetch(url,{method:"GET",headers:{"x-api-key":key},
   signal:AbortSignal.timeout(8000)});
  const latency_ms=Math.round((performance.now()-start)*100)/100;
  if(!response.ok)return {ok:false,status:classifyV2HttpFailure(response.status),
   http_status:response.status,latency_ms};
  const raw=await response.json();
  const verified=validateV2Price(raw,{inputMint,outputMint,amount});
  if(verified.status!=="V2_QUOTE_INDICATIVE")
   return {ok:false,status:verified.status,latency_ms};
  // Keep only price fields, never return or persist order IDs/transaction.
  return {ok:true,price:raw,summary:verified,at:new Date().toISOString(),latency_ms};
 }catch(err){
  return {ok:false,status:err?.name==="TimeoutError"||err?.name==="AbortError"?
   "V2_PROVIDER_TIMEOUT":"V2_NETWORK_OR_RESPONSE_FAILURE",
   latency_ms:Math.round((performance.now()-start)*100)/100};
 }
}
async function quote(key:string,inputMint:string,outputMint:string,amount:string){
 const u=new URL("https://api.jup.ag/swap/v1/quote");
 u.search=new URLSearchParams({inputMint,outputMint,amount,slippageBps:String(SLIPPAGE_BPS),instructionVersion:"V2"}).toString();
 try{
  const r=await fetch(u,{method:"GET",headers:{"x-api-key":key},signal:AbortSignal.timeout(7000)});
  if(!r.ok)return {ok:false,status:"UPSTREAM_HTTP_FAILURE",http_status:r.status};
  const x=await r.json();
  if(!x||typeof x!=="object"||x.error)return {ok:false,status:"UPSTREAM_ROUTE_UNAVAILABLE"};
  return {ok:true,value:x,at:new Date().toISOString()};
 }catch{return {ok:false,status:"UPSTREAM_NETWORK_FAILURE"};}
}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return reply({ok:false,status:"METHOD_NOT_ALLOWED"},405);
 const auth=req.headers.get("authorization")||"";
 if(!/^Bearer\s+\S+$/i.test(auth))return reply({ok:false,status:"AUTH_REQUIRED"},401);
 const root=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY");
 if(!root||!anon)return reply({ok:false,status:"SERVER_ENV_MISSING"},503);
 let body:any={};
 try{body=await req.json();}catch{return reply({ok:false,status:"INVALID_JSON"},400);}
 const statusOnly=body?.action==="status";
 const providerProbe=body?.action==="probe_provider";
 const buyOnly=body?.action==="quote_buy";
 const sellResearch=body?.action==="quote_exit";
 const venueProbe=body?.action==="probe_venue";
 const quoteV2Research=body?.action==="quote_jupiter_v2";
 const txV2Research=body?.action==="preview_jupiter_v2_transaction";
 const atomicV2Research=body?.action==="preview_jupiter_v2_atomic_roundtrip";
 const sellTransactionResearch=body?.action==="preview_jupiter_v2_sell_transaction";
 const sellReadinessAudit=body?.action==="audit_jupiter_v2_sell_readiness"||sellTransactionResearch;
 const historicalSellAudit=body?.action==="audit_historical_sells";
 const needsWalletProof=buyOnly||sellResearch||venueProbe||quoteV2Research||txV2Research||atomicV2Research;
 const mint=body?.mint,stakeSol=body?.stake_sol,wallet=body?.wallet;
 if(!statusOnly&&!providerProbe&&!needsWalletProof&&!historicalSellAudit&&!sellReadinessAudit&&body?.action!=null)
  return reply({ok:false,status:"INVALID_QUOTE_ACTION"},400);
 if(needsWalletProof&&(typeof wallet!=="string"||!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)))
  return reply({ok:false,status:"INVALID_OBSERVED_WALLET"},400);
 if(!statusOnly&&!providerProbe&&!historicalSellAudit&&!sellReadinessAudit&&(!validMint(mint)||!STAKES.includes(stakeSol)))
  return reply({ok:false,status:"INVALID_MINT_OR_STAKE"},400);
 const headers={apikey:anon,Authorization:auth};
 const check=await fetch(root+"/auth/v1/user",{headers}).catch(()=>null);
 if(!check?.ok)return reply({ok:false,status:"SESSION_INVALID"},401);
 const user=await check.json().catch(()=>null);
 if(typeof user?.id!=="string")return reply({ok:false,status:"SESSION_INVALID"},401);

 if(historicalSellAudit||sellReadinessAudit){
  if(body?.research_only!==true)return reply({
   ok:false,status:"RESEARCH_ONLY_REQUIRED",approvedForTrading:false},400);
  // Independent SELL research only. No unscoped service key: authenticated
  // user's PostgREST RLS is used for the actual SELL event provenance.
  const search=new URLSearchParams({select:"signature,wallet,mint,side,provider,received_ts",
   user_id:"eq."+user.id,provider:"eq.pumpdev",side:"eq.SELL",
   order:"received_ts.desc",limit:sellReadinessAudit?"200":"20"});
  const lookup=await fetch(root+"/rest/v1/pulse_events?"+search,{headers,
   signal:AbortSignal.timeout(7000)}).catch(()=>null);
  if(!lookup?.ok)return reply({ok:true,status:"SELL_EVENT_SOURCE_UNAVAILABLE",
   approvedForTrading:false,trade_executed:false});
  const events=await lookup.json().catch(()=>null);
  if(!Array.isArray(events))return reply({ok:true,
   status:"SELL_EVENTS_RESPONSE_INVALID",approvedForTrading:false,
   trade_executed:false});
  const chosen:any[]=[];
  const seen=new Set<string>();
  for(const event of events){
   if(event?.side!=="SELL"||event?.provider!=="pumpdev"||
      typeof event?.signature!=="string"||
      !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(event.signature)||
      typeof event.wallet!=="string"||
      !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(event.wallet)||
      !validMint(event.mint))continue;
   const pair=event.wallet+":"+event.mint;
   if(seen.has(pair))continue;
   seen.add(pair);chosen.push(event);
   if(chosen.length>=(sellReadinessAudit?64:4))break;
  }
  if(!chosen.length)return reply({ok:true,
   status:"NO_VALID_HISTORICAL_SELL_EVENTS",approvedForTrading:false,
   trade_executed:false,
   note:"No authenticated RLS-scoped SELL available for independent historical research."});
  const endpoint=Deno.env.get("SOLANA_RPC_URL")?.trim()||
   "https://api.mainnet-beta.solana.com";
  if(!endpoint.startsWith("https://"))return reply({ok:true,
   status:"HISTORICAL_SELL_RPC_UNCONFIGURED",approvedForTrading:false,
   trade_executed:false});
  if(sellReadinessAudit){
   // Address comes only from the user's saved, default research wallet.
   // Never substitute the observed whale as taker, or accept client inventory.
   const q=new URLSearchParams({select:"address",user_id:"eq."+user.id,
    network:"eq.solana",is_default:"eq.true",limit:"2"});
   const r=await fetch(root+"/rest/v1/pulse_research_wallets?"+q,{headers,
    signal:AbortSignal.timeout(7000)}).catch(()=>null);
   const rows=r?.ok?await r.json().catch(()=>null):null;
   if(!Array.isArray(rows)||rows.length!==1||!validMint(rows[0]?.address)||
      rows[0].address===chosen[0].wallet)return reply({ok:true,
     status:"SAVED_RESEARCH_WALLET_UNVERIFIED",approvedForTrading:false,trade_executed:false});
   let researchOwner:PublicKey;
   try{
    researchOwner=new PublicKey(rows[0].address);
    if(!PublicKey.isOnCurve(researchOwner.toBytes()))throw Error("owner is off curve");
   }catch{return reply({ok:true,status:"SAVED_RESEARCH_WALLET_UNVERIFIED",
    approvedForTrading:false,trade_executed:false});}
   const observedMints=[...new Set(chosen.filter((event:any)=>
    event.wallet!==rows[0].address).map((event:any)=>event.mint))] as string[];
   const discovered=await discoverSellInventory({owner:rows[0].address,
    observedMints,endpoint});
   let result:any;
   const candidate=discovered.candidates[0];
   if(!candidate){
    result={status:discovered.report.status,inventory_discovery:discovered.report,
     quote_status:"NOT_REQUESTED",message_built:false,rpc_fee_lamports:null,
     simulation:"NOT_ATTEMPTED",cost_coverage:"MISSING",gate_5_of_5:"OPEN",
     blockers:[discovered.report.status,"SELL_MESSAGE_NOT_BUILT","SELL_COSTS_UNMEASURED"],
     costsComplete:false,fillVerified:false,approvedForTrading:false,trade_executed:false,
     executable:false,signed:false,broadcast:false};
   }else{
    const params={owner:rows[0].address,mint:candidate.mint,endpoint,
     key:Deno.env.get("JUPITER_API_KEY")?.trim()};
    result=sellTransactionResearch?await researchSellTransaction({...params,
     decodeOrder:(order:any,owner:string)=>{
      // Same pinned SDK as BUY. No keypair or signer is created.
      const bytes=Uint8Array.from(atob(order.transaction),(c:string)=>c.charCodeAt(0));
      if(bytes.length<80||bytes.length>1232)throw Error("transaction bounds");
      const tx=VersionedTransaction.deserialize(bytes),message=tx.message;
      if(tx.version!==0)throw Error("unsupported transaction version");
      const required=message.header.numRequiredSignatures;
      const serialized=message.serialize();
      return {version:0,requiredSignatures:required,messageBytes:serialized.length,
       serializedMessage:btoa(String.fromCharCode(...serialized)),
       allSignaturesZero:tx.signatures.length===required&&
        tx.signatures.every((sig:Uint8Array)=>sig.every((b:number)=>b===0)),
       researchOwnerIsSigner:message.staticAccountKeys.slice(0,required)
        .some((pk:PublicKey)=>pk.toBase58()===owner),
       feePayerIsResearchOwner:message.staticAccountKeys[0]?.toBase58()===owner,
       instructions:message.compiledInstructions.map((ix:any)=>({
        programId:ix.programIdIndex<message.staticAccountKeys.length?
         message.staticAccountKeys[ix.programIdIndex].toBase58():null,data:ix.data}))};
     }}):await researchSellReadiness(params);
    result.inventory_discovery=discovered.report;
   }
   console.info("PULSE_V2_SELL_READINESS",JSON.stringify({
    status:result.status,inventory_version:discovered.report.version,
    inventory_status:discovered.report.status,
    program_reads_complete:discovered.report.program_reads_complete,
    accounts_observed:discovered.report.accounts_observed,
    positive_token_accounts:discovered.report.positive_token_accounts,
    native_sol_status:discovered.report.native_sol.status,
    native_sol_balance_proven:discovered.report.native_sol.balance_proven,
    observed_mints_checked:discovered.report.observed_mints_checked,
    eligible_mints:discovered.report.eligible_mints,
    quote_status:result.quote_status,router:result.router??null,
    message_built:result.message_built===true,
    fee_lamports:result.rpc_fee_lamports??null,simulation:result.simulation??null,
    cost_coverage:result.cost_coverage,broadcast:false}));
   return reply({ok:true,...result,mode:"SHADOW_READ_ONLY",research_only:true});
  }
  // fetchHistoricalSellReceipt invokes method:"getTransaction" only,
  // maxSupportedTransactionVersion:0; auditHistoricalSellReceipt fails closed.
  const examined=await Promise.all(chosen.map((event:any)=>
   fetchHistoricalSellReceipt(event,{endpoint})));
  const summary=summarizeHistoricalSellSamples(examined);
  console.info("PULSE_HISTORICAL_SELL_READ_ONLY",JSON.stringify({
   status:summary.status,samples:summary.historical_sell_candidates_checked,
   verified_token_decreases:summary.historical_successful_token_decreases,
   evidence_version:summary.evidence_version,
   fee_min_lamports:summary.measured_network_fee_min_lamports,
   fee_max_lamports:summary.measured_network_fee_max_lamports,
   classifications:summary.sample_classifications,
   broadcast:false,read_only:true}));
  return reply({ok:true,...summary,mode:"SHADOW_READ_ONLY",
   research_only:true,approvedForTrading:false,actionable_signal:false,
   trade_executed:false});
 }

 // User-scoped PostgREST (RLS) is required even for status. A globally fresh
 // token cannot make a different, stale mint eligible for a trade quote.
 const query=new URLSearchParams({select:atomicV2Research?"mint,received_ts,signature":"mint,received_ts",user_id:"eq."+user.id,
  provider:"eq.pumpdev",order:"received_ts.desc",limit:"1"});
 if(!statusOnly&&!providerProbe)query.set("mint","eq."+mint);
 if(needsWalletProof){query.set("wallet","eq."+wallet);query.set("side","eq.BUY");}
 const source=await fetch(root+"/rest/v1/pulse_events?"+query,{headers}).catch(()=>null);
 if(!source?.ok)return reply({ok:true,status:"EVENT_SOURCE_UNAVAILABLE",approvedForTrading:false});
 const observed=await source.json().catch(()=>null);
 if(!Array.isArray(observed))return reply({ok:true,status:"INVALID_EVENT_SOURCE",approvedForTrading:false});
 const key=Deno.env.get("JUPITER_API_KEY")?.trim();
 const readiness=assessQuoteReadiness({lastReceivedAt:observed[0]?.received_ts,
  nowMs:Date.now(),providerKeyConfigured:Boolean(key)});
 if(statusOnly)return reply({ok:true,action:"status",...readiness,
  mode:"SHADOW_READ_ONLY",provider:"JUPITER_METIS_V1_LEGACY",
  provider_probe_status:key?"NOT_TESTED":"KEY_NOT_CONFIGURED",
  note:"Secret presence only; provider authentication was NOT tested. Stale feed cannot become a fresh trade signal."});
 if(providerProbe){
  if(!key){
   logControlProbe("KEY_NOT_CONFIGURED");
   return reply({ok:true,action:"probe_provider",
    ...readiness,provider_probe_status:"KEY_NOT_CONFIGURED",
    provider_api:"JUPITER_METIS_V1_LEGACY",approvedForTrading:false});
  }
  // A single harmless read-only SOL/USDC control quote confirms whether
  // the key and legacy route API work, independent of old Pulse tokens.
  const probe=await quote(key,WSOL,USDC,"10000000");
  const route=probe.ok?verifyRoute(probe.value,WSOL,USDC,"10000000"):null;
  const probeStatus=probe.ok?
    (route?"CONTROL_ROUTE_VERIFIED":"CONTROL_ROUTE_INVALID"):probe.status;
  logControlProbe(probeStatus,probe.http_status??null);
  return reply({ok:true,action:"probe_provider",...readiness,
   provider_probe_status:probeStatus,provider_http_status:probe.http_status??null,
   provider_api:"JUPITER_METIS_V1_LEGACY",
   provider_quote_received_at:route?probe.at:null,
   provider_quote_context_slot:route?route.slot:null,
   provider_control_pair:"WSOL_USDC",approvedForTrading:false,
   note:"Read-only control quote: does not validate memecoin liquidity, fees, fills or buy/sell capability."});
 }
 if(observed.length===0)return reply({ok:true,status:needsWalletProof?
   "NO_OBSERVED_WALLET_BUY":"TOKEN_NOT_IN_AUTHENTICATED_EVENTS",
  ...readiness,approvedForTrading:false});
 let verifiedRegistryCategory:string|null=null;
 if(needsWalletProof){
  // Never accept arbitrary browser wallet + token as big-player provenance.
  // The monitored wallet must exist and be enabled for THIS authenticated user.
  const walletQ=new URLSearchParams({select:"address,category,enabled",
   user_id:"eq."+user.id,address:"eq."+wallet,limit:"1"});
  const walletRes=await fetch(root+"/rest/v1/pulse_wallets?"+walletQ,{headers}).catch(()=>null);
  if(!walletRes?.ok)return reply({ok:true,status:"WALLET_REGISTRY_UNAVAILABLE",
   approvedForTrading:false});
  const registry=await walletRes.json().catch(()=>null);
  if(!Array.isArray(registry)||registry.length!==1||
     registry[0]?.enabled!==true||!["A","B","C"].includes(registry[0]?.category))
   return reply({ok:true,status:"WALLET_NOT_ELIGIBLE_FOR_OBSERVED_RESEARCH",
    approvedForTrading:false});
  verifiedRegistryCategory=registry[0].category;
 }
 if(atomicV2Research){
  if(body?.research_only!==true||stakeSol!==0.01)return reply({ok:false,
   status:"ATOMIC_RESEARCH_ONLY_001_SOL_REQUIRED",approvedForTrading:false},400);
  if(!["A","B"].includes(verifiedRegistryCategory||""))return reply({ok:true,
   status:"ATOMIC_OBSERVE_ONLY_WALLET_BLOCKED",approvedForTrading:false});
  const event=observed[0],received=Date.parse(event?.received_ts||"");
  if(event?.mint!==mint||!Number.isFinite(received)||received>Date.now()+2000||
     typeof event?.signature!=="string"||!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(event.signature))
   return reply({ok:true,status:"ATOMIC_OBSERVED_BUY_UNVERIFIED",approvedForTrading:false});
  // The lab wallet is saved under the authenticated user; client balances,
  // takers, instructions and provider URLs are never accepted as provenance.
  const q=new URLSearchParams({select:"address",user_id:"eq."+user.id,
   network:"eq.solana",is_default:"eq.true",limit:"2"});
  const r=await fetch(root+"/rest/v1/pulse_research_wallets?"+q,{headers,
   signal:AbortSignal.timeout(5000)}).catch(()=>null);
  const rows=r?.ok?await r.json().catch(()=>null):null;
  if(!Array.isArray(rows)||rows.length!==1||!validMint(rows[0]?.address)||rows[0].address===wallet)
   return reply({ok:true,status:"SAVED_RESEARCH_WALLET_UNVERIFIED",approvedForTrading:false});
  try{
   if(!PublicKey.isOnCurve(new PublicKey(rows[0].address).toBytes()))throw Error("off curve");
  }catch{return reply({ok:true,status:"SAVED_RESEARCH_WALLET_UNVERIFIED",approvedForTrading:false});}
  const endpoint=Deno.env.get("SOLANA_RPC_URL")?.trim()||"https://api.mainnet-beta.solana.com";
  const compile=createAtomicCompiler({PublicKey,VersionedTransaction,AddressLookupTableAccount,
   TransactionMessage,TransactionInstruction,ComputeBudgetProgram});
  const result=await researchAtomicRoundtrip({owner:rows[0].address,mint,stakeSol,endpoint,key,compile});
  const evidence={
   status:result.status,version:result.version,builds_verified:result.builds_verified,
   failed_stage:result.failed_stage,provider_http_status:result.provider_http_status,
   provider_reason:result.provider_reason,build_attempts:result.build_attempts,
   compiler_status:result.compiler_status,composition:result.composition,
   route_search_attempts:result.route_search_attempts,selected_route_profile:result.selected_route_profile,
   route_search_exhausted:result.route_search_exhausted,
   message_built:result.message_built,simulation:result.simulation,
   failed_instruction:result.failed_instruction??null,simulation_error:result.simulation_error,
   cost_audit_status:result.cost_audit?.status??null,
   conditional_ata_reserve_lamports:result.cost_audit?.ata_accounts?.total_conditional_ata_reserve_lamports??null,
   conditional_rent_peak_lamports:result.cost_audit?.lifecycle?.peak_rent_only_lamports??null,
   conditional_rent_retained_lamports:result.cost_audit?.lifecycle?.rent_not_returned_to_owner_in_message_lamports??null,
   transfer_fee_status:result.cost_audit?.transfer_fees?.status??null,
   route_mints_inspected:result.cost_audit?.transfer_fees?.route_mints??null,
   route_mint_fees_verified:result.cost_audit?.transfer_fees?.fee_configs_verified??null,
   simulation_accounts_status:result.cost_audit?.post_simulation?.status??null,
   cost_diagnostics:result.cost_audit?.diagnostics??null,
   vm_cash_status:result.cash_audit?.status??null,
   vm_cash_trace_status:result.cash_audit?.trace_status??null,
   vm_owner_cash_debit_lamports:result.cash_audit?.owner_native_cash_debit_lamports??null,
   vm_owned_ata_delta_lamports:result.cash_audit?.owned_ata_address_lamports_delta??null,
   vm_cash_remainder_lamports:result.cash_audit?.owner_cash_debit_less_fee_and_ata_delta??null,
   vm_native_movements:result.cash_audit?.known_movements??null,
   vm_trace_diagnostics:result.cash_audit?.trace_diagnostics??null,
   vm_other_funded_address_delta_lamports:result.cash_audit?.owner_funded_other_account_address_lamports_delta??null,
   vm_remainder_after_funded_address_deltas_lamports:result.cash_audit?.owner_cash_debit_less_fee_and_funded_address_deltas??null,
   message_cost_summary:result.cost_summary??null,
   component_rpc_requests:result.cost_research_rpc_requests??null,
   isolated_sell_status:result.isolated_sell?.status??null,
   isolated_sell_fee_lamports:result.isolated_sell?.rpc_fee_lamports??null,
   isolated_sell_simulation:result.isolated_sell?.simulation??null,
   isolated_sell_simulation_error:result.isolated_sell?.simulation_error??null,
   isolated_sell_cost_status:result.isolated_sell?.cost_audit?.status??null,
   isolated_sell_conditional_reserve_lamports:result.isolated_sell?.cost_audit?.ata_accounts?.total_conditional_ata_reserve_lamports??null,
   isolated_sell_cash_status:result.isolated_sell?.cash_audit?.status??null,
   fee_lamports:result.rpc_fee_lamports,standalone_sell_verified:result.standalone_sell_verified,
   costsComplete:result.costsComplete,fillVerified:result.fillVerified,
   approvedForTrading:result.approvedForTrading,signed:result.signed,broadcast:result.broadcast};
  // Only this authenticated, observed-BUY/RLS/saved-wallet branch can attest
  // provenance. Client claims of inventory, proof or grade are never consumed.
  const researchGate=evaluateShadowCostReadiness(evidence,{sourceVerified:true,observedAt:result.checked_at});
  console.info("PULSE_V2_ATOMIC_ROUNDTRIP",JSON.stringify({...evidence,research_gate:researchGate}));
  return reply({ok:true,...result,research_gate:researchGate,research_only:true,source:"OBSERVED_BUY_USER_RLS_ENABLED_REGISTRY",
   registry_category:verifiedRegistryCategory,source_buy_received_at:new Date(received).toISOString(),
   source_event_is_historical:Date.now()-received>120000,actionable_signal:false});
 }
 if(venueProbe){
  // A wallet BUY is RLS-scoped and registry-enabled before any account read.
  // Pool address is fetched from the historical event, not supplied by client.
  const eq=new URLSearchParams({select:"pool,signature",user_id:"eq."+user.id,
   wallet:"eq."+wallet,mint:"eq."+mint,side:"eq.BUY",provider:"eq.pumpdev",
   order:"received_ts.desc",limit:"16"});
  const er=await fetch(root+"/rest/v1/pulse_events?"+eq,{headers}).catch(()=>null);
  if(!er?.ok)return reply({ok:true,status:"OBSERVED_SOURCE_UNAVAILABLE",
   approvedForTrading:false});
  const historical=await er.json().catch(()=>null);
  if(!Array.isArray(historical))return reply({ok:true,status:"OBSERVED_SOURCE_INVALID",
   approvedForTrading:false});
  let mintPk:PublicKey;
  try{mintPk=new PublicKey(mint);}
  catch{return reply({ok:true,status:"MINT_NOT_PUBKEY",approvedForTrading:false});}
  const [curvePda]=PublicKey.findProgramAddressSync(
   [new TextEncoder().encode("bonding-curve"),mintPk.toBytes()],new PublicKey(PUMP));
  // 1. Use the authenticated event's saved pool address where present.
  // 2. Derive the mint-bound Pump.fun PDA if the event has no pool.
  // 3. Search only PumpSwap pools matching base_mint=token and quote_mint=WSOL.
  // Each candidate must pass program ownership, account layout and PDA checks.
  const saved=historical.map((r:any)=>r?.pool).filter((v:any)=>
   typeof v==="string"&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v));
  const known=[...new Set([...saved.slice(0,8),curvePda.toBase58()])];
  const tried=new Set<string>();
  let answer:any={status:"NO_VERIFIED_PUMP_VENUE",approvedForTrading:false};
  let curveComplete=false;
  const stake=BigInt(Math.round(stakeSol*1e9));
  // Use one confirmed-slot account read for each small batch of source-backed
  // addresses. Discovery candidates are bounded at eight.
  async function checkCandidates(candidates:string[],source:string){
   const toCheck=candidates.filter(a=>!tried.has(a)).slice(0,16);
   if(!toCheck.length)return null;
   toCheck.forEach(a=>tried.add(a));
   const fetched=await readAccounts(toCheck);
   if(!fetched.ok)return {status:fetched.status,
    http_status:fetched.http_status??null};
   const verified:any[]=[];
   for(let i=0;i<toCheck.length;i++){
    const raw=fetched.accounts[i];
    if(!raw)continue;
    let key:PublicKey;
    try{key=new PublicKey(toCheck[i]);}catch{continue;}
    const venue=classify(raw.owner,raw.bytes);
    if(venue==="CURVE_SOL"&&key.equals(curvePda)){
     const decoded=curve(raw.bytes);
     if(decoded.status==="CURVE_COMPLETE_NO_DIRECT_ROUTE")curveComplete=true;
     const v=gross({venue,stake,curveState:decoded});
     if(v.status==="ONCHAIN_GROSS_MODEL_ONLY")
      verified.push({...v,source_kind:source==="OBSERVED"?"OBSERVED_CURVE":"DERIVED_PUMP_CURVE"});
    }else if(venue==="PUMPSWAP_SOL"){
     const state=pool(raw.bytes);
     if(state.status!=="VALID_POOL_STATE")continue;
     const idx=new Uint8Array([state.index&255,state.index>>8]);
     const [pda]=PublicKey.findProgramAddressSync(
      [new TextEncoder().encode("pool"),idx,state.creator,state.baseMint,state.quoteMint],
      new PublicKey(SWAP));
     if(!key.equals(pda)||!(new PublicKey(state.baseMint)).equals(mintPk)||
       !(new PublicKey(state.quoteMint)).equals(new PublicKey(SOL)))continue;
     const vaults=await readAccounts([
      new PublicKey(state.baseVault).toBase58(),
      new PublicKey(state.quoteVault).toBase58()]);
     if(!vaults.ok||Math.abs(vaults.slot-fetched.slot)>20)continue;
     if(vaults.accounts.some((x:any)=>!x||!TOKEN_PROGRAMS.includes(x.owner)))continue;
     const b=vault(vaults.accounts[0].bytes,state.baseMint,key.toBytes());
     const q=vault(vaults.accounts[1].bytes,state.quoteMint,key.toBytes());
     const v=gross({venue,stake,poolState:state,baseVault:b,quoteVault:q});
     if(v.status==="ONCHAIN_GROSS_MODEL_ONLY")
      verified.push({...v,source_kind:source==="OBSERVED"?"OBSERVED_PUMPSWAP":
       source==="SOURCE_TRANSACTION"?"SOURCE_TRANSACTION_PUMPSWAP":"DISCOVERED_PUMPSWAP",
       vault_slot:vaults.slot});
    }
   }
   if(verified.length>1)return {status:"MULTIPLE_VERIFIED_POOLS_AMBIGUOUS",
    pool_slot:fetched.slot,approvedForTrading:false};
   if(verified.length===1)return {...verified[0],pool_slot:fetched.slot};
   return null;
  }
  const primary=await checkCandidates(known,"OBSERVED");
  if(primary?.status==="ONCHAIN_GROSS_MODEL_ONLY")answer=primary;
  else if(primary?.status==="MULTIPLE_VERIFIED_POOLS_AMBIGUOUS")answer=primary;
  else{
   // A historical PumpSwap BUY may contain its pool account in the signed
   // transaction even when the ingestion feed did not populate event.pool.
   const sig=historical.find((r:any)=>typeof r?.signature==="string")?.signature;
   const tx=sig?await poolsFromSourceTransaction(sig):
    {ok:false,status:"SOURCE_SIGNATURE_MISSING"};
   const fromTx=tx.ok&&tx.addresses.length?
    await checkCandidates(tx.addresses,"SOURCE_TRANSACTION"):null;
   if(fromTx?.status==="ONCHAIN_GROSS_MODEL_ONLY"||
      fromTx?.status==="MULTIPLE_VERIFIED_POOLS_AMBIGUOUS")answer=fromTx;
   else{
    const discovered=await discoverPumpSwapPools(mint);
    if(!discovered.ok)answer={status:discovered.status,
     http_status:discovered.http_status??null,
     transaction_lookup_status:tx.ok?"NO_VERIFIED_TRANSACTION_POOL":tx.status,
     approvedForTrading:false};
    else if(discovered.addresses.length){
     const secondary=await checkCandidates(discovered.addresses,"DISCOVERY");
     answer=secondary||{status:"PUMPSWAP_DISCOVERED_POOLS_FAILED_VALIDATION"};
    }else answer={status:curveComplete?
     "CURVE_COMPLETE_NO_VERIFIED_PUMPSWAP_POOL":"NO_ACTIVE_PUMP_CURVE_OR_PUMPSWAP_POOL"};
   }
  }
  // A logged historical buy can be old. Current pool state cannot promote the
  // historical signal to fresh/copyable, even if the gross model is viable.
  const success=answer.status==="ONCHAIN_GROSS_MODEL_ONLY";
  // No amounts, addresses, signatures, secret URL or quote payload in logs.
  console.info("PULSE_VENUE_READONLY_PROBE",JSON.stringify({
   result:success?"GROSS_MODEL_FROM_CHAIN":"UNVERIFIED",
   reason:success?null:String(answer.status).slice(0,65),trade_executed:false}));
  return reply({ok:true,...answer,mode:"SHADOW_READ_ONLY",
   action:"probe_venue",wallet_category:verifiedRegistryCategory,
   source_pool_missing: saved.length===0,
   source_last_observed_at:observed[0]?.received_ts||null,
   validated_executable_route:false,actionable_signal:false,
   executable:false,approvedForTrading:false,
   note:"Verified account state is not a fee-inclusive executable buy/sell quote. No swaps, signatures or transactions."});
 }
 if(txV2Research){
  // Explicit opt-in via API action only; NOT linked to a visible trade button.
  // The user supplies a RESEARCH public key, never an observed big-player key.
  // We cannot prove ownership of an address without a signature.
  const taker=body?.research_taker;
  if(body?.research_only!==true||typeof taker!=="string"||taker===wallet)
   return reply({ok:false,status:"RESEARCH_PUBLIC_TAKER_REQUIRED",approvedForTrading:false},400);
  let researchPk:PublicKey;
  try{researchPk=new PublicKey(taker);
   if(!PublicKey.isOnCurve(researchPk.toBytes()))
    return reply({ok:false,status:"RESEARCH_TAKER_NOT_ON_CURVE",approvedForTrading:false},400);
  }catch{return reply({ok:false,status:"RESEARCH_TAKER_INVALID",approvedForTrading:false},400);}
  // Both the observed wallet and mint have already passed the same
  // session, event provenance and enabled-wallet RLS checks as quote_v2.
  const txAmount=String(Math.round(stakeSol*1e9));
  const url=makeV2TxPreviewUrl({mint,amount:txAmount,
   researchTaker:researchPk.toBase58(),observedWallet:wallet});
  if(!url)return reply({ok:false,status:"RESEARCH_PREVIEW_PARAMS_INVALID",
   approvedForTrading:false},400);
  if(!key)return reply({ok:true,status:"V2_KEY_NOT_CONFIGURED",approvedForTrading:false});
  let order:any=null;
  try{
   const upstream=await fetch(url,{method:"GET",
    headers:{"x-api-key":key},signal:AbortSignal.timeout(8000)});
   if(!upstream.ok)return reply({ok:true,status:classifyV2HttpFailure(upstream.status),
    http_status:upstream.status,approvedForTrading:false});
   order=await upstream.json();
  }catch{return reply({ok:true,status:"V2_ORDER_NETWORK_FAILURE",approvedForTrading:false});}
  const classified=classifyV2PreparedOrder(order,{mint,amount:txAmount});
  if(!classified.assembled){
   // Safe diagnostics ONLY: code/router/status, no address or raw order.
   console.info("PULSE_V2_TX_PREVIEW_BUILD",JSON.stringify({
    status:classified.status,router:classified.router??null,
    upstream_error_code:classified.upstream_error_code??null,
    broadcast:false,read_only:true}));
   return reply({ok:true,...classified,
    mode:"SHADOW_READ_ONLY",request_id_disclosed:false});
  }
  let message:any,tx:any,serialized:string;
  try{
   const bytes=Uint8Array.from(atob(order.transaction),c=>c.charCodeAt(0));
   if(bytes.length>1232||bytes.length<80)throw Error("Transaction bounds");
   tx=VersionedTransaction.deserialize(bytes);
   if(tx.version!==0)throw Error("Unsupported Solana transaction version");
   message=tx.message;
   const msgBytes=message.serialize();
   serialized=btoa(String.fromCharCode(...msgBytes));
  }catch{return reply({ok:true,status:"ASSEMBLED_TRANSACTION_UNREADABLE",
   approvedForTrading:false,trade_executed:false});}
  const txInfo={version:0,requiredSignatures:message.header.numRequiredSignatures,
   compiledInstructions:message.compiledInstructions.length,
   lookupTableCount:message.addressTableLookups.length,
   messageSizeBytes:message.serialize().length};
  const rpc=Deno.env.get("SOLANA_RPC_URL")?.trim()||"https://api.mainnet-beta.solana.com";
  const rpcCall=async(method:string,params:any[])=>{
   if(!rpc.startsWith("https://"))return null;
   try{
    const res=await fetch(rpc,{method:"POST",headers:{"Content-Type":"application/json"},
     signal:AbortSignal.timeout(4500),
     body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
    return res.ok?await res.json():null;
   }catch{return null;}
  };
  // Solana simulation is read-only: no signature verification, no broadcast.
  // No execution endpoint is contacted and no transaction is broadcast.
  const [feeRpc,simulationRpc]=await Promise.all([
   rpcCall("getFeeForMessage",[serialized,{commitment:"confirmed"}]),
   rpcCall("simulateTransaction",[order.transaction,
    {encoding:"base64",sigVerify:false,replaceRecentBlockhash:true,
     commitment:"confirmed"}])
  ]);
  const preview=evaluateV2TransactionResearch({
   orderStatus:classified,txInfo,feeRpc,simulationRpc});
  // Verify ATA destinations against the official associated-token PDA.
  // Optional address lookup table reads are bounded; failure remains UNKNOWN.
  let ataAccountAudit:any={status:"ATA_ACCOUNT_STATE_UNAVAILABLE",
   reason:"RESEARCH_RPC_NOT_VERIFIED",rent_actual_paid:false,
   costsComplete:false,executable:false,approvedForTrading:false};
  try{
   const ataKey=new PublicKey(ATA_PROGRAM);
   const tables=message.addressTableLookups;
   let writable:PublicKey[]=[],readonly:PublicKey[]=[],lookupValid=tables.length<=3;
   // getAddressLookupTable is a web3.js convenience method, NOT Solana
   // JSON-RPC. Fetch raw table accounts via supported getMultipleAccounts,
   // verify program ownership, and decode with web3.js v1.
   let lookupStatus=tables.length>3?
    "LOOKUP_TABLE_COUNT_EXCEEDS_LIMIT":
    tables.length===0?"NO_LOOKUP_TABLE_REQUIRED":"LOOKUP_TABLE_RPC_UNAVAILABLE";
   if(lookupValid&&tables.length){
    const response=await rpcCall("getMultipleAccounts",[
     tables.map((tab:any)=>tab.accountKey.toBase58()),
     {encoding:"base64",commitment:"confirmed"}]);
    const rows=response?.result?.value;
    if(Array.isArray(rows)&&rows.length===tables.length){
     lookupStatus="LOOKUP_TABLE_ACCOUNT_INVALID";
     try{
      const programOwner="AddressLookupTab1e1111111111111111111111111";
      const stateArrays:PublicKey[][]=[];
      for(const account of rows){
       if(!account||account.owner!==programOwner||
          !Array.isArray(account.data)||account.data[1]!=="base64"||
          typeof account.data[0]!=="string"||
          account.data[0].length<75||account.data[0].length>12000)
        throw Error("lookup account envelope");
       const bytes=Uint8Array.from(atob(account.data[0]),
        (c:string)=>c.charCodeAt(0));
       if(bytes.length<56||bytes.length>56+256*32||
          (bytes.length-56)%32!==0)throw Error("lookup bytes length");
       const state=AddressLookupTableAccount.deserialize(bytes);
       if(!Array.isArray(state.addresses)||state.addresses.length>256)
        throw Error("lookup addresses shape");
       stateArrays.push(state.addresses);
      }
      lookupStatus="LOOKUP_TABLE_INDEX_INVALID";
      // All v0 writable lookup keys precede all readonly lookup keys
      // in the canonical expanded message address sequence.
      for(let t=0;t<tables.length;t++){
       const addresses=stateArrays[t];
       for(const idx of tables[t].writableIndexes){
        if(!Number.isInteger(idx)||idx<0||idx>=addresses.length)
         throw Error("writable lookup index");
        writable.push(addresses[idx]);
       }
      }
      for(let t=0;t<tables.length;t++){
       const addresses=stateArrays[t];
       for(const idx of tables[t].readonlyIndexes){
        if(!Number.isInteger(idx)||idx<0||idx>=addresses.length)
         throw Error("readonly lookup index");
        readonly.push(addresses[idx]);
       }
      }
      lookupStatus="LOOKUP_TABLE_RESOLVED";
     }catch{
      lookupValid=false;
      writable=[];readonly=[];
     }
    }
   }
   const allKeys=lookupValid?message.getAccountKeys({
    accountKeysFromLookups:{writable,readonly}}):null;
   let totalAtaCalls=0,unresolved=0;
   const unresolvedReasons:Record<string,number>={};
   const flagUnresolved=(reason:string)=>{
    unresolved++;
    unresolvedReasons[reason]=(unresolvedReasons[reason]||0)+1;
   };
   const verified:{address:string,tokenProgram:string,mint:string,payerRole:string}[]=[];
   for(const ix of message.compiledInstructions){
    const program=ix.programIdIndex<message.staticAccountKeys.length?
     message.staticAccountKeys[ix.programIdIndex].toBase58():null;
    if(program!==ATA_PROGRAM)continue;
    totalAtaCalls++;
    const createKind=ix.data.length===0||
     ix.data.length===1&&(ix.data[0]===0||ix.data[0]===1);
    const indexes=ix.accountKeyIndexes;
    if(!createKind){flagUnresolved("UNSUPPORTED_ATA_INSTRUCTION");continue;}
    if(!allKeys){flagUnresolved("LOOKUP_KEYS_UNAVAILABLE");continue;}
    if(indexes.length<6){flagUnresolved("ATA_ACCOUNT_LIST_TOO_SHORT");continue;}
    const dest=allKeys.get(indexes[1]),owner=allKeys.get(indexes[2]),
     mintKey=allKeys.get(indexes[3]),token=allKeys.get(indexes[5]);
    if(!dest||!owner||!mintKey||!token){
     flagUnresolved("ATA_ACCOUNT_INDEX_UNAVAILABLE");continue;
    }
    const tokenProgram=token.toBase58();
    if(tokenProgram!==LEGACY_TOKEN_PROGRAM&&tokenProgram!==TOKEN_2022_PROGRAM){
     // Safe classification only: never expose keys, instruction bytes or
     // account addresses. This identifies whether Jupiter supplied an
     // unexpected token-program account or a different ATA layout.
     const allProgramSlots=indexes.map((i:number)=>allKeys.get(i)?.toBase58());
     const knownTokenPositions=allProgramSlots.flatMap((pk:string|undefined,i:number)=>
      pk===LEGACY_TOKEN_PROGRAM||pk===TOKEN_2022_PROGRAM?[i]:[]);
     if(knownTokenPositions.length===1&&knownTokenPositions[0]!==5)
      flagUnresolved("ATA_TOKEN_PROGRAM_AT_NONSTANDARD_INDEX");
     else if(knownTokenPositions.length===0)
      flagUnresolved("ATA_TOKEN_PROGRAM_NOT_IN_INSTRUCTION");
     else flagUnresolved("ATA_TOKEN_PROGRAM_UNEXPECTED");
     continue;
    }
    const [expected]=PublicKey.findProgramAddressSync(
     [owner.toBuffer(),token.toBuffer(),mintKey.toBuffer()],ataKey);
    if(!expected.equals(dest)){
     flagUnresolved("ATA_DERIVED_ADDRESS_MISMATCH");continue;
    }
    if(verified.some(v=>v.address===dest.toBase58())){
     flagUnresolved("ATA_DUPLICATE_DESTINATION");continue;
    }
    // The ATA Create/Idempotent instruction uses account 0 as payer.
    // Attribute only to the public research taker or to a distinct signer;
    // a different unsigned account is never assumed to be authorized.
    const payerIndex=indexes[0],payer=allKeys.get(payerIndex);
    if(!payer){flagUnresolved("ATA_PAYER_KEY_UNAVAILABLE");continue;}
    const payerRole=payer.equals(researchPk)?"RESEARCH_TAKER":
     payerIndex<txInfo.requiredSignatures?"OTHER_REQUIRED_SIGNER":
     "OTHER_ACCOUNT_UNVERIFIED";
    verified.push({address:dest.toBase58(),tokenProgram,
     mint:mintKey.toBase58(),payerRole});
   }
   const accountResult=verified.length?
    await rpcCall("getMultipleAccounts",[
     verified.map(a=>a.address),{encoding:"base64",commitment:"confirmed"}]):null;
   const accounts=verified.length?
    accountResult?.result?.value:[]; 
   const needsLegacy=Array.isArray(accounts)&&accounts.some((a:any,i:number)=>
    a===null&&verified[i].tokenProgram===LEGACY_TOKEN_PROGRAM);
   const rentResponse=needsLegacy?
    await rpcCall("getMinimumBalanceForRentExemption",[165]):null;
   // Conditional Token-2022 rent, by mint, for verified and absent ATAs.
   // Never use the 165-byte SPL legacy size for a Token-2022 ATA.
   const token2022RentByIndex:(number|null)[]=Array(verified.length).fill(null);
   const token2022SizeByIndex:(number|null)[]=Array(verified.length).fill(null);
   const missing2022Indexes=Array.isArray(accounts)?verified.flatMap((v,i)=>
    v.tokenProgram===TOKEN_2022_PROGRAM&&accounts[i]===null?[i]:[]):[];
   if(missing2022Indexes.length>0&&missing2022Indexes.length<=8){
    const mints=[...new Set(missing2022Indexes.map(i=>verified[i].mint))];
    const mintResponse=await rpcCall("getMultipleAccounts",[
     mints,{encoding:"base64",commitment:"confirmed"}]);
    const mintAccounts=mintResponse?.result?.value;
    if(Array.isArray(mintAccounts)&&mintAccounts.length===mints.length){
     const sizePerMint=new Map<string,number>();
     for(let j=0;j<mints.length;j++){
      const info=mintAccounts[j];
      if(!info||info.owner!==TOKEN_2022_PROGRAM||
         !Array.isArray(info.data)||info.data[1]!=="base64"||
         typeof info.data[0]!=="string"||info.data[0].length>13500)
       continue;
      try{
       const bytes=Uint8Array.from(atob(info.data[0]),
        (c:string)=>c.charCodeAt(0));
       const inspected=deriveToken2022AtaSizeFromMintBytes(bytes);
       if(inspected.verified===true)
        sizePerMint.set(mints[j],inspected.account_size_bytes);
      }catch{/* Invalid raw mint leaves rent UNKNOWN. */}
     }
     const sizes=[...new Set(sizePerMint.values())];
     const rents=await Promise.all(sizes.map(size=>
      rpcCall("getMinimumBalanceForRentExemption",[size])));
     const rentPerSize=new Map<number,number>();
     for(let j=0;j<sizes.length;j++){
      const value=rents[j]?.result;
      if(Number.isSafeInteger(value)&&value>=0&&value<=1000000000000)
       rentPerSize.set(sizes[j],value);
     }
     for(const idx of missing2022Indexes){
      const size=sizePerMint.get(verified[idx].mint);
      const rent=size===undefined?undefined:rentPerSize.get(size);
      if(size!==undefined&&rent!==undefined){
       token2022SizeByIndex[idx]=size;
       token2022RentByIndex[idx]=rent;
      }
     }
    }
   }
   const payerAudit=auditAtaPayerResearch({
    destinations:verified.map(v=>({tokenProgram:v.tokenProgram,
     payerRole:v.payerRole})),
    accounts:Array.isArray(accounts)?accounts:null,
    legacyRentLamports:rentResponse?.result??null,
    token2022RentByIndex,unresolvedCalls:unresolved
   });
   ataAccountAudit={
    ...summarizeAtaAccountState({
     topLevelAtaCalls:totalAtaCalls,unresolvedCalls:unresolved,
     verifiedDestinations:verified.map(v=>({tokenProgram:v.tokenProgram})),
     accounts:Array.isArray(accounts)?accounts:null,
     legacyRentLamports:rentResponse?.result??null,
     token2022RentByIndex,token2022SizeByIndex
    }),
    lookup_resolution_status:lookupStatus,
    unresolved_reason_counts:unresolvedReasons,
    payer_audit:payerAudit
   };
  }catch{
   // No RPC / lookup evidence cannot be translated to zero account costs.
   ataAccountAudit={status:"ATA_ACCOUNT_STATE_UNAVAILABLE",
    reason:"RPC_OR_LOOKUP_FAILURE",rent_actual_paid:false,
    costsComplete:false,executable:false,approvedForTrading:false};
  }
  const feeBreakdown=auditUnsignedV0Message({
   instructions:message.compiledInstructions.map((ix:any)=>({
    programId:ix.programIdIndex<message.staticAccountKeys.length?
     message.staticAccountKeys[ix.programIdIndex].toBase58():null,
    data:ix.data
   })),
   requiredSignatures:txInfo.requiredSignatures,
   feeLamports:feeRpc?.result?.value??null,
   usedCu:simulationRpc?.result?.value?.unitsConsumed??null
  });
  // A taker-specific BUY simulation is complemented with independent,
  // taker-free SELL quotes for hypothetical output tokens. Do not assemble
  // a SELL for an unfunded wallet; it would not prove future executability.
  const previewAt=new Date().toISOString();
  const minBuyRaw=validateProspectiveMinimumBuyOutput(
   order.otherAmountThreshold,classified.quote_out_raw);
  const exit=await quoteV2(key,mint,WSOL,classified.quote_out_raw);
  const exitMin=exit.ok&&minBuyRaw?
   await quoteV2(key,mint,WSOL,minBuyRaw):null;
  const roundtripCostAudit=exit.ok?
   buildV2TxRoundtripAudit({
    buyPreview:preview,buyOrderAmountRaw:txAmount,
    buyExpectedTokensRaw:classified.quote_out_raw,
    buyPreviewAt:previewAt,
    sellQuote:exit.summary,sellAt:exit.at,
    buyMinTokensRaw:minBuyRaw,
    sellMinQuote:exitMin?.ok?exitMin.summary:null,
    sellMinAt:exitMin?.ok?exitMin.at:null
   }):{
    status:"BLOCKED",reason:exit.status,phase:"HYPOTHETICAL_SELL",
    costsComplete:false,executable:false,fillVerified:false,
    approvedForTrading:false,trade_executed:false
   };
  // Do not log or return taker address, assembled transaction, requestId,
  // RPC logs, raw token data, or auth credentials.
  console.info("PULSE_V2_UNSIGNED_TX_PREVIEW",JSON.stringify({
   status:preview.status,fee_checked:preview.rpc_fee_for_message?.status==="RPC_FEE_ESTIMATED_FOR_THIS_MESSAGE",
   simulated:preview.rpc_simulation?.status==="SIMULATED_WITHOUT_RPC_ERROR",
   exit_audit_status:roundtripCostAudit.status,
   broadcast:false}));
  return reply({ok:true,...preview,message_fee_breakdown:feeBreakdown,
   ata_account_audit:ataAccountAudit,
   roundtrip_cost_audit:roundtripCostAudit,
   mode:"SHADOW_READ_ONLY",
   research_only:true,source_wallet_is_historical:true,
   actionable_signal:false,approvedForTrading:false});
 }
 const admission=assessResearchQuoteAdmission(readiness);
 if(!["FRESH_SOURCE_RESEARCH_QUOTE_ALLOWED","HISTORICAL_SOURCE_RESEARCH_QUOTE_ALLOWED"].includes(admission))
  return reply({ok:true,status:admission,...readiness,
   phase:"BEFORE_UPSTREAM_QUOTE",approvedForTrading:false,
   note:"Untrusted timestamps or missing provider config block any quote request."});
 if(quoteV2Research){
  // Jupiter is the sole price/route aggregator for the MoedaVerde trial.
  // Never add a taker, sign, request transaction, execute, or broadcast.
  const amount=String(Math.round(stakeSol*1e9));
  const mintProfilePromise=readV2MintProfile(mint);
  const b=await quoteV2(key,WSOL,mint,amount);
  if(!b.ok){
   console.info("PULSE_JUPITER_V2_RESEARCH",JSON.stringify({
    status:"BUY_NOT_QUOTABLE",code:b.status,http_status:b.http_status??null,
    executed:false}));
   return reply({ok:true,status:b.status,phase:"BUY",
    http_status:b.http_status??null,approvedForTrading:false});
  }
  const s=await quoteV2(key,mint,WSOL,b.summary.out_raw);
  if(!s.ok){
   console.info("PULSE_JUPITER_V2_RESEARCH",JSON.stringify({
    status:"SELL_NOT_QUOTABLE",code:s.status,http_status:s.http_status??null,
    executed:false}));
   return reply({ok:true,status:s.status,phase:"SELL",
    http_status:s.http_status??null,approvedForTrading:false});
  }
  // A third independent quote measures SELL capability if BUY lands at
  // its indicated minimum, instead of assuming expected tokens were received.
  const minimumSame=b.summary.min_out_raw===b.summary.out_raw;
  const minSell=minimumSame?
   {ok:false,status:"V2_MINIMUM_BUY_THRESHOLD_UNINFORMATIVE"}:
   await quoteV2(key,mint,WSOL,b.summary.min_out_raw);
  const mintObs=await mintProfilePromise;
  const mintProfile=mintObs?.profile||{status:"MINT_RPC_UNAVAILABLE",decimals_verified:false};
  const roundtrip=evaluateV2Roundtrip({mint,stakeSol,
   buy:b.price,sell:s.price,
   sellAtMinBuy:minSell.ok?minSell.price:null,
   buyAt:b.at,sellAt:s.at,sellMinBuyAt:minSell.ok?minSell.at:null,
   sourceBuyReceivedAt:observed[0]?.received_ts});
  if(minimumSame&&roundtrip.status==="V2_TWO_INDICATIVE_QUOTES")
   roundtrip.min_buy_sell_status="V2_MINIMUM_BUY_THRESHOLD_UNINFORMATIVE";
  else if(!minSell.ok&&roundtrip.status==="V2_TWO_INDICATIVE_QUOTES")
   roundtrip.min_buy_sell_status=minSell.status;
  const quoteAge=Date.now()-Date.parse(s.at);
  const study=buildV2CostResearch(roundtrip,{mintProfile,
   rentLamports:mintObs?.rent_lamports??null});
  const executionReadiness=auditV2ExecutionReadiness(roundtrip,mintProfile,quoteAge);
  console.info("PULSE_JUPITER_V2_RESEARCH",JSON.stringify({
   status:roundtrip.status==="V2_TWO_INDICATIVE_QUOTES"?
    "BUY_AND_SELL_INDICATIVE":"QUOTE_PAIR_REJECTED",
   reason:roundtrip.status==="V2_TWO_INDICATIVE_QUOTES"?null:roundtrip.status,
   buy_router:b.summary.router,sell_router:s.summary.router,executed:false}));
  return reply({ok:true,...roundtrip,
   cost_study:study,
   execution_readiness:executionReadiness,
   quote_latency_ms:{buy:b.latency_ms,sell:s.latency_ms,
    sell_at_min_buy:minSell.latency_ms??null},
   mint_profile:mintProfile,
   mint_rpc_http_status:mintObs?.rpc_http_status??null,
   mint_rent_status:mintObs?.rent_status??"NOT_VERIFIED",
   hypothetical_buy_tokens:mintProfile.decimals_verified?
    displayRawToken(roundtrip.buy_tokens_raw,mintProfile.decimals):null,
   hypothetical_min_buy_tokens:mintProfile.decimals_verified?
    displayRawToken(roundtrip.buy_min_tokens_raw,mintProfile.decimals):null,
   wallet_category:verifiedRegistryCategory,mode:"SHADOW_READ_ONLY",
   source_fresh:readiness.source_fresh,approvedForTrading:false,
   actionable_signal:false,trade_executed:false,
   // This user-scoped token was bought historically by this monitored wallet,
   // but no historical purchase gets converted into a current trade signal.
   research_admission:admission});
 }
 // A *live* Jupiter quote of an *old observed mint* is RESEARCH ONLY.
 // No historical market signal is treated as actionable after this point.
 const input=String(Math.round(stakeSol*1e9));
 const buy=await quote(key,WSOL,mint,input);
 if(!buy.ok){
  if(sellResearch)console.info("PULSE_OBSERVED_EXIT_QUOTE",JSON.stringify({
   result:"BUY_ROUTE_UNAVAILABLE",provider_status:buy.status,
   http_status:buy.http_status??null,read_only:true,trade_executed:false}));
  if(buyOnly)console.info("PULSE_OBSERVED_BUY_QUOTE",JSON.stringify({
   result:"PROVIDER_BUY_QUOTE_FAILED",phase:"BUY",
   http_status:buy.http_status??null,read_only:true}));
  return reply({ok:true,status:buy.status,phase:"BUY",
   http_status:buy.http_status||null,approvedForTrading:false});
 }
 if(buyOnly){
  const analysis=evaluateBuyOnly({mint,stakeSol,route:buy.value,quotedAt:buy.at,
   receivedEventAt:observed[0]?.received_ts,nowMs:Date.now()});
  console.info("PULSE_OBSERVED_BUY_QUOTE",JSON.stringify({
   result:analysis.status==="LIVE_INDICATIVE_BUY_ROUTE_ONLY"?
    "VALID_INDICATIVE_BUY_QUOTE":"BUY_QUOTE_REJECTED",
   read_only:true,trade_executed:false}));
  return reply({ok:true,...analysis,mode:"SHADOW_READ_ONLY",
   provider:"JUPITER_METIS_V1_LEGACY",wallet_category:verifiedRegistryCategory,
   source_wallet:wallet,historical_source_only:readiness.source_fresh!==true,
   actionable_signal:false,approvedForTrading:false});
 }
 const validatedBuy=verifyRoute(buy.value,WSOL,mint,input);
 if(!validatedBuy){
  if(sellResearch)console.info("PULSE_OBSERVED_EXIT_QUOTE",JSON.stringify({
   result:"BUY_QUOTE_INVALID",read_only:true,trade_executed:false}));
  return reply({ok:true,status:"BUY_QUOTE_INVALID",approvedForTrading:false});
 }
 const sell=await quote(key,mint,WSOL,validatedBuy.out);
 if(!sell.ok){
  if(sellResearch)console.info("PULSE_OBSERVED_EXIT_QUOTE",JSON.stringify({
   result:"SELL_ROUTE_UNAVAILABLE",provider_status:sell.status,
   http_status:sell.http_status??null,read_only:true,trade_executed:false}));
  return reply({ok:true,status:sell.status,phase:"SELL",
   http_status:sell.http_status||null,approvedForTrading:false});
 }
 const sellMinBuy=await quote(key,mint,WSOL,validatedBuy.min);
 if(!sellMinBuy.ok){
  if(sellResearch)console.info("PULSE_OBSERVED_EXIT_QUOTE",JSON.stringify({
   result:"MINIMUM_BUY_SELL_ROUTE_UNAVAILABLE",provider_status:sellMinBuy.status,
   http_status:sellMinBuy.http_status??null,read_only:true,trade_executed:false}));
  return reply({ok:true,status:sellMinBuy.status,phase:"SELL_MINIMUM_BUY",
   http_status:sellMinBuy.http_status||null,approvedForTrading:false});
 }
 const pair=evaluatePair({mint,stakeSol,buy:buy.value,sell:sell.value,
  sellMinBuy:sellMinBuy.value,buyAt:buy.at,sellAt:sell.at,
  sellMinBuyAt:sellMinBuy.at});
 if(sellResearch){
  const verified=pair.status==="THREE_SEQUENTIAL_INDICATIVE_QUOTES";
  // Logs only safe result classifications. No addresses, quote payload, JWT,
  // signatures, wallet balances, amount or API key stored.
  console.info("PULSE_OBSERVED_EXIT_QUOTE",JSON.stringify({
   result:verified?"VALID_INDICATIVE_EXIT_QUOTES":"EXIT_QUOTES_NOT_COMPARABLE",
   reason:verified?null:pair.status,read_only:true,trade_executed:false
  }));
  return reply({ok:true,...pair,
   status:verified?"VALID_INDICATIVE_EXIT_QUOTES":pair.status,
   exit_quote_validated:verified,source_wallet:wallet,
   wallet_category:verifiedRegistryCategory,mode:"SHADOW_READ_ONLY",
   provider:"JUPITER_METIS_V1_LEGACY",historical_source_only:!readiness.source_fresh,
   buy_observation_at:observed[0]?.received_ts||null,
   research_admission:admission,actionable_signal:false,
   executable:false,approvedForTrading:false,fillVerified:false,
   warning:"Buy and both sell routes quoted sequentially against CURRENT liquidity. Only hypothetical token holdings. Both slippage thresholds and fees are NOT guaranteed execution. No tokens owned or sold."});
 }
 return reply({ok:true,...pair,mode:"SHADOW_READ_ONLY",provider:"JUPITER_METIS_V1_LEGACY",
  research_admission:admission,actionable_signal:false,
  historical_source_only:admission==="HISTORICAL_SOURCE_RESEARCH_QUOTE_ALLOWED",
  ...{source_last_received_at:readiness.source_last_received_at,
     source_age_at_request_ms:readiness.source_age_ms,source_fresh_at_request:readiness.source_fresh},
  source_event_at:observed[0]?.received_ts||null,
  warning:"THREE sequential quotes, not simultaneous. The minimum-buy re-quote is a stress scenario, NOT a fill, guaranteed min sell, executable PnL, or trading permission. Network fees and priority are hypothetical."});
});

