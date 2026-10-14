// Bounded read-only discovery across both token programs. Public output contains
// counts/statuses only. Eligible mint/amount stay internal until quote research.
import {LEGACY_TOKEN_PROGRAM,TOKEN_2022_PROGRAM} from './v2-ata-rent-research.mjs';
import {validMint,WSOL} from './quote-guard.mjs';
import {inspectSellInventory} from './v2-sell-readiness.mjs';
export const SELL_INVENTORY_VERSION='SOLANA_SELL_INVENTORY_V2';
// SOL is held on the wallet account, separately from SPL token accounts. Its
// presence cannot create a SELL candidate or prove the unmeasured SELL costs.
export function inspectNativeSolBalance(rpc){
 const report={status:'NATIVE_SOL_BALANCE_UNVERIFIED',balance_proven:false,
  lamports:null,sol:null,slot:null,source:'SOLANA_RPC_GET_BALANCE',
  commitment:'confirmed',sell_token_inventory_proven:false,
  sell_fee_affordability:'NOT_ASSESSED'};
 const r=rpc?.result;
 if(rpc?.error||!r||!Number.isSafeInteger(r.context?.slot)||r.context.slot<=0||
    !Number.isSafeInteger(r.value)||r.value<0)return report;
 const value=BigInt(r.value),unit=1000000000n;
 return {...report,status:value>0n?'NATIVE_SOL_BALANCE_OBSERVED':'NATIVE_SOL_BALANCE_ZERO',
  balance_proven:true,lamports:String(value),
  sol:String(value/unit)+'.'+String(value%unit).padStart(9,'0'),slot:r.context.slot};
}
export function selectSellInventory({owner,observedMints,snapshots,nativeSnapshot}={}){
 const report={version:SELL_INVENTORY_VERSION,status:'SELL_WALLET_INVENTORY_UNVERIFIED',
  inventory_scope:'SPL_TOKEN_AND_TOKEN_2022',native_sol:inspectNativeSolBalance(null),
  program_reads_complete:false,accounts_observed:null,positive_token_accounts:null,
  observed_mints_checked:Array.isArray(observedMints)?new Set(observedMints).size:0,
  eligible_mints:0,frozen_observed_mints:0,slots:null,
  addresses_disclosed:false,approvedForTrading:false,trade_executed:false};
 const fail=status=>({report:{...report,status},candidates:[]});
 if(!validMint(owner)||!Array.isArray(observedMints)||observedMints.length>64||
    observedMints.some(m=>!validMint(m)))return fail('SELL_DISCOVERY_SOURCE_INVALID');
 report.native_sol=inspectNativeSolBalance(nativeSnapshot);
 const groups=new Map(),seen=new Set(),slots=[];
 let positive=0,count=0;
 for(const program of [LEGACY_TOKEN_PROGRAM,TOKEN_2022_PROGRAM]){
  const rpc=snapshots?.[program],r=rpc?.result;
  if(rpc?.error||!r||!Number.isSafeInteger(r.context?.slot)||r.context.slot<=0||
     !Array.isArray(r.value))return fail('SELL_WALLET_INVENTORY_UNVERIFIED');
  if(r.value.length>64)return fail('SELL_WALLET_INVENTORY_LIMIT_EXCEEDED');
  slots.push(r.context.slot);
  for(const row of r.value){
   const mint=row?.account?.data?.parsed?.info?.mint;
   if(row?.account?.owner!==program||typeof row.pubkey!=='string'||seen.has(row.pubkey)||
      !(validMint(mint)||mint===WSOL))return fail('SELL_WALLET_INVENTORY_ACCOUNT_INVALID');
   const inventory=inspectSellInventory({result:{context:r.context,value:[row]}},{owner,mint});
   if(!inventory.balance_proven)return fail('SELL_WALLET_INVENTORY_ACCOUNT_INVALID');
   seen.add(row.pubkey);count++;
   if(BigInt(inventory.token_raw)>0n)positive++;
   const list=groups.get(mint)||[];list.push(row);groups.set(mint,list);
  }
 }
 if(Math.abs(slots[0]-slots[1])>150)return fail('SELL_WALLET_INVENTORY_SLOTS_INCOMPARABLE');
 const candidates=[];
 for(const mint of new Set(observedMints)){
  const value=groups.get(mint)||[];
  const inventory=inspectSellInventory({result:{context:{slot:Math.min(...slots)},value}},{owner,mint});
  if(!inventory.balance_proven)return fail('SELL_OBSERVED_INVENTORY_ACCOUNT_INVALID');
  if(inventory.status==='SELL_BLOCKED_FROZEN_INVENTORY')report.frozen_observed_mints++;
  if(inventory.status==='SELL_INVENTORY_OBSERVED')candidates.push({mint,inventory});
 }
 Object.assign(report,{program_reads_complete:true,accounts_observed:count,
  positive_token_accounts:positive,eligible_mints:candidates.length,slots,
  status:candidates.length?'SELL_ELIGIBLE_INVENTORY_FOUND':positive===0?
   'SELL_BLOCKED_NO_POSITIVE_TOKEN_INVENTORY':'SELL_BLOCKED_NO_ELIGIBLE_OBSERVED_INVENTORY'});
 return {report,candidates};
}
export async function discoverSellInventory({owner,observedMints,endpoint,fetcher=fetch,now=()=>Date.now()}={}){
 const start=now();
 const snapshots={};
 let nativeSnapshot=null;
 const inputs=selectSellInventory({owner,observedMints});
 if(inputs.report.status==='SELL_DISCOVERY_SOURCE_INVALID')return inputs;
 if(typeof endpoint==='string'&&endpoint.startsWith('https://')){
  const requests=[LEGACY_TOKEN_PROGRAM,TOKEN_2022_PROGRAM].map(program=>({
   program,method:'getTokenAccountsByOwner',params:[owner,{programId:program},
    {encoding:'jsonParsed',commitment:'confirmed'}]}));
  requests.push({program:null,method:'getBalance',params:[owner,{commitment:'confirmed'}]});
  await Promise.all(requests.map(async({program,method,params})=>{
   try{
    const r=await fetcher(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
     signal:AbortSignal.timeout(7000),body:JSON.stringify({jsonrpc:'2.0',id:1,
      method,params})});
    if(r.ok){
     const data=await r.json();
     if(program)snapshots[program]=data;else nativeSnapshot=data;
    }
   }catch{/* Missing/failed program reads cannot prove an empty portfolio. */}
  }));
 }
 const result=selectSellInventory({owner,observedMints,snapshots,nativeSnapshot});
 const end=now();
 if(end<start||end-start>15000)return {report:{...result.report,
  status:'SELL_WALLET_INVENTORY_STALE',program_reads_complete:false,
  native_sol:{...inspectNativeSolBalance(null),status:'NATIVE_SOL_BALANCE_STALE'}},candidates:[]};
 if(result.report.native_sol.balance_proven)
  result.report.native_sol.observed_at=new Date(end).toISOString();
 return result;
}
