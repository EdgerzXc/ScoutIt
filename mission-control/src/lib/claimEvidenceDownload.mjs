import { createHash } from "node:crypto";
import { OPEN_CLAIM_STATUSES } from "./propertyClaimPolicy.mjs";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const PRIVATE_HEADERS = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"};
const FIELDS = "id, claim_id, private_storage_path, mime_type, file_size_bytes, checksum, malware_scan_status, malware_scan_engine, malware_scan_object_version";
const MIMES = {pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp"};
const respond = (error, status) => Response.json({error}, {status, headers: PRIVATE_HEADERS});
const read = async (admin, table, id, fields) => {
  const {data, error} = await admin.from(table).select(fields).eq("id", id).maybeSingle();
  if (error) throw error;
  return data?.id === id ? data : null;
};

function evidenceFilename(doc, claim, property) {
  const parts = typeof doc.private_storage_path === "string" && doc.private_storage_path.split("/");
  if (!parts || parts.length !== 3 || parts[0] !== claim.claimant_user_id ||
      ![property.id, property.slug, property.canonical_slug].filter(Boolean).includes(parts[1])) return null;
  const filename = /^(?:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|\d{13})_([a-z0-9._-]{1,180})$/i.exec(parts[2])?.[1];
  return filename && !filename.includes("..") && MIMES[filename.split(".").at(-1).toLowerCase()] === doc.mime_type ? filename : null;
}

export function claimEvidenceScanReady(doc, claim, property) {
  const bytes = Number(doc.file_size_bytes);
  return Boolean(property && claim && evidenceFilename(doc, claim, property) &&
    doc.malware_scan_status === "clean" && doc.malware_scan_engine === "clamd-local-v1" &&
    typeof doc.malware_scan_object_version === "string" && doc.malware_scan_object_version &&
    /^[a-f0-9]{64}$/i.test(doc.checksum || "") && Number.isInteger(bytes) && bytes > 0 && bytes <= 4 * 1024 * 1024);
}

export async function downloadClaimEvidence({documentId, getStaff, authorize, createAdmin, audit}) {
  let staff;
  try {
    staff = await getStaff();
    authorize(staff);
  } catch {
    return respond("Use an authorized staff session to download claim evidence.", 403);
  }
  if (!UUID.test(documentId || "")) return respond("Claim evidence not found.", 404);
  const unavailable = "A verified scan of the current file is required before download.";
  try {
    const admin = createAdmin();
    const doc = await read(admin, "property_claim_documents", documentId, FIELDS);
    if (!doc) return respond("Claim evidence not found.", 404);
    const claim = await read(admin, "property_claims", doc.claim_id, "id, status, claimant_user_id, property_id");
    if (!claim || !OPEN_CLAIM_STATUSES.includes(claim.status)) return respond("Claim evidence not found.", 404);
    const property = await read(admin, "properties", claim.property_id, "id, slug, canonical_slug");
    const filename = property && evidenceFilename(doc, claim, property);
    const bytes = Number(doc.file_size_bytes);
    if (!claimEvidenceScanReady(doc, claim, property)) {
      return respond(unavailable, 409);
    }
    const {data: details, error: bucketError} = await admin.storage.getBucket("claim-documents");
    if (bucketError || details?.public !== false) throw new Error("Private evidence storage unavailable");
    const bucket = admin.storage.from("claim-documents");
    const objectMatches = ({data, error}) => !error && data?.version === doc.malware_scan_object_version &&
      data.contentType === doc.mime_type && data.size === bytes;
    if (!objectMatches(await bucket.info(doc.private_storage_path))) return respond(unavailable, 409);
    const {data: file, error: downloadError} = await bucket.download(doc.private_storage_path);
    if (downloadError || !file || file.size !== bytes) return respond(unavailable, 409);
    const buffer = await file.arrayBuffer();
    if (buffer.byteLength !== bytes || createHash("sha256").update(new Uint8Array(buffer)).digest("hex") !== doc.checksum.toLowerCase() ||
        !objectMatches(await bucket.info(doc.private_storage_path))) return respond(unavailable, 409);

    const latestDoc = await read(admin, "property_claim_documents", documentId, FIELDS);
    const latestClaim = await read(admin, "property_claims", claim.id, "id, status, claimant_user_id, property_id");
    if (!latestDoc || FIELDS.split(", ").some(field => latestDoc[field] !== doc[field]) ||
        !latestClaim || !OPEN_CLAIM_STATUSES.includes(latestClaim.status) ||
        latestClaim.claimant_user_id !== claim.claimant_user_id || latestClaim.property_id !== claim.property_id) {
      return respond(unavailable, 409);
    }
    await audit({staff, action: "claim.document.download", targetTable: "property_claim_documents",
      targetId: documentId, reason: "Staff downloaded verified evidence for an open claim", metadata: {claim_id: claim.id}});
    return new Response(buffer, {headers: {...PRIVATE_HEADERS, "Content-Type": "application/octet-stream",
      "Content-Length": String(bytes), "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Security-Policy": "sandbox; default-src 'none'", "Referrer-Policy": "no-referrer"}});
  } catch {
    return respond("Could not securely download the evidence. Try again.", 503);
  }
}
