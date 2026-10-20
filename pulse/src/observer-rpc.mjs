import {supabaseBackendHeaders} from './supabase-backend-headers.mjs';

export async function observerRpc(config,name,body,{request=fetch}={}){
  let response;
  try{
    response=await request(`${config.supabaseUrl}/rest/v1/rpc/${name}`,{
      method:'POST',headers:{'Content-Type':'application/json',...supabaseBackendHeaders(config.supabaseBackendKey)},
      body:JSON.stringify(body),signal:AbortSignal.timeout(5000)
    });
  }catch{throw new Error('OBSERVER_RPC_UNAVAILABLE');}
  if(!response.ok){
    let code;
    try{const data=await response.json();if(['OBSERVER_LEASE_NOT_HELD','OBSERVER_IDENTITY_CONFLICT','OBSERVER_BATCH_CONFLICT'].includes(data?.message))code=data.message;}catch{}
    throw new Error(code??`OBSERVER_RPC_HTTP_${Number(response.status)||0}`);
  }
  try{return await response.json();}catch{throw new Error('OBSERVER_RPC_INVALID_RESPONSE');}
}
