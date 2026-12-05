import { FREE_RELAY } from "../free-router.mjs";
import { createHash, timingSafeEqual } from 'node:crypto';
import { routingCall } from '../lib-routing.mjs';

function authenticated(header, secret){
  if(typeof secret!=='string'||secret.length<32||typeof header!=='string'||header.length>300)return false;
  const hash=value=>createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(header),hash('Bearer '+secret));
}

export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method!=='GET')return res.status(405).json({error:'Use GET.'});
  const configured=key=>typeof process.env[key]==='string'&&process.env[key].trim().length>0;
  const freeRelay=process.env.ROUTING_FREE_TOKEN;
  const openRouter=configured('OPENROUTER_API_KEY')||!!freeRelay;
  const oneMin=configured('ONEMIN_API_KEY');
  const accessToken=configured('AI_ACCESS_TOKEN')&&process.env.AI_ACCESS_TOKEN.length>=24;
  const token=process.env.ROUTING_SERVICE_TOKEN;
  const data={service:'jon-apps-ai',ready:accessToken&&openRouter&&oneMin,openRouter,oneMin,accessToken,routing:!!token};
  if(authenticated(req.headers.authorization,token)){
    const status=async(url,key)=>{
      if(!key)return null;
      try{
        const response=await fetch(url,{redirect:'error',headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(3500)});
        await response.body?.cancel();
        return response.status;
      }catch{return null;}
    };
    const freeStatus=async()=>{
      if(!freeRelay)return status('https://openrouter.ai/api/v1/key',process.env.OPENROUTER_API_KEY);
      try{
        const response=await fetch(FREE_RELAY,{redirect:'error',headers:{Authorization:'Bearer '+freeRelay},signal:AbortSignal.timeout(5500)});
        if(!response.ok)return response.status;
        return (await response.json()).status??null;
      }catch{return null;}
    };
    const [media,openRouterStatus,oneMinStatus]=await Promise.all([
      routingCall(token,'policy','media').catch(()=>null),
      freeStatus(),
      status('https://api.1min.ai/openai/v1/models',process.env.ONEMIN_API_KEY),
    ]);
    data.check={media,openRouterStatus,oneMinStatus,openRouterSource:freeRelay?'TorBox server key':'SharedAI key'};
  }
  return res.status(200).json(data);
}
