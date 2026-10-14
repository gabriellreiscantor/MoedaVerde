// Read-only inventory preflight for the saved research wallet. Never builds,
// signs or broadcasts. A held balance is NOT proof of wallet control or fill.
import {LEGACY_TOKEN_PROGRAM,TOKEN_2022_PROGRAM} from './v2-ata-rent-research.mjs';
import {WSOL,validMint} from './quote-guard.mjs';
import {makeV2QuoteUrl,validateV2Price,classifyV2HttpFailure} from './jupiter-v2-research.mjs';
const uint=x=>typeof x==='string'&&/^(0|[1-9][0-9]*)$/.test(x)&&x.length<=20&&BigInt(x)<=18446744073709551615n?BigInt(x):null;
export function inspectSellInventory(rpc,{owner,mint}={}){
 const unknown=status=>({status,balance_proven:false,token_raw:null,slot:null});
 const r=rpc?.result;
 if(rpc?.error||!r||!Number.isSafeInteger(r.context?.slot)||r.context.slot<=0||
    !Array.isArray(r.value)||r.value.length>32)return unknown('SELL_INVENTORY_RPC_UNVERIFIED');
 let total=0n,decimals=null,token2022=false,frozen=false;
 const seen=new Set();
 for(const row of r.value){
  const a=row?.account,parsed=a?.data?.parsed,i=parsed?.info;
  const raw=uint(i?.tokenAmount?.amount),d=i?.tokenAmount?.decimals;
  if(typeof row?.pubkey!=='string'||seen.has(row.pubkey)||a?.executable!==false||
     ![LEGACY_TOKEN_PROGRAM,TOKEN_2022_PROGRAM].includes(a?.owner)||
     parsed?.type!=='account'||i?.owner!==owner||i?.mint!==mint||raw===null||
     !Number.isSafeInteger(d)||d<0||d>255||(decimals!==null&&d!==decimals)||
     !['initialized','frozen'].includes(i.state))return unknown('SELL_INVENTORY_ACCOUNT_INVALID');
  seen.add(row.pubkey);decimals=d;total+=raw;
  if(a.owner===TOKEN_2022_PROGRAM)token2022=true;
  if(i.state==='frozen'&&raw>0n)frozen=true;
 }
 if(total>18446744073709551615n)return unknown('SELL_INVENTORY_AMOUNT_OUT_OF_RANGE');
 return {status:total===0n?'SELL_BLOCKED_NO_TOKEN_INVENTORY':frozen?
  'SELL_BLOCKED_FROZEN_INVENTORY':'SELL_INVENTORY_OBSERVED',balance_proven:true,
  token_raw:String(total),slot:r.context.slot,account_count:r.value.length,
  token2022_extensions_require_review:token2022};
}
export async function researchSellReadiness({owner,mint,endpoint,key,fetcher=fetch,now=()=>Date.now()}={}){
 const report={status:'SELL_RESEARCH_INPUT_INVALID',source:'SAVED_RESEARCH_WALLET_RPC',
  inventory:null,quote_status:'NOT_REQUESTED',quote_at:null,router:null,
  out_lamports:null,min_out_lamports:null,slippage_bps:null,
  message_built:false,rpc_fee_lamports:null,simulation:'NOT_ATTEMPTED',
  cost_coverage:'MISSING',costsComplete:false,fillVerified:false,
  approvedForTrading:false,trade_executed:false,executable:false,
  gate_5_of_5:'OPEN',blockers:[],
  cost_ledger:{network_fee:'MISSING_SELL_MESSAGE',priority_fee:'MISSING_SELL_MESSAGE',
   ata_rent:'NOT_ASSESSED_FOR_SELL',token_transfer_fee:'NOT_ASSESSED',
   tips:'NOT_ASSESSED',venue_fees:'DO_NOT_SUBTRACT_TWICE_FROM_QUOTE',
   fill_slippage:'UNOBSERVABLE_WITHOUT_FILL'}};
 if(!validMint(owner)||!validMint(mint)||mint===WSOL||
    typeof endpoint!=='string'||!endpoint.startsWith('https://'))return report;
 const start=now();
 let tokens=null;
 try{
  const r=await fetcher(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
   signal:AbortSignal.timeout(7000),body:JSON.stringify({jsonrpc:'2.0',id:1,
    method:'getTokenAccountsByOwner',params:[owner,{mint},{encoding:'jsonParsed',commitment:'confirmed'}]})});
  if(r.ok)tokens=await r.json();
 }catch{/* Unavailable is unknown, never zero. */}
 report.inventory=inspectSellInventory(tokens,{owner,mint});
 report.status=report.inventory.status;
 if(report.status!=='SELL_INVENTORY_OBSERVED'){
  report.blockers=[report.status,'SELL_MESSAGE_NOT_BUILT','SELL_COSTS_UNMEASURED'];return report;
 }
 report.blockers=['SELL_ROUTE_NOT_VERIFIED','SELL_MESSAGE_NOT_BUILT','SELL_COSTS_UNMEASURED','WALLET_CONTROL_NOT_PROVEN','FILL_NOT_VERIFIED'];
 if(report.inventory.token2022_extensions_require_review)report.blockers.push('TOKEN2022_EXTENSIONS_NOT_AUDITED');
 if(!key){report.quote_status='V2_KEY_NOT_CONFIGURED';return report;}
 try{
  const amount=report.inventory.token_raw;
  const r=await fetcher(makeV2QuoteUrl(mint,WSOL,amount),{method:'GET',
   headers:{'x-api-key':key},signal:AbortSignal.timeout(7000)});
  if(!r.ok){report.quote_status=classifyV2HttpFailure(r.status);return report;}
  const q=validateV2Price(await r.json(),{inputMint:mint,outputMint:WSOL,amount});
  report.quote_status=q.status;
  if(now()-start>15000||now()<start){report.quote_status='SELL_INVENTORY_QUOTE_STALE';return report;}
  if(q.status!=='V2_QUOTE_INDICATIVE')return report;
  report.blockers=report.blockers.filter(x=>x!=='SELL_ROUTE_NOT_VERIFIED');
  report.status='SELL_HELD_INVENTORY_QUOTE_ONLY';report.quote_at=new Date(now()).toISOString();
  report.router=q.router;report.out_lamports=q.out_raw;report.min_out_lamports=q.min_out_raw;
  report.slippage_bps=q.slippage_bps;report.cost_coverage='PARTIAL';
 }catch{report.quote_status='SELL_QUOTE_RESPONSE_UNAVAILABLE';}
 return report;
}
