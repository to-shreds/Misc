import { createHandler } from '../api/assist.mjs';
const required=['OPENROUTER_API_KEY','ONEMIN_API_KEY','AI_ACCESS_TOKEN'];
if(required.some(k=>!process.env[k])){console.error('SMOKE: required build variables unavailable');process.exit(1);}
const result={statusCode:0,value:null,setHeader(){},status(n){this.statusCode=n;return this;},json(v){this.value=v;return this;},end(){return this;}};
try{
  await createHandler()({method:'POST',headers:{authorization:'Bearer '+process.env.AI_ACCESS_TOKEN},body:{task:'media',instruction:'Set the output format to GIF. Leave all other settings unchanged.',context:''}},result);
  if(result.statusCode!==200||result.value?.result?.settings?.outKind!=='gif'){console.error('SMOKE: gateway live request did not produce expected settings; HTTP '+result.statusCode);process.exit(1);}
  console.log('SMOKE: live authenticated synthetic GIF configuration passed; provider='+result.value.provider+'; model='+String(result.value.model).replace(/[^a-zA-Z0-9_./:-]/g,'')+'; total_tokens='+(result.value.usage?.total_tokens??'unavailable'));
}catch(e){console.error('SMOKE: live request failed');process.exit(1);}
