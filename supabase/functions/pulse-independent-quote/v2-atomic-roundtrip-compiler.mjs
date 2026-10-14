// Injects the project's pinned Solana SDK. No Keypair, signing or submission.
import {JUPITER_SWAP_PROGRAM} from './v2-atomic-roundtrip-research.mjs';
export function createAtomicCompiler(sdk){
 const {PublicKey,TransactionInstruction,TransactionMessage,VersionedTransaction,
  ComputeBudgetProgram,AddressLookupTableAccount}=sdk;
 const cache=new Map();
 return async function compile({owner,buy,sell,computeUnitLimit,computeUnitPrice,rpc}){
  const key=new PublicKey(owner),mapping=new Map();
  for(const b of [buy,sell])for(const [address,list] of Object.entries(b.addressesByLookupTableAddress??{})){
   if(mapping.has(address)&&JSON.stringify(mapping.get(address))!==JSON.stringify(list))throw Error('lookup mismatch');
   mapping.set(address,list);
  }
  if(mapping.size>8)throw Error('lookup bounds');
  const missing=[...mapping.keys()].filter(x=>!cache.has(x));
  if(missing.length){
   const result=await rpc('getMultipleAccounts',[missing,{encoding:'base64',commitment:'confirmed'}]);
   const r=result?.result;
   if(result?.error||!Number.isSafeInteger(r?.context?.slot)||r.context.slot<=0||
      !Array.isArray(r.value)||r.value.length!==missing.length)throw Error('lookup RPC');
   for(let i=0;i<missing.length;i++){
    const a=r.value[i];
    if(a?.owner!=='AddressLookupTab1e1111111111111111111111111'||a.executable!==false||
       !Array.isArray(a.data)||a.data[1]!=='base64'||typeof a.data[0]!=='string'||a.data[0].length>12000)
     throw Error('lookup account');
    const bytes=Uint8Array.from(atob(a.data[0]),c=>c.charCodeAt(0));
    const table=new AddressLookupTableAccount({key:new PublicKey(missing[i]),
     state:AddressLookupTableAccount.deserialize(bytes)});
    const expected=mapping.get(missing[i]);
    if(table.state.addresses.length<expected.length||expected.some((x,j)=>table.state.addresses[j].toBase58()!==x))
     throw Error('lookup contents');
    cache.set(missing[i],table);
   }
  }
  const toIx=ix=>new TransactionInstruction({programId:new PublicKey(ix.programId),
   keys:ix.accounts.map(a=>({pubkey:new PublicKey(a.pubkey),isSigner:a.isSigner,isWritable:a.isWritable})),
   data:Uint8Array.from(atob(ix.data),c=>c.charCodeAt(0))});
  const instructions=[
   ComputeBudgetProgram.setComputeUnitLimit({units:computeUnitLimit}),
   ComputeBudgetProgram.setComputeUnitPrice({microLamports:BigInt(computeUnitPrice)})];
  for(const b of [buy,sell])instructions.push(...b.setupInstructions.map(toIx),toIx(b.swapInstruction),
   ...b.otherInstructions.map(toIx),...(b.cleanupInstruction?[toIx(b.cleanupInstruction)]:[]));
  if(instructions.length>64||instructions.filter(ix=>ix.programId.toBase58()===JUPITER_SWAP_PROGRAM).length!==2)
   throw Error('instruction bounds');
  // Only idempotent ATA setup can safely appear again when both provider builds
  // observed the initial chain state. A plain Create duplicated across legs is blocked.
  const ataCreates=new Set();
  for(const ix of instructions){
   if(ix.programId.toBase58()!=='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')continue;
   const ata=ix.keys[1]?.pubkey.toBase58();
   if(!ata||ataCreates.has(ata)&&ix.data[0]!==1)throw Error('non-idempotent repeated ATA');
   ataCreates.add(ata);
  }
  const blockhash=new PublicKey(Uint8Array.from(sell.blockhashWithMetadata.blockhash)).toBase58();
  const message=new TransactionMessage({payerKey:key,recentBlockhash:blockhash,instructions})
   .compileToV0Message([...mapping.keys()].map(x=>cache.get(x)));
  const tx=new VersionedTransaction(message),wire=tx.serialize(),msg=message.serialize();
  if(wire.length>1232||message.staticAccountKeys.length+
     message.addressTableLookups.reduce((n,x)=>n+x.writableIndexes.length+x.readonlyIndexes.length,0)>64)
   throw Error('message bounds');
  return {version:tx.version,allSignaturesZero:tx.signatures.every(s=>s.every(n=>n===0)),
   feePayer:message.staticAccountKeys[0].toBase58(),requiredSignatures:message.header.numRequiredSignatures,
   swapCount:2,transactionBytes:wire.length,messageBytes:msg.length,
   transactionBase64:btoa(String.fromCharCode(...wire)),messageBase64:btoa(String.fromCharCode(...msg)),
   instructions:instructions.map(ix=>({programId:ix.programId.toBase58(),data:new Uint8Array(ix.data)}))};
 };
}
