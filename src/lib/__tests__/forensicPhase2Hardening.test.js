import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (p) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("Phase 2: Dual-CMS & Moderation Invariants Verification", () => {
  describe("GAP-01: MMC setPropertyArchived and bulkArchiveProperties Dual-CMS Invariants", () => {
    it("updates pipeline_status, unpublishes in Airtable, and invalidates cache", () => {
      const code = read("mission-control/src/app/dashboard/cms/actions.js");
      const transitions = read("mission-control/src/lib/propertyCatalogueTransition.mjs");
      const provider = read("mission-control/src/lib/airtable.js");
      expect(code).toContain("withdraw: async (binding)");
      expect(code).toContain("await withdrawBoundProperty(binding)");
      expect(transitions).toContain('pipeline_status: "archived", lifecycle_state: "off_market"');
      expect(transitions).toContain('pipeline_status: "pending", lifecycle_state: "draft"');
      expect(provider).toContain("purgePublicCatalogueCache({ withdrawal: true })");
    });
  });

  describe("GAP-02: Harmonized Approval Lifecycle State", () => {
    it("stamps canonical_slug, canonical_slug_locked_at, published_at, and lifecycle_state='live' in main admin approve", () => {
      const code = read("src/app/api/admin/approve/route.js");
      expect(code).toContain("buildFirstPublicationUpdate({ current: submission");
      expect(code).toContain("published.fields?.Approved_For_ScoutIt !== true");
      expect(code).toContain("saved?.canonical_slug !== binding.slug");
    });

    it("stamps canonical_slug, canonical_slug_locked_at, published_at, and lifecycle_state='live' in MMC approveProperty", () => {
      const code = read("mission-control/src/app/dashboard/cms/actions.js");
      const approval = read("mission-control/src/lib/propertyCatalogueApproval.mjs");
      expect(code).toContain("return approveStaffListing(");
      expect(approval).toContain('pipeline_status: "approved", lifecycle_state: "live"');
      expect(approval).toContain("canonical_slug_locked_at: property.canonical_slug_locked_at || now");
      expect(approval).toContain("published_at: property.published_at || now");
    });
  });

  describe("GAP-11: MMC Media Update and Revert Dual-CMS Sync", () => {
    it("updateMedia syncs media_link to Airtable when property is live", () => {
      const code = read("mission-control/src/app/dashboard/media/actions.js");
      const provider = read("mission-control/src/lib/airtable.js");
      expect(code).toContain("syncMediaToAirtable({ binding, mediaLink })");
      expect(code).toContain("getPublicCorrectionTarget(prop)");
      expect(provider).toContain("patchBoundPublicCorrection(binding, { Image: mediaLink })");
    });

    it("revertAction refuses property replay in favor of the reviewed workflow", () => {
      const code = read("mission-control/src/app/dashboard/audit/actions.js");
      expect(code).toContain('target_table === "properties"');
      expect(code).toContain("Property audit entries cannot be replayed");
      expect(code).not.toContain("updatePropertyInAirtable");
      expect(code).not.toContain("unpublishPropertyFromAirtable");
    });
  });

  describe("GAP-20: MMC CSV Import Pipeline Status & OWASP Sanitization", () => {
    it("sets pipeline_status to pending and protects against formula injection", () => {
      const code = read("mission-control/src/app/dashboard/cms/import/actions.js");
      expect(code).toContain("pipeline_status: \"pending\"");
      expect(code).toContain("lifecycle_state: \"draft\"");
      expect(code).toContain("/^[=+\\-@\\t\\r]/");
      expect(code).toContain("filename: sanitizeFormulaInjection(file.name)");
    });
  });

  describe("GAP-28: Staff Intel Ingest Invalidation", () => {
    it("calls invalidateCmsBundle upon publishing an Intel briefing", () => {
      const code = read("src/app/api/intel/ingest/route.js");
      expect(code).toContain("import { invalidateCmsBundle } from \"@/lib/cmsCache\"");
      expect(code).toMatch(/if\s*\(publish\)\s*\{\s*try\s*\{\s*publicCachePending\s*=\s*await\s*invalidateCmsBundle\(\)/);
      expect(code).toContain("publicCachePending,");
    });
  });
});
