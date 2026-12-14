import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

function walkJsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJsFiles(full, out);
    else if (/\.(js|jsx|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe("Slice 6 hardening — zero framer-motion, universal modal portals, auth/429 fixes & security headers", () => {
  it("contains zero framer-motion imports anywhere in src/", () => {
    const srcFiles = walkJsFiles(path.resolve(process.cwd(), "src"));
    const offenders = srcFiles.filter((file) =>
      /from\s+["']framer-motion["']/.test(fs.readFileSync(file, "utf8"))
    );
    expect(offenders).toEqual([]);
  });

  it("portals all customer/admin/stratosphere modals to document.body at z-1100+", () => {
    const modalFiles = [
      "src/components/dashboard/ResidentPassportCard.js",
      "src/components/stratosphere/CommunityConnectModal.js",
      "src/components/property/InquiryModal.js",
      "src/components/property/UnitInquiryModal.js",
      "src/components/property/DirectCallModal.js",
      "src/components/property/OperatorRequestModal.js",
      "src/components/profile/ProfileContactModal.js",
      "src/components/property/PromoteModal.js",
      "src/components/property/ShareModal.js",
      "src/components/stratosphere/SignalComposer.js",
      "src/components/admin/FeatureConsolePanel.js",
      "src/app/off-market/page.js",
    ];
    for (const rel of modalFiles) {
      const code = read(rel);
      expect(code, `${rel} must use createPortal`).toContain("createPortal");
      expect(code, `${rel} must portal into document.body`).toContain("document.body");
      if (rel.endsWith("CommunityConnectModal.js")) {
        expect(read("src/components/stratosphere/community-connect-modal.css")).toContain("z-index: 1100");
      } else if (rel.endsWith("SignalComposer.js")) {
        expect(read("src/components/stratosphere/signal-composer.css")).toContain("z-index: 1100");
      } else if (rel.endsWith("ProfileContactModal.js")) {
        expect(read("src/components/profile/ProfileContactModal.css")).toContain("z-index: 1100");
      } else {
        expect(code, `${rel} must layer at z-[1100]`).toContain("z-[1100]");
      }
    }
  });

  it("attaches Bearer auth, JSON parse guards, 429 Retry-After, and timer cleanup in ResidentPassportCard", () => {
    const code = read("src/components/dashboard/ResidentPassportCard.js");
    expect(code).toContain("headers.Authorization = `Bearer ${session.access_token}`");
    expect(code).toContain("parseRetryAfterSeconds");
    expect(code).toContain("copyTimerRef");
    expect(code).toContain("closeTimerRef");
    expect(code).toContain("clearTimeout");
    expect(code).toContain(".catch(() => ({}))");
    expect(code).not.toContain("emerald-");
    expect(code).not.toContain("bg-black/");
  });

  it("adds submitInFlightRef double-spend latch, state reset, 429 handling, and tokenized CSS in CommunityConnectModal", () => {
    const js = read("src/components/stratosphere/CommunityConnectModal.js");
    const css = read("src/components/stratosphere/community-connect-modal.css");
    expect(js).toContain("submitInFlightRef");
    expect(js).toContain("if (submitInFlightRef.current || submitting) return;");
    expect(js).toContain("[isOpen, signal?.id]");
    expect(js).toContain("parseRetryAfterSeconds");
    expect(css).not.toContain("#0b0b0c");
    expect(css).not.toContain("#e8ae3c");
    expect(css).not.toContain("#f7c64e");
    expect(css).toContain("env(safe-area-inset-bottom)");
    expect(css).toContain("max-height: 90dvh");
  });

  it("deduplicates /discover outage alerts, routes /wishlist through loadPublicCatalog, and restores ConnectsBreakdown focus", () => {
    const discoverClient = read("src/app/discover/DiscoverClient.js");
    const discoverSearch = read("src/components/discover/DiscoverSearch.js");
    expect(discoverClient).toContain("suppressCatalogAlert={true}");
    expect(discoverClient).toContain("externalRetryCount={retryCount}");
    expect(discoverSearch).toContain("suppressCatalogAlert = false");
    expect(discoverSearch).toContain("externalRetryCount = 0");

    const wishlist = read("src/app/wishlist/page.js");
    expect(wishlist).toContain("loadPublicCatalog");
    expect(wishlist).toContain("formatCatalogErrorMessage");

    const connects = read("src/components/dashboard/ConnectsBreakdown.js");
    expect(connects).toContain("openerRef");
    expect(connects).toContain("shouldRestoreFocusRef");
    expect(connects).toContain("wasOpenRef");
  });

  it("removes decorative emojis & em dashes from ConnectsReceipt and SpatialCanvas dossier and hardens claim/cron headers", () => {
    const receipt = read("src/components/connects/ConnectsReceipt.js");
    expect(receipt).toContain("Handshake");
    expect(receipt).not.toContain("🤝");
    expect(receipt).not.toContain("until they reply —");

    const canvas = read("src/components/maps/SpatialCanvas.js");
    expect(canvas).toContain("useModalDialog");
    expect(canvas).toContain("dossierDialogRef");
    expect(canvas).not.toContain("📍 SPATIAL LOCATION DOSSIER");
    expect(canvas).not.toContain("✅ Accredited");
    expect(canvas).not.toContain("🛰️ OPEN SENTINEL-2");

    const nextConfig = read("next.config.mjs");
    expect(nextConfig).toContain("source: '/claim/:path*'");
    expect(nextConfig).toContain("'/api/cron/:path*'");

    const intelCron = read("src/app/api/cron/intel-agent/route.js");
    expect(intelCron).toContain("withCronEventLog");
    expect(intelCron).toContain("private, no-store");
  });
});
