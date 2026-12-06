import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import {getPublicCorrectionTarget} from "../src/lib/propertyPublicCorrection.mjs";
import {matchCatalogueSnapshot} from "../src/lib/propertyCatalogueTransition.mjs";
import {applyStaffPropertyEdit} from "../src/lib/staffPropertyEdit.mjs";
import {matchesPublicEditReceipt} from "../src/lib/publicEditReceipt.mjs";
const id="30000000-0000-4000-8000-000000000001";
const source=(await readFile(new URL("../src/app/dashboard/coordinates/actions.js",import.meta.url),"utf8"))
 .replace(/^import[\s\S]*?from\s*["'][^"']+["'];\r?\n/gm,"").replace(/export /g,"");
const initial={id,owner_id:"fixture-owner",title:"Map fixture",location:"BGC",slug:"map-fixture",canonical_slug:"map-fixture",pipeline_status:"approved",lifecycle_state:"live",moderation_status:"approved",publication_external_record_id:"recMapFixture",publication_sync_state:null,publication_sync_attempt_id:null,publication_sync_started_at:null,publication_sync_error:null,coordinates:"POINT(121.04 14.55)",details:{retained:"before",geo:{uncertain:true}}};
function fixture({admission="reserved",changeOnAdmission=null,changeBeforeSave=null,providerFailure=false,cacheFailure=false,intentFailure=false,saveFailure=false,lostReservation=false,lostSave=false,lostConfirmation=false,confirmationFailure=false,finalizeFailure=false,releaseFailure=false,completionFailure=false,privateListing=false,unowned=false,staff={id:"fixture-staff",tier:2,aal:"aal2"}}={}){
 let row=structuredClone(initial),lease=null;
 if(privateListing)Object.assign(row,{pipeline_status:"draft",lifecycle_state:"draft",canonical_slug:null,publication_external_record_id:null});
 if(unowned)row.owner_id=null;
 const writes=[],calls=[];let reads=0,publicCalls=0;
 const admin={async rpc(name,args){calls.push([name,args]);if(name==="begin_owner_publication"){
  if(changeOnAdmission)Object.assign(row,changeOnAdmission);
  if(lease)return {data:lease.held?"reconciliation_required":"busy"};
  if(admission==="reserved")lease={attempt:args.p_attempt,state:"checking"};return {data:admission};
 }if(lease?.attempt!==args.p_attempt)throw new Error("Wrong synthetic lease");
 if(args.p_action==="start"){assert.equal(lease.state,"checking");lease.state="writing";}
 if(args.p_action==="checkpoint")assert.equal(lease.state,"writing");
 if(args.p_action==="release"){if(releaseFailure)return {data:false};lease=null;}
 if(args.p_action==="hold"){assert.equal(lease.state,"writing","The staged RPC cannot hold a checking lease");lease.held=true;lease.state="reconciliation_required";}
 return {data:true};},from(table){assert.equal(table,"properties");let patch;const filters=[];
  const query={select(){return query;},update(value){patch=value;return query;},eq(key,value){filters.push([key,value]);return query;},is(key,value){filters.push([key,value]);return query;},filter(key,_op,value){filters.push([key,value]);return query;},async maybeSingle(){
   if(!patch){reads++;return {data:structuredClone(row)};}
   writes.push(structuredClone(patch));
   if(patch.coordinates&&changeBeforeSave)Object.assign(row,changeBeforeSave);
   const matches=filters.every(([key,value])=>key==="details->geo->>verifiedAt"?row.details.geo.verifiedAt===value:key==="details"?JSON.stringify(row.details)===value:(row[key]??null)===(value??null));
   if(!matches)return {data:null};
   if(saveFailure&&patch.coordinates)return {error:{message:"synthetic private failure"}};
   if(confirmationFailure&&patch.details?.geo?.publicSync?.state==="synced")return {error:{message:"synthetic confirmation failure"}};
   if(finalizeFailure&&patch.publication_sync_state===null)return {error:{message:"synthetic finalize failure"}};
   Object.assign(row,patch);
   if((lostReservation&&patch.publication_sync_state==="pending")||(lostSave&&patch.coordinates)||(lostConfirmation&&patch.details?.geo?.publicSync?.state==="synced"))return {error:{message:"synthetic lost acknowledgment"}};
   return {data:structuredClone(row)};
  }};return query;
 }};
 const logActionStrict=async args=>{calls.push(["audit",args]);if((intentFailure&&args.action.endsWith(".intent"))||(completionFailure&&args.action==="coordinates.verify"))throw new Error("synthetic audit failure");return "audit-fixture";};
 const action=new Function("createAdminClient","getCurrentStaff","assertTier","TIERS","logActionStrict","logAction","recordSystemEvent","EVENTS","getPublicCorrectionTarget","matchCatalogueSnapshot","parsePointToLatLng","syncCoordinatesToAirtable","purgePublicCatalogueCache","applyStaffPropertyEdit",source+";return setVerifiedCoordinates;")(
  ()=>admin,async()=>staff,(actor,min)=>{if(!actor||actor.tier<min)throw new Error("denied");},{AGENT:1,OPS_MANAGER:2},logActionStrict,async args=>calls.push(["audit-soft",args]),async args=>calls.push(["event",args]),new Proxy({},{get:(_t,key)=>key}),getPublicCorrectionTarget,matchCatalogueSnapshot,()=>null,
  async args=>{publicCalls++;calls.push(["provider",args]);if(providerFailure)throw new Error("Synthetic diagnostic must not leak");return {recordId:args.binding.recordId};},async()=>({purged:!cacheFailure,detail:"Synthetic cache receipt"}),applyStaffPropertyEdit);
 const form=new FormData();form.set("id",id);form.set("lat","14.56");form.set("lng","121.05");
 return {invoke:()=>action(form),calls,writes,get row(){return row;},get publicCalls(){return publicCalls;},get reads(){return reads;}};
}
test("a busy publication account refuses a staff map correction before either store changes",async()=>{
 const f=fixture({admission:"busy"}),result=await f.invoke();assert.equal(result.ok,false);assert.equal(f.writes.length,0);assert.equal(f.publicCalls,0);
});
for(const admission of ["reconciliation_required","unknown",null])test(`map corrections refuse admission ${admission}`,async()=>{
 const f=fixture({admission}),result=await f.invoke();assert.equal(result.ok,false);assert.equal(f.writes.length,0);assert.equal(f.publicCalls,0);
});
test("confirmed public pins settle only after private confirmation and release",async()=>{
 const f=fixture(),result=await f.invoke();assert.deepEqual(result,{ok:true,message:"Position verified and the public map updated."});
 assert.equal(f.row.coordinates,"POINT(121.05 14.56)");assert.equal(f.row.details.retained,"before");assert.equal(f.row.details.geo.uncertain,false);assert.equal(f.row.details.geo.publicSync.state,"synced");assert.equal(f.row.publication_sync_state,null);
 const actions=f.calls.filter(([name])=>name==="update_owner_publication_attempt").map(([,args])=>args.p_action);assert.deepEqual(actions,["start","checkpoint","checkpoint","release"]);
 const audit=f.calls.findIndex(([name,args])=>name==="audit"&&args.action==="coordinates.verify.intent"),provider=f.calls.findIndex(([name])=>name==="provider");assert.ok(audit>=0&&provider>audit);
});
test("a private Agent correction never touches Airtable or a listing hold",async()=>{
 const f=fixture({privateListing:true,staff:{id:"agent",tier:1,aal:"aal1"}}),result=await f.invoke();assert.equal(result.ok,true);assert.match(result.message,/private listing/);assert.equal(f.publicCalls,0);assert.equal(f.row.publication_sync_state,null);assert.equal(f.row.details.geo.publicSync.state,"not_published");
});
test("a lost private coordinate acknowledgment retains the account even without a public listing hold",async()=>{
 const f=fixture({privateListing:true,lostSave:true}),result=await f.invoke();assert.equal(result.ok,false);assert.equal(result.reservationPending,true);assert.equal(result.retryable,false);assert.equal(f.publicCalls,0);assert.equal(f.row.coordinates,"POINT(121.05 14.56)");assert.ok(!f.calls.some(([name,args])=>name==="update_owner_publication_attempt"&&args.p_action==="release"));
});
test("an unowned private coordinate write retains a listing hold after a lost acknowledgement",async()=>{
 const f=fixture({privateListing:true,unowned:true,lostSave:true}),result=await f.invoke();
 assert.equal(result.ok,false);assert.equal(result.reservationPending,true);assert.equal(result.retryable,false);
 assert.equal(f.row.publication_sync_state,"reconciliation_required");assert.ok(f.row.publication_sync_attempt_id);
 assert.equal(f.publicCalls,0);assert.equal((await f.invoke()).ok,false);
});
test("a confirmed unowned private coordinate edit settles its listing hold without public work",async()=>{
 const f=fixture({privateListing:true,unowned:true}),result=await f.invoke();
 assert.equal(result.ok,true);assert.equal(f.publicCalls,0);assert.equal(f.row.publication_sync_state,null);
 assert.ok(f.writes.some(patch=>patch.publication_sync_state==="pending"));
 assert.ok(!f.calls.some(([name])=>name==="begin_owner_publication"));
});
test("concurrent unowned private corrections cannot both acquire the listing reservation",async()=>{
 const f=fixture({privateListing:true,unowned:true});
 const results=await Promise.all([f.invoke(),f.invoke()]);
 assert.equal(results.filter(result=>result.ok).length,1);assert.equal(f.publicCalls,0);assert.equal(f.row.publication_sync_state,null);
});
for(const staff of [null,{id:"sub-agent",tier:0,aal:"aal2"},{id:"agent",tier:1,aal:"aal2"},{id:"ops",tier:2,aal:"aal1"}])test(`public pin permission ${JSON.stringify(staff)}`,async()=>{
 const f=fixture({staff}),result=await f.invoke();assert.equal(result.ok,false);assert.equal(f.writes.length,0);assert.equal(f.publicCalls,0);
});
test("public authority is rechecked if a private listing becomes live during admission",async()=>{
 const f=fixture({privateListing:true,changeOnAdmission:initial,staff:{id:"agent",tier:1,aal:"aal2"}});assert.equal((await f.invoke()).ok,false);assert.equal(f.writes.length,0);assert.equal(f.publicCalls,0);
});
test("fresh details survive admission but a changed owner does not",async()=>{
 const f=fixture({changeOnAdmission:{details:{retained:"fresh"}}});assert.equal((await f.invoke()).ok,true);assert.equal(f.row.details.retained,"fresh");
 const changed=fixture({changeOnAdmission:{owner_id:"other-owner"}});assert.equal((await changed.invoke()).ok,false);assert.equal(changed.writes.length,0);assert.equal(changed.publicCalls,0);
});
test("strict audit intent is required before effects",async()=>{
 const f=fixture({intentFailure:true});assert.equal((await f.invoke()).ok,false);assert.equal(f.writes.length,0);assert.equal(f.publicCalls,0);
});
for(const options of [{providerFailure:true},{saveFailure:true},{lostReservation:true},{lostSave:true},{confirmationFailure:true},{lostConfirmation:true},{finalizeFailure:true}])test(`uncertain pin retains both holds: ${JSON.stringify(options)}`,async()=>{
 const f=fixture(options),result=await f.invoke();assert.equal(result.ok,false);assert.equal(result.reservationPending,true);assert.equal(result.retryable,false);assert.equal(f.row.publication_sync_state,"reconciliation_required");
 assert.ok(f.calls.some(([name,args])=>name==="update_owner_publication_attempt"&&args.p_action==="hold"));assert.ok(!f.calls.some(([name,args])=>name==="update_owner_publication_attempt"&&args.p_action==="release"));assert.doesNotMatch(result.message,/Synthetic diagnostic/);
 const calls=f.publicCalls;assert.equal((await f.invoke()).ok,false);assert.equal(f.publicCalls,calls);
});
test("cache uncertainty acknowledges known pins but retains review holds",async()=>{
 const f=fixture({cacheFailure:true}),result=await f.invoke();assert.equal(result.ok,true);assert.equal(result.warning,true);assert.equal(result.reservationPending,true);assert.equal(result.retryable,false);assert.equal(f.row.details.geo.publicSync.state,"cache_pending");assert.equal(f.row.details.geo.uncertain,true);assert.equal(f.row.publication_sync_error,"staff_edit_completion_unconfirmed");
});
test("an independent coordinate change defeats the guarded private save",async()=>{
 const f=fixture({changeBeforeSave:{coordinates:"POINT(120 14)"}}),result=await f.invoke();assert.equal(result.ok,false);assert.equal(f.publicCalls,0);assert.equal(f.row.coordinates,"POINT(120 14)");assert.equal(result.reservationPending,true);
});
test("an unowned live pin still requires its listing reservation",async()=>{
 const f=fixture({unowned:true});assert.equal((await f.invoke()).ok,true);assert.ok(!f.calls.some(([name])=>name==="begin_owner_publication"));assert.ok(f.writes.some(patch=>patch.publication_sync_state==="pending"));
});
for(const options of [{releaseFailure:true},{completionFailure:true}])test(`a known pin save survives non-field confirmation failure: ${JSON.stringify(options)}`,async()=>{
 const f=fixture(options),result=await f.invoke();assert.equal(result.ok,true);assert.equal(result.warning,true);assert.equal(f.row.details.geo.publicSync.state,"synced");if(options.releaseFailure)assert.equal(result.reservationPending,true);
});
test("a legacy pending public pin requires review instead of an ordinary retry",async()=>{
 const f=fixture({changeOnAdmission:{details:{geo:{publicSync:{state:"pending"}}}}}),result=await f.invoke();assert.equal(result.ok,false);assert.match(result.message,/earlier public pin/);assert.equal(f.writes.length,0);assert.equal(f.publicCalls,0);
});
test("a coordinate PATCH receipt cannot substitute for independent provider readback",async()=>{
 const source=await readFile(new URL("../src/lib/airtable.js",import.meta.url),"utf8"),start=source.indexOf("async function patchBoundPublicCorrection("),end=source.indexOf("export async function syncCoordinatesToAirtable",start);
 const binding={recordId:"recMapFixture",slug:"map-fixture"};let calls=0;
 const correct={id:binding.recordId,fields:{Slug:binding.slug,Approved_For_ScoutIt:true,Latitude:14.56,Longitude:121.05}};
 const patch=new Function("getCreds","BASE_URL","TABLE","airtableFetch","matchesPublicEditReceipt",source.slice(start,end)+";return patchBoundPublicCorrection;")(()=>({apiKey:"fixture",baseId:"fixture"}),"https://fixture.invalid","PROPERTIES_CMS",async()=>{
  calls++;return Response.json(calls===3?{...correct,fields:{...correct.fields,Latitude:14.55}}:correct);
 },matchesPublicEditReceipt);
 await assert.rejects(()=>patch(binding,{Latitude:14.56,Longitude:121.05}),/readback/);assert.equal(calls,3);
});
