import { describe, expect, it, vi, afterEach } from "vitest";
import { publicationAccountCap, publicationPilotMode } from "../staffPublicationCapacity.mjs";
import { getActiveListingCap } from "../propertyLifecycle";
import { resolveMonetizationPhase } from "../monetizationGate";

afterEach(() => vi.unstubAllEnvs());
describe("staff and owner publication capacity policy", () => {
  it("matches every supported role and tier, including safe unknown defaults", () => {
    for (const role of ["owner", "broker", "seeker", "BROKER", " broker ", null]) {
      for (const tier of ["starry", "solar", "cluster", "universe", "unknown", null]) {
        expect(publicationAccountCap({role, subscription_tier: tier})).toBe(getActiveListingCap({role, tier}));
      }
    }
  });
  it("matches owner server phase precedence for database flags and explicit environments", () => {
    const keys = ["NEXT_PUBLIC_MONETIZATION_PHASE", "SCOUTIT_MONETIZATION_PHASE", "SCOUTIT_PRE_200_PREMIUM_LOCKER"];
    const environments = [{}, {NEXT_PUBLIC_MONETIZATION_PHASE: "pilot"}, {SCOUTIT_MONETIZATION_PHASE: "production"}, {SCOUTIT_PRE_200_PREMIUM_LOCKER: "1"}, {NEXT_PUBLIC_MONETIZATION_PHASE: "production", SCOUTIT_MONETIZATION_PHASE: "pilot"}];
    const flags = [{}, {pilot_zero_paywall: true}, {pre_launch_free_mode: true}, {production_enforced: true, pilot_zero_paywall: true}, {pre_200_premium_access: true}, {pre_launch_free_mode: false}];
    for (const environment of environments) {
      for (const key of keys) vi.stubEnv(key, environment[key]);
      for (const dbFlags of flags) {
        expect(publicationPilotMode(environment, dbFlags)).toBe(resolveMonetizationPhase({dbFlags, defaultPhase: "production_enforced"}) === "pilot_zero_paywall");
      }
    }
  });
});
