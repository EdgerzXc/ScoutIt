import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import {createServer} from "node:net";
import {once} from "node:events";
import {freshClamdSignatures,openLocalClaimScanner,processPrivateClaimDocuments} from "../src/lib/claimPrivateScanner.mjs";
const claimant="10000000-0000-4000-8000-000000000001",property="20000000-0000-4000-8000-000000000001";
const data=Buffer.from("%PDF-1.7 Synthetic private scanner fixture");
function fixture({publicBucket=false,versionChanges=false,scanFails=false,finishFails=false,verdict="clean",malformed=false}={}){
  const calls=[];let reads=0;
  const job={document_id:"document",lease:"lease",claimant_id:claimant,property_id:property,
    object_path:`${claimant}/${property}/30000000-0000-4000-8000-000000000001_fixture.pdf`,declared_mime:"application/pdf",byte_count:data.length};
  if(malformed)job.object_path="other/other/file.pdf";
  const admin={storage:{async getBucket(){return {data:{public:publicBucket}};},from(){return {
    async info(){reads++;return {data:{contentType:"application/pdf",size:data.length,version:versionChanges&&reads>1?"changed":"v-one"}};},
    async download(){return {data:new Blob([data])};},
  };}},async rpc(name,args){calls.push({name,args});return name==="lease_claim_document_scans"?{data:[job]}:{data:!finishFails};}};
  return {calls,run:()=>processPrivateClaimDocuments(admin,async bytes=>{
    assert.deepEqual(bytes,data);if(scanFails)throw new Error("private scanner failure");return verdict;
  })};
}
test("only a confirmed current-version clean scan creates a checksum receipt",async()=>{
  const f=fixture();assert.deepEqual(await f.run(),{clean:1,blocked:0,pending:0,unconfirmed:0});
  const receipt=f.calls[1].args;assert.equal(receipt.p_status,"clean");assert.equal(receipt.p_version,"v-one");assert.match(receipt.p_checksum,/^[a-f0-9]{64}$/);
});
for(const [name,options,key] of [
  ["unavailable engine",{scanFails:true},"pending"],
  ["unknown verdict",{verdict:"unknown"},"pending"],
  ["changed object",{versionChanges:true},"pending"],
  ["unconfirmed receipt",{finishFails:true},"unconfirmed"],
  ["infected evidence",{verdict:"blocked"},"blocked"],
  ["malformed path",{malformed:true},"blocked"],
])test(`${name} never reports a verified clean file`,async()=>{
  const f=fixture(options),counts=await f.run();assert.equal(counts.clean,0);assert.equal(counts[key],1);
  if(!options.finishFails){assert.equal(f.calls[1].args.p_checksum,null);assert.equal(f.calls[1].args.p_version,null);}
});
test("a public bucket refuses scanning before leasing",async()=>{
  const f=fixture({publicBucket:true});await assert.rejects(f.run(),/Private claim bucket/);assert.equal(f.calls.length,0);
});
test("signature freshness rejects stale, future and malformed databases",()=>{
  const version=date=>`ClamAV 1.4.0/12345/${new Date(date).toUTCString()}`;
  assert.equal(freshClamdSignatures(version(Date.now())),true);
  assert.equal(freshClamdSignatures(version(Date.now()-73*3600_000)),false);
  assert.equal(freshClamdSignatures(version(Date.now()+120_000)),false);
  assert.equal(freshClamdSignatures("unknown"),false);
});
test("only local socket configuration is accepted",async()=>{
  for(const socket of ["clamd.example.com:3310","\\\\remote\\pipe\\clamd","",null])await assert.rejects(openLocalClaimScanner(socket),/local antivirus socket/);
});
test("local clamd protocol checks signatures then streams only synthetic bytes",async()=>{
  const socketPath=process.platform==="win32"?`\\\\.\\pipe\\scoutit-claim-fixture-${process.pid}`:`/tmp/scoutit-claim-fixture-${process.pid}.sock`;
  let streams=0;
  const server=createServer(socket=>{
    let bytes=Buffer.alloc(0);
    socket.on("data",part=>{
      bytes=Buffer.concat([bytes,part]);
      if(bytes.toString().startsWith("zVERSION\0")){socket.end(`ClamAV 1.4.0/12345/${new Date().toUTCString()}\0`);return;}
      const prefix=Buffer.from("zINSTREAM\0");
      if(bytes.length>=prefix.length+4+data.length+4){
        assert.deepEqual(bytes.subarray(prefix.length+4,-4),data);streams++;
        socket.end(streams===1?"stream: OK\0":"stream: Synthetic test signature FOUND\0");
      }
    });
  });
  server.listen(socketPath);await once(server,"listening");
  try{const scan=await openLocalClaimScanner(socketPath);assert.equal(await scan(data),"clean");assert.equal(await scan(data),"blocked");assert.equal(streams,2);}
  finally{await new Promise(resolve=>server.close(resolve));}
});

const actionSource = (await readFile(new URL("../src/app/dashboard/claims/actions.js",import.meta.url),"utf8"))
  .split("export async function runClaimDocumentChecks()")[1].split("async function loadClaimDocuments")[0];
function actionFixture({denied=false,configured=true,auditFailure=null,scannerFailure=false,counts={clean:1,blocked:0,pending:0,unconfirmed:0}}={}) {
  const calls=[];
  const action=new Function("getCurrentStaff","assertTier","TIERS","createAdminClient","logActionStrict","openLocalClaimScanner","processPrivateClaimDocuments","revalidatePath","process",
    "return async function runClaimDocumentChecks()"+actionSource)(
    async()=>({id:"staff",tier:2}),()=>{calls.push("authorize");if(denied)throw new Error("denied");},{OPS_MANAGER:2},()=>{calls.push("admin");return {};},
    async({action})=>{calls.push(action);if(action===auditFailure)throw new Error("Synthetic private audit failure");},
    async()=>{calls.push("scanner");if(scannerFailure)throw new Error("Synthetic stale scanner");return async()=>"clean";},
    async()=>{calls.push("scan");return counts;},()=>calls.push("revalidate"),
    {env:configured?{SCOUTIT_PRIVATE_CLAIM_SCANS_ENABLED:"1",SCOUTIT_CLAIM_CLAMD_SOCKET:"/synthetic/clamd.sock"}:{}});
  return {calls,run:action};
}
test("scan action refuses unauthorized staff before any evidence service",async()=>{
  const f=actionFixture({denied:true});assert.equal((await f.run()).ok,false);assert.deepEqual(f.calls,["authorize"]);
});
test("missing scanner configuration leaves evidence untouched",async()=>{
  const f=actionFixture({configured:false});assert.equal((await f.run()).ok,false);assert.deepEqual(f.calls,["authorize"]);
});
test("scan intent must persist before opening the engine or leasing files",async()=>{
  const f=actionFixture({auditFailure:"claim.documents.check_requested"});assert.equal((await f.run()).ok,false);assert.ok(!f.calls.includes("scanner"));assert.ok(!f.calls.includes("scan"));
});
test("stale or unavailable scanner cannot lease evidence",async()=>{
  const f=actionFixture({scannerFailure:true});assert.equal((await f.run()).ok,false);assert.ok(!f.calls.includes("scan"));
});
test("completion audit failure is not reported as a confirmed batch",async()=>{
  const f=actionFixture({auditFailure:"claim.documents.check_completed"});assert.equal((await f.run()).ok,false);assert.ok(!f.calls.includes("revalidate"));
});
test("unconfirmed receipts keep the staff batch incomplete",async()=>{
  const f=actionFixture({counts:{clean:0,blocked:0,pending:0,unconfirmed:1}});const result=await f.run();assert.equal(result.ok,false);assert.match(result.message,/1 still pending/);
});
test("confirmed scan reports counts only after intent and completion audits",async()=>{
  const f=actionFixture();assert.equal((await f.run()).ok,true);assert.deepEqual(f.calls,["authorize","admin","claim.documents.check_requested","scanner","scan","claim.documents.check_completed","revalidate"]);
});
