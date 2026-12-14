import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (relPath) => readFileSync(join(process.cwd(), relPath), "utf8");

describe("Role UX simplification contracts (Batches B.5 & C.1-C.5)", () => {
  describe("C.2 OwnerMode Dossier Header Declutter", () => {
    const src = read("src/components/dashboard/OwnerMode.js");

    it("renders clean Primary/Secondary CTA hierarchy and accessible Property Tools menu", () => {
      expect(src).toContain('aria-haspopup="menu"');
      expect(src).toContain("aria-expanded={toolsOpen}");
      expect(src).toContain('role="menu"');
      expect(src).toContain('role="menuitem"');
      expect(src).toContain("Property Tools");
      expect(src).toContain('event.key === "Escape"');
      expect(src).toContain("toolsMenuRef.current.contains");
    });

    it("routes secondary actions into Property Tools without decorative star on 3D Spatial Studio", () => {
      expect(src).toContain("3D Spatial Studio");
      expect(src).not.toContain("✦ 3D Spatial Studio");
      expect(src).toContain("/dashboard/inventory/${activeListing.id}");
      expect(src).toContain("Deep Intel");
      expect(src).toContain("/stratosphere?view=radar&role=owner");
      expect(src).toContain('<InfoTip tipId="signalRadarOwners"');
      expect(src).toContain("Move Off-Market");
      expect(src).toContain("Store Off-Market");
      expect(src).toContain("Confirm Off-Market");
    });

    it("preserves Spatial Studio, busyListingId lock, pricing gauge, and SimpleDetail contracts", () => {
      expect(src).toContain("SpatialStudioRequestModal");
      expect(src).toContain("SPATIAL_STYLE_PRESETS");
      expect(src).toContain("/api/spatial/request");
      expect(src).toContain("const [busyListingId, setBusyListingId] = useState(null)");
      expect(src).toContain("const busyListingRef = useRef(null)");
      expect(src).toContain("disabled={busyListingId === activeListing.id}");
      expect(src).toContain("GeoPricingGauge");
      expect(src).toContain('id="listing-pricing-heading"');
      expect(src).toContain('<SimpleDetail label="Engagement Analytics">');
      expect(src).toContain("Not yet tracked");
    });
  });

  describe("B.5 & C.3 BrokerMode Real QR, Credential Save UX & Sticky Separation", () => {
    const src = read("src/components/dashboard/BrokerMode.js");

    it("replaces fake base64 QR with real generateQrMatrix + siteUrl SVG and privacy fallback", () => {
      expect(src).toContain('from "@/lib/qrCodeGenerator"');
      expect(src).toContain('from "@/lib/siteUrl"');
      expect(src).not.toContain("data:image/svg+xml;base64");
      expect(src).toContain('aria-label="Broker verification QR code"');
      expect(src).toContain("generateQrMatrix(siteUrl(targetPath))");
      expect(src).toContain("Public QR activates once your profile is public in Settings");
      expect(src).toContain('href="/settings#privacy"');
    });

    it("uses explicit Save Credentials action posting to /api/broker/credential instead of blur auto-save", () => {
      expect(src).toContain("Save Credentials");
      expect(src).toContain("savingCredentials");
      expect(src).toContain("credentialFeedback");
      expect(src).toContain('fetch("/api/broker/credential"');
      expect(src).not.toContain("onBlur={(e) => handleUpdateLicense");
      expect(src).not.toContain(".from('user_profiles')");
      expect(src).not.toContain('.from("user_profiles")');
    });

    it("moves TaskRail out of #broker-feed and organizes left column tabs", () => {
      const feedIndex = src.indexOf('id="broker-feed"');
      expect(feedIndex).toBeGreaterThan(-1);
      const feedSection = src.slice(feedIndex);
      expect(feedSection).not.toContain("<TaskRail");
      expect(feedSection).toContain("lg:max-h-[calc(100dvh-5rem)]");

      expect(src).toContain('aria-label="Broker workspace sections"');
      expect(src).toContain("Mandates &amp; Deals");
      expect(src).toContain("Saved Demands");
      expect(src).toContain("Tasks");
      expect(src).toContain('href="/dashboard/crm?tab=tasks"');
      expect(src).toContain("Open full CRM Tasks");
      expect(src).toContain("<TaskRail mockUserId={currentUser?.id} onSummary={handleTaskSummary} />");
    });

    it("preserves heading and claim allowlist counts", () => {
      expect(src.match(/>Broker Intelligence<\/h1>/g) || []).toHaveLength(2);
      expect(src.split("ScoutIt Verified").length - 1).toBe(1);
    });
  });

  describe("B.5 & C.5 BuyerMode Public Count, Shortlist Tabs & Live CMS Briefings", () => {
    const src = read("src/components/dashboard/BuyerMode.js");

    it("uses publicListings.length instead of raw listings.length for public spaces count", () => {
      expect(src).toContain("catalogue = []");
      expect(src).toContain("intel = []");
      expect(src).toContain("Browse All Spaces ({publicListings.length})");
      expect(src).toContain("{publicListings.length} active spaces");
      expect(src).not.toContain("listings.length");
    });

    it("organizes Your Board and Signals into a 2-tab Shortlist section while preserving Compare Board", () => {
      expect(src).toContain('aria-label="Shortlist sections"');
      expect(src).toContain("Saved Spaces");
      expect(src).toContain("Signals to Follow Up");
      expect(src).toContain("Your Board is ready");
      expect(src).toContain("Compare Board");
    });

    it("renders live CMS briefings inside Market Intelligence with clean fallback", () => {
      expect(src).not.toContain("BGC Condo Yields Rise");
      expect(src).not.toContain("Makati Central Resurgence");
      expect(src).not.toContain("High Street Expansion");
      expect(src).toContain("`/intel/${art.slug}`");
      expect(src).toContain("Browse Market Briefings");
    });

    it("collapses lower secondary cards with native details without adding extra SimpleDetail wrappers", () => {
      expect((src.match(/<SimpleDetail /g) || []).length).toBe(1);
      expect(src).toContain("<details");
      expect(src).toContain("<PostMoveEcosystem />");
      expect(src).toContain("<ResidentPassportCard />");
      expect(src).toContain("<VaultOfHonor />");
    });
  });

  describe("C.1 & C.4 Inbox Search, Conditional Lens Filter & Chrome Cleanup", () => {
    const src = read("src/app/dashboard/inbox/page.js");

    it("removes redundant sidebar Back to Workspace button while keeping mobile Back to leads", () => {
      expect(src).not.toContain('title="Back to Workspace"');
      expect(src).not.toContain('aria-label="Back to Workspace"');
      expect(src).toContain('aria-label="Back to leads"');
    });

    it("adds accessible conversation search and conditional lens filter rail", () => {
      expect(src).toContain('type="search"');
      expect(src).toContain('aria-label="Search conversations"');
      expect(src).toContain('aria-label="Clear search"');
      expect(src).toContain("presentLenses.length >= 2");
      expect(src).toContain('aria-label="Filter conversations by lens"');
      expect(src).toContain('"owner"');
      expect(src).toContain('"operator"');
      expect(src).toContain('"broker"');
      expect(src).toContain('"creator"');
      expect(src).toContain('"seeker"');
    });

    it("keeps Inbox free of raw hex colors, h3 headings, and sub-12px classes", () => {
      expect(src).not.toMatch(/#[0-9a-f]{3,8}/i);
      expect(src).not.toContain("<h3");
      expect(src).not.toMatch(/text-\[(?:[0-9]|1[01])px\]/);
    });
  });
});
