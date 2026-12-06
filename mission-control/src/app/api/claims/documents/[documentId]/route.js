import { downloadClaimEvidence } from "@/lib/claimEvidenceDownload.mjs";
import { assertTier, getCurrentStaff, logActionStrict, TIERS } from "@/lib/rbac";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET(_request, {params}) {
  const {documentId} = await params;
  return downloadClaimEvidence({documentId, getStaff: getCurrentStaff,
    authorize: staff => assertTier(staff, TIERS.OPS_MANAGER), createAdmin: createAdminClient, audit: logActionStrict});
}
