const assert = require("node:assert/strict");
const { test } = require("node:test");
const C = require("./core.js");
const ctx = { sport:"Padel", ballType:"padelDefault", position:103, model:"AURA", productSeries:"A28" };
const sample = { groupName:"Test", devicePosition:"103", groupInterval:0, groupJsonStr:JSON.stringify({ allCountSum:2, modeValue:0, pointParam:[{...C.shot(0),ballId:100,repeatNum:3},{...C.shot(1),ballId:101}] }) };
test("portable and vendor JSON import", () => {
 const d=C.fromGroup(sample,ctx);
 assert.deepEqual(C.validate(d),[]);
 assert.equal(C.parseImport({details:{x:{code:0,data:[sample]}}},ctx).length,1);
 assert.deepEqual(C.parseImport(JSON.parse(JSON.stringify(d)),ctx)[0],d);
});
test("creation removes IDs and preserves configuration and repeat counts",()=>{
 const d=C.fromGroup(sample,ctx),p=C.payload(d),j=JSON.parse(p.groupJsonStr);
 assert.equal(j.allCountSum,2);assert.equal(j.pointParam[0].repeatNum,3);
 assert.equal(Object.hasOwn(j.pointParam[0],"ballId"),false);
 assert.equal(p.devicePosition,103);assert.equal(p.folderId,null);assert.equal(Object.hasOwn(p,"groupId"),false);
 assert.ok(C.matches(d,C.fromGroup(sample,ctx)));
 assert.equal(C.matches(d,{...d,shots:[{...d.shots[0],speed:1},d.shots[1]]}),false);
});
test("reject invalid bounds, counts and unsupported modes",()=>{
 const d=C.fromGroup(sample,ctx);
 for(const patch of [{arc:101},{repeatNum:1.5},{speed:null},{intervalTime:1}])assert.ok(C.validate({...d,shots:[{...d.shots[0],...patch}]}).length);
 assert.ok(C.validate({...d,position:102}).length);
 assert.throws(()=>C.fromGroup({...sample,groupInterval:2},ctx));
});
test("AI draft maps only the allowed shot fields and validates",()=>{
 const result={name:"AI test",summary:"draft",warnings:["review"],shots:[C.shot(0)]};
 assert.equal(C.aiDraft(result,ctx).shots.length,1);
 assert.throws(()=>C.aiDraft({...result,shots:[{...C.shot(0),speed:11}]},ctx));
});
