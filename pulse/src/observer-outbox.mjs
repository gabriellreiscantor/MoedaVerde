import {mkdir,open,readFile,readdir,rename,unlink,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {resolve,join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {coldRows} from './sink.mjs';
import {observerRpc} from './observer-rpc.mjs';

const digest=s=>createHash('sha256').update(s).digest('hex');
const MAX_FILE=2*1024*1024,MAX_BYTES=128*1024*1024,MAX_MEMORY=8*1024*1024;
const fileName=/^(?:legacy-[0-9]{8}|batch-[0-9]{16}-[0-9a-f-]{36})\.json$/;
async function syncDirectory(path){const f=await open(path,'r');try{await f.sync();}finally{await f.close();}}
async function atomicWrite(path,value){
  const f=await open(path+'.tmp','w',0o600);
  try{await f.writeFile(JSON.stringify(value)+'\n');await f.sync();}finally{await f.close();}
  await rename(path+'.tmp',path);
}
function validateRecords(records){
  if(!Array.isArray(records)||!records.length||records.length>100)throw Error('OUTBOX_RECORDS_INVALID');
  for(const r of records){
    const e=r.kind==='event'?r.event:r;
    if(!['event','signal'].includes(r.kind)||r.mode!=='SHADOW_EVENTS_ONLY'||
       !e||!['signature','wallet','mint'].every(k=>typeof e[k]==='string'&&e[k].length>0)||
       (r.kind==='event'&&(e.provider!=='pumpdev'||!['BUY','SELL'].includes(e.side)))||
       (r.kind==='signal'&&!['PASS','SKIP'].includes(r.decision?.decision)))
      throw Error('OUTBOX_RECORDS_INVALID');
  }
}

// Only the lease owner opens this directory. Disk writes are independent of
// remote delivery; an unavailable database never blocks spooling the next batch.
export class ObserverOutbox {
  constructor(config,{lease,rpc=observerRpc,onFatal=()=>{},maxBytes=MAX_BYTES,maxMemory=MAX_MEMORY}={}){
    this.config=config;this.lease=lease;this.rpc=rpc;this.onFatal=onFatal;
    this.legacy=resolve(config.eventLogPath);this.dir=this.legacy+'.outbox';
    this.scope=digest(JSON.stringify([config.supabaseUrl,config.userId,'pumpdev','shadow']));
    this.maxBytes=maxBytes;this.maxMemory=maxMemory;this.memory=[];this.memoryBytes=0;this.files=[];
    this.diskBytes=0;this.nextSequence=0;this.ready=false;this.active=false;this.closed=false;this.fatal=null;
    this.spooling=null;this.delivering=null;this.retryTimer=null;this.retryAttempt=0;this.opening=null;
    this.stats={queued:0,written:0,remoteWritten:0,errors:0,replayedRecords:0,legacyRecords:0,
      insertedEvents:0,insertedSignals:0,deduplicatedRecords:0,acknowledgedBatches:0};
  }
  get pendingRecords(){return this.files.reduce((n,f)=>n+f.count,0);}
  get queue(){return {length:this.memory.length+this.pendingRecords};}
  snapshot(){return {status:this.fatal??(this.ready?'OPEN':'OPENING'),durable_pending:this.pendingRecords,
    memory_pending:this.memory.length,pending_bytes:this.diskBytes,memory_bytes:this.memoryBytes,
    replayed_records:this.stats.replayedRecords,legacy_records:this.stats.legacyRecords,
    inserted_events:this.stats.insertedEvents,inserted_signals:this.stats.insertedSignals,
    deduplicated_records:this.stats.deduplicatedRecords,acknowledged_batches:this.stats.acknowledgedBatches,
    retrying:this.retryAttempt>0,delivery_active:this.active,
    scope:'FSYNCED_RECORDS_ONLY_NOT_UNRECEIVED_PROVIDER_EVENTS',survives_restart:true,
    event_completeness_verified:false};}
  fail(code){
    if(this.fatal)return;this.fatal=code;this.active=false;this.stats.errors++;
    clearTimeout(this.retryTimer);this.retryTimer=null;this.onFatal(code);
  }
  async initialize(){
    if(this.ready)return;if(this.opening)return this.opening;
    this.opening=this.load();
    try{await this.opening;this.ready=true;}finally{this.opening=null;}
  }
  async decode(name){
    const path=join(this.dir,name),size=(await stat(path)).size;
    if(size>MAX_FILE)throw Error('OUTBOX_FILE_TOO_LARGE');
    let obj;try{obj=JSON.parse(await readFile(path,'utf8'));}catch{throw Error('OUTBOX_FILE_CORRUPT');}
    if(obj.version!==1||obj.scope!==this.scope||obj.sha256!==digest(JSON.stringify(obj.records)))
      throw Error('OUTBOX_SCOPE_OR_CHECKSUM_INVALID');
    validateRecords(obj.records);
    if(typeof obj.id!=='string'||!/^[0-9a-f-]{36}$/.test(obj.id))throw Error('OUTBOX_FILE_CORRUPT');
    return {name,size,count:obj.records.length,id:obj.id,records:obj.records};
  }
  async load(){
    await mkdir(this.dir,{recursive:true,mode:0o700});
    // A complete fsynced temp file is recoverable after a crash before rename.
    // Partial/corrupt temp files fail closed instead of inventing missing bytes.
    for(const name of await readdir(this.dir))if(name.endsWith('.json.tmp')&&fileName.test(name.slice(0,-4))){
      await this.decode(name);await rename(join(this.dir,name),join(this.dir,name.slice(0,-4)));
    }
    await syncDirectory(this.dir);
    let manifest;
    try{manifest=JSON.parse(await readFile(join(this.dir,'manifest.json'),'utf8'));}
    catch(e){if(e.code!=='ENOENT')throw Error('OUTBOX_MANIFEST_INVALID');}
    if(manifest&&(manifest.version!==1||manifest.scope!==this.scope))throw Error('OUTBOX_SCOPE_INVALID');
    if(!manifest){
      let legacyBytes=0;try{legacyBytes=(await stat(this.legacy)).size;}catch(e){if(e.code!=='ENOENT')throw e;}
      if(legacyBytes>this.maxBytes)throw Error('OUTBOX_LEGACY_LIMIT');
      let chunk=[],index=0,total=0;
      const persist=async()=>{
        if(!chunk.length)return;
        const name=`legacy-${String(index++).padStart(8,'0')}.json`;
        const content=JSON.stringify(chunk);
        const h=digest(this.scope+name+content);const id=`${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20,32)}`;
        await this.persist(chunk,name,id);total+=chunk.length;chunk=[];
      };
      if(legacyBytes){
        const lines=createInterface({input:createReadStream(this.legacy),crlfDelay:Infinity});
        try{for await(const line of lines){
          if(!line.trim())continue;
          let r;try{r=JSON.parse(line);}catch{throw Error('OUTBOX_LEGACY_CORRUPT');}
          chunk.push(r);if(chunk.length===100)await persist();
        }await persist();}finally{lines.close();}
      }
      manifest={version:1,scope:this.scope,legacyBytes,legacyRecords:total};
      await atomicWrite(join(this.dir,'manifest.json'),manifest);await syncDirectory(this.dir);
    }
    // The old JSONL is frozen. A downgrade must never silently append to it.
    const actualSize=await stat(this.legacy).then(x=>x.size,e=>e.code==='ENOENT'?0:Promise.reject(e));
    if(actualSize!==manifest.legacyBytes)throw Error('OUTBOX_LEGACY_LOG_CHANGED');
    this.stats.legacyRecords=manifest.legacyRecords;
    // Rebuild the bounded index from disk, including an interrupted import.
    this.files=[];this.diskBytes=0;
    const names=(await readdir(this.dir)).filter(n=>fileName.test(n)).sort((a,b)=>{
      const legacyA=a.startsWith('legacy-'),legacyB=b.startsWith('legacy-');
      return legacyA!==legacyB?(legacyA?-1:1):a.localeCompare(b);
    });
    for(const name of names){
      const {records,...meta}=await this.decode(name);this.files.push(meta);this.diskBytes+=meta.size;
      if(name.startsWith('batch-'))this.nextSequence=Math.max(this.nextSequence,Number(name.slice(6,22))+1);
      if(this.diskBytes>this.maxBytes||this.files.length>10000)throw Error('OUTBOX_DISK_LIMIT');
    }
    if(!Number.isSafeInteger(this.nextSequence))throw Error('OUTBOX_SEQUENCE_INVALID');
    this.stats.replayedRecords=this.pendingRecords;
  }
  async persist(records,name,id=randomUUID()){
    validateRecords(records);
    const value={version:1,scope:this.scope,id,sha256:digest(JSON.stringify(records)),records};
    const size=Buffer.byteLength(JSON.stringify(value)+'\n');
    if(size>MAX_FILE||this.diskBytes+size>this.maxBytes||this.files.length>=10000)throw Error('OUTBOX_DISK_LIMIT');
    await atomicWrite(join(this.dir,name),value);await syncDirectory(this.dir);
    const meta={name,id,size,count:records.length};
    // Deterministic legacy names may already exist after an interrupted import.
    const old=this.files.find(x=>x.name===name);
    if(!old){this.files.push(meta);this.diskBytes+=size;}
    return meta;
  }
  enqueueRecords(records){
    if(!this.ready||this.closed||this.fatal)throw Error('OUTBOX_NOT_ACCEPTING');
    validateRecords(records);
    // Own the serialized data so later caller mutation cannot alter a replay.
    const json=JSON.stringify(records),bytes=Buffer.byteLength(json);
    if(bytes>MAX_FILE-1024||this.memoryBytes+bytes>this.maxMemory||
       this.diskBytes+this.memoryBytes+bytes>this.maxBytes-65536){
      this.fail('OUTBOX_CAPACITY_REACHED');return false;
    }
    this.memory.push(...JSON.parse(json));this.memoryBytes+=bytes;this.stats.queued+=records.length;
    queueMicrotask(()=>{void this.spool();});return true;
  }
  async spool(){
    if(this.spooling)return this.spooling;
    this.spooling=(async()=>{
      while(this.memory.length){
        let batch=this.memory.slice(0,100);
        while(batch.length>2&&Buffer.byteLength(JSON.stringify(batch))>MAX_FILE-1024){
          batch=batch.slice(0,Math.max(2,Math.floor(batch.length/4)*2));
        }
        const name=`batch-${String(this.nextSequence++).padStart(16,'0')}-${randomUUID()}.json`;
        try{
          await this.persist(batch,name);this.memory.splice(0,batch.length);
          this.memoryBytes=this.memory.length?Buffer.byteLength(JSON.stringify(this.memory)):0;
          this.stats.written+=batch.length;
        }catch{this.fail('OUTBOX_LOCAL_WRITE_FAILED');break;}
      }
    })();
    try{await this.spooling;}finally{this.spooling=null;}
    if(this.active&&!this.closed)void this.flush();
  }
  resume(){if(!this.closed&&!this.fatal){this.active=true;void this.flush();}}
  pause(){this.active=false;clearTimeout(this.retryTimer);this.retryTimer=null;}
  async flush(){
    if(!this.active||this.closed||this.fatal||this.retryTimer||this.delivering||!this.ready)return;
    this.delivering=(async()=>{
      while(this.files.length&&this.active&&!this.closed&&!this.fatal){
        if(!this.lease.valid()){this.pause();break;}
        const meta=this.files[0];
        try{
          const batch=await this.decode(meta.name);
          const rows=coldRows(this.config,batch.records);
          const result=await this.rpc(this.config,'pulse_observer_commit_v1',{
            ...this.lease.credentials(),p_batch_id:batch.id,p_events:rows.eventRows,p_signals:rows.signalRows
          });
          if(result?.accepted!==true||result.batch_id!==batch.id||result.records!==batch.count||
             !Number.isInteger(result.inserted_events)||!Number.isInteger(result.inserted_signals)||
             result.inserted_events<0||result.inserted_events>rows.eventRows.length||
             result.inserted_signals<0||result.inserted_signals>rows.signalRows.length)
            throw Error('OUTBOX_ACK_INVALID');
          // Never remove the durable copy until an explicit transactional ACK.
          try{await unlink(join(this.dir,meta.name));await syncDirectory(this.dir);}
          catch{this.fail('OUTBOX_LOCAL_ACK_FAILED');break;}
          this.files.shift();this.diskBytes-=meta.size;this.stats.remoteWritten+=meta.count;
          this.stats.insertedEvents+=result.inserted_events;this.stats.insertedSignals+=result.inserted_signals;
          this.stats.deduplicatedRecords+=meta.count-result.inserted_events-result.inserted_signals;
          this.stats.acknowledgedBatches++;this.retryAttempt=0;
        }catch(error){
          this.stats.errors++;this.retryAttempt++;
          if(error?.message==='OBSERVER_LEASE_NOT_HELD'){this.lease.invalidate();this.pause();break;}
          if(['OBSERVER_IDENTITY_CONFLICT','OBSERVER_BATCH_CONFLICT','OUTBOX_SCOPE_OR_CHECKSUM_INVALID',
            'OUTBOX_FILE_CORRUPT','OUTBOX_FILE_TOO_LARGE','OUTBOX_RECORDS_INVALID'].includes(error?.message)){
            this.fail(error.message);break;
          }
          if(this.active&&!this.closed)this.retryTimer=setTimeout(()=>{
            this.retryTimer=null;void this.flush();
          },Math.min(30000,500*2**Math.min(6,this.retryAttempt-1)));
          break;
        }
      }
    })();
    try{await this.delivering;}finally{this.delivering=null;}
  }
  async close(){
    this.closed=true;this.pause();
    // Shutdown waits for fsync, not an unbounded remote retry. The next owner replays it.
    if(this.spooling)await this.spooling;
    if(this.memory.length)await this.spool();
    if(this.delivering)await this.delivering;
    if(this.memory.length||this.fatal)throw Error('OUTBOX_SHUTDOWN_NOT_DURABLE');
  }
}
