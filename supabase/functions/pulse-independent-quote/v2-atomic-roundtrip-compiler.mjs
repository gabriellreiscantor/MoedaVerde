// Injects the project's pinned Solana SDK. No Keypair, signing or submission.
import {JUPITER_SWAP_PROGRAM,atomicCompileError} from './v2-atomic-roundtrip-research.mjs';
import {planAtomicCosts} from './v2-atomic-cost-research.mjs';
import {TOKEN_2022_PROGRAM} from './v2-mint-research.mjs';
export function createSimulationCashContext(sdk,{owner,transaction,lookupTables=[]}={}){
 const message=transaction.message,keys=message.getAccountKeys({addressLookupTableAccounts:lookupTables});
 const decoded=sdk.TransactionMessage.decompile(message,{addressLookupTableAccounts:lookupTables});
 const accountKeys=Array.from({length:keys.length},(_,i)=>keys.get(i).toBase58());
 const loaded=keys.accountKeysFromLookups??{writable:[],readonly:[]};
 return {verified:transaction.version===0&&message.header.numRequiredSignatures===1&&
   accountKeys[0]===owner&&transaction.signatures.every(s=>s.every(n=>n===0)),owner,accountKeys,
  writable:accountKeys.map((_,i)=>message.isAccountWritable(i)),
  loadedAddresses:{writable:loaded.writable.map(x=>x.toBase58()),readonly:loaded.readonly.map(x=>x.toBase58())},
  instructions:decoded.instructions.map(ix=>({programId:ix.programId.toBase58(),
   accounts:ix.keys.map(x=>x.pubkey.toBase58()),data:new Uint8Array(ix.data)})),
  deriveAta:(holder,program,mint)=>sdk.PublicKey.findProgramAddressSync(
   [holder,program,mint].map(x=>new sdk.PublicKey(x).toBytes()),
   new sdk.PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'))[0].toBase58()};
}
// Fixed read-only Token-2022 getter. No ATA creation, transfer or swap.
// Opcode 21 + ImmutableOwner extension tag 7, matching the ATA program.
export function createToken2022SizeProbe(sdk,{owner,mint,blockhash='11111111111111111111111111111111'}={}){
 const {PublicKey,TransactionInstruction,TransactionMessage,VersionedTransaction}=sdk;
 const payer=new PublicKey(owner),mintKey=new PublicKey(mint);
 if(payer.equals(mintKey))throw Error('Invalid size probe authority');
 const instruction=new TransactionInstruction({programId:new PublicKey(TOKEN_2022_PROGRAM),
  keys:[{pubkey:mintKey,isSigner:false,isWritable:false}],data:Uint8Array.of(21,7,0)});
 const message=new TransactionMessage({payerKey:payer,recentBlockhash:blockhash,
  instructions:[instruction]}).compileToV0Message();
 const transaction=new VersionedTransaction(message),wire=transaction.serialize();
 return {version:transaction.version,feePayer:payer.toBase58(),
  requiredSignatures:message.header.numRequiredSignatures,
  allSignaturesZero:transaction.signatures.every(s=>s.every(n=>n===0)),
  instructionCount:1,transactionBytes:wire.length,
  scope:'READ_ONLY_TOKEN2022_GET_ACCOUNT_DATA_SIZE_WITH_IMMUTABLE_OWNER',
  transactionBase64:btoa(String.fromCharCode(...wire))};
}
const shortvecLength=n=>{let bytes=1;while(n>=128){n=Math.floor(n/128);bytes++;}return bytes;};
function measureMessage(message){
 const messageBytes=1+3+shortvecLength(message.staticAccountKeys.length)+32*message.staticAccountKeys.length+32+
  shortvecLength(message.compiledInstructions.length)+message.compiledInstructions.reduce((n,x)=>n+1+
   shortvecLength(x.accountKeyIndexes.length)+x.accountKeyIndexes.length+shortvecLength(x.data.length)+x.data.length,0)+
  shortvecLength(message.addressTableLookups.length)+message.addressTableLookups.reduce((n,x)=>n+32+
   shortvecLength(x.writableIndexes.length)+x.writableIndexes.length+
   shortvecLength(x.readonlyIndexes.length)+x.readonlyIndexes.length,0);
 return {messageBytes,wireBytes:messageBytes+shortvecLength(message.header.numRequiredSignatures)+
  64*message.header.numRequiredSignatures};
}
export function createAtomicCompiler(sdk){
 const {PublicKey,TransactionInstruction,TransactionMessage,VersionedTransaction,
  ComputeBudgetProgram,AddressLookupTableAccount}=sdk;
 const cache=new Map();
 async function compileMessage({owner,buy,sell,computeUnitLimit,computeUnitPrice,rpc,singleSell=false}){
  const legs=singleSell?[sell]:[buy,sell],expectedSwaps=singleSell?1:2;
  const composition={transaction_byte_limit:1232,account_limit:64,lookup_tables_verified:0};
  const fail=code=>{throw atomicCompileError(code,composition);};
  let key;
  try{key=new PublicKey(owner);}catch{fail('ATOMIC_INSTRUCTION_DECODE_UNVERIFIED');}
  const mapping=new Map();
  for(const b of legs)for(const [address,list] of Object.entries(b.addressesByLookupTableAddress??{})){
   const previous=mapping.get(address);
   // Preserve index order if a table grew between builds. Never union address sets.
   if(previous&&previous.slice(0,Math.min(previous.length,list.length)).some((x,j)=>x!==list[j]))
    fail('ATOMIC_LOOKUP_SNAPSHOTS_CONFLICT');
   if(!previous||list.length>previous.length)mapping.set(address,list);
  }
  composition.lookup_tables_requested=mapping.size;
  if(mapping.size>8)fail('ATOMIC_LOOKUP_TABLE_LIMIT');
  const missing=[...mapping.keys()].filter(x=>!cache.has(x));
  if(missing.length){
   let result;
   try{result=await rpc('getMultipleAccounts',[missing,{encoding:'base64',commitment:'confirmed'}]);}
   catch{fail('ATOMIC_LOOKUP_RPC_UNVERIFIED');}
   const r=result?.result;
   if(result?.error||!Number.isSafeInteger(r?.context?.slot)||r.context.slot<=0||
      !Array.isArray(r.value)||r.value.length!==missing.length)fail('ATOMIC_LOOKUP_RPC_UNVERIFIED');
   for(let i=0;i<missing.length;i++){
    const a=r.value[i];
    if(a?.owner!=='AddressLookupTab1e1111111111111111111111111'||a.executable!==false||
       !Array.isArray(a.data)||a.data[1]!=='base64'||typeof a.data[0]!=='string'||a.data[0].length>12000)
     fail('ATOMIC_LOOKUP_ACCOUNT_UNVERIFIED');
    let table;
    try{
     const bytes=Uint8Array.from(atob(a.data[0]),c=>c.charCodeAt(0));
     table=new AddressLookupTableAccount({key:new PublicKey(missing[i]),
      state:AddressLookupTableAccount.deserialize(bytes)});
    }catch{fail('ATOMIC_LOOKUP_DATA_UNVERIFIED');}
    if(!table.isActive()||table.state.addresses.length>256||
       !Number.isSafeInteger(table.state.lastExtendedSlot)||table.state.lastExtendedSlot<0||
       table.state.lastExtendedSlot>=r.context.slot)fail('ATOMIC_LOOKUP_STATE_UNVERIFIED');
    cache.set(missing[i],table);
   }
  }
  for(const [address,expected] of mapping){
   const table=cache.get(address);
   if(table.state.addresses.length<expected.length||expected.some((x,j)=>table.state.addresses[j].toBase58()!==x))
    fail('ATOMIC_LOOKUP_CONTENTS_UNVERIFIED');
   composition.lookup_tables_verified++;
  }
  const toIx=ix=>new TransactionInstruction({programId:new PublicKey(ix.programId),
   keys:ix.accounts.map(a=>({pubkey:new PublicKey(a.pubkey),isSigner:a.isSigner,isWritable:a.isWritable})),
   data:Uint8Array.from(atob(ix.data),c=>c.charCodeAt(0))});
  let instructions;
  try{
   instructions=[ComputeBudgetProgram.setComputeUnitLimit({units:computeUnitLimit}),
    ComputeBudgetProgram.setComputeUnitPrice({microLamports:BigInt(computeUnitPrice)})];
   for(const b of legs)instructions.push(...b.setupInstructions.map(toIx),toIx(b.swapInstruction),
    ...b.otherInstructions.map(toIx),...(b.cleanupInstruction?[toIx(b.cleanupInstruction)]:[]));
  }catch{fail('ATOMIC_INSTRUCTION_DECODE_UNVERIFIED');}
  composition.instruction_count=instructions.length;
  if(instructions.length>64)fail('ATOMIC_INSTRUCTION_LIMIT');
  if(instructions.filter(ix=>ix.programId.toBase58()===JUPITER_SWAP_PROGRAM).length!==expectedSwaps)
   fail('ATOMIC_SWAP_COUNT_UNVERIFIED');
  // Only idempotent ATA setup can safely appear again when both provider builds
  // observed the initial chain state. A plain Create duplicated across legs is blocked.
  const ataCreates=new Set();
  for(const ix of instructions){
   if(ix.programId.toBase58()!=='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')continue;
   const ata=ix.keys[1]?.pubkey.toBase58();
   if(!ata||ataCreates.has(ata)&&ix.data[0]!==1)fail('ATOMIC_REPEATED_NON_IDEMPOTENT_ATA');
   ataCreates.add(ata);
  }
  // SDK drains keys from the first matching table. Overlapping tables in the
  // provider's order can consume more wire bytes than a coverage-based order.
  // Compare two encodings of the SAME verified keys/instructions; keep the smaller.
  const tables=[...mapping.keys()].map(x=>cache.get(x));
  const programs=new Set(instructions.map(x=>x.programId.toBase58()));
  const signed=new Set([owner,...instructions.flatMap(x=>x.keys.filter(a=>a.isSigner).map(a=>a.pubkey.toBase58()))]);
  const remaining=new Set(instructions.flatMap(x=>x.keys.map(a=>a.pubkey.toBase58()))
   .filter(x=>!programs.has(x)&&!signed.has(x)));
  const available=[...tables],greedy=[];
  while(available.length){
   let best=-1,coverage=1;
   for(let i=0;i<available.length;i++){
    const count=available[i].state.addresses.reduce((n,x)=>n+(remaining.has(x.toBase58())?1:0),0);
    if(count>coverage){best=i;coverage=count;}
   }
   // Compressing only one key costs more than leaving its 32-byte static key.
   if(best<0)break;
   const [table]=available.splice(best,1);greedy.push(table);
   for(const address of table.state.addresses)remaining.delete(address.toBase58());
  }
  let message,measured;
  try{
   const blockhash=new PublicKey(Uint8Array.from(sell.blockhashWithMetadata.blockhash)).toBase58();
   const builder=new TransactionMessage({payerKey:key,recentBlockhash:blockhash,instructions});
   for(const list of [tables,greedy]){
    const candidate=builder.compileToV0Message(list),size=measureMessage(candidate);
    if(!message||size.wireBytes<measured.wireBytes){message=candidate;measured=size;}
   }
  }catch{fail('ATOMIC_SDK_COMPILE_UNAVAILABLE');}
  composition.static_accounts=message.staticAccountKeys.length;
  composition.loaded_accounts=message.addressTableLookups.reduce((n,x)=>n+x.writableIndexes.length+x.readonlyIndexes.length,0);
  composition.total_accounts=composition.static_accounts+composition.loaded_accounts;
  composition.lookup_tables_used=message.addressTableLookups.length;
  // Measure v0 wire bytes before SDK serialization: its fixed-size buffer can
  // throw before returning bytes for the previous post-serialization guard.
  const {messageBytes,wireBytes}=measured;
  composition.message_bytes=messageBytes;composition.transaction_bytes=wireBytes;
  if(composition.total_accounts>64)fail('ATOMIC_MESSAGE_ACCOUNT_LIMIT');
  if(wireBytes>1232)fail('ATOMIC_MESSAGE_SIZE_LIMIT');
  let tx,wire,msg;
  try{tx=new VersionedTransaction(message);wire=tx.serialize();msg=message.serialize();}
  catch{fail('ATOMIC_MESSAGE_SERIALIZATION_UNVERIFIED');}
  if(wire.length!==wireBytes||msg.length!==messageBytes)fail('ATOMIC_MESSAGE_SERIALIZATION_UNVERIFIED');
  const keyBytes=address=>new PublicKey(address).toBytes();
  const costPlan=planAtomicCosts({owner,builds:legs,
   researchOwnerIsVerifiedSigner:message.staticAccountKeys.slice(0,message.header.numRequiredSignatures)
    .some(x=>x.toBase58()===owner),instructions:instructions.map(ix=>({
   programId:ix.programId.toBase58(),data:new Uint8Array(ix.data),
   accounts:ix.keys.map(a=>({pubkey:a.pubkey.toBase58(),isSigner:a.isSigner,isWritable:a.isWritable}))})),
   deriveAta:(holder,program,mint)=>PublicKey.findProgramAddressSync(
    [new PublicKey(holder).toBytes(),new PublicKey(program).toBytes(),new PublicKey(mint).toBytes()],
    new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'))[0].toBase58()});
  return {version:tx.version,allSignaturesZero:tx.signatures.every(s=>s.every(n=>n===0)),
   feePayer:message.staticAccountKeys[0].toBase58(),requiredSignatures:message.header.numRequiredSignatures,
   swapCount:expectedSwaps,transactionBytes:wire.length,messageBytes:msg.length,composition,costPlan,keyBytes,
   cashContext:createSimulationCashContext(sdk,{owner,transaction:tx,lookupTables:tables}),
   compileToken2022SizeProbe:mint=>createToken2022SizeProbe(sdk,{owner,mint,blockhash:message.recentBlockhash}),
   transactionBase64:btoa(String.fromCharCode(...wire)),messageBase64:btoa(String.fromCharCode(...msg)),
   instructions:instructions.map(ix=>({programId:ix.programId.toBase58(),data:new Uint8Array(ix.data)}))};
 }
 const compile=args=>compileMessage({...args,singleSell:false});
 // Private SDK adapter: never selectable through an incoming action/body.
 compile.isolatedSell=args=>compileMessage({...args,buy:undefined,singleSell:true});
 return compile;
}
