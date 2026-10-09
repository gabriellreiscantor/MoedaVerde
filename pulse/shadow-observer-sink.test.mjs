import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AsyncColdSink } from "./src/sink.mjs";

test("remote HTTP failure does not duplicate local shadow event on retry",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"pulse-sink-"));
  const originalFetch=globalThis.fetch;
  let attempts=0, sink;
  try{
    globalThis.fetch=async()=>{
      attempts++;
      return {ok:attempts>1,status:attempts>1?201:503};
    };
    sink=new AsyncColdSink({
      eventLogPath:join(dir,"events.jsonl"),
      supabaseUrl:"https://example.supabase.co",
      supabaseBackendKey:"fake-test-key",
      userId:"11111111-2222-4333-8444-555555555555",
    });
    // Directly queue one item to avoid any scheduler races in this test.
    sink.queue.push({kind:"event",event:{
      provider:"pumpdev",signature:"abc",wallet:"A".repeat(40),
      mint:"M".repeat(40),side:"BUY",solAmount:.1,tokenAmount:1,
      pool:null,receivedTsMs:1000,sourceEventTsMs:null,
      sourceToReceivedMs:null,raw:{mint:"M".repeat(40)}
    }});
    await sink.flush();
    assert.equal(sink.stats.errors,1);
    assert.equal(sink.stats.written,1);
    assert.equal(sink.queue.length,1);
    clearTimeout(sink.retryTimer);sink.retryTimer=null;
    await sink.flush();
    assert.equal(sink.queue.length,0);
    assert.equal(sink.stats.written,1);
    assert.equal(sink.stats.remoteWritten,1);
    const file=await readFile(join(dir,"events.jsonl"),"utf8");
    assert.equal(file.trim().split("\n").length,1);
  } finally {
    if(sink?.retryTimer)clearTimeout(sink.retryTimer);
    globalThis.fetch=originalFetch;
    await rm(dir,{recursive:true,force:true});
  }
});
