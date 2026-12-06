import {beforeEach, describe, expect, it, vi} from "vitest";
import {POST as upload, checkClaimUploadRate} from "@/app/api/property/claim/upload/route";
import {POST as submit, GET as status, checkClaimRate} from "@/app/api/property/claim/route";
import {supabaseAdmin} from "@/lib/supabaseAdmin";
import {findProperty} from "@/lib/propertyLookup";

vi.mock("@/lib/serverAuth",()=>({resolveUserId:vi.fn(async()=>"10000000-0000-4000-8000-000000000001")}));
vi.mock("@/lib/propertyLookup",()=>({findProperty:vi.fn()}));
vi.mock("@/lib/supabaseAdmin",()=>({supabaseAdmin:{from:vi.fn(),rpc:vi.fn(),storage:{getBucket:vi.fn(),from:vi.fn()}}}));
vi.mock("@/lib/notifications",()=>({notifyUser:vi.fn()}));
const owner="10000000-0000-4000-8000-000000000001",property="20000000-0000-4000-8000-000000000001";
const bytes=Buffer.from("%PDF-1.7 synthetic intake, no private data");
const path=`${owner}/${property}/30000000-0000-4000-8000-000000000001_title.pdf`;
let saved;
beforeEach(()=>{
  vi.clearAllMocks();saved=undefined;checkClaimUploadRate.reset();checkClaimRate.reset();
  findProperty.mockResolvedValue({property:{id:property,slug:"fixture",title:"Fixture",owner_id:"other",pipeline_status:"approved",lifecycle_state:"live",verified:false}});
  supabaseAdmin.storage.getBucket.mockResolvedValue({data:{public:false}});
  supabaseAdmin.storage.from.mockReturnValue({upload:vi.fn(async(key,content,options)=>{saved={key,content,options};return {data:{path:key}};}),
    info:vi.fn(async()=>({data:{contentType:"application/pdf",size:bytes.length,createdAt:new Date().toISOString(),version:"v-one"}}))});
  supabaseAdmin.rpc.mockResolvedValue({data:{state:"submitted",claimId:"40000000-0000-4000-8000-000000000001",status:"submitted",ownerId:"other",title:"Fixture"}});
  supabaseAdmin.from.mockImplementation(()=>{throw new Error("No nontransactional claim writes permitted");});
});
const uploadRequest=(file=new File([bytes],"title.pdf"))=>({headers:new Headers(),formData:async()=>new Map([["file",file],["propertyId","fixture"],["documentType","title_deed"]])});
const claimRequest=(documents=[])=>new Request("http://localhost/api/property/claim",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({propertyId:"fixture",claimedRelationship:"owner",agreed:true,documents})});

describe("private claim intake",()=>{
  it("uses a generated immutable canonical-property path and private receipt",async()=>{
    const response=await upload(uploadRequest());expect(response.status).toBe(200);
    expect(saved.options.upsert).toBe(false);expect(saved.key).toMatch(new RegExp(`^${owner}/${property}/[a-f0-9-]{36}_title.pdf$`));
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });
  it("refuses a public bucket before uploading",async()=>{
    supabaseAdmin.storage.getBucket.mockResolvedValue({data:{public:true}});
    expect((await upload(uploadRequest())).status).toBe(503);expect(saved).toBeUndefined();
  });
  it("refuses more than 4 MiB before reading file bytes",async()=>{
    const arrayBuffer=vi.fn();const response=await upload(uploadRequest({name:"title.pdf",size:4*1024*1024+1,arrayBuffer}));
    expect(response.status).toBe(413);expect(arrayBuffer).not.toHaveBeenCalled();
  });
  it("refuses an extension that disagrees with detected content",async()=>{
    expect((await upload(uploadRequest(new File([bytes],"title.png")))).status).toBe(415);
  });
  it("refuses upload for a private listing",async()=>{
    findProperty.mockResolvedValue({property:{id:property,pipeline_status:"pending"}});
    expect((await upload(uploadRequest())).status).toBe(404);
  });
  it("submits only through the atomic claim transaction",async()=>{
    const response=await submit(claimRequest());expect(response.status).toBe(200);
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith("submit_property_claim",expect.objectContaining({p_claimant:owner,p_property:property,p_relationship:"owner",p_documents:[]}));
    expect(supabaseAdmin.from).not.toHaveBeenCalled();
  });
  it("uses Storage metadata and ignores caller scan or size assertions",async()=>{
    const response=await submit(claimRequest([{storagePath:path,documentType:"title_deed",fileSizeBytes:1,malwareScanStatus:"clean",checksum:"forged"}]));
    expect(response.status).toBe(200);expect(supabaseAdmin.rpc.mock.calls[0][1].p_documents).toEqual([{storagePath:path,documentType:"title_deed"}]);
  });
  it("does not report submission when the transaction is unavailable",async()=>{
    supabaseAdmin.rpc.mockResolvedValue({error:{code:"PGRST202",message:"private internal schema"}});
    const response=await submit(claimRequest());expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private internal schema");
  });
});


describe("claim status privacy", () => {
  it("withholds private listing metadata even from a signed-in unrelated caller", async () => {
    findProperty.mockResolvedValue({property:{id:property,title:"Private draft title",owner_id:"other",pipeline_status:"pending"}});
    const response=await status(new Request("http://localhost/api/property/claim?propertyId=fixture"));
    expect(response.status).toBe(404);expect(await response.text()).not.toContain("Private draft title");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });
  it("keeps signed-in status out of shared caches", async () => {
    const query={select:()=>query,eq:()=>query,in:()=>query,order:()=>query,limit:()=>query,maybeSingle:async()=>({data:null}),then:resolve=>resolve({data:[]})};
    supabaseAdmin.from.mockReturnValue(query);
    const response=await status(new Request("http://localhost/api/property/claim?propertyId=fixture"));
    expect(response.status).toBe(200);expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(findProperty).toHaveBeenCalledWith(supabaseAdmin,"fixture",expect.arrayContaining(["pipeline_status","lifecycle_state","moderation_status","archived_at","withdrawn_at","permanently_removed_at"]));
  });
});
