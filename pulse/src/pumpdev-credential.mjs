// Parse only the supplied data credential. Never change the feed destination or
// expose the value in diagnostics. Authentication/plan entitlement stays remote.
export function parsePumpDevCredential(value = '') {
  const invalid = () => ({key:'',inputKind:'INVALID',error:'PUMPDEV_API_KEY_INVALID'});
  if(typeof value !== 'string' || value.length > 4096 || /[\r\n]/.test(value))return invalid();
  let key = value.trim(), inputKind = 'RAW_KEY';
  if(!key)return {key:'',inputKind:'ABSENT',error:null};
  if((key.startsWith('"')&&key.endsWith('"'))||(key.startsWith("'")&&key.endsWith("'"))) {
    key=key.slice(1,-1).trim();inputKind='QUOTED_KEY';
  }
  if(/^[a-z][a-z\d+.-]*:\/\//i.test(key)) {
    let url;
    try{url=new URL(key);}catch{return invalid();}
    if(url.protocol!=='wss:'||url.hostname!=='pumpdev.io'||url.port||url.pathname!=='/ws'||
      url.username||url.password||url.hash||url.searchParams.getAll('key').length!==1||
      [...url.searchParams.keys()].some(k=>k!=='key'))return invalid();
    key=url.searchParams.get('key');inputKind='WEBSOCKET_URL';
  }
  if(!key||/[\s"'`<>]/.test(key)||key.includes('://')||key.startsWith('PULSE_PUMPDEV_API_KEY=')||
    /^(YOUR_API_KEY|YOUR_KEY|SEU_API_KEY|SUA_CHAVE|YOUR_KEY_HERE)$/i.test(key))return invalid();
  return {key,inputKind,error:null};
}
