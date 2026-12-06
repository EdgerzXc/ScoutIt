import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import {applyStaffPropertyEdit} from "../src/lib/staffPropertyEdit.mjs";
import {heldIdentity} from "../src/lib/heldCataloguePolicy.mjs";
import {matchesPublicEditReceipt} from "../src/lib/publicEditReceipt.mjs";
import {canonicalSlugFor,titleChangeWouldDriftCanonicalUrl} from "../src/lib/canonicalSlugPolicy.mjs";

const id="10000000-0000-4000-8000-000000000001";
const initial={id,owner_id:"owner",title:"Fixture",location:"Pasig",slug:"fixture",canonical_slug:"fixture",pipeline_status:"approved",lifecycle_state:"live",moderation_status:"approved",details:{beds:2,retained:"yes"},publication_external_record_id:"recFixture",publication_sync_state:null,publication_sync_attempt_id:null,publication_sync_started_at:null,publication_sync_error:null};
const source=(await readFile(new URL("../src/app/api/property/route.js",import.meta.url),"utf8"))
  .replace(/^import[\s\S]*?from\s*["'][^"']+["'];\r?\n/gm,"").replace(/export /g,"");

function fixture({admission="reserved",changeOnAdmission=null,providerFailure=false,cacheFailure=false,saveFailure=false,finalizeFailure=false,releaseFailure=false,unowned=false,privateListing=false,intentFailure=false,lostSaveReceipt=false,lostReservationReceipt=false,startUnconfirmed=false,completionAuditFailure=false,changeBeforeSave=null}={}){
 let row=structuredClone(initial);if(unowned)row.owner_id=null;if(privateListing)Object.assign(row,{pipeline_status:"draft",lifecycle_state:"draft",canonical_slug:null,publication_external_record_id:null});
 const calls=[];const writes=[];let reads=0;
 const admin={async rpc(name,args){calls.push([name,args]);if(name==="begin_owner_publication"){if(changeOnAdmission)Object.assign(row,changeOnAdmission);return {data:admission};}if(args.p_action==="start"&&startUnconfirmed)return {error:{message:"Synthetic lost admission start"}};if(args.p_action==="release"&&releaseFailure)return {data:false};return {data:true};},from(table){assert.equal(table,"properties");const filters=[];let patch;
  const query={select(){return query;},eq(key,value){filters.push([key,value]);return query;},is(key,value){filters.push([key,value]);return query;},update(value){patch=value;return query;},async single(){return query.maybeSingle();},async maybeSingle(){
   if(!patch){reads++;return {data:structuredClone(row)};}
   writes.push(structuredClone(patch));
   if(patch.details&&changeBeforeSave)Object.assign(row,changeBeforeSave);
   const matches=filters.every(([key,value])=>key==="details"&&typeof value==="string"?JSON.stringify(row.details)===value:(row[key]??null)===(value??null));
   if(!matches)return {data:null};
   if(saveFailure&&patch.details)return {error:{message:"Synthetic private failure"}};
   if(finalizeFailure&&patch.publication_sync_state===null)return {error:{message:"Synthetic finalize failure"}};
   Object.assign(row,patch);if((lostSaveReceipt&&patch.details)||(lostReservationReceipt&&patch.publication_sync_state==="pending"))return {error:{message:"Synthetic lost write receipt"}};return {data:structuredClone(row)};
  }};return query;
 }};
 let providerCalls=0;
 const editBoundProperty=async(binding,property)=>{providerCalls++;calls.push(["provider",{binding,property}]);if(providerFailure)throw new Error("Synthetic provider failure");return {purged:!cacheFailure};};
 const logActionStrict=async data=>{calls.push(["audit",data]);if((intentFailure&&data.action.endsWith(".intent"))||(completionAuditFailure&&data.action==="property.section_edit"))throw new Error("Synthetic audit failure");return "audit-id";};
 return {admin,calls,writes,editBoundProperty,logActionStrict,get row(){return row;},get providerCalls(){return providerCalls;},get reads(){return reads;}};
}
async function handler(f){
 return new Function("NextResponse","createAdminClient","getCurrentStaff","assertTier","logActionStrict","TIERS","canonicalSlugFor","titleChangeWouldDriftCanonicalUrl","editBoundProperty","isInternal","mergePropertySectionDetails","applyStaffPropertyEdit",source+";return PATCH;")(
  {json:(body,options)=>Response.json(body,options)},()=>f.admin,async()=>({id:"staff",tier:2,aal:"aal2"}),()=>{},f.logActionStrict,{OPS_MANAGER:2},canonicalSlugFor,titleChangeWouldDriftCanonicalUrl,f.editBoundProperty,()=>false,(before,incoming)=>({...before,...incoming}),applyStaffPropertyEdit);
}
const request=body=>new Request("http://localhost/api/property",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({id,details:{beds:3},...body})});

test("actual staff section route refuses a busy account before private or provider writes",async()=>{
 const f=fixture({admission:"busy"}),PATCH=await handler(f),response=await PATCH(request());
 assert.equal(response.status,409);assert.equal(f.providerCalls,0);assert.equal(f.writes.length,0);
});

for(const admission of ["reconciliation_required","unknown",null])test(`staff edits refuse account admission ${admission}`,async()=>{
 const f=fixture({admission}),response=await (await handler(f))(request());assert.ok(response.status>=400);assert.equal(f.writes.length,0);assert.equal(f.providerCalls,0);
});
test("an ownership change during admission refuses the old account's edit",async()=>{
 const f=fixture({changeOnAdmission:{owner_id:"new-owner"}}),response=await (await handler(f))(request());assert.equal(response.status,409);assert.equal(f.writes.length,0);assert.equal(f.providerCalls,0);
 assert.ok(f.calls.some(([name,args])=>name==="update_owner_publication_attempt"&&args.p_action==="release"));
});
test("a fresh private listing cannot receive Airtable metadata after admission",async()=>{
 const f=fixture({changeOnAdmission:{pipeline_status:"draft",lifecycle_state:"draft"}}),response=await (await handler(f))(request({details:{},seo_title:"Synthetic SEO"}));
 assert.equal(response.status,409);assert.equal(f.writes.length,0);assert.equal(f.providerCalls,0);
});
test("a canonical title remains locked before any private or public write",async()=>{
 const f=fixture(),response=await (await handler(f))(request({title:"Changed public title"}));assert.equal(response.status,409);assert.equal((await response.json()).code,"CANONICAL_SLUG_LOCKED");assert.equal(f.writes.length,0);assert.equal(f.providerCalls,0);
});
test("successful staff edit preserves unrelated fields and commits under account and listing reservations",async()=>{
 const f=fixture(),response=await (await handler(f))(request()),body=await response.json();assert.equal(response.status,200);assert.equal(body.success,true);assert.equal(f.providerCalls,1);assert.deepEqual(f.row.details,{beds:3,retained:"yes"});assert.equal(f.row.publication_sync_state,null);assert.equal(f.row.publication_sync_attempt_id,null);assert.equal(f.reads,2);
 const actions=f.calls.filter(([name])=>name==="update_owner_publication_attempt").map(([,args])=>args.p_action);assert.deepEqual(actions,["start","checkpoint","checkpoint","release"]);
 const intent=f.calls.findIndex(([name,args])=>name==="audit"&&args.action==="property.section_edit.intent"),provider=f.calls.findIndex(([name])=>name==="provider");assert.ok(intent>=0&&intent<provider);
});
test("unowned public listings use an independent listing reservation",async()=>{
 const f=fixture({unowned:true}),response=await (await handler(f))(request());assert.equal(response.status,200);assert.ok(!f.calls.some(([name])=>name==="begin_owner_publication"));assert.ok(f.writes.some(patch=>patch.publication_sync_state==="pending"));assert.equal(f.row.publication_sync_state,null);
});
test("failed intent audit prevents either datastore from being edited",async()=>{
 const f=fixture({intentFailure:true}),response=await (await handler(f))(request());assert.equal(response.status,503);assert.equal(f.writes.length,0);assert.equal(f.providerCalls,0);
});
for(const options of [{providerFailure:true},{saveFailure:true},{finalizeFailure:true}])test(`uncertain edit keeps both reservations: ${JSON.stringify(options)}`,async()=>{
 const f=fixture(options),response=await (await handler(f))(request()),body=await response.json();assert.ok(response.status>=400);assert.equal(body.success,false);assert.equal(body.reservationPending,true);assert.equal(body.retryable,false);assert.equal(f.row.publication_sync_state,"reconciliation_required");assert.ok(f.row.publication_sync_attempt_id);
 assert.ok(f.calls.some(([name,args])=>name==="update_owner_publication_attempt"&&args.p_action==="hold"));assert.ok(!f.calls.some(([name,args])=>name==="update_owner_publication_attempt"&&args.p_action==="release"));
 if(options.saveFailure)assert.equal(f.providerCalls,0);
});
test("cache uncertainty acknowledges saved fields and keeps publication reservations",async()=>{
 const f=fixture({cacheFailure:true}),response=await (await handler(f))(request()),body=await response.json();assert.equal(response.status,200);assert.equal(body.success,true);assert.equal(body.publicCachePending,true);assert.equal(body.reservationPending,true);assert.equal(f.row.details.beds,3);assert.equal(f.row.publication_sync_state,"reconciliation_required");
});
test("a failed account release retains the already-saved edit receipt and reports review",async()=>{
 const f=fixture({releaseFailure:true}),response=await (await handler(f))(request()),body=await response.json();assert.equal(response.status,200);assert.equal(body.success,true);assert.equal(body.reservationPending,true);assert.match(body.warning,/reservation needs staff review/);assert.equal(f.row.publication_sync_state,null);
});
test("private draft edits do not touch the public provider or create a listing hold",async()=>{
 const f=fixture({privateListing:true}),response=await (await handler(f))(request());assert.equal(response.status,200);assert.equal(f.providerCalls,0);assert.ok(!f.writes.some(patch=>patch.publication_sync_state==="pending"));assert.deepEqual(f.row.details,{beds:3,retained:"yes"});
});

const airtableSource=await readFile(new URL("../src/lib/airtable.js",import.meta.url),"utf8");
const editSource=airtableSource.slice(airtableSource.indexOf("export async function editBoundProperty")).replace("export ","");
function providerFixture({wrongPatch=false,wrongReadback=false}={}){
 const calls=[];let fields={Slug:"fixture",Approved_For_ScoutIt:true,FloorSqm:80,SEO_Title:"Old SEO"};
 const edit=new Function("getCreds","BASE_URL","TABLE","airtableFetch","listingFields","purgePublicCatalogueCache","matchesPublicEditReceipt",editSource+";return editBoundProperty;")(
  ()=>({apiKey:"synthetic",baseId:"appFixture"}),"https://api.airtable.com/v0","PROPERTIES_CMS",
  async(url,options)=>{assert.match(url,/recFixture$/);const method=options.method||"GET";calls.push({method,fields:options.body&&JSON.parse(options.body).fields});
   if(method==="PATCH"){
    Object.assign(fields,JSON.parse(options.body).fields);for(const [key,value] of Object.entries(fields))if(value===""||value===false||value===null)delete fields[key];
    return Response.json({id:"recFixture",fields:wrongPatch?{...fields,FloorSqm:999}:fields});
   }
   return Response.json({id:"recFixture",fields:wrongReadback&&calls.length>1?{...fields,FloorSqm:998}:fields});
  },property=>({Title:property.title,Description:property.description||"",FloorSqm:100,Approved_For_ScoutIt:true,Units_JSON:"protected"}),
  async()=>{calls.push({method:"purge"});return {purged:true};},matchesPublicEditReceipt);
 return {calls,edit,fields:()=>fields};
}
test("public edit confirms changed values on receipt and readback before cache purge",async()=>{
 const f=providerFixture();assert.equal((await f.edit({slug:"fixture",recordId:"recFixture"},{title:"Fixture"})).purged,true);
 assert.deepEqual(f.calls.map(call=>call.method),["GET","PATCH","GET","purge"]);assert.equal(f.calls[1].fields.Title,undefined);assert.equal(f.calls[1].fields.Approved_For_ScoutIt,undefined);assert.equal(f.calls[1].fields.Units_JSON,undefined);
});
for(const options of [{wrongPatch:true},{wrongReadback:true}])test(`public edit refuses mismatched values despite matching ID and slug: ${JSON.stringify(options)}`,async()=>{
 const f=providerFixture(options);await assert.rejects(f.edit({slug:"fixture",recordId:"recFixture"},{title:"Fixture"}),/confirm/);assert.ok(!f.calls.some(call=>call.method==="purge"));
});
test("explicitly empty public SEO values are sent and confirmed as cleared fields",async()=>{
 const f=providerFixture();await f.edit({slug:"fixture",recordId:"recFixture"},{seo_title:"",seo_description:""},{privateFieldsChanged:false});assert.deepEqual(f.calls[1].fields,{SEO_Title:"",SEO_Description:""});assert.equal(f.fields().SEO_Title,undefined);
});
test("receipt matching distinguishes omitted Airtable blanks from a missing nonblank value",()=>{
 const binding={slug:"fixture",recordId:"recFixture"},record={id:"recFixture",fields:{Slug:"fixture",Approved_For_ScoutIt:true}};
 assert.equal(matchesPublicEditReceipt(binding,record,{SEO_Title:"",Notes:null,Flag:false,Tags:[]}),true);
 for(const expected of [{FloorSqm:0},{Description:"actual text"},{Tags:["Office"]}])assert.equal(matchesPublicEditReceipt(binding,record,expected),false);
});

test("fresh admission reads merge unrelated changes rather than overwriting the old snapshot",async()=>{
 const f=fixture({changeOnAdmission:{details:{beds:2,retained:"newer value",added:"keep"}}}),response=await (await handler(f))(request());assert.equal(response.status,200);assert.deepEqual(f.row.details,{beds:3,retained:"newer value",added:"keep"});
});
for(const options of [{lostSaveReceipt:true},{lostReservationReceipt:true}])test(`lost acknowledgments are retained as uncertain: ${JSON.stringify(options)}`,async()=>{
 const f=fixture(options),response=await (await handler(f))(request()),body=await response.json();assert.ok(response.status>=400);assert.equal(body.reservationPending,true);assert.equal(f.row.publication_sync_state,"reconciliation_required");assert.equal(f.providerCalls,0);assert.ok(!f.calls.some(([name,args])=>name==="update_owner_publication_attempt"&&args.p_action==="release"));
});
test("an unconfirmed account start cannot reach a listing or provider write",async()=>{
 const f=fixture({startUnconfirmed:true}),response=await (await handler(f))(request());assert.equal(response.status,503);assert.equal((await response.json()).reservationPending,true);assert.equal(f.writes.length,0);assert.equal(f.providerCalls,0);
});
test("a changed owner at the private save cannot reach the public provider",async()=>{
 const f=fixture({changeBeforeSave:{owner_id:"changed"}}),response=await (await handler(f))(request());assert.equal(response.status,409);assert.equal(f.providerCalls,0);assert.equal(f.row.details.beds,2);
});
test("a missing public hold column refuses writes instead of using an unsafe fallback",async()=>{
 const f=fixture();delete f.row.publication_sync_attempt_id;const response=await (await handler(f))(request());assert.equal(response.status,503);assert.equal(f.writes.length,0);assert.equal(f.providerCalls,0);
});
test("completion audit failure preserves a confirmed edit and reports the audit boundary",async()=>{
 const f=fixture({completionAuditFailure:true}),response=await (await handler(f))(request()),body=await response.json();assert.equal(response.status,200);assert.equal(body.success,true);assert.match(body.warning,/completion audit is unconfirmed/);assert.equal(f.row.publication_sync_state,null);
});
test("staff responses keep validation, refusal and success state out of shared caches",async()=>{
 for(const [options,body] of [[{admission:"busy"},{}],[{},{}],[{},{title:""}]]){
  const f=fixture(options),response=await (await handler(f))(request(body));assert.equal(response.headers.get("Cache-Control"),"private, no-store");
 }
});

test("visibility-only hold recovery cannot release an uncertain field edit",()=>{
 for(const reason of ["staff_edit_unconfirmed","staff_edit_completion_unconfirmed"]){
  const row={...initial,publication_sync_state:"reconciliation_required",publication_sync_attempt_id:id,publication_sync_error:reason};
  assert.match(heldIdentity(row).error,/separate investigation/);
 }
});
