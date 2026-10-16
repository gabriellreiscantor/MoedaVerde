import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PumpDevListener } from "./src/pumpdev-listener.mjs";
import { normalizePumpDevTrade } from "./src/normalize.mjs";

const a = "A".repeat(40), b = "B".repeat(40), c = "C".repeat(40);
class FakeSocket extends EventEmitter {
  static OPEN=1;
  static sockets=[];
  constructor(url) {
    super(); this.url=url;this.readyState=0;this.sent=[];FakeSocket.sockets.push(this);
  }
  send(data){this.sent.push(JSON.parse(data));}
  open(){this.readyState=1;this.emit("open");this.message({type:'connectionStatus',connected:true});}
  message(raw){this.emit("message",JSON.stringify(raw));}
  ack(){const last=this.sent.at(-1);this.message({type:last.method==='subscribeAccountTrade'?'subscribed':'unsubscribed',...last});}
  ping(){this.emit("pong");}
  terminate(){this.close();}
  close(){if(this.readyState===3)return;this.readyState=3;this.emit("close",1000);}
}
const config={walletMap:new Map()};
const make=onTrade=>new PumpDevListener(config,onTrade,{Socket:FakeSocket});
const tx=(wallet,signature)=>({
  mint:"MintAddress".padEnd(38,"A"),traderPublicKey:wallet,
  signature,txType:"buy",quoteMint:"So11111111111111111111111111111111111111112",
  solAmount:0.25,vSolInBondingCurve:30e9,vTokensInBondingCurve:1e14
});

test("valid PumpDev event preserves wallet, raw reserves and provider",()=>{
  const t=normalizePumpDevTrade(tx(a,"sig1"),1000);
  assert.equal(t.provider,"pumpdev");assert.equal(t.wallet,a);
  assert.equal(t.raw.vSolInBondingCurve,30e9);
  assert.equal(t.side,"BUY");
});

test("observer subscribes only configured wallets and filters unsolicited events",()=>{
  const seen=[],listener=make(ev=>seen.push(ev));
  listener.updateWallets([a,b]);listener.start();
  const ws=FakeSocket.sockets.at(-1);ws.open();
  assert.equal(ws.url,"wss://pumpdev.io/ws");
  assert.deepEqual(ws.sent[0],{method:"subscribeAccountTrade",keys:[a,b]});
  ws.ack();
  ws.message(tx(c,"sig-ignored"));ws.message(tx(a,"sig-seen"));
  assert.equal(seen.length,1);assert.equal(seen[0].wallet,a);
  assert.equal(listener.stats.ignored,1);
  listener.close();
});

test("wallet rotation unsubscribes old names before subscribe new",()=>{
  const l=make(()=>{});l.updateWallets([a,b]);l.start();
  const ws=FakeSocket.sockets.at(-1);ws.open();
  ws.ack();
  l.updateWallets([b,c]);
  assert.equal(ws.sent.length,2,'replacement must wait for the unsubscribe ACK');
  ws.ack();
  assert.deepEqual(ws.sent.slice(1),[
    {method:"unsubscribeAccountTrade",keys:[a]},
    {method:"subscribeAccountTrade",keys:[c]}
  ]);
  l.close();
});

test("invalid wallet or more than five wallets fail closed",()=>{
  const l=make(()=>{});
  assert.throws(()=>l.updateWallets(["bad"]),Error);
  assert.throws(()=>l.updateWallets(Array.from({length:6},(_,i)=>String(i+1).repeat(40))),RangeError);
  l.close();
});

test("provider control errors are not normalized into wallet trades",()=>{
  let n=0;const l=make(()=>n++);l.updateWallets([a]);l.start();
  const ws=FakeSocket.sockets.at(-1);ws.open();
  ws.message({type:"error",message:"rate limited"});
  assert.equal(n,0);assert.equal(l.stats.control_errors,1);
  l.close();
});

test("disconnection schedules bounded reconnect and stop cancels restart",()=>{
  const l=make(()=>{});l.updateWallets([a]);l.start();
  const ws=FakeSocket.sockets.at(-1);ws.open();ws.close();
  assert.equal(l.stats.connected,false);
  assert.equal(l.stats.reconnects,1);
  assert.ok(l.reconnectTimer!=null);
  l.close();
  assert.equal(l.reconnectTimer,null);
});

