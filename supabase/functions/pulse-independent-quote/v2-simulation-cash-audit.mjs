// Native cash accounting for ONE successful VM execution. No chain snapshots,
// signing or submission. Raw keys/instructions remain internal to the audit.
import {WSOL} from './quote-guard.mjs';
import {SPL_TOKEN_PROGRAM,TOKEN_2022_PROGRAM} from './v2-mint-research.mjs';
import {ATA_PROGRAM} from './v2-ata-rent-research.mjs';
const SYSTEM='11111111111111111111111111111111';
const token=p=>p===SPL_TOKEN_PROGRAM||p===TOKEN_2022_PROGRAM;
const key=p=>typeof p==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(p);
const money=n=>Number.isSafeInteger(n)&&n>=0;
const amount=n=>typeof n==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(n)&&BigInt(n)<=18446744073709551615n?
 BigInt(n):money(n)?BigInt(n):null;
const u32=b=>new DataView(b.buffer,b.byteOffset,b.byteLength).getUint32(0,true);
const u64=(b,i)=>new DataView(b.buffer,b.byteOffset,b.byteLength).getBigUint64(i,true);
function base58(s){
 if(typeof s!=='string'||s.length>350)return null;
 const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';let n=0n;
 for(const c of s){const i=alphabet.indexOf(c);if(i<0)return null;n=n*58n+BigInt(i);}
 const out=[];while(n){out.push(Number(n&255n));n>>=8n;}out.reverse();
 for(let i=0;i<s.length&&s[i]==='1';i++)out.unshift(0);
 return out.length<=256?Uint8Array.from(out):null;
}
function normalize(ix,keys){
 const programId=ix?.programId??keys[ix?.programIdIndex];
 if(!key(programId)||!keys.includes(programId))return null;
 if(ix.parsed&&typeof ix.parsed.type==='string'&&ix.parsed.info&&typeof ix.parsed.info==='object')
  return {programId,parsed:ix.parsed,accounts:[],data:null};
 const accounts=ix.accounts;
 if(!Array.isArray(accounts)||accounts.length>256)return null;
 const resolved=accounts.map(x=>Number.isInteger(x)?keys[x]:x);
 if(resolved.some(x=>!key(x)||!keys.includes(x)))return null;
 // CPI event payloads can exceed the small System/Token instruction layouts.
 // Keep foreign instructions opaque and bounded; never decode event bytes as
 // native transfers. Any unmodeled net lamport write still fails reconciliation.
 if(programId!==SYSTEM&&!token(programId)&&programId!==ATA_PROGRAM){
  const bounded=ix.data instanceof Uint8Array?ix.data.length<=8192:
   typeof ix.data==='string'&&ix.data.length<=11200&&/^[1-9A-HJ-NP-Za-km-z]*$/.test(ix.data);
  return bounded?{programId,accounts:resolved,data:null,opaque:true}:null;
 }
 const data=ix.data instanceof Uint8Array?(ix.data.length<=256?ix.data:null):base58(ix.data);
 return data?{programId,accounts:resolved,data}:null;
}
function ata(ix,derive){
 if(ix.programId!==ATA_PROGRAM||typeof derive!=='function')return null;
 let payer,address,holder,mint,program;
 if(ix.parsed){
  if(!['create','createIdempotent'].includes(ix.parsed.type))return null;
  const i=ix.parsed.info;({source:payer,account:address,wallet:holder,mint,tokenProgram:program}=i);
  if(i.systemProgram!==SYSTEM)return null;
 }else{
  if(!(ix.data.length===0||ix.data.length===1&&[0,1].includes(ix.data[0]))||ix.accounts.length<6||ix.accounts[4]!==SYSTEM)return null;
  [payer,address,holder,mint]=ix.accounts;program=ix.accounts[5];
 }
 if(![payer,address,holder,mint].every(key)||!token(program))return null;
 try{if(derive(holder,program,mint)!==address)return null;}catch{return null;}
 return {address,holder,mint,tokenProgram:program,payer};
}
function movement(ix,native){
 const p=ix.parsed,i=p?.info,b=ix.data,a=ix.accounts;
 if(p&&ix.programId!==SYSTEM&&!token(ix.programId)&&ix.programId!==ATA_PROGRAM)return null;
 if(ix.programId===SYSTEM){
  if(p){
   if(['transfer','transferWithSeed'].includes(p.type))return {kind:'TRANSFER',from:i.source,to:i.destination,n:amount(i.lamports)};
   if(['createAccount','createAccountWithSeed'].includes(p.type))return {kind:'CREATE',from:i.source,to:i.newAccount,n:amount(i.lamports)};
   if(['allocate','allocateWithSeed','assign','assignWithSeed','advanceNonce'].includes(p.type))return {kind:'NONE'};
   return null;
  }
  if(b.length<4)return null;const op=u32(b);
  if(op===0&&b.length===52&&a.length>=2)return {kind:'CREATE',from:a[0],to:a[1],n:u64(b,4)};
  if(op===2&&b.length===12&&a.length>=2)return {kind:'TRANSFER',from:a[0],to:a[1],n:u64(b,4)};
  if(op===1&&b.length===36||op===8&&b.length===12)return {kind:'NONE'};
  return null;
 }
 if(token(ix.programId)){
  if(p?.type==='closeAccount')return {kind:'CLOSE',from:i.account,to:i.destination,n:null};
  if(!p&&b.length===1&&b[0]===9&&a.length>=2)return {kind:'CLOSE',from:a[0],to:a[1],n:null};
  let from,to,n,mint;
  if(p&&['transfer','transferChecked'].includes(p.type)){
   from=i.source;to=i.destination;n=amount(p.type==='transferChecked'?i.tokenAmount?.amount:i.amount);mint=i.mint;
  }else if(!p&&b.length===9&&b[0]===3&&a.length>=2){from=a[0];to=a[1];n=u64(b,1);}
  else if(!p&&b.length===10&&b[0]===12&&a.length>=3){from=a[0];mint=a[1];to=a[2];n=u64(b,1);}
  else return {kind:'NONE'};
  if(ix.programId===SPL_TOKEN_PROGRAM&&(mint===WSOL||native.has(from)||native.has(to))){
   if(p?.type==='transferChecked'&&i.tokenAmount?.decimals!==9||!p&&b[0]===12&&b[9]!==9)return null;
   return {kind:'NATIVE_TOKEN_TRANSFER',from,to,n};
  }
 }
 return {kind:'NONE'};
}
function auditSimulationCashUnchecked({context,simulationRpc,feeLamports}={}){
 const report={version:'SIMULATION_CASH_AUDIT_V2',status:'VM_CASH_DATA_UNVERIFIED',
  scope:'SINGLE_VM_NATIVE_LAMPORTS_NOT_REALIZED_PNL',balances_reconciled:false,trace_reconciled:false,
  network_fee_lamports:null,owner_native_cash_debit_lamports:null,
  owned_ata_address_lamports_delta:null,owner_cash_debit_less_fee_and_ata_delta:null,
  known_movements:null,actual_paid:false,fillVerified:false,costsComplete:false,
  approvedForTrading:false,signed:false,broadcast:false};
 const c=context,keys=c?.accountKeys,v=simulationRpc?.result?.value;
 if(c?.verified!==true||!Array.isArray(keys)||!keys.length||keys.length>64||
    new Set(keys).size!==keys.length||keys.some(x=>!key(x))||keys[0]!==c.owner||
    !Array.isArray(c.writable)||c.writable.length!==keys.length||c.writable.some(x=>typeof x!=='boolean')||
    !Array.isArray(c.instructions)||c.instructions.length>64||simulationRpc?.error||
    !Number.isSafeInteger(simulationRpc?.result?.context?.slot)||simulationRpc.result.context.slot<=0||!v||!Object.hasOwn(v,'err'))return report;
 if(v.err!==null)return {...report,status:'VM_CASH_FAILED_SIMULATION_NOT_A_COMPLETED_SELL'};
 const pre=v.preBalances,post=v.postBalances,fee=amount(feeLamports);
 if(!Array.isArray(pre)||!Array.isArray(post)||pre.length!==keys.length||post.length!==keys.length||
    pre.some(n=>!money(n))||post.some(n=>!money(n))||fee===null||fee>10000000n||
    !money(v.fee)||BigInt(v.fee)!==fee)return report;
 if(v.loadedAddresses&&['writable','readonly'].some(k=>!Array.isArray(v.loadedAddresses[k])||
    v.loadedAddresses[k].length!==(c.loadedAddresses?.[k]??[]).length||
    JSON.stringify(v.loadedAddresses[k])!==JSON.stringify(c.loadedAddresses?.[k]??[])))
  return {...report,status:'VM_CASH_LOOKUP_ORDER_MISMATCH'};
 if(keys.some((_,i)=>!c.writable[i]&&pre[i]!==post[i]))return {...report,status:'VM_CASH_READONLY_BALANCE_CHANGED'};
 const before=pre.map(BigInt),after=post.map(BigInt),sum=a=>a.reduce((n,x)=>n+x,0n);
 if(sum(before)-sum(after)!==fee)return {...report,status:'VM_CASH_LAMPORT_CONSERVATION_MISMATCH'};
 report.status='VM_NATIVE_BALANCES_RECONCILED';report.balances_reconciled=true;
 report.simulation_slot=simulationRpc.result.context.slot;report.network_fee_lamports=String(fee);
 const debit=before[0]-after[0];report.owner_native_cash_debit_lamports=String(debit);
 report.owner_native_cash_debit_excluding_network_lamports=String(debit-fee);
 const top=c.instructions.map(x=>normalize(x,keys));let valid=top.every(Boolean),innerCount=0;
 const diagnostics={invalid_top_instructions:top.filter(x=>!x).length,
  invalid_inner_instructions:0,invalid_inner_groups:0,invalid_stack_heights:0,
  invalid_ata_calls:0,token_identity_conflicts:0,opaque_program_instructions:0};
 const groups=new Map();
 if(!Array.isArray(v.innerInstructions)||v.innerInstructions.length>64){valid=false;diagnostics.invalid_inner_groups++;}
 else for(const group of v.innerInstructions){
  if(!Number.isInteger(group?.index)||group.index<0||group.index>=top.length||groups.has(group.index)||
     !Array.isArray(group.instructions)||innerCount+group.instructions.length>512){valid=false;diagnostics.invalid_inner_groups++;continue;}
  innerCount+=group.instructions.length;
  groups.set(group.index,group.instructions.map(x=>({...normalize(x,keys),stackHeight:x.stackHeight})));
 }
 const sequence=[],atas=new Map(),native=new Set(),postTokens=new Map(),tokenMints=new Map(),ambiguousTokens=new Set();
 for(const rows of [v.preTokenBalances,v.postTokenBalances])if(Array.isArray(rows)&&rows.length<=64)
  for(const row of rows){
   if(!Number.isInteger(row?.accountIndex)||row.accountIndex<0||row.accountIndex>=keys.length||
      !key(row.mint)||amount(row.uiTokenAmount?.amount)===null)continue;
   const address=keys[row.accountIndex],priorMint=tokenMints.get(address);
   if(priorMint&&priorMint!==row.mint){valid=false;ambiguousTokens.add(address);diagnostics.token_identity_conflicts++;}
   tokenMints.set(address,row.mint);
   if(row.mint===WSOL&&row.uiTokenAmount.decimals===9&&(!row.programId||row.programId===SPL_TOKEN_PROGRAM))native.add(address);
   if(rows===v.postTokenBalances){
    if(postTokens.has(address)){valid=false;ambiguousTokens.add(address);diagnostics.token_identity_conflicts++;}
    postTokens.set(address,row);
   }
  }
 for(const address of ambiguousTokens)native.delete(address);
 for(let j=0;j<top.length;j++){
  const ix=top[j];if(!ix){valid=false;continue;}
  sequence.push({ix,ancestors:[]});const stack=new Map([[1,ix]]);
  for(const child of groups.get(j)??[]){
   if(!child.programId){valid=false;diagnostics.invalid_inner_instructions++;continue;}
   const height=child.stackHeight;
   if(!Number.isInteger(height)||height<2||height>64){valid=false;diagnostics.invalid_stack_heights++;continue;}
   for(const h of stack.keys())if(h>=height)stack.delete(h);
   if(!stack.has(height-1)){valid=false;diagnostics.invalid_stack_heights++;continue;}
   sequence.push({ix:child,ancestors:[...stack.values()]});stack.set(height,child);
  }
 }
 for(const {ix} of sequence)if(ix.programId===ATA_PROGRAM){
  const d=ata(ix,c.deriveAta);if(d&&[d.payer,d.address,d.holder,d.mint].every(x=>keys.includes(x))){
   atas.set(d.address,d);
   if(tokenMints.has(d.address)&&tokenMints.get(d.address)!==d.mint){
    valid=false;ambiguousTokens.add(d.address);native.delete(d.address);diagnostics.token_identity_conflicts++;
   }
   // An ATA created and closed within this VM has no pre/post token row.
   // Its verified PDA and successful ATA instruction still establish the mint.
   if(d.mint===WSOL&&d.tokenProgram===SPL_TOKEN_PROGRAM&&!ambiguousTokens.has(d.address))native.add(d.address);
  }else{valid=false;diagnostics.invalid_ata_calls++;}
 }
 let capital=0n,capitalKnown=true;
 for(const d of atas.values())if(d.holder===c.owner){
  const i=keys.indexOf(d.address),identity=postTokens.get(d.address);
  if(after[i]!==0n&&(ambiguousTokens.has(d.address)||!identity||identity.mint!==d.mint||identity.owner!==d.holder||identity.programId!==d.tokenProgram))capitalKnown=false;
  else capital+=after[i]-before[i];
 }
 if(capitalKnown){report.owned_ata_address_lamports_delta=String(capital);
  report.owner_cash_debit_less_fee_and_ata_delta=String(debit-fee-capital);}
 const current=[...before];current[0]-=fee;
 const funded=new Map(),otherFunded=new Set();let outgoing=0n,incoming=0n,ataFunding=0n,otherCreate=0n,closeReturn=0n,fundedReturn=0n;
 let movements=0,closes=0,unknown=0,minimumOwner=current[0];
 for(const {ix,ancestors} of sequence){
  if(ix.opaque)diagnostics.opaque_program_instructions++;
  const m=movement(ix,native);if(!m){valid=false;unknown++;continue;}if(m.kind==='NONE')continue;
  const from=keys.indexOf(m.from),to=keys.indexOf(m.to);
  if(from<0||to<0||from===to||!c.writable[from]||!c.writable[to]){valid=false;unknown++;continue;}
  const n=m.kind==='CLOSE'?current[from]:m.n;
  if(n===null||n<0n||current[from]<n){valid=false;unknown++;continue;}
  current[from]-=n;current[to]+=n;movements++;
  if(from===0)outgoing+=n;if(to===0)incoming+=n;
  if(current[0]<minimumOwner)minimumOwner=current[0];
  const ataCall=ancestors.some(x=>x.programId===ATA_PROGRAM);
  if((m.kind==='CREATE'||m.kind==='TRANSFER'&&ataCall)&&atas.has(m.to)&&from===0){
   ataFunding+=n;funded.set(m.to,(funded.get(m.to)??0n)+n);
  }else if(m.kind==='CREATE'&&from===0){otherCreate+=n;otherFunded.add(m.to);}
  if(m.kind==='CLOSE'){
   closes++;const capitalReturn=funded.get(m.from)??0n;
   if(capitalReturn>n)valid=false;
   if(to===0){closeReturn+=n;fundedReturn+=capitalReturn>n?n:capitalReturn;}
   funded.delete(m.from);
  }
 }
 const unmatched=current.filter((n,i)=>n!==after[i]).length;
 const otherCapital=[...otherFunded].reduce((n,address)=>{
  const i=keys.indexOf(address);return n+after[i]-before[i];
 },0n);
 report.owner_funded_other_account_address_lamports_delta=String(otherCapital);
 report.owner_cash_debit_less_fee_and_funded_address_deltas=capitalKnown?String(debit-fee-capital-otherCapital):null;
 report.other_funded_address_scope='NET_LAMPORT_CHANGE_AT_OWNER_FUNDED_NON_ATA_ADDRESSES_NOT_PROOF_OF_RECOVERABILITY';
 report.trace_reconciled=valid&&unmatched===0;
 report.trace_status=report.trace_reconciled?'KNOWN_NATIVE_MOVEMENTS_RECONCILE_TO_VM':
  !Array.isArray(v.innerInstructions)?'VM_INNER_INSTRUCTIONS_UNAVAILABLE':'NATIVE_MOVEMENT_TRACE_PARTIAL';
 report.unmatched_balance_accounts=unmatched;
 // Anonymous message indexes and deltas allow diagnosis without logging keys,
 // raw instructions, token identities or the user's absolute balances.
 report.trace_diagnostics={...diagnostics,unmatched_balance_accounts:unmatched,
  unmatched_accounts:keys.flatMap((address,i)=>current[i]===after[i]?[]:[{
   account_index:i,role:i===0?'FEE_PAYER':atas.has(address)?'VERIFIED_ATA':
    otherFunded.has(address)?'OWNER_FUNDED_OTHER_ADDRESS':'OTHER_MESSAGE_ACCOUNT',
   unexplained_net_delta_lamports:String(after[i]-current[i]),
   vm_net_delta_lamports:String(after[i]-before[i])}])};
 report.known_movements={inner_instructions:innerCount,verified_atas:atas.size,movements,close_calls:closes,
  unsupported_or_invalid_movements:unknown,
  owner_ata_funding_lamports:String(ataFunding),owner_other_account_creation_lamports:String(otherCreate),
  owner_outgoing_lamports:report.trace_reconciled?String(outgoing):null,
  owner_incoming_lamports:report.trace_reconciled?String(incoming):null,
  owner_close_account_returns_lamports:report.trace_reconciled?String(closeReturn):null,
  owner_message_funded_ata_returns_lamports:report.trace_reconciled?String(fundedReturn):null,
  owner_close_return_beyond_message_ata_funding_lamports:report.trace_reconciled?String(closeReturn-fundedReturn):null,
  reconstructed_owner_peak_debit_lamports:report.trace_reconciled?String(before[0]-minimumOwner):null,
  peak_scope:'KNOWN_MOVEMENTS_ONLY_INTERMEDIATE_DIRECT_PROGRAM_WRITES_NOT_OBSERVED'};
 report.remainder_scope='NATIVE_CASH_CHANGE_NOT_A_FEE_OR_PNL; RESIDUAL_TOKEN_INVENTORY_NOT_VALUED';
 return report;
}
export function auditSimulationCash(args){
 try{return auditSimulationCashUnchecked(args);}
 catch{return {version:'SIMULATION_CASH_AUDIT_V2',status:'VM_CASH_AUDIT_UNAVAILABLE',
  balances_reconciled:false,trace_reconciled:false,costsComplete:false,fillVerified:false,
  approvedForTrading:false,actual_paid:false,signed:false,broadcast:false};}
}
export function summarizeMessageCosts({feeLamports,costAudit,cashAudit,stakeLamports=null,nativeLamports=null}={}){
 const fee=amount(feeLamports),stake=amount(stakeLamports),nativeBalance=amount(nativeLamports);
 const reserve=amount(costAudit?.ata_accounts?.total_conditional_ata_reserve_lamports),peak=amount(costAudit?.lifecycle?.peak_rent_only_lamports);
 const budget=fee!==null&&peak!==null&&stake!==null?fee+stake+peak:null;
 return {version:'MESSAGE_COST_COMPONENTS_V1',network_total_lamports:fee===null?null:String(fee),
  priority_is_part_of_network_total:true,conditional_unique_ata_reserve_lamports:reserve===null?null:String(reserve),
  conditional_rent_peak_lamports:peak===null?null:String(peak),
  stake_plus_network_and_conditional_rent_lamports:budget===null?null:String(budget),
  prior_native_snapshot_covers_known_components:budget!==null&&nativeBalance!==null?nativeBalance>=budget:null,
  budget_scope:'SUM_OF_KNOWN_COMPONENTS_NOT_COMPLETE_CAPITAL_REQUIREMENT',
  vm_cash_status:cashAudit?.status??'NOT_ASSESSED',vm_trace_status:cashAudit?.trace_status??'NOT_ASSESSED',
  vm_owner_cash_debit_lamports:cashAudit?.owner_native_cash_debit_lamports??null,
  vm_owned_ata_address_lamports_delta:cashAudit?.owned_ata_address_lamports_delta??null,
  vm_cash_debit_less_fee_and_ata_delta:cashAudit?.owner_cash_debit_less_fee_and_ata_delta??null,
  additional_venue_fees_subtracted_from_quotes:false,isolated_sell_fee_added_to_atomic_fee:false,
  costsComplete:false,fillVerified:false,approvedForTrading:false,actual_paid:false};
}
