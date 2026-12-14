import { describe, expect, it } from "vitest";
import { normalizePrivateReturnPath } from "@/lib/authReturnPath";

describe("private auth return paths", () => {
  it("preserves dashboard and admin deep links", () => {
    expect(normalizePrivateReturnPath("/dashboard/inbox?deal=42#reply")).toBe("/dashboard/inbox?deal=42#reply");
    expect(normalizePrivateReturnPath("/admin")).toBe("/admin");
  });

  it("preserves settings, wishlist, and workspace-adjacent portal deep links", () => {
    expect(normalizePrivateReturnPath("/settings")).toBe("/settings");
    expect(normalizePrivateReturnPath("/wishlist")).toBe("/wishlist");
    expect(normalizePrivateReturnPath("/settings?tab=privacy")).toBe("/settings?tab=privacy");
    expect(normalizePrivateReturnPath("/brokers/portal")).toBe("/brokers/portal");
    expect(normalizePrivateReturnPath("/off-market?slug=one-ecom")).toBe("/off-market?slug=one-ecom");
    expect(normalizePrivateReturnPath("/profile")).toBe("/profile");
    expect(normalizePrivateReturnPath("/stratosphere?action=post")).toBe("/stratosphere?action=post");
  });

  it.each([
    "https://attacker.example/dashboard",
    "//attacker.example/dashboard",
    "/property/one-ecom-center",
    "javascript:alert(1)",
    "",
    null,
  ])("rejects an unsafe return target: %s", (candidate) => {
    expect(normalizePrivateReturnPath(candidate)).toBe("/dashboard");
  });
});
