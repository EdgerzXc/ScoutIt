import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BUILDING_SHELL_TYPOGRAPHY,
  buildHollowShellPropertyRow,
  canAttachUnitToShell,
  findDuplicateBuildingCandidate,
  isBuildingShell,
} from "@/lib/buildingShell";

const read = (p) => readFileSync(join(process.cwd(), p), "utf8");

describe("A-154 Pillar 1 — Hollow Building Shell domain logic", () => {
  it("identifies hollow shells cleanly without misclassifying ordinary properties", () => {
    expect(isBuildingShell({ is_building_shell: true })).toBe(true);
    expect(isBuildingShell({ property_type: BUILDING_SHELL_TYPOGRAPHY })).toBe(true);
    expect(isBuildingShell({ SpaceTypography: BUILDING_SHELL_TYPOGRAPHY })).toBe(true);
    expect(isBuildingShell({ property_type: "Condominium", spaceCategory: "Residential" })).toBe(false);
  });

  it("detects duplicate buildings by normalized name or nearby coordinate overlap", () => {
    const existing = [
      { id: "p-1", title: "The Rise Makati", latitude: 14.5609, longitude: 121.0132 },
    ];
    expect(findDuplicateBuildingCandidate(existing, { title: "the rise makati" })?.id).toBe("p-1");
    expect(
      findDuplicateBuildingCandidate(existing, {
        title: "Rise Makati Condominium",
        lat: 14.5612,
        lng: 121.0134,
      })?.id
    ).toBe("p-1");
    expect(
      findDuplicateBuildingCandidate(existing, {
        title: "Unrelated Cebu Tower",
        lat: 10.3157,
        lng: 123.8854,
      })
    ).toBeNull();
  });

  it("permits attaching child units only to unclaimed hollow shells and blocks claimed buildings", () => {
    expect(canAttachUnitToShell({ id: "s-1", owner_id: null, is_building_shell: true })).toEqual({
      allowed: true,
      status: 200,
      reason: null,
    });

    const claimed = canAttachUnitToShell({ id: "b-1", owner_id: "owner-1", is_building_shell: true });
    expect(claimed.allowed).toBe(false);
    expect(claimed.status).toBe(409);

    const standardBuilding = canAttachUnitToShell({ id: "b-2", owner_id: null, is_building_shell: false });
    expect(standardBuilding.allowed).toBe(false);
    expect(standardBuilding.status).toBe(403);
  });

  it("constructs unowned hollow shell rows with creator audit trail", () => {
    const row = buildHollowShellPropertyRow({
      title: "One Serendra West",
      location: "BGC, Taguig",
      city: "Taguig",
      spaceCategory: "Residential",
      slug: "one-serendra-west",
      airtableRecordId: "recShell123",
      lat: 14.549,
      lng: 121.054,
      createdByUserId: "host-user-1",
    });

    expect(row.owner_id).toBeNull();
    expect(row.is_building_shell).toBe(true);
    expect(row.shell_created_by).toBe("host-user-1");
    expect(row.type).toBe(BUILDING_SHELL_TYPOGRAPHY);
    expect(row.coordinates).toBe("POINT(121.054 14.549)");
  });

  it("wires DirectoryClient, property detail flows, airtable, and staged O-004 migration cleanly", () => {
    const dir = read("src/app/property/DirectoryClient.js");
    expect(dir).toContain("isBuildingShell");
    expect(dir).toContain("visibleBuildings");
    expect(dir).toContain("matchesUnitCategory(u, p, selectedSectors)");
    expect(dir).toContain("u.details?.wifi_speed || u.details?.wifi_speed_mbps");
    expect(dir).toContain("u.details?.min_stay || u.details?.min_stay_nights");

    for (const flowPath of [
      "src/components/property/ResidentialFlow.js",
      "src/components/property/CommercialFlow.js",
    ]) {
      const flow = read(flowPath);
      expect(flow).toContain("UNCLAIMED BUILDING CONTAINER");
      expect(flow).toContain("unitCategoryLabel");
      expect(flow).toContain("listingPurposeLabel");
    }

    const sql = read("supabase/migrations/20261206000001_building_shell_mother_containers.sql");
    expect(sql).toContain("is_building_shell boolean NOT NULL DEFAULT false");
    expect(sql).toContain("shell_created_by uuid");
    expect(sql).toContain("trg_graduate_building_shell_on_claim");

    const airtableSrc = read("src/lib/airtable.js");
    expect(airtableSrc).toContain("Is_Building_Shell: data.is_building_shell");
    expect(airtableSrc).toContain("fieldsToUpdate.Is_Building_Shell = data.is_building_shell");
    const shellRoute = read("src/app/api/dashboard/building-shell/route.js");
    expect(shellRoute).toContain("is_building_shell: true");
  });
});

describe("/api/dashboard/building-shell route safety", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("fails closed with 401 for anonymous callers and 503 SCHEMA_MIGRATION_PENDING when migration has not run yet", async () => {
    vi.doMock("@/lib/serverAuth", () => ({
      resolveUserId: async () => null,
      assertAdultEligibility: async () => false,
    }));

    const { GET } = await import("@/app/api/dashboard/building-shell/route");
    const anonRes = await GET(new Request("https://www.scoutit.space/api/dashboard/building-shell?q=Rise"));
    expect(anonRes.status).toBe(401);

    vi.resetModules();
    vi.doMock("@/lib/serverAuth", () => ({
      resolveUserId: async () => "user-host-1",
      assertAdultEligibility: async () => true,
    }));
    vi.doMock("@/lib/featureFlags", () => ({
      isGlobalReadOnly: async () => false,
    }));
    vi.doMock("@/lib/supabaseAdmin", () => ({
      supabaseAdmin: {
        from: () => ({
          select: () => ({
            limit: async () => ({
              data: null,
              error: { code: "42703", message: 'column properties.is_building_shell does not exist' },
            }),
          }),
        }),
      },
    }));

    const { POST } = await import("@/app/api/dashboard/building-shell/route");
    const res = await POST(
      new Request("https://www.scoutit.space/api/dashboard/building-shell", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_shell_and_unit",
          building: { title: "The Rise Makati", location: "Malugay St, Makati", spaceCategory: "Residential" },
          unit: { name: "Unit 12B", unitCategory: "str", listingPurpose: "short_stay" },
        }),
      })
    );
    const json = await res.json();
    expect(res.status).toBe(503);
    expect(json.code).toBe("SCHEMA_MIGRATION_PENDING");
  });
});
