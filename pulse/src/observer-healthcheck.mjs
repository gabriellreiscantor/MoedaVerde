// Container liveness only. Never invokes the feed, database or a trade API.
const raw=String(process.env.PORT??process.env.PULSE_HEALTH_PORT??'8080');
const port=/^\d{1,5}$/.test(raw)?Number(raw):NaN;
try{
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('invalid');
 const host=process.env.PULSE_HEALTH_HOST??'0.0.0.0';
 if(!['0.0.0.0','127.0.0.1','::','::1'].includes(host))throw Error('invalid');
 const address=host==='::1'?'[::1]':'127.0.0.1';
 const r=await fetch(`http://${address}:${port}/health/live`,{signal:AbortSignal.timeout(2000)});
 const body=await r.json();
 if(r.status!==200||body.version!=='PULSE_OBSERVER_HEALTH_V1'||body.status!=='LIVE'||body.real_orders_enabled!==false)throw Error('unhealthy');
}catch{console.error('OBSERVER_LIVENESS_CHECK_FAILED');process.exitCode=1;}
