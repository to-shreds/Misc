import test from 'node:test';
import assert from 'node:assert/strict';
import {FEATURES,makeRouting} from '../lib/routing.mjs';
import {createRoutingHandler} from '../api/routing.mjs';
import {memoryStore} from './storage-fixture.mjs';
const env={VERCEL_ENV:'production',OPENAI_API_KEY:'fixture-provider',ROUTING_ADMIN_TOKEN:'a'.repeat(64),ROUTING_SHARED_TOKEN:'s'.repeat(64),ROUTING_TORBOX_TOKEN:'t'.repeat(64)};
const at=Date.parse('2026-12-07T16:00:00Z');
const response=()=>Response.json({status:'completed',usage:{input_tokens:20,output_tokens:20},output:[{type:'message',content:[{type:'output_text',text:'synthetic fixture'}]}]});
const start=(options={})=>makeRouting({store:memoryStore(),env,now:()=>at,fetcher:async()=>response(),...options});
test('crossword is a distinct private SharedAI feature with all managed provider orders',async()=>{
  assert.equal(FEATURES['crossword-themes'].client,'shared'); assert.equal(FEATURES['crossword-themes'].choices.length,16);
  const routing=start(); const before=await routing.status();
  assert.deepEqual((await routing.policy('crossword-themes')).order,['openrouter','1min']);
  assert.ok(before.modelFeatures.openai.includes('crossword-themes')); assert.ok(before.modelFeatures['1min'].includes('crossword-themes')); assert.ok(before.modelFeatures.openrouter.includes('crossword-themes'));
  await routing.save({revision:before.revision,feature:'crossword-themes',route:{strategy:'paused',model:'gpt-6-luna'}});
  assert.deepEqual((await routing.policy('crossword-themes')).order,[]);
  assert.deepEqual((await routing.policy('media')).order,['openrouter','1min']);
});
test('crossword direct OpenAI calls share the existing monthly budget and provider switch',async()=>{
  const routing=start(); await routing.save({revision:0,feature:'crossword-themes',route:{strategy:'openai-only',model:'gpt-6-luna'}});
  const input={messages:[{role:'user',content:'Synthetic theme test.'}],maxTokens:200};
  await routing.openAI('crossword-themes',input); const spent=(await routing.status()).budget.spentMicros; assert.ok(spent>0);
  await routing.save({revision:1,providerToggle:{provider:'openai',enabled:false}});
  await assert.rejects(routing.openAI('crossword-themes',input),{code:'openai_disabled'}); assert.equal((await routing.status()).budget.spentMicros,spent);
});
test('crossword routing cannot use another app credential or public Arcade quota endpoints',async()=>{
  const routing=start(), handler=createRoutingHandler({env,getRouting:()=>routing});
  async function call(action,token) {const res={setHeader(){},status(code){this.code=code;return this;},json(value){this.value=value;return this;}};await handler({method:'POST',headers:{authorization:'Bearer '+token},body:{action,feature:'crossword-themes'}},res);return res;}
  assert.equal((await call('policy',env.ROUTING_SHARED_TOKEN)).code,200);
  assert.equal((await call('policy',env.ROUTING_TORBOX_TOKEN)).code,403);
  assert.equal((await call('claim-arcade-free',env.ROUTING_SHARED_TOKEN)).code,403);
  assert.equal((await call('claim-arcade-provider',env.ROUTING_SHARED_TOKEN)).code,403);
});
