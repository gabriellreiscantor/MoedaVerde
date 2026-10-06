const BASE="https://api.twelvedata.com/time_series";
const ONE_MINUTE=60000;

// Twelve Data broker: scanner + chart share the same cache and request budget.
// Keep headroom below the provider's current per-minute cap so manual scans,
// chart refreshes and automatic scans do not compete with one another.
const TD_WINDOW_MS=60000;
const TD_REQUEST_BUDGET=6;
const TD_FRESH_CACHE_MS=45000;
const TD_SAFE_FALLBACK_MS=120000;
const TD_BUDGET_KEY="mv_td_request_budget_v2";
const tdCache=new Map();
const tdInFlight=new Map();

function tdBudget(){
  const now=Date.now();
  let times=[];
  try{times=JSON.parse(localStorage.getItem(TD_BUDGET_KEY)||"[]")}catch{}
  times=(Array.isArray(times)?times:[]).map(Number).filter(t=>Number.isFinite(t)&&now-t<TD_WINDOW_MS).sort((a,b)=>a-b);
  return{now,times};
}
function reserveTdRequest(){
  const {now,times}=tdBudget();
  if(times.length>=TD_REQUEST_BUDGET){
    const retryMs=Math.max(1000,TD_WINDOW_MS-(now-times[0])+500);
    return{ok:false,retryMs,used:times.length};
  }
  times.push(now);
  try{localStorage.setItem(TD_BUDGET_KEY,JSON.stringify(times))}catch{}
  return{ok:true,retryMs:0,used:times.length};
}
function msUntilNextUtcDay(){
  const now=new Date();
  const next=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+1,0,0,2);
  return Math.max(60000,next-Date.now());
}
function tdRateError(retryMs=60000,providerMessage=""){
  const raw=String(providerMessage||"");
  const s=raw.toLowerCase();
  const daily=s.includes("daily")||s.includes("per day")||s.includes("current day")||s.includes("800");
  const wait=daily?msUntilNextUtcDay():retryMs;
  const seconds=Math.max(1,Math.ceil(wait/1000));
  const e=new Error(daily
    ?"Cota diária da Twelve Data atingida. O plano Basic volta à meia-noite UTC."
    :"Limite por minuto da Twelve Data atingido. Nova tentativa automática em até "+seconds+"s.");
  e.code=daily?"TD_DAILY_LIMIT":"TD_RATE_LIMIT";
  e.retryAfterMs=wait;
  e.providerMessage=raw;
  e.limitScope=daily?"daily":"minute";
  return e;
}
function isTdRateLimit(message){
  const s=String(message||"").toLowerCase();
  return s.includes("api credits")||s.includes("current minute")||s.includes("rate limit")||s.includes("too many requests")||s.includes("daily limit")||s.includes("current day");
}
function cloneCachedCandles(entry){
  const now=Date.now();
  const rows=entry.rows.map(x=>({...x,closed:Number(x.ts)+ONE_MINUTE<=now-1500}));
  rows.meta={...(entry.rows.meta||{}),cacheHit:true,cacheAgeMs:now-entry.at};
  return rows;
}
function cachedCandles(key,maxAge){
  const entry=tdCache.get(key);
  if(!entry||Date.now()-entry.at>maxAge)return null;
  return cloneCachedCandles(entry);
}

export async function fetchCandles(apiKey,symbol,outputsize=220){
  const normalized=String(symbol||"").trim().toUpperCase();
  const key=normalized+"|"+String(outputsize);

  const fresh=cachedCandles(key,TD_FRESH_CACHE_MS);
  if(fresh)return fresh;
  if(tdInFlight.has(key))return tdInFlight.get(key);

  const task=(async()=>{
    const slot=reserveTdRequest();
    if(!slot.ok){
      const fallback=cachedCandles(key,TD_SAFE_FALLBACK_MS);
      if(fallback)return fallback;
      throw tdRateError(slot.retryMs);
    }

    const u=new URL(BASE);
    u.searchParams.set("symbol",normalized);
    u.searchParams.set("interval","1min");
    u.searchParams.set("outputsize",String(outputsize));
    u.searchParams.set("timezone","UTC");
    u.searchParams.set("apikey",apiKey);

    const started=Date.now();
    let r,j;
    try{
      r=await fetch(u,{cache:"no-store"});
      j=await r.json();
    }catch(e){
      const fallback=cachedCandles(key,TD_SAFE_FALLBACK_MS);
      if(fallback)return fallback;
      throw new Error("Não foi possível consultar o feed Twelve Data agora.");
    }

    if(!r.ok||j.status==="error"){
      if(isTdRateLimit(j?.message)){
        const fallback=cachedCandles(key,TD_SAFE_FALLBACK_MS);
        if(fallback)return fallback;
        throw tdRateError(60000,j?.message||"");
      }
      throw new Error(j?.message||("Twelve Data "+r.status));
    }

    const now=Date.now();
    const raw=(j.values||[]).map(x=>({
      ts:Date.parse(String(x.datetime).replace(" ","T")+"Z"),
      o:+x.open,h:+x.high,l:+x.low,c:+x.close
    })).filter(x=>Number.isFinite(x.ts)&&[x.o,x.h,x.l,x.c].every(Number.isFinite));

    const byTs=new Map();
    for(const row of raw)byTs.set(row.ts,row);
    const rows=[...byTs.values()].sort((a,b)=>a.ts-b.ts).map(x=>({
      ...x,
      closed:x.ts+ONE_MINUTE<=now-1500
    }));

    if(rows.length<40)throw new Error("Histórico insuficiente para análise.");
    rows.meta={
      provider:"Twelve Data",
      interval:"1min",
      fetchedAt:Date.now(),
      latencyMs:Date.now()-started,
      symbol:normalized,
      cacheHit:false
    };
    tdCache.set(key,{at:Date.now(),rows});
    return cloneCachedCandles(tdCache.get(key));
  })();

  tdInFlight.set(key,task);
  try{return await task}
  finally{tdInFlight.delete(key)}
}

export function candleQuality(rows,intervalMs=ONE_MINUTE){
  const sorted=(rows||[]).filter(x=>Number.isFinite(Number(x.ts))).slice().sort((a,b)=>a.ts-b.ts);
  if(!sorted.length)return{count:0,closedCount:0,gaps:0,missingBars:0,lastTs:null,lastClosedTs:null,forming:false,fresh:false,score:0,ageSec:Infinity};
  let gaps=0,missingBars=0;
  for(let i=1;i<sorted.length;i++){
    const delta=Number(sorted[i].ts)-Number(sorted[i-1].ts);
    if(delta>intervalMs*1.5){
      gaps++;
      missingBars+=Math.max(0,Math.round(delta/intervalMs)-1);
    }
  }
  const closed=sorted.filter(x=>x.closed!==false);
  const last=sorted.at(-1),lastClosed=closed.at(-1)||last;
  const ageSec=(Date.now()-Number(lastClosed.ts))/1000;
  const denominator=Math.max(1,sorted.length+missingBars);
  const coverage=Math.max(0,Math.min(1,sorted.length/denominator));
  const freshness=Math.max(0,Math.min(1,1-ageSec/300));
  const score=Math.round((coverage*.72+freshness*.28)*100);
  return{count:sorted.length,closedCount:closed.length,gaps,missingBars,lastTs:Number(last.ts),lastClosedTs:Number(lastClosed.ts),forming:last.closed===false,fresh:ageSec<150,ageSec,score};
}

export function analyze(symbol,candles){
  const quality=candleQuality(candles);
  const closed=(candles||[]).filter(x=>x.closed!==false);
  const series=closed.length>=40?closed:(candles||[]);
  const last=series.at(-1);
  if(!last)return{symbol,stale:true,ageSec:Infinity,candles,price:null,models:[],best:null,regime:"NO_DATA",quality};
  const ageSec=(Date.now()-last.ts)/1000;
  if(ageSec>180)return{symbol,stale:true,ageSec,candles,price:last.c,models:[],best:null,regime:"CLOSED_OR_STALE",quality};

  const closes=series.map(x=>x.c);
  const e9=ema(closes,9).at(-1),e21=ema(closes,21).at(-1);
  const r=rsi(closes,14);
  const vol=std(returns(closes).slice(-30));
  const recent=series.slice(-21,-1);
  const hi=Math.max(...recent.map(x=>x.h)),lo=Math.min(...recent.map(x=>x.l));
  const trendStrength=Math.abs(e9-e21)/(last.c||1);
  const regime=vol>.003?"HIGH_VOL":trendStrength>.0015?(e9>e21?"TREND_UP":"TREND_DOWN"):"RANGE";

  const trendScore=clamp(50+(e9>e21?1:-1)*18+(r-50)*.45+(last.c>e9?8:-8),5,95);
  const meanScore=clamp(50+(r<35?24:r>65?-24:0)+(last.c<e9?10:-10),5,95);
  const breakScore=clamp(50+(last.c>hi?28:last.c<lo?-28:0)+(vol>.0015?(last.c>e9?10:-10):0),5,95);

  const raw=[make("trend_momentum","Trend Momentum",trendScore),make("mean_reversion","Mean Reversion",meanScore),make("breakout","Breakout",breakScore)];
  const buyAvg=raw.reduce((a,m)=>a+(m.direction==="BUY"?m.confidence:1-m.confidence),0)/raw.length;
  const ensemble=makeProb("ensemble","Ensemble",buyAvg);
  const models=[...raw,ensemble];
  const best=models.reduce((a,b)=>b.confidence>a.confidence?b:a);
  return{symbol,stale:false,ageSec,candles,price:last.c,regime,models,best,quality,features:{ema9:e9,ema21:e21,rsi14:r,volatility:vol,recentHigh:hi,recentLow:lo,candleQuality:quality.score,missingBars:quality.missingBars,lastClosedTs:quality.lastClosedTs}};
}

function make(key,name,buyScore){const p=clamp(buyScore/100,.05,.95);return makeProb(key,name,p)}
function makeProb(key,name,buyProb){const direction=buyProb>=.5?"BUY":"SELL",confidence=direction==="BUY"?buyProb:1-buyProb;return{key,name,direction,confidence,margin:Math.round(Math.abs(buyProb-.5)*200),buyScore:Math.round(buyProb*100),sellScore:Math.round((1-buyProb)*100)}}
function ema(v,p){const k=2/(p+1),out=[];let prev=v[0];for(let i=0;i<v.length;i++){prev=i?v[i]*k+prev*(1-k):v[i];out.push(prev)}return out}
function rsi(v,p){if(v.length<=p)return 50;let g=0,l=0;for(let i=v.length-p;i<v.length;i++){const d=v[i]-v[i-1];if(d>0)g+=d;else l-=d}if(!l)return 100;const rs=(g/p)/(l/p);return 100-100/(1+rs)}
function returns(v){const a=[];for(let i=1;i<v.length;i++)a.push(v[i]/v[i-1]-1);return a}
function std(v){if(!v.length)return 0;const m=v.reduce((a,b)=>a+b,0)/v.length;return Math.sqrt(v.reduce((a,b)=>a+(b-m)**2,0)/v.length)}
function clamp(n,a,b){return Math.max(a,Math.min(b,n))}
