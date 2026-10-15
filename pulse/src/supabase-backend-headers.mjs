// Secret API keys are not JWTs: send them only on apikey. Keep the legacy
// JWT backend-key path compatible without logging or decoding credentials.
export function supabaseBackendHeaders(value){
 const key=typeof value==='string'?value.trim():'';
 if(!key||/[\r\n]/.test(key))throw new Error('SUPABASE_BACKEND_KEY_INVALID');
 if(key.startsWith('sb_publishable_'))throw new Error('SUPABASE_BACKEND_KEY_MUST_BE_PRIVATE');
 return key.startsWith('sb_secret_')?{apikey:key}:{apikey:key,Authorization:`Bearer ${key}`};
}
