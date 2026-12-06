import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/dashboard/publish/route";

const mocks = vi.hoisted(() => ({
  userId: "owner",
  from: vi.fn(),
  single: vi.fn(),
  updateProperty: vi.fn(),
  insertProperty: vi.fn(),
  invalidateCmsBundle: vi.fn(async () => ({ sharedCachePurged: true })),
  recordHistoricalSlug: vi.fn(async () => {}),
  recordSystemEvent: vi.fn(async () => ({ ok: true })),
  rpc: vi.fn(),
  deletePropertyById: vi.fn(),
  reservedAddress: false,
  profileError: null,
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: mocks.userId } } }) } }),
}));
vi.mock("@/lib/supabaseAdmin", () => ({ supabaseAdmin: { from: mocks.from, rpc: mocks.rpc } }));
vi.mock("@/lib/airtable", () => ({
  updateProperty: mocks.updateProperty,
  insertProperty: mocks.insertProperty,
  deletePropertyById: mocks.deletePropertyById,
  isAirtableRecordNotFoundError: (err) => err?.code === "AIRTABLE_RECORD_NOT_FOUND",
  isAirtableAmbiguousRecordError: (err) => err?.code === "AIRTABLE_AMBIGUOUS_RECORD",
  isAirtableRecordConflictError: (err) => err?.code === "AIRTABLE_RECORD_CONFLICT",
}));
vi.mock("@/lib/featureFlags", () => ({ isGlobalReadOnly: async () => false }));
vi.mock("@/lib/cmsCache", () => ({ invalidateCmsBundle: mocks.invalidateCmsBundle }));
vi.mock("@/lib/propertyRedirects", () => ({ recordHistoricalSlug: mocks.recordHistoricalSlug }));
vi.mock("@/lib/systemEvents", () => ({ recordSystemEvent: mocks.recordSystemEvent }));
vi.mock("@/lib/serverMonetizationGate", () => ({
  evaluateServerMonetizationGate: async () => ({ isPilotZeroPaywall: false }),
}));

const priorEnv = {
  apiKey: process.env.AIRTABLE_API_KEY,
  baseId: process.env.AIRTABLE_BASE_ID,
};

describe("owner publication transition guard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.updateProperty.mockReset();
    mocks.insertProperty.mockReset();
    mocks.rpc.mockReset();
    mocks.reservedAddress = false;
    mocks.profileError = null;
    mocks.deletePropertyById.mockImplementation(async (_key, _base, id) => ({id, deleted: true}));
    mocks.updateProperty.mockImplementation(async (_key, _base, slug, payload) => ({
      id: payload.airtable_record_id, fields: {Slug: slug, Approved_For_ScoutIt: payload.approved_for_scoutit},
    }));
    const attempts = new Map();
    mocks.rpc.mockImplementation(async (name, input) => {
      const current = attempts.get(input.p_owner);
      if (name === "begin_owner_publication") {
        if (current) return {data: current.held ? "reconciliation_required" : "busy"};
        attempts.set(input.p_owner, {id: input.p_attempt});
        return {data: "reserved"};
      }
      if (current?.id !== input.p_attempt) return {data: false};
      if (input.p_action === "release") attempts.delete(input.p_owner);
      if (input.p_action === "hold") current.held = true;
      return {data: true};
    });
    mocks.userId = "owner";
    process.env.AIRTABLE_API_KEY = "keyTest";
    process.env.AIRTABLE_BASE_ID = "appTest";
    mocks.from.mockReturnValue({
      select: () => ({ eq: () => ({ single: mocks.single }) }),
    });
  });

  afterEach(() => {
    if (priorEnv.apiKey === undefined) delete process.env.AIRTABLE_API_KEY;
    else process.env.AIRTABLE_API_KEY = priorEnv.apiKey;
    if (priorEnv.baseId === undefined) delete process.env.AIRTABLE_BASE_ID;
    else process.env.AIRTABLE_BASE_ID = priorEnv.baseId;
  });

  it.each([
    { pipeline_status: "staff_suspended" },
    { pipeline_status: "pending", lifecycle_state: "staff_suspended" },
    { pipeline_status: "permanently_removed" },
    { pipeline_status: "pending", permanently_removed_at: "2026-11-01T00:00:00Z" },
    { pipeline_status: "approved", canonical_slug: null },
  ])("denies publishing state %j before any write", async (state) => {
    mocks.single.mockResolvedValue({ data: { id: "listing", owner_id: "owner", ...state } });
    const response = await POST(new Request("https://www.scoutit.space/api/dashboard/publish", {
      method: "POST",
      headers: { Authorization: "Bearer fixture" },
      body: JSON.stringify({ submissionId: "listing" }),
    }));

    expect(response.status).toBe(409);
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith("properties");
    expect(mocks.updateProperty).not.toHaveBeenCalled();
    expect(mocks.insertProperty).not.toHaveBeenCalled();
  });

  describe("A-353, A-354, A-355 — publish, record binding, republish, and swap reconciliation", () => {
    function setupDatabase(initialProperties = [], tier = "solar") {
      const properties = new Map(initialProperties.map((p) => [p.id, {
        canonical_slug: null, publication_external_record_id: null,
        publication_sync_state: null, publication_sync_attempt_id: null, ...p,
      }]));
      let failNextUpdateForId = null;

      mocks.from.mockImplementation((table) => {
        if (table === "user_profiles") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: mocks.profileError ? null : { subscription_tier: tier, role: "owner", active_roles: ["owner"] },
                  error: mocks.profileError,
                }),
              }),
            }),
          };
        }
        if (table === "properties") {
          return {
            select: () => {
              const predicates = [];
              const execute = () => ({data: [...properties.values()].filter(row => predicates.every(check => check(row))).map(row => ({...row})), error: null});
              const single = async () => ({...execute(), data: execute().data[0] || null});
              const query = {
                eq: (key, value) => {predicates.push(row => row[key] === value);return query;},
                neq: (key, value) => {predicates.push(row => row[key] !== value);return query;},
                not: (key) => {predicates.push(row => row[key] != null);return query;},
                limit: () => query, single, maybeSingle: single,
                then: (resolve, reject) => Promise.resolve(execute()).then(resolve, reject),
              };
              return query;
            },
            update: (patch) => {
              const predicates = [];
              const applyUpdate = async () => {
                const existing = [...properties.values()].find(row => predicates.every(check => check(row)));
                if (!existing) return {data: null, error: null};
                if (failNextUpdateForId === existing.id) {
                  failNextUpdateForId = null;
                  return {data: null, error: {message: "Simulated DB update error"}};
                }
                const next = {...existing, ...patch}; properties.set(next.id, next);
                return {data: next, error: null};
              };
              const query = {
                eq: (key, value) => {predicates.push(row => row[key] === value);return query;},
                is: (key) => {predicates.push(row => row[key] == null);return query;},
                filter: (key, operator, value) => {expect(operator).toBe("eq");predicates.push(row => JSON.stringify(row[key]) === value);return query;},
                select: () => query, maybeSingle: applyUpdate,
                then: (resolve, reject) => applyUpdate().then(resolve, reject),
              };
              return query;
            },
          };
        }
        if (table === "property_lifecycle_events") {
          return {
            upsert: async () => ({ error: null }),
            insert: async () => ({ error: null }),
          };
        }
        if (["property_slug_history", "property_slug_redirects"].includes(table)) {
          return {select: () => ({eq: () => ({limit: async () => ({data: mocks.reservedAddress ? [{old_slug: "reserved"}] : [], error: null})})})};
        }
        return {};
      });

      return {
        properties,
        setFailNextUpdateForId: (id) => {
          failNextUpdateForId = id;
        },
      };
    }

    it("A-355: publishes a slugless CSV-imported draft on first release and locks Airtable's computed slug and record ID", async () => {
      const { properties } = setupDatabase([
        {
          id: "csv-draft-1",
          owner_id: "owner",
          title: "Makati CSV Suite",
          location: "Makati, Metro Manila",
          type: "commercial",
          space_category: "commercial",
          creation_source: "csv",
          pipeline_status: "draft",
          lifecycle_state: "draft",
          slug: null,
          canonical_slug: null,
          details: { beds: "2", seo_title: "Makati CSV Suite | ScoutIt", seo_description: "A prepared description" },
        },
      ]);

      mocks.insertProperty.mockResolvedValueOnce({
        id: "recCsvOne",
        fields: { Slug: "makati-csv-suite" },
      });

      const res = await POST(new Request("https://www.scoutit.space/api/dashboard/publish", {
        method: "POST",
        headers: { Authorization: "Bearer fixture" },
        body: JSON.stringify({
          submissionId: "csv-draft-1",
          listerRelationship: "owner",
          ownerSovereigntyAgreed: true,
        }),
      }));

      expect(res.status).toBe(200);
      expect(mocks.updateProperty).toHaveBeenCalledTimes(1);
      expect(mocks.insertProperty).toHaveBeenCalledTimes(1);
      expect(mocks.insertProperty.mock.calls[0][2]).toMatchObject({
        seo_title: "Makati CSV Suite | ScoutIt", seo_description: "A prepared description",
      });
      const saved = properties.get("csv-draft-1");
      expect(saved).toMatchObject({
        pipeline_status: "approved",
        lifecycle_state: "live",
        slug: "makati-csv-suite",
        canonical_slug: "makati-csv-suite",
        lister_relationship: "owner",
      });
      expect(saved.details?.airtable_record_id).toBe("recCsvOne");
    });

    function publishWithBinding(submissionId, swapWithPropertyId) {
      return POST(new Request("https://www.scoutit.space/api/dashboard/publish", {
        method: "POST",
        headers: { Authorization: "Bearer fixture", "x-forwarded-for": "192.0.2.37" },
        body: JSON.stringify({ submissionId, swapWithPropertyId, listerRelationship: "owner", ownerSovereigntyAgreed: true }),
      }));
    }

    it("publishes a new listing with its provider-confirmed binding", async () => {
      const id = "staged-binding-first";
      const { properties } = setupDatabase([{
        id, owner_id: "owner", title: "Verified First Listing", pipeline_status: "draft", lifecycle_state: "draft",
        canonical_slug: null, publication_external_record_id: null, details: { airtable_record_id: "recLegacyHint" },
      }]);
      mocks.insertProperty.mockResolvedValueOnce({ id: "recVerifiedFirst", fields: { Slug: "verified-first-listing" } });

      expect((await publishWithBinding(id)).status).toBe(200);
      expect(mocks.insertProperty.mock.calls[0][2].details).not.toHaveProperty("airtable_record_id");
      expect(mocks.updateProperty).toHaveBeenCalledWith("keyTest", "appTest", "verified-first-listing", expect.objectContaining({airtable_record_id: "recVerifiedFirst", approved_for_scoutit: true}));
      expect(properties.get(id)).toMatchObject({
        canonical_slug: "verified-first-listing", publication_external_record_id: "recVerifiedFirst",
        pipeline_status: "approved",
      });
    });

    it.each([
      [{error: {code: "PGRST202"}}, 503],
      [{data: "busy"}, 409],
      [{data: "reconciliation_required"}, 409],
    ])("stops publication before provider work when account reservation returns %j", async (reservation, status) => {
      const id = `account-reservation-${status}-${reservation.data || "missing"}`;
      setupDatabase([{id, owner_id: "owner", title: id, pipeline_status: "draft", lifecycle_state: "draft", canonical_slug: null, publication_external_record_id: null}]);
      mocks.rpc.mockResolvedValueOnce(reservation);
      expect((await publishWithBinding(id)).status).toBe(status);
      expect(mocks.insertProperty).not.toHaveBeenCalled();
      expect(mocks.updateProperty).not.toHaveBeenCalled();
    });

    it("reserves the account before simultaneous requests can consume its last slot", async () => {
      setupDatabase([
        {id: "reserved-slot-one", owner_id: "owner", title: "Reserved Slot One", pipeline_status: "draft", canonical_slug: null, publication_external_record_id: null},
        {id: "reserved-slot-two", owner_id: "owner", title: "Reserved Slot Two", pipeline_status: "draft", canonical_slug: null, publication_external_record_id: null},
      ], "starry");
      let enter, release;
      const entered = new Promise(resolve => {enter = resolve;});
      const barrier = new Promise(resolve => {release = resolve;});
      mocks.insertProperty.mockImplementationOnce(async () => {enter();await barrier;return {id: "recReservedSlot", fields: {Slug: "reserved-slot-one"}};});
      const first = publishWithBinding("reserved-slot-one");
      await entered;
      try {
        const other = await publishWithBinding("reserved-slot-two");
        expect(other.status).toBe(409);
        expect(await other.json()).toMatchObject({code: "PUBLICATION_IN_PROGRESS"});
        expect(mocks.insertProperty).toHaveBeenCalledTimes(1);
      } finally {release();}
      expect((await first).status).toBe(200);
    });

    it.each(["owner_id", "details"])("does not overwrite a raced %s after the provider stage", async (field) => {
      const id = `publication-race-${field}`;
      const {properties} = setupDatabase([{id, owner_id: "owner", title: id, pipeline_status: "draft", details: {note: "reviewed"}}]);
      mocks.insertProperty.mockImplementationOnce(async () => {
        properties.get(id)[field] = field === "owner_id" ? "other-owner" : {note: "newer edit"};
        return {id: "recRacedPublication", fields: {Slug: id}};
      });
      const response = await publishWithBinding(id);
      expect(response.status).toBe(500);
      expect(await response.json()).toMatchObject({reconciliationRequired: true, retryable: false});
      expect(properties.get(id).pipeline_status).toBe("draft");
      expect(properties.get(id)[field]).toEqual(field === "owner_id" ? "other-owner" : {note: "newer edit"});
    });

    it("cleans a confirmed private stage when its computed public address is reserved", async () => {
      const id = "reserved-computed-address";
      setupDatabase([{id, owner_id: "owner", title: id, pipeline_status: "draft"}]);
      mocks.reservedAddress = true;
      mocks.insertProperty.mockResolvedValueOnce({id: "recReservedAddress", fields: {Slug: "retained-address"}});
      const response = await publishWithBinding(id);
      expect(response.status).toBe(409);
      expect(mocks.deletePropertyById).toHaveBeenCalledExactlyOnceWith("keyTest", "appTest", "recReservedAddress");
      expect(mocks.updateProperty).not.toHaveBeenCalled();
      expect(mocks.rpc).toHaveBeenLastCalledWith("update_owner_publication_attempt", expect.objectContaining({p_action: "release"}));
    });

    it("keeps a successful publication visible when account release is unconfirmed", async () => {
      const id = "release-unconfirmed";
      setupDatabase([{id, owner_id: "owner", title: id, pipeline_status: "draft"}]);
      mocks.insertProperty.mockResolvedValueOnce({id: "recReleaseUnconfirmed", fields: {Slug: id}});
      const usual = mocks.rpc.getMockImplementation();
      mocks.rpc.mockImplementation(async (name, input) => input.p_action === "release" ? {error: {code: "FIXTURE_OUTAGE"}} : usual(name, input));
      const response = await publishWithBinding(id);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({success: true, reservationPending: true});
      expect(mocks.rpc).toHaveBeenLastCalledWith("update_owner_publication_attempt", expect.objectContaining({p_action: "hold"}));
    });

    it("does not publish using an unverified allowance after a profile outage", async () => {
      const id = "allowance-unavailable";
      setupDatabase([{id, owner_id: "owner", title: id, pipeline_status: "draft"}]);
      mocks.profileError = {code: "FIXTURE_OUTAGE"};
      expect((await publishWithBinding(id)).status).toBe(503);
      expect(mocks.insertProperty).not.toHaveBeenCalled();
      expect(mocks.rpc).toHaveBeenLastCalledWith("update_owner_publication_attempt", expect.objectContaining({p_action: "release"}));
    });

    it.each([false, true])("forwards encoded PostGIS coordinates during publication (republish: %s)", async (republish) => {
      const point = Buffer.alloc(25);
      point.writeUInt8(1); point.writeUInt32LE(0x20000001, 1); point.writeUInt32LE(4326, 5);
      point.writeDoubleLE(121.0437, 9); point.writeDoubleLE(14.5547, 17);
      const id = `geometry-publication-${republish}`;
      const slug = `geometry-publication-${republish}`;
      setupDatabase([{
        id, owner_id: "owner", title: `Geometry Publication ${republish}`, coordinates: point.toString("hex"),
        pipeline_status: republish ? "off_market" : "draft", lifecycle_state: republish ? "off_market" : "draft",
        canonical_slug: republish ? slug : null, publication_external_record_id: republish ? "recGeometry" : null,
      }]);
      const write = republish ? mocks.updateProperty : mocks.insertProperty;
      write.mockResolvedValueOnce({id: "recGeometry", fields: {Slug: slug}});
      expect((await publishWithBinding(id)).status).toBe(200);
      expect(write.mock.calls[0][republish ? 3 : 2]).toMatchObject({latitude: 14.5547, longitude: 121.0437});
    });

    it("republishes the confirmed record without mirroring a title", async () => {
      const id = "staged-binding-republish";
      const slug = "verified-returning-listing";
      const { properties } = setupDatabase([{
        id, owner_id: "owner", title: "Returning Listing", pipeline_status: "off_market", lifecycle_state: "off_market",
        canonical_slug: slug, publication_external_record_id: "recVerifiedReturn", details: { airtable_record_id: "recLegacyHint" },
      }]);
      mocks.updateProperty.mockResolvedValueOnce({ id: "recVerifiedReturn", fields: { Slug: slug } });

      expect((await publishWithBinding(id)).status).toBe(200);
      expect(mocks.updateProperty).toHaveBeenCalledWith("keyTest", "appTest", slug, expect.objectContaining({ airtable_record_id: "recVerifiedReturn" }));
      expect(mocks.updateProperty.mock.calls[0][3]).not.toHaveProperty("title");
      expect(mocks.insertProperty).not.toHaveBeenCalled();
      expect(properties.get(id)).toMatchObject({ pipeline_status: "approved", publication_external_record_id: "recVerifiedReturn" });
    });

    it("holds a verified republish when Airtable cannot find the exact record", async () => {
      const id = "staged-binding-missing";
      const { properties } = setupDatabase([{
        id, owner_id: "owner", title: "Missing Provider Listing", pipeline_status: "off_market", lifecycle_state: "off_market",
        canonical_slug: "missing-provider-listing", publication_external_record_id: "recMissingRecord",
      }]);
      mocks.updateProperty.mockRejectedValueOnce({ code: "AIRTABLE_RECORD_NOT_FOUND" });

      const res = await publishWithBinding(id);
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: "publication_binding_required" });
      expect(mocks.insertProperty).not.toHaveBeenCalled();
      expect(properties.get(id).pipeline_status).toBe("off_market");
    });

    it("refuses an unverified active swap target before touching Airtable", async () => {
      const id = "staged-binding-swap-draft";
      const swapId = "staged-binding-swap-active";
      const { properties } = setupDatabase([
        { id, owner_id: "owner", title: "Swap Candidate", pipeline_status: "draft", publication_external_record_id: null },
        { id: swapId, owner_id: "owner", title: "Unverified Active", pipeline_status: "approved",
          canonical_slug: "unverified-active", publication_external_record_id: null },
      ], "starry");

      const res = await publishWithBinding(id, swapId);
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: "publication_binding_required" });
      expect(mocks.updateProperty).not.toHaveBeenCalled();
      expect(mocks.insertProperty).not.toHaveBeenCalled();
      expect(properties.get(id).pipeline_status).toBe("draft");
    });

    it("A-354: prevents a second owner from overwriting an existing public listing with the same display title", async () => {
      const { properties } = setupDatabase([
        {
          id: "owner-1-prop",
          owner_id: "owner-1",
          title: "Ayala Premier Tower",
          location: "Makati",
          type: "commercial",
          pipeline_status: "draft",
          lifecycle_state: "draft",
          slug: null,
          canonical_slug: null,
          details: {},
        },
        {
          id: "owner-2-prop",
          owner_id: "owner-2",
          title: "Ayala Premier Tower",
          location: "Makati",
          type: "commercial",
          pipeline_status: "draft",
          lifecycle_state: "draft",
          slug: "ayala-premier-tower",
          canonical_slug: null,
          details: {},
        },
      ]);

      mocks.userId = "owner-1";
      mocks.insertProperty.mockResolvedValueOnce({
        id: "recOwnerOne",
        fields: { Slug: "ayala-premier-tower" },
      });

      const firstRes = await POST(new Request("https://www.scoutit.space/api/dashboard/publish", {
        method: "POST",
        headers: { Authorization: "Bearer fixture" },
        body: JSON.stringify({
          submissionId: "owner-1-prop",
          listerRelationship: "owner",
          ownerSovereigntyAgreed: true,
        }),
      }));
      expect(firstRes.status).toBe(200);
      expect(properties.get("owner-1-prop").canonical_slug).toBe("ayala-premier-tower");

      mocks.userId = "owner-2";
      const secondRes = await POST(new Request("https://www.scoutit.space/api/dashboard/publish", {
        method: "POST",
        headers: { Authorization: "Bearer fixture" },
        body: JSON.stringify({
          submissionId: "owner-2-prop",
          listerRelationship: "owner",
          ownerSovereigntyAgreed: true,
        }),
      }));

      expect(secondRes.status).toBe(409);
      expect(mocks.updateProperty).toHaveBeenCalledTimes(1);
      expect(mocks.insertProperty).toHaveBeenCalledTimes(1);
      expect(properties.get("owner-2-prop").pipeline_status).toBe("draft");
    });

    it("holds an unconfirmed private commit instead of repeating the provider write", async () => {
      const { properties, setFailNextUpdateForId } = setupDatabase([
        {
          id: "retry-prop-1",
          owner_id: "owner",
          title: "BGC Nexus Hub",
          location: "Taguig",
          type: "commercial",
          pipeline_status: "draft",
          lifecycle_state: "draft",
          slug: null,
          canonical_slug: null,
          details: {},
        },
      ]);

      mocks.insertProperty.mockResolvedValueOnce({
        id: "recBgcOne",
        fields: { Slug: "bgc-nexus-hub" },
      });

      // Attempt 1: Airtable insert succeeds, Supabase update fails
      setFailNextUpdateForId("retry-prop-1");
      const firstAttempt = await POST(new Request("https://www.scoutit.space/api/dashboard/publish", {
        method: "POST",
        headers: { Authorization: "Bearer fixture" },
        body: JSON.stringify({
          submissionId: "retry-prop-1",
          listerRelationship: "owner",
          ownerSovereigntyAgreed: true,
        }),
      }));
      expect(firstAttempt.status).toBe(500);
      expect(mocks.insertProperty).toHaveBeenCalledTimes(1);

      const secondAttempt = await POST(new Request("https://www.scoutit.space/api/dashboard/publish", {
        method: "POST",
        headers: { Authorization: "Bearer fixture" },
        body: JSON.stringify({
          submissionId: "retry-prop-1",
          listerRelationship: "owner",
          ownerSovereigntyAgreed: true,
        }),
      }));
      expect(secondAttempt.status).toBe(409);
      expect(await secondAttempt.json()).toMatchObject({code: "PUBLICATION_RECONCILIATION_REQUIRED"});
      expect(mocks.insertProperty).toHaveBeenCalledTimes(1);
      expect(mocks.updateProperty).toHaveBeenCalledTimes(1);
      expect(properties.get("retry-prop-1")).toMatchObject({
        pipeline_status: "draft",
        lifecycle_state: "draft",
        canonical_slug: null,
      });
    });

    it("A-353: republishing an off-market listing restores Approved_For_ScoutIt=true at its frozen canonical slug", async () => {
      const { properties } = setupDatabase([
        {
          id: "off-market-1",
          owner_id: "owner",
          title: "Rockwell Suites",
          location: "Makati",
          type: "residential",
          pipeline_status: "off_market",
          lifecycle_state: "off_market",
          slug: "rockwell-suites",
          canonical_slug: "rockwell-suites",
          canonical_slug_locked_at: "2026-10-01T00:00:00.000Z",
          published_at: "2026-10-01T00:00:00.000Z",
          lister_relationship: "owner",
          owner_claim_agreed: { agreed: true, timestamp: "2026-10-01T00:00:00.000Z", disclaimer_version: "v1" },
          publication_external_record_id: "recRockwellOne",
          details: { airtable_record_id: "recRockwellOne" },
        },
      ]);

      mocks.updateProperty.mockResolvedValueOnce({
        id: "recRockwellOne",
        fields: { Slug: "rockwell-suites" },
      });

      const res = await POST(new Request("https://www.scoutit.space/api/dashboard/publish", {
        method: "POST",
        headers: { Authorization: "Bearer fixture" },
        body: JSON.stringify({ submissionId: "off-market-1" }),
      }));

      expect(res.status).toBe(200);
      expect(mocks.insertProperty).not.toHaveBeenCalled();
      expect(mocks.updateProperty).toHaveBeenCalledTimes(2);
      expect(mocks.updateProperty.mock.calls[0][2]).toBe("rockwell-suites");
      expect(mocks.updateProperty.mock.calls[0][3]).toMatchObject({
        approved_for_scoutit: false,
      });
      expect(properties.get("off-market-1")).toMatchObject({
        pipeline_status: "approved",
        lifecycle_state: "live",
        canonical_slug: "rockwell-suites",
      });
    });

    it("A-353: compensates and reports retryable failure when a cap-swap Airtable unpublish fails", async () => {
      const { properties } = setupDatabase(
        [
          {
            id: "existing-live-1",
            owner_id: "owner",
            title: "Existing Live Listing",
            location: "Taguig",
            type: "commercial",
            pipeline_status: "approved",
            lifecycle_state: "live",
            slug: "existing-live-listing",
            canonical_slug: "existing-live-listing",
            publication_external_record_id: "recLiveOne",
            details: { airtable_record_id: "recLiveOne" },
          },
          {
            id: "new-draft-2",
            owner_id: "owner",
            title: "New Swap Candidate",
            location: "Makati",
            type: "commercial",
            pipeline_status: "draft",
            lifecycle_state: "draft",
            slug: null,
            canonical_slug: null,
            lister_relationship: "owner",
            owner_claim_agreed: { agreed: true, timestamp: "2026-10-01T00:00:00.000Z", disclaimer_version: "v1" },
            details: {},
          },
        ],
        "starry" // Starry owner cap is 1 active live listing
      );

      mocks.insertProperty.mockResolvedValueOnce({
        id: "recNewTwo",
        fields: { Slug: "new-swap-candidate" },
      });
      // First updateProperty call is unpublishing existing-live-1 (fails);
      // second updateProperty call is compensating new-draft-2 in Airtable (succeeds).
      mocks.updateProperty
        .mockResolvedValueOnce({ id: "recNewTwo", fields: {Slug: "new-swap-candidate", Approved_For_ScoutIt: true}})
        .mockRejectedValueOnce(new Error("Airtable swap unpublish timeout"))
        .mockResolvedValueOnce({ id: "recNewTwo", fields: { Slug: "new-swap-candidate", Approved_For_ScoutIt: false } });

      const res = await POST(new Request("https://www.scoutit.space/api/dashboard/publish", {
        method: "POST",
        headers: { Authorization: "Bearer fixture" },
        body: JSON.stringify({
          submissionId: "new-draft-2",
          swapWithPropertyId: "existing-live-1",
        }),
      }));

      expect(res.status).toBe(502);
      const body = await res.json();
      expect(body.retryable).toBe(false);
      expect(body.reconciliationRequired).toBe(true);
      expect(body.compensated).toBe(true);
      // Existing live listing stays live in Supabase (matching its still-approved Airtable state)
      expect(properties.get("existing-live-1").pipeline_status).toBe("approved");
      // Newly published listing was compensated back to draft so owner is not over-cap
      expect(properties.get("new-draft-2").pipeline_status).toBe("draft");
    });
  });
});
