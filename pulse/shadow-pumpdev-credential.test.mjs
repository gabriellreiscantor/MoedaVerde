import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {parsePumpDevCredential} from './src/pumpdev-credential.mjs';
import {PumpDevListener} from './src/pumpdev-listener.mjs';
import {inspectObserverDeployment} from './src/observer-service.mjs';

const secret='fixture+data-key=/not-live';
const url='wss://pumpdev.io/ws?'+new URLSearchParams({key:secret});
test('a bare data key or its copied quotes preserve the exact opaque credential',()=>{
  assert.deepEqual(parsePumpDevCredential(' '+secret+' '),{key:secret,inputKind:'RAW_KEY',error:null});
  for(const quote of ['"',"'"])assert.deepEqual(parsePumpDevCredential(quote+secret+quote),
    {key:secret,inputKind:'QUOTED_KEY',error:null});
  assert.deepEqual(parsePumpDevCredential(),{key:'',inputKind:'ABSENT',error:null});
});
test('the official Solana WebSocket URL extracts and decodes only its key parameter',()=>{
  assert.deepEqual(parsePumpDevCredential(url),{key:secret,inputKind:'WEBSOCKET_URL',error:null});
});
test('other destinations, duplicate parameters, fragments, userinfo and malformed inputs fail without echo',()=>{
  for(const value of ['https://pumpdev.io/ws?key='+secret,'wss://rhc.pumpdev.io/ws?key='+secret,
    'wss://pumpdev.io.example/ws?key='+secret,'wss://pumpdev.io/other?key='+secret,
    'wss://user:pass@pumpdev.io/ws?key='+secret,url+'&key=duplicate',url+'&other=x',
    url+'#fragment','wss://pumpdev.io/ws','YOUR_API_KEY','PULSE_PUMPDEV_API_KEY='+secret,
    secret+'\n','x'.repeat(4097),42]) {
    const parsed=parsePumpDevCredential(value);
    assert.equal(parsed.error,'PUMPDEV_API_KEY_INVALID');assert.equal(parsed.key,'');
    assert.equal(JSON.stringify(parsed).includes(secret),false);
  }
});
test('a copied URL is never used as the socket address and still waits for positive auth',t=>{
  class Socket extends EventEmitter {
    static OPEN=1;
    constructor(address){super();this.address=address;this.readyState=0;this.sent=[];}
    send(value){this.sent.push(JSON.parse(value));}
    close(){this.readyState=3;this.emit('close');}
    terminate(){this.close();}
  }
  const listener=new PumpDevListener({pumpDevApiKey:url},()=>{},{Socket});
  t.after(()=>listener.close());listener.start();const socket=listener.ws;
  socket.readyState=1;socket.emit('open');
  assert.equal(socket.address,'wss://pumpdev.io/ws');
  assert.deepEqual(socket.sent,[{method:'auth',key:secret}]);
  assert.equal(listener.capacity,0);assert.equal(listener.state().credentialInput,'WEBSOCKET_URL');
  assert.equal(JSON.stringify(listener.state()).includes(secret),false);
  socket.emit('message',JSON.stringify({type:'auth',status:'free',tier:'anonymous'}));
  assert.equal(listener.capacity,0);assert.equal(listener.authState,'AUTH_REJECTED');
});
test('deployment inspection describes format without returning the key or asserting validity with the provider',()=>{
  const result=inspectObserverDeployment({PULSE_PUMPDEV_API_KEY:url});
  assert.equal(result.pumpdev_credential_input,'WEBSOCKET_URL');
  assert.equal(result.credentials_authenticated,false);assert.equal(JSON.stringify(result).includes(secret),false);
  assert.ok(inspectObserverDeployment({PULSE_PUMPDEV_API_KEY:url},{mock:true}).blockers.includes('MOCK_PROVIDER_KEY_PROHIBITED'));
  assert.ok(inspectObserverDeployment({PULSE_PUMPDEV_API_KEY:'YOUR_API_KEY'}).blockers.includes('PUMPDEV_API_KEY_INVALID'));
});
