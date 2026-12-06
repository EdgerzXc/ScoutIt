import {findProperty} from "./propertyLookup";
import {isClaimable, DISCLAIMER_VERSION} from "./listerRelationship";
import {CLAIM_DOCUMENT_BUCKET, CLAIM_DOCUMENT_MAX_BYTES, CLAIM_DOCUMENT_MIMES, CLAIM_DOCUMENT_TYPES,
  claimDocumentFilename, isPublicClaimListing} from "./claimDocumentPath.mjs";

const failure = (error, status) => ({body: {error}, status});
export async function submitClaimIntake({admin, userId, propertyId, relationship, documents}) {
  const {property, error} = await findProperty(admin, propertyId, ["id", "slug", "canonical_slug", "title", "owner_id", "verified",
    "lister_relationship", "pipeline_status", "lifecycle_state", "moderation_status", "archived_at", "withdrawn_at", "permanently_removed_at"]);
  if (error) return failure("Could not verify that listing. Refresh before trying again.", 503);
  if (!isPublicClaimListing(property)) return failure("Property not found.", 404);
  if (property.owner_id === userId) return failure("This listing is already yours — there is nothing to claim.", 409);
  if (!isClaimable({lister_relationship: property.lister_relationship, owner_verified: property.verified === true})) {
    return failure("This listing's owner is already verified. Ownership disputes go through support rather than the claim flow.", 409);
  }
  if (documents == null) documents = [];
  const invalid = () => failure("One or more attachments are unavailable. Upload them again for this listing.", 422);
  if (!Array.isArray(documents) || documents.length > 4 || new Set(documents.map(doc => doc?.storagePath)).size !== documents.length) return invalid();
  const checked = [];
  if (documents.length) {
    const {data: bucketDetails, error: bucketError} = await admin.storage.getBucket(CLAIM_DOCUMENT_BUCKET);
    if (bucketError || bucketDetails?.public !== false) return failure("Private claim evidence is temporarily unavailable.", 503);
    const bucket = admin.storage.from(CLAIM_DOCUMENT_BUCKET);
    for (const doc of documents) {
      const filename = claimDocumentFilename(doc?.storagePath, userId, [property.id], {legacy: false});
      if (!filename || !CLAIM_DOCUMENT_TYPES.has(doc.documentType)) return invalid();
      const {data: object, error: objectError} = await bucket.info(doc.storagePath);
      const created = Date.parse(object?.createdAt);
      if (objectError || !Number.isFinite(created) || created > Date.now() + 60_000 || Date.now() - created >= 86400_000 ||
          object.contentType !== CLAIM_DOCUMENT_MIMES[filename.split(".").at(-1).toLowerCase()] ||
          !Number.isInteger(object.size) || object.size < 1 || object.size > CLAIM_DOCUMENT_MAX_BYTES || !object.version) return invalid();
      checked.push({storagePath: doc.storagePath, documentType: doc.documentType});
    }
  }
  const {data: receipt, error: transactionError} = await admin.rpc("submit_property_claim", {
    p_claimant: userId, p_property: property.id, p_relationship: relationship, p_declaration: DISCLAIMER_VERSION, p_documents: checked,
  });
  if (transactionError || !receipt) return failure("Could not confirm the claim submission. Refresh before trying again.", 503);
  if (receipt.state === "exists") return {status: 409, body: {error: "You already have an active claim for this property.", claimId: receipt.claimId, status: receipt.status}};
  if (receipt.state === "unavailable") return failure("This listing is unavailable for a claim. Refresh the listing.", 409);
  if (receipt.state === "attachments_unavailable") return invalid();
  if (receipt.state === "publication_pending") return failure("This listing has an update pending. Refresh before submitting the claim.", 409);
  if (receipt.state !== "submitted" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(receipt.claimId || "") || receipt.status !== "submitted") {
    return failure("Could not confirm the claim submission. Refresh before trying again.", 503);
  }
  return {status: 200, body: {success: true, claimId: receipt.claimId, status: "submitted", autoVerified: false,
    routedToStaff: true, message: "Property claim submitted for verification."},
    notification: {title: receipt.title, ownerId: receipt.ownerId, propertyId: property.id}};
}
