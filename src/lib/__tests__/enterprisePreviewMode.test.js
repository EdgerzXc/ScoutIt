import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const insertMock = vi.fn().mockResolvedValue({ error: null });
const fromMock = vi.fn(() => ({ insert: insertMock }));
const sendEmailMock = vi.fn().mockResolvedValue({ sent: true });

vi.mock("@/lib/supabaseAdmin", () => ({
  supabaseAdmin: { from: fromMock },
}));

vi.mock("@/lib/turnstile", () => ({
  turnstileGuard: vi.fn().mockResolvedValue(null),
  clientIpFrom: vi.fn().mockReturnValue("127.0.0.1"),
}));

vi.mock("@/lib/email", () => ({
  isEmailConfigured: vi.fn().mockReturnValue(true),
  sendEmail: sendEmailMock,
  renderEmail: vi.fn().mockReturnValue("<html></html>"),
}));

vi.mock("@/lib/serverAuth", () => ({
  resolveUserId: vi.fn().mockResolvedValue("user-preview-check"),
}));

const { POST: contactPOST } = await import("@/app/api/contact/route");
const { POST: activateRolePOST } = await import("@/app/api/user/activate-role/route");

const readSource = (relPath) => readFileSync(resolve(process.cwd(), relPath), "utf8");

describe("Enterprise Preview Mode (Registration Closed, Workspace Enabled)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects topic: 'enterprise' on POST /api/contact with 403 and zero DB/email writes", async () => {
    const req = new Request("https://www.scoutit.space/api/contact", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.44" },
      body: JSON.stringify({
        name: "Corp Admin",
        email: "admin@example.com",
        subject: "Enterprise onboarding request",
        message: "We want to sign up 100 properties.",
        topic: "enterprise",
        turnstileToken: "tok-valid",
      }),
    });

    const res = await contactPOST(req);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe("ENTERPRISE_REGISTRATION_CLOSED");
    expect(fromMock).not.toHaveBeenCalled();
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("rejects self-activation of 'mc_enterprise' and 'enterprise' on POST /api/user/activate-role", async () => {
    for (const role of ["mc_enterprise", "enterprise"]) {
      const req = new Request("https://www.scoutit.space/api/user/activate-role", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.45" },
        body: JSON.stringify({ role }),
      });
      const res = await activateRolePOST(req);
      expect(res.status).toBe(400);
    }
  });

  it("keeps /enterprise as a rich preview with zero signup/intake paths or em dashes", () => {
    const enterprisePage = readSource("src/app/enterprise/page.js");
    expect(enterprisePage).toContain("ScoutItWordmark");
    expect(enterprisePage).toContain('id="console-preview"');
    expect(enterprisePage).toContain("Enterprise Console Preview");
    expect(enterprisePage).not.toContain("/contact?topic=enterprise");
    expect(enterprisePage).not.toContain("Start Enterprise Intake");
    expect(enterprisePage).not.toContain("\u2014");

    const contactClient = readSource("src/app/contact/ContactClient.js");
    expect(contactClient).not.toContain('id: "enterprise"');
    expect(contactClient).toContain("ENTERPRISE PREVIEW ONLY");

    const missionControlMode = readSource("src/components/dashboard/MissionControlMode.js");
    expect(missionControlMode).toContain("Open the Enterprise preview");
    expect(missionControlMode).toContain("Preview mode");
  });
});
