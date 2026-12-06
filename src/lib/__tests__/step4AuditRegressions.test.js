import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  SAVED_SIGNALS_STORAGE_KEY,
  getLocalSavedSignals,
  saveSignalLocally,
} from "@/lib/savedSignalsClient";
import { buildFirstPublicationUpdate } from "@/lib/propertyLifecycle";
import { getPublicEditTarget } from "@/lib/propertyEditPolicy.mjs";
import { isPublicClaimListing } from "@/lib/claimDocumentPath.mjs";
import { loadPublicPropertyUnits } from "@/lib/unitsSync";

const read = (p) => readFileSync(join(process.cwd(), p), "utf8");

describe("Step 4 live audit bug regressions", () => {
  beforeEach(() => {
    const store = new Map();
    globalThis.window = {
      dispatchEvent: () => true,
    };
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };
  });

  it("savedSignalsClient persists and normalizes both signalType and signal_type so Saved Signals and Buyer/Seeker dashboard never crash on toUpperCase()", () => {
    // Legacy localStorage entry written before signalType normalization
    globalThis.localStorage.setItem(
      SAVED_SIGNALS_STORAGE_KEY,
      JSON.stringify([{ id: "sig-1", title: "Legacy Saved", signal_type: "commercial_promo" }])
    );
    const legacy = getLocalSavedSignals();
    expect(legacy[0].signalType).toBe("commercial_promo");
    expect(legacy[0].signal_type).toBe("commercial_promo");

    const updated = saveSignalLocally({ id: "sig-2", title: "Fresh Saved", signal_type: "want_space" });
    expect(updated[0].signalType).toBe("want_space");
    expect(updated[0].signal_type).toBe("want_space");
  });

  it("SignalDossierCard & CommunityConnectModal guard signalType/district/terminalState before calling toUpperCase(), and clear local save on close", () => {
    const card = read("src/components/stratosphere/SignalDossierCard.js");
    expect(card).toContain("signal.signalType || signal.signal_type");
    expect(card).toContain("removeSignalLocally(signal.id)");
    expect(card).toContain("notifySavedChanged(false)");
    expect(card).not.toContain("typeLabel.toUpperCase()");

    const modal = read("src/components/stratosphere/CommunityConnectModal.js");
    expect(modal).not.toContain("{signal.district.toUpperCase()}");
    expect(modal).not.toContain("{signal.terminalState.toUpperCase()}");
  });

  it("BulkImporterMode overlay sits above the z-[1000] fixed global Header", () => {
    const src = read("src/components/dashboard/BulkImporterMode.js");
    expect(src).toContain("z-[1100]");
  });

  it("RecommendationInvitation forwards the Supabase Bearer token instead of triggering 401 with bare credentials include", () => {
    const src = read("src/components/dashboard/RecommendationInvitation.js");
    expect(src).toContain("getSession");
    expect(src).toContain("Bearer ${token}");
  });

  it("buildFirstPublicationUpdate clears withdrawn_at and archived_at so re-published listings pass public edit and claim gates", () => {
    const rePublished = buildFirstPublicationUpdate({
      current: {
        canonical_slug: "qa-test-tower",
        slug: "qa-test-tower",
        publication_external_record_id: "recTest123",
        withdrawn_at: "2026-12-06T09:20:37.703Z",
        archived_at: "2026-12-06T09:20:37.703Z",
      },
      computedSlug: "qa-test-tower",
      airtableRecordId: "recTest123",
    });

    expect(rePublished.withdrawn_at).toBeNull();
    expect(rePublished.archived_at).toBeNull();
    expect(rePublished.lifecycle_state).toBe("live");
    expect(rePublished.pipeline_status).toBe("approved");
    expect(getPublicEditTarget(rePublished)).toEqual({
      binding: { slug: "qa-test-tower", recordId: "recTest123" },
    });
    expect(isPublicClaimListing(rePublished)).toBe(true);
  });

  it("loadPublicPropertyUnits maps Supabase property_units and gates private operator names; publish forwards unitsOverride", async () => {
    const serviceClient = {
      from(table) {
        if (table === "property_units") {
          return {
            select: () => ({
              eq: () => ({
                order: async () => ({
                  data: [
                    { id: "u-pub", name: "Unit 101", size_sqm: 120, operator_id: "op-pub", price: 95000 },
                    { id: "u-priv", name: "Unit 102", size_sqm: 80, operator_id: "op-priv", price: 65000 },
                  ],
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            in: async () => ({
              data: [
                { id: "op-pub", display_name: "Public Operator", is_profile_public: true },
                { id: "op-priv", display_name: "Hidden Operator", is_profile_public: false },
              ],
              error: null,
            }),
          }),
        };
      },
    };

    const units = await loadPublicPropertyUnits(serviceClient, "prop-1");
    expect(units).toHaveLength(2);
    expect(units[0].operator_display_name).toBe("Public Operator");
    expect(units[1].operator_display_name).toBeNull();

    const publishSrc = read("src/app/api/dashboard/publish/route.js");
    expect(publishSrc).toContain("loadPublicPropertyUnits(supabaseAdmin, submissionId)");
  });
});
