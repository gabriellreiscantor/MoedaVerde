import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {observerRpc} from './observer-rpc.mjs';

// Database time owns expiry. The process uses a conservative monotonic deadline
// measured from BEFORE the request, so latency or a wall-clock jump cannot extend it.
export class ObserverLease {
  constructor(config,{rpc=observerRpc,now=()=>performance.now(),onChange=()=>{},holderId=randomUUID(),intervalMs=10000}={}){
    this.config=config;this.rpc=rpc;this.now=now;this.onChange=onChange;
    this.holderId=holderId;this.intervalMs=intervalMs;this.token=null;this.deadline=0;
    this.status='WAITING';this.stopped=false;this.timer=null;this.watchdog=null;this.inflight=null;
    this.stats={acquisitions:0,renewals:0,denied:0,errors:0,losses:0};
  }
  valid(){return !this.stopped&&this.status==='HELD'&&this.now()<this.deadline;}
  snapshot(){return {status:this.valid()?'HELD':this.status==='HELD'?'EXPIRED':this.status,
    fencing_token:this.token,valid:this.valid(),...this.stats};}
  credentials(){if(!this.valid())throw new Error('OBSERVER_LEASE_NOT_HELD');
    return {p_user_id:this.config.userId,p_holder_id:this.holderId,p_fencing_token:this.token};}
  invalidate(){
    const wasHeld=this.status==='HELD';this.deadline=0;this.status='WAITING';clearTimeout(this.watchdog);
    if(wasHeld){this.stats.losses++;this.onChange(false);}
  }
  async tick(){
    if(this.stopped||this.inflight)return this.inflight;
    this.inflight=this.update();
    try{await this.inflight;}finally{this.inflight=null;}
  }
  async update(){
    const renewing=this.valid(),started=this.now();
    try{
      const r=await this.rpc(this.config,'pulse_observer_lease_v1',{
        p_user_id:this.config.userId,p_holder_id:this.holderId,p_action:renewing?'renew':'acquire',
        p_fencing_token:renewing?this.token:null
      });
      if(this.stopped)return;
      if(r?.held!==true){this.stats.denied++;this.invalidate();return;}
      if(!/^[1-9][0-9]{0,18}$/.test(String(r.fencing_token))||r.ttl_ms!==45000)
        throw new Error('INVALID_LEASE_RESPONSE');
      const deadline=started+r.ttl_ms-5000;
      if(this.now()>=deadline)throw new Error('LATE_LEASE_RESPONSE');
      const changed=!this.valid()||this.token!==String(r.fencing_token);
      this.token=String(r.fencing_token);this.deadline=deadline;this.status='HELD';
      if(renewing)this.stats.renewals++;else this.stats.acquisitions++;
      clearTimeout(this.watchdog);
      this.watchdog=setTimeout(()=>this.invalidate(),Math.max(1,deadline-this.now()));
      if(changed)this.onChange(true);
    }catch{if(!this.stopped){this.stats.errors++;this.invalidate();}}
  }
  start(){
    const run=async()=>{await this.tick();if(!this.stopped)this.timer=setTimeout(run,this.intervalMs);};
    void run();
  }
  async close(){
    const token=this.token;this.stopped=true;clearTimeout(this.timer);clearTimeout(this.watchdog);
    if(this.inflight)await this.inflight;
    this.deadline=0;this.status='STOPPED';
    if(token)try{await this.rpc(this.config,'pulse_observer_lease_v1',{
      p_user_id:this.config.userId,p_holder_id:this.holderId,p_action:'release',p_fencing_token:token
    });}catch{}
  }
}
