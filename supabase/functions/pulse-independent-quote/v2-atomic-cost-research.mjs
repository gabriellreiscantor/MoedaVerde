// Conditional account reserves + mint fee configuration for the SAME simulated
// message. Never reports an actual debit, complete P&L or standalone SELL fee.
import {validMint} from './quote-guard.mjs';
import {SPL_TOKEN_PROGRAM,TOKEN_2022_PROGRAM} from './v2-mint-research.mjs';
import {ATA_PROGRAM,summarizeAtaAccountState} from './v2-ata-rent-research.mjs';
import {auditAtaPayerResearch} from './v2-ata-payer-research.mjs';
import {deriveToken2022AtaSizeFromMintBytes} from './v2-token2022-rent.mjs';
export const ATOMIC_COST_VERSION='ATOMIC_COST_RESEARCH_V3';
const money=x=>Number.isSafeInteger(x)&&x>=0&&x<=1000000000000;
const httpStatus=x=>Number.isSafeInteger(x)&&x>=100&&x<=599?x:null;
const tokenProgram=x=>[SPL_TOKEN_PROGRAM,TOKEN_2022_PROGRAM].includes(x);
const publicKey=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const emptySystemAccount=a=>a?.owner==='11111111111111111111111111111111'&&
 a.executable===false&&a.lamports===0&&Array.isArray(a.data)&&a.data[1]==='base64'&&a.data[0]==='';
const bytesOf=account=>{
 if(account?.executable!==false||!Array.isArray(account.data)||account.data[1]!=='base64'||
    typeof account.data[0]!=='string'||account.data[0].length>13500)return null;
 try{return Uint8Array.from(atob(account.data[0]),x=>x.charCodeAt(0));}catch{return null;}
};
const u16=(b,i)=>b[i]+256*b[i+1];
const u64=(b,i)=>new DataView(b.buffer,b.byteOffset,b.byteLength).getBigUint64(i,true);
export function inspectAtomicCostMint(account,{epoch=null}={}){
 const unknown={status:'COST_MINT_UNVERIFIED',verified:false,ata_size_bytes:null,
  transfer_fee_status:'UNKNOWN',transfer_fee_verified:false,active_transfer_fee:null,
  ata_size_status:'MINT_LAYOUT_UNVERIFIED'};
 const b=bytesOf(account);
 if(!tokenProgram(account?.owner)||!b||b.length<82||b.length>10000||b[45]!==1||b[44]>18||
    ![0,1].includes(new DataView(b.buffer,b.byteOffset,b.byteLength).getUint32(0,true))||
    ![0,1].includes(new DataView(b.buffer,b.byteOffset,b.byteLength).getUint32(46,true)))return unknown;
 if(account.owner===SPL_TOKEN_PROGRAM)return b.length!==82?unknown:{...unknown,
  status:'LEGACY_MINT_COST_CONFIG_VERIFIED',verified:true,token_program:'SPL_TOKEN',
  ata_size_bytes:165,transfer_fee_status:'NO_TOKEN2022_TRANSFER_FEE_CONFIG',transfer_fee_verified:true,
  ata_size_status:'LEGACY_165_BYTES_VERIFIED',
  extension_count:0,additional_extension_restrictions_unassessed:0};
 const extensions=new Map();
 if(b.length!==82){
  if(b.length<166||b[165]!==1||b.slice(82,165).some(x=>x!==0))return unknown;
  for(let i=166;i<b.length;){
   if(b.slice(i).every(x=>x===0))break;
   if(i+4>b.length)return unknown;
   const type=u16(b,i),len=u16(b,i+2);i+=4;
   if(!type||extensions.has(type)||i+len>b.length||extensions.size>=30)return unknown;
   extensions.set(type,b.slice(i,i+len));i+=len;
  }
 }
 const sized=deriveToken2022AtaSizeFromMintBytes(b),fee=extensions.get(1);
 const result={...unknown,status:'TOKEN2022_MINT_COST_CONFIG_INSPECTED',verified:true,
  token_program:'TOKEN_2022',ata_size_bytes:sized.verified?sized.account_size_bytes:null,
  ata_size_status:sized.status,
  ata_size_reason:sized.verified?null:sized.reason,
  extension_count:extensions.size,
  // Hooks/confidential/nontransferable and unknown features are NOT made safe
  // by absence of TransferFeeConfig. This is a narrow fee-config assessment.
  additional_extension_restrictions_unassessed:[...extensions.keys()].filter(x=>
   ![1,3,6,10,12,18,19,20,21,22,23,25].includes(x)).length,
  transfer_fee_status:fee?'FEE_CONFIG_PRESENT_EPOCH_UNVERIFIED':'NO_TOKEN2022_TRANSFER_FEE_CONFIG',
  transfer_fee_verified:!fee};
 if(!fee)return result;
 if(fee.length!==108)return {...result,verified:false,transfer_fee_status:'TRANSFER_FEE_LAYOUT_UNVERIFIED'};
 const older={epoch:u64(fee,72),cap:u64(fee,80),bps:u16(fee,88)},
  newer={epoch:u64(fee,90),cap:u64(fee,98),bps:u16(fee,106)};
 if(older.bps>10000||newer.bps>10000||older.epoch>newer.epoch)
  return {...result,verified:false,transfer_fee_status:'TRANSFER_FEE_SCHEDULE_UNVERIFIED'};
 if(!Number.isSafeInteger(epoch)||epoch<0)return result;
 const active=BigInt(epoch)>=newer.epoch?newer:older;
 return {...result,transfer_fee_status:'EPOCH_TRANSFER_FEE_CONFIG_VERIFIED_ROUTE_DEBITS_UNRECONCILED',
  transfer_fee_verified:true,active_transfer_fee:{observed_epoch:epoch,
   activation_epoch:String(active.epoch),basis_points:active.bps,maximum_fee_raw:String(active.cap)}};
}
export function planAtomicCosts({owner,instructions,builds,deriveAta,researchOwnerIsVerifiedSigner=false}={}){
 const plan={verified:false,owner,destinations:[],events:[],mints:[],top_level_ata_calls:0,
  unresolved_calls:0,unresolved_reason_counts:{},duplicate_idempotent_calls:0,route_mint_coverage_complete:true};
 if(!validMint(owner)||!Array.isArray(instructions)||instructions.length>64||
    !Array.isArray(builds)||![1,2].includes(builds.length)||typeof deriveAta!=='function')return plan;
 const unresolved=reason=>{plan.unresolved_calls++;
  plan.unresolved_reason_counts[reason]=(plan.unresolved_reason_counts[reason]??0)+1;};
 const mints=new Set(),destinations=new Map();
 for(const b of builds){
  for(const mint of [b?.inputMint,b?.outputMint])if(publicKey(mint))mints.add(mint);
  if(!Array.isArray(b?.routePlan)||!b.routePlan.length)plan.route_mint_coverage_complete=false;
  for(const step of b?.routePlan??[])for(const mint of [step?.swapInfo?.inputMint,step?.swapInfo?.outputMint]){
   if(publicKey(mint))mints.add(mint);else plan.route_mint_coverage_complete=false;
  }
 }
 for(const ix of instructions){
  if(ix?.programId===ATA_PROGRAM){
   plan.top_level_ata_calls++;
   const a=ix.accounts,d=ix.data;
   if(!(d instanceof Uint8Array)||!(d.length===0||d.length===1&&[0,1].includes(d[0]))||
      !Array.isArray(a)||a.length<6||!a.slice(0,6).every(x=>publicKey(x?.pubkey))||
      !tokenProgram(a[5].pubkey)||a[4].pubkey!=='11111111111111111111111111111111'){
    unresolved('ATA_INSTRUCTION_LAYOUT_UNVERIFIED');continue;
   }
   const [payer,address,holder,mint]=a.slice(0,4).map(x=>x.pubkey),program=a[5].pubkey;
   try{if(deriveAta(holder,program,mint)!==address){unresolved('ATA_PDA_MISMATCH');continue;}}
   catch{unresolved('ATA_PDA_UNVERIFIED');continue;}
   const record={address,holder,mint,tokenProgram:program,
    // Signer privileges belong to the compiled message. An instruction may
    // omit isSigner for the payer, while the message header still requires it.
    payerRole:payer===owner&&researchOwnerIsVerifiedSigner===true?'RESEARCH_TAKER':'OTHER_ACCOUNT_UNVERIFIED'};
   const prior=destinations.get(address);
   if(prior&&(prior.mint!==mint||prior.holder!==holder||prior.tokenProgram!==program||
      prior.payerRole!==record.payerRole)){unresolved('ATA_REPEATED_IDENTITY_CONFLICT');continue;}
   if(prior&&d[0]===1)plan.duplicate_idempotent_calls++;
   destinations.set(address,record);mints.add(mint);
   plan.events.push({kind:'CREATE',address,idempotent:d[0]===1});
  }else if(tokenProgram(ix?.programId)&&ix.data instanceof Uint8Array&&ix.data.length===1&&ix.data[0]===9){
   const a=ix.accounts;
   if(Array.isArray(a)&&a.length>=3)plan.events.push({kind:'CLOSE',address:a[0].pubkey,
    recipient_is_owner:a[1].pubkey===owner,tokenProgram:ix.programId});
  }
 }
 plan.destinations=[...destinations.values()];plan.mints=[...mints];
 if(plan.top_level_ata_calls>16||plan.destinations.length>16||plan.mints.length>16)return plan;
 plan.verified=true;return plan;
}
function tokenAccountVerified(account,d,keyBytes){
 if(!account||account.owner!==d.tokenProgram||!money(account.lamports))return false;
 const b=bytesOf(account);
 if(!b||b.length<165||b.length>2000||![1,2].includes(b[108]))return false;
 try{return keyBytes(d.mint).every((x,i)=>b[i]===x)&&keyBytes(d.holder).every((x,i)=>b[32+i]===x);}
 catch{return false;}
}
function conditionalLifecycle(plan,accounts,rents){
 if(plan.unresolved_calls||!Array.isArray(accounts)||accounts.length!==plan.destinations.length)return null;
 const states=new Map();
 for(let i=0;i<plan.destinations.length;i++){
  const d=plan.destinations[i],rent=rents[i];
  if(accounts[i]===undefined||!money(rent)||d.payerRole!=='RESEARCH_TAKER')return null;
  states.set(d.address,{present:accounts[i]!==null,funded:false,rent:BigInt(rent),program:d.tokenProgram});
 }
 let gross=0n,outstanding=0n,peak=0n,creations=0,refunds=0;
 for(const event of plan.events){
  const s=states.get(event.address);if(!s)continue;
  if(event.kind==='CREATE'){
   if(s.present&&!event.idempotent)return null;
   if(!s.present){
    s.present=true;s.funded=true;creations++;gross+=s.rent;outstanding+=s.rent;
    if(outstanding>peak)peak=outstanding;
   }
  }else if(event.tokenProgram===s.program){
   if(!s.present)return null;
   s.present=false;
   if(s.funded&&event.recipient_is_owner){outstanding-=s.rent;refunds++;s.funded=false;}
  }else return null;
 }
 return {source:'CONDITIONAL_RPC_PRESTATE_AND_TOP_LEVEL_INSTRUCTION_SEQUENCE',
  creation_funding_events:creations,return_to_owner_events:refunds,
  gross_rent_funding_lamports:String(gross),peak_rent_only_lamports:String(peak),
  return_events_scope:'ONLY_RENT_FUNDED_BY_THIS_MESSAGE',
  rent_not_returned_to_owner_in_message_lamports:String(outstanding),
  peak_includes_stake_or_other_debits:false,actual_paid:false,
  cpi_only_creations_and_refunds_assessed:false};
}
export async function researchAtomicCosts({plan,rpc,simulationRpc,simulationSlot,keyBytes,compileSizeProbe}={}){
 const report={version:ATOMIC_COST_VERSION,status:'ATOMIC_COST_DATA_UNVERIFIED',
  scope:'TOP_LEVEL_ATAS_AND_QUOTED_ROUTE_MINTS_ONLY',ata_accounts:null,ata_payer:null,
  lifecycle:null,post_simulation:null,transfer_fees:null,
  reserves_are_swap_loss:false,actual_paid:false,costsComplete:false,gate_5_of_5:'OPEN',
  approvedForTrading:false,standalone_sell_verified:false,
  missing:['STANDALONE_ORDER_SELL_FEE','CPI_ONLY_FUNDING_AND_REFUNDS',
   'ROUTE_TRANSFER_DEBITS_IF_FEE_CONFIG_PRESENT','REALIZED_FILL_SLIPPAGE_AND_INCLUSION']};
 if(plan?.verified!==true||!Array.isArray(plan.destinations)||plan.destinations.length>16||
    !Array.isArray(plan.mints)||plan.mints.length>16||typeof rpc!=='function'||typeof keyBytes!=='function'||
    !Number.isSafeInteger(simulationSlot)||simulationSlot<=0)return report;
 const destinations=plan.destinations;
 const [accountRpc,mintRpc,epochRpc]=await Promise.all([
  destinations.length?rpc('getMultipleAccounts',[destinations.map(x=>x.address),
   {encoding:'base64',commitment:'confirmed',minContextSlot:simulationSlot}]):null,
  plan.mints.length?rpc('getMultipleAccounts',[plan.mints,
   {encoding:'base64',commitment:'confirmed',minContextSlot:simulationSlot}]):null,
  rpc('getEpochInfo',[{commitment:'confirmed',minContextSlot:simulationSlot}])]);
 const snapshot=(r,count)=>!r?.error&&Number.isSafeInteger(r?.result?.context?.slot)&&
  r.result.context.slot>=simulationSlot&&r.result.context.slot-simulationSlot<=20&&
  Array.isArray(r.result.value)&&r.result.value.length===count?r.result.value:null;
 const accountRows=destinations.length?snapshot(accountRpc,destinations.length):[];
 const accounts=accountRows?.map((a,i)=>a===null||emptySystemAccount(a)?null:
  tokenAccountVerified(a,destinations[i],keyBytes)?a:undefined)??null;
 const mintRows=snapshot(mintRpc,plan.mints.length);
 report.simulation_slot=simulationSlot;
 report.account_snapshot_slot=destinations.length&&Number.isSafeInteger(accountRpc?.result?.context?.slot)?accountRpc.result.context.slot:null;
 report.mint_snapshot_slot=Number.isSafeInteger(mintRpc?.result?.context?.slot)?mintRpc.result.context.slot:null;
 report.diagnostics={ata_calls:plan.top_level_ata_calls,unique_atas:destinations.length,
  unresolved_calls:plan.unresolved_calls,unresolved_reason_counts:plan.unresolved_reason_counts,
  ata_rpc_status:destinations.length===0?'NO_ATAS_REQUIRED':accountRows?'SNAPSHOT_VERIFIED':
   accountRpc?.error?'RPC_ERROR':'SNAPSHOT_UNAVAILABLE_OR_INCOMPARABLE',
  ata_rpc_error_code:Number.isSafeInteger(accountRpc?.error?.code)?accountRpc.error.code:null,
  ata_rpc_http_status:httpStatus(accountRpc?.error?.http_status),
  invalid_prestate_accounts:accounts?.filter(x=>x===undefined).length??null,
  unverified_payer_accounts:destinations.filter(d=>d.payerRole!=='RESEARCH_TAKER').length,
  mint_rpc_status:mintRows?'SNAPSHOT_VERIFIED':mintRpc?.error?'RPC_ERROR':'SNAPSHOT_UNAVAILABLE_OR_INCOMPARABLE',
  mint_rpc_error_code:Number.isSafeInteger(mintRpc?.error?.code)?mintRpc.error.code:null,
  mint_rpc_http_status:httpStatus(mintRpc?.error?.http_status)};
 const e=epochRpc?.error?null:epochRpc?.result;
 const epoch=Number.isSafeInteger(e?.epoch)&&e.epoch>=0&&Number.isSafeInteger(e.absoluteSlot)&&
  e.absoluteSlot>=simulationSlot&&e.absoluteSlot-simulationSlot<=20?e.epoch:null;
 report.diagnostics.epoch_rpc_status=epoch!==null?'SNAPSHOT_VERIFIED':epochRpc?.error?
  'RPC_ERROR':'SNAPSHOT_UNAVAILABLE_OR_INCOMPARABLE';
 const mintEvidence=plan.mints.map((_,i)=>inspectAtomicCostMint(mintRows?.[i],{epoch}));
 // A local extension table may lag a mint supported by the deployed token
 // program. Ask that SAME program for the account size, including ImmutableOwner.
 // This getter does not create accounts or inject balances into the VM.
 const needsSize=plan.mints.map((mint,index)=>({mint,index,evidence:mintEvidence[index]})).filter(x=>
  x.evidence.verified&&x.evidence.token_program==='TOKEN_2022'&&x.evidence.ata_size_bytes===null&&
  destinations.some(d=>d.mint===x.mint&&d.tokenProgram===TOKEN_2022_PROGRAM));
 for(const x of needsSize)x.evidence.size_probe_status='TOKEN2022_SIZE_PROBE_LIMIT';
 await Promise.all(needsSize.slice(0,4).map(async({mint,evidence})=>{
  evidence.size_probe_status='TOKEN2022_SIZE_PROBE_UNAVAILABLE';
  if(typeof compileSizeProbe!=='function')return;
  let probe;
  try{probe=await compileSizeProbe(mint);}catch{return;}
  if(probe?.version!==0||probe.feePayer!==plan.owner||probe.requiredSignatures!==1||
     probe.allSignaturesZero!==true||probe.instructionCount!==1||
     probe.scope!=='READ_ONLY_TOKEN2022_GET_ACCOUNT_DATA_SIZE_WITH_IMMUTABLE_OWNER'||
     !Number.isInteger(probe.transactionBytes)||probe.transactionBytes<80||probe.transactionBytes>1232||
     typeof probe.transactionBase64!=='string'||probe.transactionBase64.length>1644)return;
  const result=await rpc('simulateTransaction',[probe.transactionBase64,{encoding:'base64',
   commitment:'confirmed',sigVerify:false,replaceRecentBlockhash:true,
   minContextSlot:Math.max(simulationSlot,mintRpc.result.context.slot)}]);
  evidence.size_probe_http_status=httpStatus(result?.error?.http_status);
  evidence.size_probe_status=result?.error?'TOKEN2022_SIZE_PROBE_RPC_ERROR':'TOKEN2022_SIZE_PROBE_RESULT_UNVERIFIED';
  const slot=result?.result?.context?.slot,value=result?.result?.value,ret=value?.returnData;
  if(result?.error||!Number.isSafeInteger(slot)||slot<mintRpc.result.context.slot||
     slot<simulationSlot||slot-simulationSlot>20||value?.err!==null||ret?.programId!==TOKEN_2022_PROGRAM||
     !Array.isArray(ret.data)||ret.data[1]!=='base64'||typeof ret.data[0]!=='string'||
     !/^[A-Za-z0-9+/]{11}=$/.test(ret.data[0]))return;
  let bytes;
  try{bytes=Uint8Array.from(atob(ret.data[0]),x=>x.charCodeAt(0));}catch{return;}
  if(bytes.length!==8||btoa(String.fromCharCode(...bytes))!==ret.data[0])return;
  const size=u64(bytes,0);if(size<170n||size>2000n)return;
  evidence.ata_size_bytes=Number(size);evidence.ata_size_status='TOKEN2022_ACCOUNT_SIZE_PROGRAM_VERIFIED';
  evidence.size_probe_status='TOKEN2022_SIZE_PROBE_VERIFIED';evidence.size_probe_slot=slot;
 }));
 const sizes=[...new Set(mintEvidence.map(x=>x.ata_size_bytes).filter(x=>Number.isInteger(x)&&x>=165&&x<=2000))].slice(0,8);
 const rentResults=await Promise.all(sizes.map(size=>rpc('getMinimumBalanceForRentExemption',[size,{commitment:'confirmed'}])));
 const rentBySize=new Map();
 for(let i=0;i<sizes.length;i++)if(!rentResults[i]?.error&&money(rentResults[i]?.result))rentBySize.set(sizes[i],rentResults[i].result);
 report.diagnostics.mint_sizes=mintEvidence.map((m,index)=>({index,
  status:m.ata_size_status,size_bytes:m.ata_size_bytes,local_size_reason:m.ata_size_reason??null,
  size_probe_status:m.size_probe_status??'NOT_NEEDED',size_probe_slot:m.size_probe_slot??null,
  size_probe_http_status:m.size_probe_http_status??null}));
 report.diagnostics.rent_sizes_requested=sizes;
 report.diagnostics.rent_sizes_verified=[...rentBySize.keys()];
 report.diagnostics.rent_rpc_error_codes=rentResults.map(x=>Number.isSafeInteger(x?.error?.code)?x.error.code:null);
 report.diagnostics.rent_rpc_http_statuses=rentResults.map(x=>httpStatus(x?.error?.http_status));
 const rentByDestination=destinations.map(d=>{
  const m=mintEvidence[plan.mints.indexOf(d.mint)];
  const expected=d.tokenProgram===SPL_TOKEN_PROGRAM?'SPL_TOKEN':'TOKEN_2022';
  return m?.verified&&m.token_program===expected?rentBySize.get(m.ata_size_bytes)??null:null;
 });
 const sizeByDestination=destinations.map(d=>mintEvidence[plan.mints.indexOf(d.mint)]?.ata_size_bytes??null);
 report.diagnostics.ata_sizes_verified=rentByDestination.filter(x=>x!==null).length;
 report.diagnostics.ata_sizes_unverified=destinations.length-report.diagnostics.ata_sizes_verified;
 report.ata_accounts={...summarizeAtaAccountState({topLevelAtaCalls:plan.top_level_ata_calls,
  verifiedDestinations:destinations,unresolvedCalls:plan.unresolved_calls,accounts,
  legacyRentLamports:rentBySize.get(165)??null,
  token2022RentByIndex:rentByDestination,token2022SizeByIndex:sizeByDestination}),
  duplicate_idempotent_calls:plan.duplicate_idempotent_calls,
  snapshot_scope:'CONDITIONAL_CHAIN_PRESTATE_NOT_ATOMIC_WITH_SIMULATION_BANK'};
 report.ata_payer=auditAtaPayerResearch({destinations,accounts,legacyRentLamports:rentBySize.get(165)??null,
  token2022RentByIndex:rentByDestination,unresolvedCalls:plan.unresolved_calls});
 report.lifecycle=conditionalLifecycle(plan,accounts,rentByDestination);
 const post=simulationRpc?.result?.context?.slot===simulationSlot&&simulationRpc.result.value?.err===null?
  simulationRpc.result.value.accounts:null;
 if(Array.isArray(post)&&post.length===destinations.length){
  let present=0,absent=0,invalid=0;
  for(let i=0;i<post.length;i++)if(post[i]===null||emptySystemAccount(post[i]))absent++;
  else if(tokenAccountVerified(post[i],destinations[i],keyBytes))present++;else invalid++;
  report.post_simulation={status:invalid?'SIMULATION_ACCOUNTS_PARTIAL':'SIMULATION_ACCOUNTS_OBSERVED',
   present_token_accounts:present,closed_or_absent_accounts:absent,unverified_accounts:invalid,
   state_persisted:false,rent_refund_paid:false};
 }
 const verified=mintEvidence.filter(x=>x.transfer_fee_verified).length;
 const configs=mintEvidence.filter(x=>x.active_transfer_fee!==null);
 const allVerified=plan.route_mint_coverage_complete&&verified===plan.mints.length&&plan.mints.length>0;
 report.transfer_fees={status:!allVerified?'ROUTE_MINT_FEE_COVERAGE_INCOMPLETE':configs.length?
  'EPOCH_CONFIGS_VERIFIED_ROUTE_DEBITS_UNRECONCILED':'NO_TRANSFER_FEE_CONFIG_FOR_VERIFIED_ROUTE_MINTS',
  route_mint_coverage_complete:plan.route_mint_coverage_complete,route_mints:plan.mints.length,
  fee_configs_verified:verified,epoch_verified:epoch!==null,observed_epoch:epoch,
  active_schedules:configs.map(x=>x.active_transfer_fee),
  additional_extension_restrictions_unassessed:mintEvidence.reduce((n,x)=>n+(x.additional_extension_restrictions_unassessed??0),0),
  amounts_subtracted_from_quote:false,actual_route_transfer_fee_paid:false};
 report.status=report.lifecycle&&allVerified?'ATOMIC_COST_SCOPE_ESTIMATED':'ATOMIC_COST_SCOPE_PARTIAL';
 return report;
}
