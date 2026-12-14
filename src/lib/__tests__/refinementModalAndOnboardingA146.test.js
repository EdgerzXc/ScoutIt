import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { statusFromDateOfBirth } from "@/lib/adultEligibility";

const read = (rel) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

describe("A-146 — CRM Import, TaskRail, BookingModal, ListerDeclarationModal & Onboarding repairs", () => {
  it("ImportLeadsModal preserves parsed rows on failed commit, supports keyboard upload, and avoids amber-400/500 classes", () => {
    const modal = read("src/components/dashboard/crm/ImportLeadsModal.js");
    const crmPage = read("src/app/dashboard/crm/page.js");

    expect(modal).toContain('role="button"');
    expect(modal).toContain("tabIndex={0}");
    expect(modal).toContain('e.key === "Enter" || e.key === " "');
    expect(modal).toContain("const handleCommit = async () =>");
    expect(modal).toContain("const result = await onImport?.(leadsToImport);");
    expect(modal).toContain("if (result && result.ok === false)");
    expect(modal).toContain('role="alert"');
    expect(modal).toContain("createPortal");
    expect(modal).toContain("z-[1100]");
    expect(modal).not.toContain("amber-400");
    expect(modal).not.toContain("amber-500");
    expect(modal).not.toContain("Super-User Lead Mobility");
    expect(modal).not.toContain("Sanity Preview");
    expect(modal).toContain("Preview (First 3 Rows)");

    expect(crmPage).toContain('const roleForCard = viewingAs === "all" ? "owner" : (viewingAs || "owner");');
    expect(crmPage).toContain("return { ok: true, savedCount:");
    expect(crmPage).toContain("return { ok: false, error: errorMessage };");
  });

  it("TaskRail marks inline error as role=alert and gives non-submit buttons type=button", () => {
    const rail = read("src/components/dashboard/crm/TaskRail.js");

    expect(rail).toContain('{error && <p role="alert" className="text-error text-xs">{error}</p>}');
    const buttonTags = rail.match(/<button\b[^>]*>/g) || [];
    expect(buttonTags.length).toBeGreaterThanOrEqual(6);
    for (const tag of buttonTags) {
      expect(tag).toMatch(/type="(button|submit)"/);
    }
  });

  it("BookingModal shows an inline role=alert error banner inside the dialog on failed booking", () => {
    const booking = read("src/components/dashboard/BookingModal.js");

    expect(booking).toContain("const [submitError, setSubmitError] = useState(null);");
    expect(booking).toContain('if (err.code === "VIEWING_CHANGED")');
    expect(booking).toContain("setSubmitError(msg);");
    expect(booking).toContain("submitErrorRef.current?.focus()");
    expect(booking).toContain("createPortal");
    expect(booking).toContain("z-[1100]");
    expect(booking).toContain('role="alert"');
  });

  it("ListerDeclarationModal renders live inline guidance without requiring a disabled click and omits em dashes in UI copy", () => {
    const lister = read("src/components/dashboard/ListerDeclarationModal.js");

    expect(lister).not.toContain("touched");
    expect(lister).toContain("{!ready && !error && !busy && (");
    expect(lister).toContain('role="status"');
    expect(lister).toContain("Cancel and keep as draft");
    expect(lister).not.toContain("Cancel — keep as draft");
    expect(lister).not.toContain("Asked once per listing — you won&apos;t see this again");
  });

  it("Onboarding enforces Step 2 18+/name validation before Continue, supports Enter submission, and uses non-overlapping mobile header", () => {
    const onboarding = read("src/app/onboarding/page.js");

    expect(onboarding).toContain('import { statusFromDateOfBirth } from "@/lib/adultEligibility";');
    expect(onboarding).toContain("const profileValid = trimmedName.length >= 2 && Boolean(dobCheck?.ok);");
    expect(onboarding).toContain("Enter at least 2 characters for your full name.");
    expect(onboarding).toContain('if (profileValid) setStep(3);');
    expect(onboarding).toContain("Step 1 of 4");
    expect(onboarding).toContain("Step 2 of 4");
    expect(onboarding).toContain("Step 3 of 4");
    expect(onboarding).toContain("Step 4 of 4");
    expect(onboarding).not.toContain("Phase 01 //");
    expect(onboarding).not.toContain("Layer 04 Crust");
    expect(onboarding).toContain("flex items-center justify-between gap-2");

    // Parity check with statusFromDateOfBirth
    expect(statusFromDateOfBirth("2015-05-10", new Date("2026-12-14T00:00:00Z")).ok).toBe(false);
    expect(statusFromDateOfBirth("1994-05-10", new Date("2026-12-14T00:00:00Z")).ok).toBe(true);
  });

  it("portals NewDealModal, DealFileSlideOver, EventEditorModal, ViewingDetailModal, RoleActivationModal, QuotaSwapModal, ListerDeclarationModal, and BuildingShellAttachModal above mobile BottomNav", () => {
    const portalFiles = [
      "src/components/dashboard/crm/NewDealModal.js",
      "src/components/dashboard/crm/DealFileSlideOver.js",
      "src/components/calendar/EventEditorModal.js",
      "src/components/calendar/ViewingDetailModal.js",
      "src/components/profile/RoleActivationModal.js",
      "src/components/dashboard/QuotaSwapModal.js",
      "src/components/dashboard/ListerDeclarationModal.js",
      "src/components/dashboard/BuildingShellAttachModal.js",
    ];
    for (const rel of portalFiles) {
      const src = read(rel);
      expect(src, `${rel} must use createPortal`).toContain("createPortal");
      expect(src, `${rel} must target document.body`).toContain("document.body");
      expect(src, `${rel} must layer at z-1100+`).toMatch(/z-\[1100\]|z-index:\s*1100/);
    }

    const eventEditor = read("src/components/calendar/EventEditorModal.js");
    const viewingDetail = read("src/components/calendar/ViewingDetailModal.js");
    expect(eventEditor).toContain("var(--modal-scrim)");
    expect(eventEditor).not.toContain("bg-black/70");
    expect(viewingDetail).toContain("var(--modal-scrim)");
    expect(viewingDetail).not.toContain("bg-black/70");
    expect(viewingDetail).not.toContain("👁");
    expect(viewingDetail).toContain("<Eye ");

    const roleModal = read("src/components/profile/RoleActivationModal.js");
    expect(roleModal).toContain("useModalDialog");
    expect(roleModal).toContain("closeTimerRef");
    expect(roleModal).toContain("clearTimeout");
    expect(roleModal).toContain("getSession");
  });
});
