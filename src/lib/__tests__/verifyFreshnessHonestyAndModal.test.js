import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";

const { getCmsBundle, invalidateCmsBundle } = vi.hoisted(() => ({
  getCmsBundle: vi.fn(),
  invalidateCmsBundle: vi.fn(async () => ({ sharedCachePurged: true })),
}));

vi.mock("@/lib/cmsCache", () => ({ getCmsBundle, invalidateCmsBundle }));

const { resolveUserId } = vi.hoisted(() => ({
  resolveUserId: vi.fn(),
}));

vi.mock("@/lib/serverAuth", () => ({ resolveUserId }));

const { stampAirtableFreshness } = vi.hoisted(() => ({
  stampAirtableFreshness: vi.fn(),
}));

vi.mock("@/lib/airtableFreshness", () => ({ stampAirtableFreshness }));

const { mockFrom } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
}));

vi.mock("@/lib/supabaseAdmin", () => ({
  supabaseAdmin: {
    from: (...args) => mockFrom(...args),
    rpc: vi.fn(async name => ({data: name === 'begin_owner_publication' ? 'reserved' : true})),
  },
}));

import { GET, POST } from "@/app/api/dashboard/verify-freshness/route";

const propertyId = "11111111-1111-4111-8111-111111111111";
const anotherId = "22222222-2222-4222-8222-222222222222";

function confirm(...propertyIds) {
  return POST(new Request("http://localhost/api/dashboard/verify-freshness", {
    method: "POST",
    body: JSON.stringify({ propertyIds }),
  }));
}

function mockConfirmation(rows, failed = []) {
  rows = rows.map(row => ({lifecycle_state: row.pipeline_status === 'approved' ? 'live' : 'draft',
    last_verified_date: null, publication_sync_state: null, publication_sync_attempt_id: null,
    publication_sync_started_at: null, publication_sync_error: null, ...row}));
  const writeFilters = [];
  const update = vi.fn(patch => {
    const filters = {};
    writeFilters.push(filters);
    const query = {
      eq: vi.fn((key, value) => { filters[key] = value; return query; }),
      is: vi.fn((key, value) => { filters[key] = value; return query; }),
      select: vi.fn(() => query),
      maybeSingle: vi.fn(async () => {
        const row = rows.find(row => row.id === filters.id);
        if (failed.includes(filters.id)) return {data: null};
        Object.assign(row, patch); return {data: {...row}};
      }),
    };
    return query;
  });
  mockFrom.mockImplementation(table => {
    if (table === 'property_lifecycle_events') {const query = {select: () => query, single: async () => ({data: {id: 'fixture-intent'}})}; return {insert: () => query};}
    return {select: () => ({eq: (_key, id) => ({in: async () => ({data: rows}), maybeSingle: async () => ({data: rows.find(row => row.id === id)})})}), update};
  });
  return { update, writeFilters };
}

describe("A-326: Freshness Verification Transparency & Modal Selection Hardening (D-07, D-08)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("AIRTABLE_API_KEY", "fixture-key"); vi.stubEnv("AIRTABLE_BASE_ID", "appFixture");
  });
  afterEach(() => vi.unstubAllEnvs());

  describe("GET /api/dashboard/verify-freshness", () => {
    it("flags cmsSyncPending: true when public Airtable catalogue is lagging behind Supabase", async () => {
      resolveUserId.mockResolvedValue("owner-123");

      const supabaseDate = "2026-11-06T10:00:00.000Z";
      const laggingAirtableDate = "2026-09-01T10:00:00.000Z";

      mockFrom.mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnValue({
              neq: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: "prop-1",
                    slug: "lagging-tower",
                    canonical_slug: "lagging-tower",
                    publication_external_record_id: "recLagging",
                    title: "Lagging Tower",
                    location: "BGC",
                    last_verified_date: supabaseDate,
                    pipeline_status: "published",
                  },
                ],
                error: null,
              }),
            }),
          }),
        }),
      });

      getCmsBundle.mockResolvedValue({
        properties: [
          {
            id: "recLagging",
            slug: "lagging-tower",
            last_verified_date: laggingAirtableDate,
          },
        ],
      });

      const res = await GET(new Request("http://localhost/api/dashboard/verify-freshness"));
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.items).toHaveLength(1);
      const item = json.items[0];
      expect(item.id).toBe("prop-1");
      expect(item.cmsSyncPending).toBe(true);
      expect(item.publicLastVerifiedDate).toBe(laggingAirtableDate);
      expect(item.publicFreshness).toBeDefined();
    });

    it("marks cmsSyncPending: false when public Airtable catalogue matches Supabase verified date", async () => {
      resolveUserId.mockResolvedValue("owner-123");

      const inSyncDate = "2026-11-06T10:00:00.000Z";

      mockFrom.mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnValue({
              neq: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: "prop-2",
                    slug: "synced-tower",
                    canonical_slug: "synced-tower",
                    publication_external_record_id: "recSynced",
                    title: "Synced Tower",
                    location: "Makati",
                    last_verified_date: "2026-11-06T18:00:00+08:00",
                    pipeline_status: "published",
                  },
                ],
                error: null,
              }),
            }),
          }),
        }),
      });

      getCmsBundle.mockResolvedValue({
        properties: [
          {
            id: "recUnrelated",
            slug: "synced-tower",
            last_verified_date: "2026-11-06T12:00:00.000Z",
          },
          {
            id: "recSynced",
            slug: "synced-tower",
            last_verified_date: inSyncDate,
          },
        ],
      });

      const res = await GET(new Request("http://localhost/api/dashboard/verify-freshness"));
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      const item = json.items[0];
      expect(item.cmsSyncPending).toBe(false);
      expect(item.publicLastVerifiedDate).toBe(inSyncDate);
    });
  });

  describe("POST /api/dashboard/verify-freshness", () => {
    it("refuses slug-less legacy published listings before stamping a private date", async () => {
      resolveUserId.mockResolvedValue("owner-123");

      mockConfirmation([{
        id: propertyId, owner_id: "owner-123", canonical_slug: null,
        title: "Unslugged Published Tower", pipeline_status: "published",
      }]);

      const res = await confirm(propertyId);
      const json = await res.json();

      expect(res.status).toBe(409);
      expect(json.success).toBe(false);
      expect(json.verifiedCount).toBe(0);
      // Unslugged published property is surfaced in cmsSyncPending
      expect(json.cmsSyncPending).toContain("Unslugged Published Tower");
      expect(stampAirtableFreshness).not.toHaveBeenCalled();
    });

    it("keeps private confirmations out of Airtable and counts only saved rows", async () => {
      resolveUserId.mockResolvedValue("owner-123");
      const { writeFilters } = mockConfirmation([
        { id: propertyId, owner_id: "owner-123", slug: "private", pipeline_status: "draft" },
        {
          id: anotherId, owner_id: "owner-123", canonical_slug: "live",
          publication_external_record_id: "recLive", pipeline_status: "approved",
        },
      ], [anotherId]);

      const res = await confirm(propertyId, anotherId);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ verifiedCount: 1, unconfirmedCount: 1 });
      expect(writeFilters[1]).toMatchObject({
        owner_id: "owner-123", publication_external_record_id: "recLive", last_verified_date: null,
      });
      expect(stampAirtableFreshness).not.toHaveBeenCalled();
    });

    it("rejects a mixed-ownership request before writing any row", async () => {
      resolveUserId.mockResolvedValue("owner-123");
      const { update } = mockConfirmation([{ id: propertyId, owner_id: "owner-123" }]);
      expect((await confirm(propertyId, anotherId)).status).toBe(403);
      expect(update).not.toHaveBeenCalled();
    });
  });

  describe("MonthlyFreshnessModal Selection Hardening (D-08)", () => {
    it("source contract: modal initializes selected with empty set and does not bulk pre-check stale rows", () => {
      const modalSrc = readFileSync(
        resolve(process.cwd(), "src/components/dashboard/MonthlyFreshnessModal.js"),
        "utf8"
      );

      // Verify that after items are filtered, selected is set to empty set rather than mapping stale ids
      expect(modalSrc).not.toContain("setSelected(new Set(stale.map((i) => i.id)))");
      expect(modalSrc).toContain("setSelected(new Set())");

      // Verify confirm button is disabled when selected.size === 0
      expect(modalSrc).toContain("disabled={busy || selected.size === 0 || reviewRequired}");
    });
  });
});
