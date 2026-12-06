import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const { wrap } = vi.hoisted(() => ({ wrap: vi.fn((config) => config) }));
vi.mock("@sentry/nextjs", () => ({ withSentryConfig: wrap }));
vi.mock("@sentry/nextjs/config", () => ({ withSentryConfig: wrap }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllEnvs());

describe("Sentry build source-map boundary", () => {
  it("passes the upload gate and deletion policy through the SDK's accepted options argument", async () => {
    vi.stubEnv("SENTRY_AUTH_TOKEN", "");
    await import("../../../next.config.mjs");
    expect(wrap).toHaveBeenCalledTimes(1);
    expect(wrap.mock.calls[0]).toHaveLength(2);
    const [config, options] = wrap.mock.calls[0];
    expect(config.productionBrowserSourceMaps).toBe(false);
    expect(options.sourcemaps).toEqual({ disable: true, deleteSourcemapsAfterUpload: true });
  });

  it("enables token-backed uploads without dropping the deletion policy", async () => {
    vi.stubEnv("SENTRY_AUTH_TOKEN", "synthetic-build-token");
    await import("../../../next.config.mjs");
    const [config, options] = wrap.mock.calls[0];
    expect(config.productionBrowserSourceMaps).toBe(false);
    expect(options.sourcemaps).toEqual({ disable: false, deleteSourcemapsAfterUpload: true });
  });
});
