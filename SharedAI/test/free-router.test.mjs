import test from 'node:test';
import assert from 'node:assert/strict';
import {arcadeFreeRequest,ARCADE_FREE_MODEL} from '../free-router.mjs';
const env={OPENROUTER_API_KEY:'fixture',ONEMIN_API_KEY:'never'};
const body={messages:[{role:'user',content:'fixture'}],max_tokens:100,temperature:0};
test('preferred tested model and fallback are both free and prohibit training collection',async()=>{
 const calls=[];
 const result=await arcadeFreeRequest(env,async(url,opts)=>{assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');const payload=JSON.parse(opts.body);calls.push(payload);return calls.length===1?Response.json({error:{code:404}},{status:404}):Response.json({choices:[],usage:{cost:0}})},body,1000);
 assert.equal(result.status,200);assert.deepEqual(calls.map(x=>x.model),[ARCADE_FREE_MODEL,'openrouter/free']);assert.ok(calls.every(x=>x.provider.data_collection==='deny'&&x.provider.max_price.prompt===0&&x.provider.max_price.completion===0));
});
test('refusal or nonzero cost must never cause alternate free call',async()=>{
 for(const error of ['content_filter','nonzero_free_cost']){
  let calls=0;const res=await arcadeFreeRequest(env,async()=>{calls++;return Response.json({error:{code:error}},{status:502})},body,1000);assert.equal(res.status,502);assert.equal(calls,1);
 }
});
