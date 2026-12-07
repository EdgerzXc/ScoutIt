import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  normalizeLocationGroup,
  groupOwnerListingsByLocation,
  buildOwnerListingSignals,
} from "../ownerPortfolioSignals";

const root = process.cwd();
const readSource = (relPath) => fs.readFileSync(path.join(root, relPath), "utf8");

function makeCompleteListing(overrides = {}) {
  return {
    id: "prop-1",
    title: "The Beacon Executive Tower",
    location: "BGC, Taguig",
    price: 250000,
    desc: "Fully fitted corner office floor with backup power, dedicated reception, and panoramic skyline frontage.",
    hasMedia: true,
    coordinates: { lat: 14.5547, lng: 121.0244 },
    spaceCategory: "Commercial",
    details: { floorArea: 320, ceilingHeight: 3.4, parkingSlots: 4 },
    lifecycleState: "live",
    pipelineStatus: "approved",
    lastVerifiedDate: new Date("2026-12-01T00:00:00Z").toISOString(),
    matterportTourUrl: "https://my.matterport.com/show/?m=abc123",
    ...overrides,
  };
}

describe("ownerPortfolioSignals", () => {
  it("normalizes and merges punctuation variants like BGC Taguig and BGC, Taguig", () => {
    expect(normalizeLocationGroup("BGC Taguig").key).toBe("bgc taguig");
    expect(normalizeLocationGroup("BGC,  TAGUIG").key).toBe("bgc taguig");
    expect(normalizeLocationGroup("").key).toBe("unspecified");

    const grouped = groupOwnerListingsByLocation([
      { id: "1", location: "BGC Taguig" },
      { id: "2", location: "BGC, Taguig" },
      { id: "3", location: "Makati CBD" },
    ]);

    expect(grouped).toHaveLength(2);
    expect(grouped[0].label).toBe("BGC, Taguig");
    expect(grouped[0].items.map((x) => x.id)).toEqual(["1", "2"]);
    expect(grouped[1].label).toBe("Makati CBD");
  });

  it("flags pending messages first and points Reply to the exact deal thread", () => {
    const now = new Date("2026-12-07T00:00:00Z").getTime();
    const signals = buildOwnerListingSignals(
      makeCompleteListing(),
      [{ id: "deal-42", status: "pending" }],
      now
    );

    expect(signals.hasMessages).toBe(true);
    expect(signals.pendingCount).toBe(1);
    expect(signals.badges.some((b) => b.id === "messages" && b.label === "1 Message")).toBe(true);
    expect(signals.primaryAction).toEqual({
      id: "inbox",
      label: "Reply",
      tooltip: "Open pending message in Inbox",
      href: "/dashboard/inbox?dealId=deal-42",
      emphasize: true,
    });
  });

  it("flags incomplete listings below 70% with missing items in tooltip", () => {
    const now = new Date("2026-12-07T00:00:00Z").getTime();
    const signals = buildOwnerListingSignals(
      makeCompleteListing({ desc: "", hasMedia: false, details: {} }),
      [],
      now
    );

    expect(signals.needsUpdate).toBe(true);
    const updateBadge = signals.badges.find((b) => b.id === "update");
    expect(updateBadge).toBeTruthy();
    expect(updateBadge.label).toBe("Needs Update");
    expect(updateBadge.tooltip).toContain("Missing:");
    expect(signals.primaryAction.id).toBe("edit");
    expect(signals.primaryAction.label).toBe("Update");
  });

  it("flags unverified or stale live listings and missing 3D floor plans", () => {
    const now = new Date("2026-12-07T00:00:00Z").getTime();
    const signals = buildOwnerListingSignals(
      makeCompleteListing({
        lastVerifiedDate: null,
        matterportTourUrl: "",
        details: { floorArea: 100, ceilingHeight: 3, parkingSlots: 2 },
      }),
      [],
      now
    );

    expect(signals.needsVerify).toBe(true);
    expect(signals.has3dVault).toBe(false);
    expect(signals.badges.some((b) => b.id === "verify" && b.label === "Unverified")).toBe(true);
    expect(signals.badges.some((b) => b.id === "no3d" && b.label === "No 3D")).toBe(true);
    expect(signals.primaryAction.label).toBe("Verify");
  });

  it("suppresses No 3D when spatial_floorplan_3d exists and marks healthy listings All Good", () => {
    const now = new Date("2026-12-07T00:00:00Z").getTime();
    const signals = buildOwnerListingSignals(
      makeCompleteListing({
        matterportTourUrl: "",
        details: {
          floorArea: 100,
          ceilingHeight: 3,
          parkingSlots: 2,
          spatial_floorplan_3d: { version: "1.0", rooms: [] },
        },
      }),
      [],
      now
    );

    expect(signals.has3dVault).toBe(true);
    expect(signals.badges).toHaveLength(1);
    expect(signals.badges[0].id).toBe("ready");
    expect(signals.badges[0].label).toBe("All Good");
    expect(signals.primaryAction.label).toBe("Open");
  });

  it("wires OwnerMode and OwnerListingCard as full-width action rows with filter pills and tooltips", () => {
    const ownerMode = readSource("src/components/dashboard/OwnerMode.js");
    const card = readSource("src/components/dashboard/cards/OwnerListingCard.js");

    expect(ownerMode).toContain("groupOwnerListingsByLocation");
    expect(ownerMode).toContain("buildOwnerListingSignals");
    expect(ownerMode).toContain('id: "messages", label: "Messages"');
    expect(ownerMode).toContain('id: "updates", label: "Needs Update"');
    expect(ownerMode).toContain('div className="flex flex-col gap-3"');

    expect(card).toContain("Number.isFinite(completeness) ? (");
    expect(card).toContain("COMPLETENESS_UNKNOWN_LABEL");
    expect(card).toContain("With the ScoutIt team");
    expect(card).toContain("title={badge.tooltip}");
    expect(card).toContain("title={primaryAction.tooltip}");
    expect(card).toContain("md:flex-row md:items-center md:justify-between");
  });
});
