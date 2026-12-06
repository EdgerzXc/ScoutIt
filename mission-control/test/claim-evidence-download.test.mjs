import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {createHash} from "node:crypto";
import {downloadClaimEvidence} from "../src/lib/claimEvidenceDownload.mjs";

const id = "10000000-0000-4000-8000-000000000001";
function fixture({doc: docPatch = {}, claim: claimPatch = {}, bucketPublic = false,
  object: objectPatch = {}, changedObject = false, changedClaim = false, changedDoc = false,
  badHash = false, auditFails = false, schemaFails = false, denied = false} = {}) {
  const bytes = Buffer.from("%PDF-1.7 synthetic evidence fixture");
  const doc = {id, claim_id: "claim", private_storage_path: "claimant/property/10000000-0000-4000-8000-000000000002_title.pdf",
    mime_type: "application/pdf", file_size_bytes: bytes.length, checksum: createHash("sha256").update(bytes).digest("hex"),
    malware_scan_status: "clean", malware_scan_engine: "clamd-local-v1", malware_scan_object_version: "version-one", ...docPatch};
  const claim = {id: "claim", claimant_user_id: "claimant", property_id: "property", status: "human_review", ...claimPatch};
  const property = {id: "property", slug: "property-slug", canonical_slug: "property-slug"};
  const calls = [];const reads = {};let metadataReads = 0;
  const admin = {from(table) {
    calls.push(table);reads[table]=(reads[table]||0)+1;
    return {select() {return this;},eq() {return this;},async maybeSingle() {
      if(schemaFails) return {error: {code: "42703", message: "private schema details"}};
      let data=table==="property_claim_documents"?doc:table==="property_claims"?claim:property;
      if(changedClaim&&table==="property_claims"&&reads[table]>1)data={...claim,status:"closed"};
      if(changedDoc&&table==="property_claim_documents"&&reads[table]>1)data={...doc,checksum:"0".repeat(64)};
      return {data: {...data}};
    }};
  }, storage: {async getBucket() {calls.push("bucket");return {data: {public: bucketPublic}};},from(name) {
    assert.equal(name,"claim-documents");
    return {async info(path) {
      assert.equal(path,doc.private_storage_path);metadataReads++;
      return {data: {version: changedObject&&metadataReads>1?"changed":"version-one",contentType:"application/pdf",size:bytes.length,...objectPatch}};
    },async download() {calls.push("download");return {data:new Blob([badHash?Buffer.alloc(bytes.length):bytes])};}};
  }}};
  return {calls, bytes, async run() {return downloadClaimEvidence({documentId:id,getStaff:async()=>({id:"staff"}),
    authorize() {if(denied)throw new Error("private identity");},createAdmin:()=>admin,
    async audit() {calls.push("audit");if(auditFails)throw new Error("private audit details");}});}};
}

test("current scanned bytes for an open claim require audit and stay private", async () => {
  const f=fixture();const response=await f.run();
  assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),f.bytes);
  assert.equal(response.headers.get("Cache-Control"),"private, no-store");
  assert.equal(response.headers.get("Content-Type"),"application/octet-stream");
  assert.match(response.headers.get("Content-Disposition"),/^attachment; filename="title.pdf"$/);
  assert.equal(f.calls.at(-1),"audit");
});

for(const [name,options,status] of [
  ["inactive, low-tier or AAL1 authorization",{denied:true},403],
  ["closed claim",{claim:{status:"closed"}},404],
  ["another claimant's object",{doc:{private_storage_path:"another/property/10000000-0000-4000-8000-000000000002_title.pdf"}},409],
  ["another property's object",{doc:{private_storage_path:"claimant/other/10000000-0000-4000-8000-000000000002_title.pdf"}},409],
  ["unscanned object",{doc:{malware_scan_status:"pending"}},409],
  ["legacy clean verdict",{doc:{malware_scan_engine:null}},409],
  ["missing version receipt",{doc:{malware_scan_object_version:null}},409],
  ["public bucket",{bucketPublic:true},503],
  ["different object version",{object:{version:"different"}},409],
  ["object replaced during download",{changedObject:true},409],
  ["claim closed during download",{changedClaim:true},409],
  ["scan receipt changed during download",{changedDoc:true},409],
  ["checksum mismatch",{badHash:true},409],
  ["missing staged schema",{schemaFails:true},503],
  ["audit failure",{auditFails:true},503],
]) test(`${name} releases no evidence bytes or signed URL`,async()=>{
  const f=fixture(options);const response=await f.run();
  assert.equal(response.status,status);assert.equal(response.headers.get("Cache-Control"),"private, no-store");
  const body=await response.text();assert.doesNotMatch(body,/private (?:schema|identity|audit)|%PDF|signedUrl|https:\/\//);
  if(options.denied)assert.deepEqual(f.calls,[]);
});

test("the legacy claim action returns a staff download route without signing Storage", async () => {
  const source = await readFile(new URL("../src/app/dashboard/claims/actions.js", import.meta.url), "utf8");
  const body = source.slice(source.indexOf("export async function getClaimDocumentUrlAction("), source.indexOf("/**\n * Decide a claim."));
  let privilegedCalls = 0;
  const getLink = Function("getCurrentStaff", "assertTier", "TIERS", "createAdminClient", "logActionStrict",
    body.replace("export async function", "return async function"))(
    async () => ({id: "staff", tier: 3}), () => {}, {OPS_MANAGER: 2}, () => {
      privilegedCalls++;throw new Error("A link must not bypass download verification");
    }, async () => {},
  );
  const id = "10000000-0000-4000-8000-000000000001";
  const result = await getLink(id);
  assert.deepEqual(result, {ok: true, url: `/api/claims/documents/${id}`});
  assert.equal(privilegedCalls, 0);
  assert.equal((await getLink("arbitrary-path")).ok, false);
});
