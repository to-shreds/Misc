import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createBlobRoutingStore } from "../lib/routing-store.mjs";
import { makeRouting } from "../lib/routing.mjs";
import { BlobPreconditionFailedError } from "@vercel/blob";

const payload = {format:1,revision:17,routes:{"arcade-game-bot":{strategy:"paused",model:"gpt-6-luna"}},history:[],grant:null,spentMicros:42,pending:{},metrics:{}};
const response = (state,etag) => ({statusCode:200,stream:new Response(JSON.stringify(state)).body,blob:{etag}});

test("read pairs the current body with its own ETag, no separate metadata fetch", async()=>{
  const calls=[];
  const store=createBlobRoutingStore("test",{
    get:async(path,opts)=>{calls.push({path,opts});return response(payload,'"current"')},
    put:async(path,body,opts)=>{calls.push({path,body,opts});}
  });
  const read=await store.read();
  assert.deepEqual(read.state,payload);assert.equal(read.etag,'"current"');
  assert.equal(calls[0].path,"routing/production-v1.json");assert.equal(calls[0].opts.useCache,false);
  assert.equal(await store.write({...read.state,revision:18},read.etag),true);
  assert.equal(calls[1].opts.ifMatch,'"current"');assert.equal(calls[1].opts.allowOverwrite,true);
  assert.equal(JSON.parse(calls[1].body).spentMicros,42);
});

test("nonexistent state initializes without overwrite; malformed results fail closed",async()=>{
  let opts;
  const store=createBlobRoutingStore("test",{get:async()=>null,put:async(_p,_b,o)=>{opts=o}});
  assert.equal(await store.read(),null);
  assert.equal(await store.write(payload,null),true);
  assert.equal(opts.allowOverwrite,false);assert.equal(opts.ifMatch,undefined);
  for(const blob of [{statusCode:304,stream:null,blob:{etag:'"x"'}},response(payload,undefined),undefined]){
    const invalid=createBlobRoutingStore("test",{get:async()=>blob});
    await assert.rejects(invalid.read(),{code:"storage_invalid"});
  }
});

test("CAS conflict retries with latest body without erasing policy or usage",async()=>{
  let state=structuredClone(payload),etag='"v1"',reads=0,writes=0;
  const sdk={
    get:async()=>{reads++;return response(state,etag)},
    put:async(_path,body,opts)=>{
      writes++;
      if(writes===1){state={...state,spentMicros:100};etag='"v2"';throw new BlobPreconditionFailedError()}
      assert.equal(opts.ifMatch,etag);state=JSON.parse(body);etag='"v3"';
    }
  };
  const routing=makeRouting({store:createBlobRoutingStore("test",sdk),env:{},now:()=>1796518000000});
  assert.deepEqual(await routing.claimArcadeFree("arcade-memory"),{ok:true});
  assert.equal(reads,2);assert.equal(writes,2);assert.equal(state.spentMicros,100);
  assert.equal(state.routes["arcade-game-bot"].strategy,"paused");
  assert.equal(state.arcadeFreeClaims.length,1);
  await assert.rejects(routing.claimArcadeFree("arcade-game-bot"),{code:"arcade_free_disabled"});
  assert.equal(writes,2);
});

test("production weak ETag is normalized only after verifying the exact body hash", async()=>{
 const tag='"'+createHash("md5").update(JSON.stringify(payload)).digest("hex")+'"';
 let conditional;
 const store=createBlobRoutingStore("fixture",{get:async()=>response(payload,"W/"+tag),put:async(_p,_b,o)=>{conditional=o.ifMatch}});
 const read=await store.read();assert.equal(read.etag,tag);assert.deepEqual(read.state,payload);
 assert.equal(await store.write(payload,read.etag),true);assert.equal(conditional,tag);
 for(const wrong of ['W/"00000000000000000000000000000000"','W/"opaque"']){
  await assert.rejects(createBlobRoutingStore("fixture",{get:async()=>response(payload,wrong)}).read(),{code:"storage_invalid"});
 }
});
