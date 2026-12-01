/* Pongbot Drill Studio schema, validation, import and serialization. */
const Core = (function createCore(){
  const sports={Padel:[["padelDefault","Padel"]],Tennis:[["standard","Standard tennis"],["safeRed","Red"],["safeOrange","Orange"],["safeGreen","Green"]],Pickleball:[["40_holes","40-hole"],["26_holes","26-hole"]]};
  const clone=x=>JSON.parse(JSON.stringify(x));
  const isObj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
  const bounds=s=>({speed:[0,10,.5],rotationSpeed:[0,10,.5],rotateType:[0,2,1],arc:[0,100,1],dropPoint:[-10,10,.5],intervalTime:[s==="Pickleball"?1:1.5,12,.5],repeatNum:[1,10,1]});
  const label={speed:"Speed",rotationSpeed:"Spin strength",rotateType:"Spin code",arc:"Arc",dropPoint:"Drop point",intervalTime:"Feed time (seconds)",repeatNum:"Repetitions"};
  const templates=[
    {name:"Moderate feed",speed:8,arc:37,dropPoint:0,rotationSpeed:0,rotateType:0,intervalTime:3,repeatNum:1},
    {name:"High arc",speed:4.5,arc:100,dropPoint:0,rotationSpeed:0,rotateType:2,intervalTime:3.5,repeatNum:1},
    {name:"Mixed feed",speed:6.5,arc:43,dropPoint:0,rotationSpeed:0,rotateType:0,intervalTime:2.5,repeatNum:1}
  ];
  function shot(t=0,patch={}){
    const p=templates[t]||templates[0];
    const {name,...values}=p;
    return {...values,customMode:"pro",leftRightKeepTime:0,pointXy:{x:0,y:0},tag:"",tagCode:"",...patch};
  }
  function fresh(sport="Padel"){return {format:"pongbot-drill-studio/1",name:"New drill",sport,ballType:sports[sport][0][0],position:sport==="Padel"?103:null,model:"AURA",productSeries:"A28",modeValue:0,notes:"",shots:[shot()]};}
  function validate(d){
    const errors=[];
    if(!isObj(d))return ["Invalid drill object."];
    if(typeof d.name!=="string"||!d.name.trim()||d.name.length>120)errors.push("Name must be 1–120 characters.");
    if(!Object.hasOwn(sports,d.sport)||!sports[d.sport].some(x=>x[0]===d.ballType))errors.push("Invalid sport or ball type.");
    if(d.model!=="AURA"||d.productSeries!=="A28")errors.push("Only Aura A28 is supported in this release.");
    if(!Number.isInteger(d.position)||d.position<0||d.position>999)errors.push("Choose a machine position (or load it from Pongbot).");
    if(d.sport==="Padel"&&![100,101,103].includes(d.position))errors.push("Padel position must be 100, 101 or 103.");
    if(d.modeValue!==0)errors.push("Only the verified sequence mode (0) is supported.");
    if(!Array.isArray(d.shots)||d.shots.length<1||d.shots.length>100){errors.push("A drill must have 1–100 shot settings (studio limit).");return errors;}
    for(const [i,s] of d.shots.entries()){
      const pre="Shot "+(i+1)+": ";
      if(!isObj(s)){errors.push(pre+"invalid object.");continue;}
      for(const [key,[min,max]] of Object.entries(bounds(d.sport))){
        const val=s[key];
        if(typeof val!=="number"||!Number.isFinite(val)||val<min||val>max||(["repeatNum","rotateType"].includes(key)&&!Number.isInteger(val)))errors.push(pre+label[key]+" must be "+min+"–"+max+".");
      }
      if(s.customMode!=="pro")errors.push(pre+"only pro-mode shot records are supported.");
      if(!isObj(s.pointXy)||!Number.isFinite(s.pointXy.x)||!Number.isFinite(s.pointXy.y))errors.push(pre+"invalid pointXy.");
      if(typeof s.tag!=="string"||typeof s.tagCode!=="string")errors.push(pre+"invalid tag fields.");
      for(const k of ["leftRightKeepTime","timeLapse","leftRightMaxAngle","leftRightMinAngle"])if(k in s&&!Number.isFinite(s[k]))errors.push(pre+"invalid "+k+".");
    }
    return errors;
  }
  function cleanShot(s){
    if(!isObj(s))throw Error("Invalid shot");
    const out={};
    for(const k of ["speed","rotationSpeed","rotateType","arc","dropPoint","intervalTime","repeatNum","customMode","leftRightKeepTime","pointXy","tag","tagCode","name","timeLapse","leftRightMaxAngle","leftRightMinAngle"])if(Object.hasOwn(s,k))out[k]=k==="pointXy"&&isObj(s[k])?{x:s[k].x,y:s[k].y}:s[k];
    return out;
  }
  function clean(d){return {format:"pongbot-drill-studio/1",name:d.name,sport:d.sport,ballType:d.ballType,position:d.position,model:d.model,productSeries:d.productSeries,modeValue:d.modeValue,notes:typeof d.notes==="string"?d.notes.slice(0,8000):"",shots:d.shots.map(cleanShot)};}
  function fromGroup(g,context){
    if(!isObj(g)||typeof g.groupJsonStr!=="string")throw Error("Not a Pongbot drill record.");
    const j=JSON.parse(g.groupJsonStr);
    if(!Array.isArray(j.pointParam)||j.allCountSum!==j.pointParam.length)throw Error("Unexpected shot count in source JSON.");
    if(j.modeValue!==0)throw Error("Unsupported sequence mode; original preserved.");
    if(g.groupInterval!=null&&Number(g.groupInterval)!==0)throw Error("Nonzero group interval is not supported by the verified creation payload.");
    const d={...fresh(context.sport),...context,name:g.groupName||context.name||"Imported drill",position:Number(g.devicePosition??context.position),modeValue:j.modeValue,shots:j.pointParam.map(cleanShot)};
    return clean(d);
  }
  function parseImport(obj,context){
    if(!isObj(obj))throw Error("Expected a JSON object.");
    if(obj.format==="pongbot-drill-studio/1")return [clean(obj)];
    if(typeof obj.groupJsonStr==="string")return [fromGroup(obj,{...context,sport:obj.sportType??context.sport,ballType:obj.ballType??context.ballType,position:obj.devicePosition??context.position,model:obj.model??context.model,productSeries:obj.productSeries??context.productSeries})];
    if(obj.details&&isObj(obj.details)){
      const out=[];
      for(const response of Object.values(obj.details)){
        if(response?.code!==0||!Array.isArray(response.data)||response.data.length!==1)throw Error("Export contains a failed or multi-record detail.");
        out.push(fromGroup(response.data[0],context));
      }
      if(!out.length)throw Error("Export contains no drill details.");
      return out;
    }
    if(obj.code===0&&Array.isArray(obj.data)&&obj.data.length===1)return [fromGroup(obj.data[0],context)];
    if(Array.isArray(obj.pointParam))return [fromGroup({groupJsonStr:JSON.stringify(obj)},context)];
    throw Error("Unsupported JSON. Use a Studio export or a Pongbot drill detail/export.");
  }
  function payload(d){
    const errs=validate(d);if(errs.length)throw Error(errs.join(" "));
    const cleanD=clean(d);
    return {groupName:cleanD.name.trim(),groupJsonStr:JSON.stringify({allCountSum:cleanD.shots.length,modeValue:cleanD.modeValue,pointParam:cleanD.shots}),devicePosition:cleanD.position,productSeries:cleanD.productSeries,model:cleanD.model,sportType:cleanD.sport,ballType:cleanD.ballType,folderId:null};
  }
  function aiDraft(result,context){
    if(!isObj(result)||typeof result.name!=="string"||typeof result.summary!=="string"||!Array.isArray(result.warnings)||result.warnings.some(x=>typeof x!=="string")||!Array.isArray(result.shots)||result.shots.length<1||result.shots.length>30)throw Error("AI returned an unsupported draft.");
    const d={...fresh(context.sport),...context,name:result.name,notes:[result.summary,...result.warnings].join("\n"),modeValue:0,shots:result.shots.map(s=>{
      if(!isObj(s))throw Error("Invalid AI shot.");
      const p={};for(const k of Object.keys(bounds(context.sport)))p[k]=s[k];
      return shot(0,p);
    })};
    const e=validate(d);if(e.length)throw Error(e.join(" "));
    return clean(d);
  }
  function matches(want,actual){
    const same=(a,b)=>{if(isObj(a))return isObj(b)&&Object.keys(a).every(k=>same(a[k],b[k]));return a===b;};
    return want.name.trim()===actual.name&&want.position===actual.position&&want.modeValue===actual.modeValue&&want.shots.length===actual.shots.length&&want.shots.every((s,i)=>same(cleanShot(s),actual.shots[i]));
  }
  return {sports,clone,bounds,label,templates,shot,fresh,validate,clean,parseImport,payload,aiDraft,matches,fromGroup};
})();
if(typeof module!=="undefined") module.exports=Core;
