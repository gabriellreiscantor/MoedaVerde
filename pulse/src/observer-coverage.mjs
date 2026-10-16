// In-memory, monotonic coverage accounting for this process only.
// Server ACKs prove subscriptions, not that every on-chain event was delivered.
export class ObserverCoverage {
  constructor({clock=()=>performance.now()}={}) {
    this.clock=clock;
    this.started=this.last=clock();
    this.rows=new Map();
    this.desired=new Set();
    this.confirmed=new Set();
    this.connected=false;
    this.upstream=false;
    this.capacity=5;
    this.selectionChanges=0;
    this.registryRevisions=0;
    this.registryComplete=false;
  }

  settle() {
    const now=Math.max(this.last,this.clock()),dt=now-this.last;
    for(const [address,row] of this.rows) {
      row.eligibleMs+=dt;
      const kind=!this.connected||!this.upstream||this.capacity===0?'feedUnavailableMs':
        !this.desired.has(address)?'unselectedMs':
        !this.confirmed.has(address)?'unconfirmedMs':'confirmedMs';
      row[kind]+=dt;
    }
    this.last=now;
    return now;
  }

  gaps(now) {
    for(const [address,row] of this.rows) {
      const active=this.connected&&this.upstream&&this.capacity>0&&this.desired.has(address)&&this.confirmed.has(address);
      if(active&&row.gapSince!==null) {
        row.maxGapMs=Math.max(row.maxGapMs,now-row.gapSince);row.gapSince=null;
      } else if(!active&&row.gapSince===null) row.gapSince=now;
      if(this.confirmed.has(address))row.acknowledgedOnce=true;
    }
  }

  setRegistry(rows,{complete=false}={}) {
    const now=this.settle(),next=new Map();
    for(const row of rows)if(row.enabled!==false&&['B','C'].includes(row.category)&&!next.has(row.address))
      next.set(row.address,row.category);
    const changed=next.size!==this.rows.size||[...next].some(([a,c])=>this.rows.get(a)?.category!==c);
    if(changed)this.registryRevisions++;
    for(const address of this.rows.keys())if(!next.has(address))this.rows.delete(address);
    for(const [address,category] of next) {
      if(!this.rows.has(address))this.rows.set(address,{category,eligibleMs:0,confirmedMs:0,unselectedMs:0,
        unconfirmedMs:0,feedUnavailableMs:0,gapSince:now,maxGapMs:0,acknowledgedOnce:false,events:0});
      else this.rows.get(address).category=category;
    }
    this.registryComplete=complete;
    this.gaps(now);
  }

  setSelection(addresses) {
    const now=this.settle(),next=new Set(addresses);
    if(next.size!==this.desired.size||[...next].some(a=>!this.desired.has(a)))this.selectionChanges++;
    this.desired=next;this.gaps(now);
  }

  setFeed({connected,upstreamConnected,confirmed,capacity}) {
    const now=this.settle();
    this.connected=connected===true;this.upstream=upstreamConnected===true;
    this.confirmed=new Set(confirmed);this.capacity=capacity;
    this.gaps(now);
  }

  recordEvent(address) {const row=this.rows.get(address);if(row)row.events++;}

  snapshot() {
    const now=this.settle(),rows=[...this.rows.entries()];
    const aggregate=entries=>{
      const sum=k=>Math.round(entries.reduce((n,[,r])=>n+r[k],0));
      const eligible=sum('eligibleMs'),confirmed=sum('confirmedMs');
      return {eligible:entries.length,selected:entries.filter(([a])=>this.desired.has(a)).length,
        confirmed_now:entries.filter(([a])=>this.connected&&this.upstream&&this.capacity>0&&this.desired.has(a)&&this.confirmed.has(a)).length,
        acknowledged_once:entries.filter(([,r])=>r.acknowledgedOnce).length,
        wallets_with_events:entries.filter(([,r])=>r.events>0).length,
        eligible_wallet_ms:eligible,confirmed_wallet_ms:confirmed,
        unselected_wallet_ms:sum('unselectedMs'),unconfirmed_wallet_ms:sum('unconfirmedMs'),
        feed_unavailable_wallet_ms:sum('feedUnavailableMs'),
        confirmed_time_percent:eligible?Math.round(confirmed/eligible*10000)/100:null,
        longest_uncovered_interval_ms:Math.round(Math.max(0,...entries.map(([,r])=>
          Math.max(r.maxGapMs,r.gapSince===null?0:now-r.gapSince))))};
    };
    const total=aggregate(rows),all=total.eligible>0&&this.registryComplete&&total.confirmed_now===total.eligible;
    return {version:'PULSE_WALLET_COVERAGE_V1',scope:'PROCESS_SERVER_ACK_TIME_NOT_EVENT_COMPLETENESS',
      status:!this.registryComplete?'REGISTRY_UNVERIFIED':this.capacity===0?'AUTH_NOT_READY':
        total.eligible>this.capacity?'PARTIAL_CAPACITY':all?'ALL_REGISTERED_SUBSCRIPTIONS_CONFIRMED':'SUBSCRIPTIONS_UNVERIFIED',
      capacity:this.capacity,window_ms:Math.round(now-this.started),registry_revisions:this.registryRevisions,
      selection_changes:this.selectionChanges,...total,
      by_category:{B:aggregate(rows.filter(([,r])=>r.category==='B')),C:aggregate(rows.filter(([,r])=>r.category==='C'))},
      all_registered_subscriptions_confirmed:all,event_completeness_verified:false,missed_events:null,
      provider_trade_quota_verified:false,survives_restart:false,real_orders_enabled:false};
  }
}
