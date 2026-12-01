/* Shared personal AI client. No provider keys; only per-request personal token. */
(function(root){
'use strict';
const ENDPOINT='https://jon-apps-ai.vercel.app/api/assist';
const TOKEN_KEY='personal-ai-access-token-v1';
const MAX_SOURCE=100000;
function el(tag,txt,attrs={}){
 const n=document.createElement(tag);if(txt!==undefined)n.textContent=txt;
 for(const [key,val] of Object.entries(attrs)){if(key==='style')n.style.cssText=val;else n.setAttribute(key,val);}
 return n;
}
async function request({task,instruction,context='',consent=false,token,signal}){
 if(!token||token.length<24)throw Error('Enter the personal AI access token from Vercel.');
 if(!instruction.trim()||instruction.length>2500)throw Error('Enter an instruction of 1 to 2500 characters.');
 if(context.length>MAX_SOURCE)throw Error('The selected source exceeds 100,000 characters. Select a smaller portion.');
 const response=await fetch(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({task,instruction,context,consent}),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal});
 let data;try{data=await response.json()}catch(_){throw Error('The AI service returned an unreadable response.');}
 if(!response.ok)throw Error(typeof data.error==='string'?data.error:'AI request failed ('+response.status+').');
 if(!data||!data.result||typeof data.result!=='object')throw Error('The AI service returned an invalid result.');
 return data;
}
function remembered(){try{return sessionStorage.getItem(TOKEN_KEY)||'';}catch(_){return '';}}
function remember(value){try{if(value)sessionStorage.setItem(TOKEN_KEY,value);else sessionStorage.removeItem(TOKEN_KEY);}catch(_){}}
function open(options){
 if(document.getElementById('personal-ai-dialog'))return;
 const dlg=el('dialog',undefined,{id:'personal-ai-dialog',style:'position:fixed;inset:auto;top:50%;left:50%;transform:translate(-50%,-50%);margin:0;width:min(94vw,620px);max-height:90dvh;overflow:auto;box-sizing:border-box;padding:18px;border:1px solid #78838f;border-radius:14px;background:#17202a;color:#f4f6f8;box-shadow:0 14px 60px #0008;font:15px system-ui,sans-serif;z-index:2147483646;text-align:left'});
 const block=(tag,txt,attrs={})=>{const n=el(tag,txt,attrs);dlg.append(n);return n;};
 const fieldStyle='display:block;width:100%;box-sizing:border-box;margin:6px 0 13px;padding:10px;background:#0d141e;color:#fff;border:1px solid #7e8b9c;border-radius:7px;font:inherit;';
 const btnStyle='border:1px solid #77889b;border-radius:8px;padding:9px 13px;background:#26364a;color:#fff;font:600 14px system-ui;cursor:pointer;';
 const label=(txt,forId)=>block('label',txt,{for:forId,style:'display:block;font-weight:650;margin-top:10px'});
 block('h2',options.title||'AI assistant',{style:'font:650 21px system-ui;margin:0 0 8px'});
 block('p',options.note||'Describe the settings you want. Only the instruction and the shown context are sent to the configured external AI providers. Review the result before applying it.',{style:'line-height:1.45;margin:0 0 12px'});
 label('Instruction','personal-ai-instruction');
 const instruction=block('textarea',undefined,{id:'personal-ai-instruction',rows:'4',maxlength:'2500',placeholder:options.placeholder||'Describe what you want…',style:fieldStyle});
 if(options.initial)instruction.value=options.initial;
 let source=null;
 if(options.source!==undefined){
  label('Source to send (review and edit first)','personal-ai-source');
  source=block('textarea',undefined,{id:'personal-ai-source',rows:'7',style:fieldStyle+'font:12px monospace;white-space:pre-wrap;'});
  source.value=typeof options.source==='string'?options.source:'';
  const sourceCount=block('small','',{style:'display:block;color:#b8c5d4;margin-top:-8px;'});
  const update=()=>sourceCount.textContent=source.value.length.toLocaleString()+' characters (limit 100,000)';
  source.addEventListener('input',update);update();
 }
 label(options.parentOnly?'Parent AI access token (not saved)':'Personal AI access token','personal-ai-token');
 const token=block('input',undefined,{id:'personal-ai-token',type:'password',autocomplete:'off',maxlength:'260',style:fieldStyle});
 if(!options.parentOnly)token.value=remembered();
 const rememberBox=el('input',undefined,{type:'checkbox',id:'personal-ai-remember'}),rememberLabel=el('label',' Remember for this browser tab',{for:'personal-ai-remember',style:'display:block;margin:0 0 10px;'});
 if(!options.parentOnly){rememberBox.checked=!!token.value;rememberLabel.prepend(rememberBox);dlg.append(rememberLabel);}
 let consent=null;
 if(options.requireConsent||options.parentOnly){
  consent=el('input',undefined,{type:'checkbox',id:'personal-ai-consent'});
  const check=el('label',options.parentOnly?' I am an adult and authorize sending this game setup instruction.':' I reviewed the source and instruction. Neither contains PHI, confidential information, credentials or other sensitive personal data.',{for:'personal-ai-consent',style:'display:block;margin:10px 0;line-height:1.45;'});
  check.prepend(consent);dlg.append(check);
 }
 const row=block('div',undefined,{style:'display:flex;flex-wrap:wrap;gap:8px;margin:14px 0;'});
 const generate=el('button','Generate',{type:'button',style:btnStyle+'background:#245f72;'}),apply=el('button',options.applyLabel||'Apply settings',{type:'button',style:btnStyle}),copy=el('button','Copy result',{type:'button',style:btnStyle}),close=el('button','Close',{type:'button',style:btnStyle});
 row.append(generate);
 if(options.apply)row.append(apply);row.append(copy);
 row.append(close);apply.disabled=true;copy.disabled=true;
 const status=block('p','',{role:'status','aria-live':'polite',style:'line-height:1.4;min-height:1.4em;margin:4px 0;'});
 const output=block('pre','',{style:'font:13px system-ui;white-space:pre-wrap;overflow-wrap:anywhere;background:#0d141e;border-radius:7px;padding:10px;max-height:34dvh;overflow:auto;text-align:left;'});
 let pending=null,valid=null,serial=0;
 function invalidate(){
  serial++;if(pending){pending.abort();pending=null;}
  valid=null;apply.disabled=true;copy.disabled=true;generate.disabled=false;status.textContent='';output.textContent='';
  if(consent)consent.checked=false;
 }
 instruction.addEventListener('input',invalidate);token.addEventListener('input',invalidate);if(source)source.addEventListener('input',invalidate);
 if(consent)consent.addEventListener('change',()=>{if(!consent.checked){invalidate();}});
 generate.addEventListener('click',async()=>{
  if(pending)return;
  if(consent&&!consent.checked){status.textContent='Confirm the notice before sending.';return;}
  let context='';
  try{context=source?source.value:typeof options.context==='function'?String(options.context()||''):String(options.context||'');}
  catch(e){status.textContent=e.message;return;}
  valid=null;apply.disabled=true;copy.disabled=true;generate.disabled=true;status.textContent='Requesting settings…';output.textContent='';
  if(!options.parentOnly){if(rememberBox.checked)remember(token.value);else remember('');}
  const seq=++serial,controller=new AbortController();pending=controller;
  try{
   const data=await request({task:options.task,instruction:instruction.value,context,consent:!!consent?.checked,token:token.value,signal:controller.signal});
   if(seq!==serial||!dlg.isConnected)return;
   const result=options.validate?options.validate(data.result):data.result;
   if(!result)throw Error('The returned settings were invalid for this app.');
   valid=result;output.textContent=options.format?options.format(result):typeof result.answer==='string'?result.answer:JSON.stringify(result,null,2);
   const count=Number.isFinite(data.usage?.total_tokens)?' · '+data.usage.total_tokens+' tokens':'';
   status.textContent='From '+(data.provider||'AI')+count+'. '+(options.apply?'Review the proposal, then apply.':'Result ready.');
   apply.disabled=!options.apply||(options.canApply&&!options.canApply(result));copy.disabled=false;
  }catch(e){if(seq===serial&&dlg.isConnected)status.textContent=e.name==='AbortError'?'Request cancelled.':e.message||'AI service unavailable.';}
  finally{if(seq===serial){pending=null;generate.disabled=false;}}
 });
 apply.addEventListener('click',()=>{if(!valid)return;try{options.apply(valid);dlg.close();}catch(e){status.textContent=e.message||'The settings could not be applied.';}});
 copy.addEventListener('click',async()=>{if(!valid)return;try{await navigator.clipboard.writeText(output.textContent);status.textContent='Copied.';}catch(_){status.textContent='Select the result text to copy it.';}});
 close.addEventListener('click',()=>dlg.close());
 dlg.addEventListener('close',()=>{if(pending)pending.abort();token.value='';dlg.remove();if(typeof options.onClose==='function')options.onClose();});
 document.body.append(dlg);try{dlg.showModal();}catch(_){dlg.setAttribute('open','');}
 instruction.focus();
}
root.PersonalAI=Object.freeze({open,request,MAX_SOURCE,ENDPOINT});
})(window);
