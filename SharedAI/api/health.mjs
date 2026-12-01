// Non-sensitive configuration check; never returns values or contacts a provider.
export default function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method!=='GET')return res.status(405).json({error:'Use GET.'});
  const configured = key => typeof process.env[key]==='string' && process.env[key].trim().length>0;
  const openRouter=configured('OPENROUTER_API_KEY');
  const oneMin=configured('ONEMIN_API_KEY');
  const accessToken=configured('AI_ACCESS_TOKEN') && process.env.AI_ACCESS_TOKEN.length>=24;
  return res.status(200).json({service:'jon-apps-ai',ready:accessToken&&openRouter&&oneMin,openRouter,oneMin,accessToken});
}
