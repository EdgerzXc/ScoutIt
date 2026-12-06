import { describe, it, expect, vi } from "vitest";

// A-146: unitsSync denormalized user_profiles.display_name into the PUBLIC
// Units_JSON with no is_profile_public gate — a private name reaching the
// public bundle. The gate is affirmative (=== true, never a negative check).

const updateProperty = vi.fn(async () => ({}));
vi.mock("@/lib/airtable", () => ({
  updateProperty: (...args) => updateProperty(...args),
  insertProperty: vi.fn(async () => ({})),
}));

process.env.AIRTABLE_API_KEY = "keyTest";
process.env.AIRTABLE_BASE_ID = "appTest";

const { syncPropertyUnitsToAirtable } = await import("@/lib/unitsSync");

const units = [
  {
    id: "u-1",
    name: "Suite A",
    size_sqm: 120,
    floor: "10",
    features: [],
    photos: [],
    image: "",
    price: "",
    operator_id: "op-1",
    details: {},
    subdivision_scenarios: [],
  },
];

function serviceClientWith(profileRow, currentProperty = property) {
  return {
    from: (table) => {
      if (table === "properties") {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: currentProperty }) }) }) };
      }
      if (table === "property_units") {
        return {
          select: () => ({
            eq: () => ({
              order: async () => ({ data: units, error: null }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          in: async () => ({ data: [profileRow], error: null }),
        }),
      };
    },
  };
}

const property = {
  id: "p-1",
  pipeline_status: "approved",
  slug: "tower-one",
  canonical_slug: "verified-tower-one",
  publication_external_record_id: "recVerifiedTower",
  details: {},
};

describe("A-146 — unit operator names respect profile visibility", () => {
  it("withholds the name of a private profile from public Units_JSON", async () => {
    updateProperty.mockClear();
    await syncPropertyUnitsToAirtable(
      serviceClientWith({ id: "op-1", display_name: "Secret Name", is_profile_public: false }),
      property,
    );
    const airtableUnits = updateProperty.mock.calls[0][4];
    expect(airtableUnits[0].operator_id).toBe("op-1");
    expect(airtableUnits[0].operator_display_name).toBeNull();
  });

  it("keeps the name of a public profile", async () => {
    updateProperty.mockClear();
    await syncPropertyUnitsToAirtable(
      serviceClientWith({ id: "op-1", display_name: "Public Name", is_profile_public: true }),
      property,
    );
    expect(updateProperty.mock.calls[0][4][0].operator_display_name).toBe("Public Name");
  });
});

describe("unit inventory publication binding", () => {
  it("skips a listing withdrawn while inventory was being read", async () => {
    updateProperty.mockClear();
    const client = serviceClientWith({}, { ...property, pipeline_status: "off_market" });
    expect(await syncPropertyUnitsToAirtable(client, property)).toBeNull();
    expect(updateProperty).not.toHaveBeenCalled();
  });

  it("never creates a public record for an unbound listing", async () => {
    const { insertProperty } = await import("@/lib/airtable");
    updateProperty.mockClear();
    const client = serviceClientWith({}, { ...property, publication_external_record_id: null });
    await expect(syncPropertyUnitsToAirtable(client, property)).rejects.toThrow("Publication identity needs reconciliation");
    expect(insertProperty).not.toHaveBeenCalled();
    expect(updateProperty).not.toHaveBeenCalled();
  });

  it("mirrors only units to the latest verified record", async () => {
    updateProperty.mockClear();
    const client = serviceClientWith({}, { ...property, canonical_slug: "reviewed-address", publication_external_record_id: "recReviewed" });
    await syncPropertyUnitsToAirtable(client, property);
    expect(updateProperty).toHaveBeenCalledExactlyOnceWith("keyTest", "appTest", "reviewed-address",
      { airtable_record_id: "recReviewed" }, expect.any(Array), { unitsOnly: true });
  });
});
