import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ORIGINAL_ENV = { ...process.env };
const read = (file) => readFileSync(resolve(process.cwd(), file), "utf8");

describe("U-042 & Cron Observability: Outage routes, 429 Retry-After, and cron runtime 503 logging", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.unstubAllGlobals();
  });

  it("parses numeric and HTTP-date Retry-After headers and formats truthful 429 vs 503 messages", async () => {
    const {
      parseRetryAfterSeconds,
      formatCatalogErrorMessage,
      loadPublicCatalog,
    } = await import("@/lib/cms/publicCatalog");

    const now = Date.UTC(2026, 11, 14, 12, 0, 0);
    expect(parseRetryAfterSeconds("15", now)).toBe(15);
    expect(parseRetryAfterSeconds("0", now)).toBeNull();
    expect(parseRetryAfterSeconds("invalid", now)).toBeNull();
    expect(parseRetryAfterSeconds("Mon, 14 Dec 2026 12:00:30 GMT", now)).toBe(30);

    expect(formatCatalogErrorMessage({ status: 429, retryAfterSeconds: 12 })).toBe(
      "Too many requests right now. Wait 12s and try again."
    );
    expect(formatCatalogErrorMessage({ status: 429, retryAfterSeconds: null })).toBe(
      "Too many requests right now. Wait a moment and try again."
    );
    expect(formatCatalogErrorMessage({ status: 503, retryAfterSeconds: 60 })).toBe(
      "The space registry is temporarily unavailable. Try again in 60s."
    );

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        headers: new Headers({ "Retry-After": "18" }),
      })
    );

    await expect(loadPublicCatalog()).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: 18,
    });
  });

  it("wires uncached PublicRegistryUnavailable recovery preserving exact paths across /property, /unit, /brokers, and /via routes", () => {
    const sharedCard = read("src/components/property/PublicRegistryUnavailable.js");
    expect(sharedCard).toContain('role="alert"');
    expect(sharedCard).toContain("Space Registry Refreshing");
    expect(sharedCard).toContain("min-h-11");

    const propertyPage = read("src/app/property/[id]/page.js");
    expect(propertyPage).toContain("PublicRegistryUnavailable");
    expect(propertyPage).toContain("retryHref={`/property/${encodeURIComponent(resolvedParams.id)}`}");

    const unitPage = read("src/app/property/[id]/unit/[unitId]/page.js");
    expect(unitPage).toContain("PublicCmsUnavailableError");
    expect(unitPage).toContain("PublicRegistryUnavailable");
    expect(unitPage).toContain(
      "retryHref={`/property/${encodeURIComponent(resolvedParams.id)}/unit/${encodeURIComponent(resolvedParams.unitId)}`}"
    );

    const brokersPage = read("src/app/property/[id]/brokers/page.js");
    expect(brokersPage).toContain("PublicCmsUnavailableError");
    expect(brokersPage).toContain("PublicRegistryUnavailable");
    expect(brokersPage).toContain("retryHref={`/property/${encodeURIComponent(resolvedParams.id)}/brokers`}");

    const viaPage = read("src/app/property/[id]/via/[contactSlug]/page.js");
    expect(viaPage).toContain("PublicRegistryUnavailable");
    expect(viaPage).toContain(
      "retryHref={`/property/${encodeURIComponent(propertyParam)}/via/${encodeURIComponent(contactSlug)}`}"
    );
  });

  it("logs authorized cron runtime 503 failures while skipping auth-denied 401/503 responses", async () => {
    const recordSystemEvent = vi.fn().mockResolvedValue();
    vi.doMock("@/lib/systemEvents", () => ({ recordSystemEvent }));

    const { authorizeCronRequest } = await import("@/lib/cronAuth");
    const { withCronEventLog } = await import("@/lib/cronEventLog");

    // 1. Missing CRON_SECRET -> auth-denied 503 is NOT logged as a run
    delete process.env.CRON_SECRET;
    const unconfiguredHandler = withCronEventLog("sample-job", async (req) => {
      const denied = authorizeCronRequest(req);
      if (denied) return denied;
      return Response.json({ ok: true });
    });
    const unconfiguredRes = await unconfiguredHandler(new Request("https://www.scoutit.space/api/cron/sample"));
    expect(unconfiguredRes.status).toBe(503);
    expect(unconfiguredRes.headers.get("X-ScoutIt-Cron-Auth-Denied")).toBe("1");
    expect(recordSystemEvent).not.toHaveBeenCalled();

    // 2. Wrong bearer -> 401 is NOT logged as a run
    process.env.CRON_SECRET = "cron-secret";
    const badAuthRes = await unconfiguredHandler(
      new Request("https://www.scoutit.space/api/cron/sample", {
        headers: { authorization: "Bearer wrong" },
      })
    );
    expect(badAuthRes.status).toBe(401);
    expect(badAuthRes.headers.get("X-ScoutIt-Cron-Auth-Denied")).toBe("1");
    expect(recordSystemEvent).not.toHaveBeenCalled();

    // 3. Authorized handler returning runtime 503 (e.g. Supabase down) IS logged as CRON_FAILED
    const runtimeOutageHandler = withCronEventLog("process-calendar-sync-queue", async (req) => {
      const denied = authorizeCronRequest(req);
      if (denied) return denied;
      return Response.json({ error: "Supabase service role unavailable" }, { status: 503 });
    });
    const outageRes = await runtimeOutageHandler(
      new Request("https://www.scoutit.space/api/cron/process-calendar-sync-queue", {
        headers: { authorization: "Bearer cron-secret" },
      })
    );
    expect(outageRes.status).toBe(503);
    expect(recordSystemEvent).toHaveBeenCalledTimes(1);
    expect(recordSystemEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "cron.failed",
        severity: "error",
        subjectId: "process-calendar-sync-queue",
      })
    );
  });

  it("wraps process-calendar-sync-queue GET and POST with withCronEventLog and private, no-store headers", async () => {
    process.env.CRON_SECRET = "cron-secret";
    const recordSystemEvent = vi.fn().mockResolvedValue();
    vi.doMock("@/lib/systemEvents", () => ({ recordSystemEvent }));
    vi.doMock("@/lib/supabaseAdmin", () => ({ supabaseAdmin: null }));
    vi.doMock("@/lib/calendar/meetLink", () => ({
      processCalendarSyncQueue: vi.fn(),
    }));

    const { GET, POST } = await import("@/app/api/cron/process-calendar-sync-queue/route");
    const req = () =>
      new Request("https://www.scoutit.space/api/cron/process-calendar-sync-queue", {
        headers: { authorization: "Bearer cron-secret" },
      });

    const getRes = await GET(req());
    expect(getRes.status).toBe(503);
    expect(getRes.headers.get("Cache-Control")).toBe("private, no-store");

    const postRes = await POST(req());
    expect(postRes.status).toBe(503);
    expect(postRes.headers.get("Cache-Control")).toBe("private, no-store");
    expect(recordSystemEvent).toHaveBeenCalledTimes(2);
  });

  it("wraps intel-agent POST with withCronEventLog and synchronizes /discover outage alerts", () => {
    const intelAgent = read("src/app/api/cron/intel-agent/route.js");
    expect(intelAgent).toContain('withCronEventLog("intel-agent"');
    expect(intelAgent).toContain("private, no-store");

    const discoverClient = read("src/app/discover/DiscoverClient.js");
    expect(discoverClient).toContain("suppressCatalogAlert={true}");
    expect(discoverClient).toContain("externalRetryCount={retryCount}");

    const discoverSearch = read("src/components/discover/DiscoverSearch.js");
    expect(discoverSearch).toContain("!suppressCatalogAlert && liveCatalogError");
    expect(discoverSearch).toContain("[catalogRetryCount, externalRetryCount]");
  });
});
