import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  allowedSignalTypesForProfile,
  isSignalTypeAllowedForProfile,
  roleRequirementMessageForSignalType,
  SEEKER_BASE_SIGNAL_TYPES,
  validateDraft,
} from "@/lib/communityPosting";
import { SIGNAL_TYPES } from "@/lib/communitySignalsAdapter";

const read = (p) => readFileSync(join(process.cwd(), p), "utf8");

describe("Signal account & role-based posting matrix", () => {
  it("keeps Seeker-only accounts strictly on the 4 baseline signal types", () => {
    const seeker = { role: "buyer", primary_mode: "buyer", active_roles: ["buyer"] };
    const allowed = allowedSignalTypesForProfile(seeker);

    expect(allowed).toEqual([...SEEKER_BASE_SIGNAL_TYPES]);
    expect(allowed).not.toContain(SIGNAL_TYPES.COMMERCIAL_PROMOTION);
    expect(allowed).not.toContain(SIGNAL_TYPES.UPCOMING_SUPPLY);
    expect(allowed).not.toContain(SIGNAL_TYPES.REPRESENTING_CLIENT);
    expect(isSignalTypeAllowedForProfile(SIGNAL_TYPES.COMMERCIAL_PROMOTION, seeker)).toBe(false);
    expect(isSignalTypeAllowedForProfile(SIGNAL_TYPES.LOOKING_FOR, seeker)).toBe(true);
  });

  it("unlocks Commercial Promotion and Upcoming Supply for Owner, Operator, and Creator roles without exposing broker-only types", () => {
    const owner = { role: "owner", active_roles: ["buyer", "owner"] };
    expect(allowedSignalTypesForProfile(owner)).toContain(SIGNAL_TYPES.COMMERCIAL_PROMOTION);
    expect(allowedSignalTypesForProfile(owner)).toContain(SIGNAL_TYPES.UPCOMING_SUPPLY);
    expect(allowedSignalTypesForProfile(owner)).not.toContain(SIGNAL_TYPES.REPRESENTING_CLIENT);

    const operator = { role: "operator", active_roles: ["operator"] };
    expect(allowedSignalTypesForProfile(operator)).toContain(SIGNAL_TYPES.COMMERCIAL_PROMOTION);
    expect(allowedSignalTypesForProfile(operator)).toContain(SIGNAL_TYPES.UPCOMING_SUPPLY);
    expect(allowedSignalTypesForProfile(operator)).not.toContain(SIGNAL_TYPES.REPRESENTING_CLIENT);

    const photographer = { role: "photographer", provider_type: "photographer" };
    expect(allowedSignalTypesForProfile(photographer)).toContain(SIGNAL_TYPES.COMMERCIAL_PROMOTION);
    expect(allowedSignalTypesForProfile(photographer)).not.toContain(SIGNAL_TYPES.REPRESENTING_CLIENT);
  });

  it("unlocks Representing a Client only when Broker / Salesperson role is present (or staff/admin)", () => {
    const broker = { role: "broker", active_roles: ["broker"] };
    expect(allowedSignalTypesForProfile(broker)).toContain(SIGNAL_TYPES.REPRESENTING_CLIENT);
    expect(allowedSignalTypesForProfile(broker)).toContain(SIGNAL_TYPES.COMMERCIAL_PROMOTION);
    expect(allowedSignalTypesForProfile(broker)).toContain(SIGNAL_TYPES.UPCOMING_SUPPLY);

    const admin = { role: "admin" };
    expect(allowedSignalTypesForProfile(admin)).toHaveLength(7);
  });

  it("validates role eligibility inside validateDraft when authorProfile is passed", () => {
    const { ok, errors } = validateDraft({
      authorAccountId: "u-seeker",
      authorProfile: { role: "buyer", active_roles: ["buyer"] },
      signalType: SIGNAL_TYPES.COMMERCIAL_PROMOTION,
      title: "Building promo",
      body: "Available floor in BGC",
      district: "BGC",
      city: "Taguig",
      identityMode: "public",
    });
    expect(ok).toBe(false);
    expect(errors.some((e) => e.code === "ROLE_REQUIRED")).toBe(true);
    expect(roleRequirementMessageForSignalType(SIGNAL_TYPES.COMMERCIAL_PROMOTION)).toMatch(/Owner, Broker, Operator, or Service Provider/);
  });

  it("enforces an immediate sign-in gate and role filtering in SignalComposer UI", () => {
    const src = read("src/components/stratosphere/SignalComposer.js");
    expect(src).toContain('authState === "signed_out"');
    expect(src).toContain("Sign in to post a signal");
    expect(src).toContain("allowedSignalTypesForProfile(identity)");
    expect(src).toContain("visibleGroups.map");
  });
});

describe("POST /api/community/signals server role gate", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("returns HTTP 403 ROLE_REQUIRED when a Seeker-only user POSTs a commercial_promotion", async () => {
    vi.doMock("@/lib/serverAuth", () => ({
      resolveUserId: async () => "user-seeker-1",
      assertAdultEligibility: async () => true,
    }));
    vi.doMock("@/lib/supabaseAdmin", () => ({
      supabaseAdmin: {
        from(table) {
          if (table === "user_profiles") {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      role: "buyer",
                      primary_mode: "buyer",
                      active_roles: ["buyer"],
                      provider_type: null,
                      is_shadowbanned: false,
                      archived_at: null,
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }
          return {
            select: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
            }),
          };
        },
      },
    }));

    const { POST } = await import("@/app/api/community/signals/route");
    const req = new Request("https://www.scoutit.space/api/community/signals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        signalType: SIGNAL_TYPES.COMMERCIAL_PROMOTION,
        title: "Promo from seeker",
        body: "District promo in BGC",
        district: "BGC",
        city: "Taguig",
        identityMode: "anonymous",
      }),
    });

    const res = await POST(req);
    const json = await res.json();
    expect(res.status).toBe(403);
    expect(json.code).toBe("ROLE_REQUIRED");
  });
});
