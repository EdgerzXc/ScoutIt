import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p) => readFileSync(join(process.cwd(), p), "utf8");

describe("A-425 — CI core-journey browser gate contract", () => {
  it("defines verify:core-journeys covering discovery, private auth boundary, consent, and inquiry", () => {
    const pkg = JSON.parse(read("package.json"));
    const script = pkg.scripts["verify:core-journeys"];
    expect(script).toBeTruthy();
    expect(script).toContain("02-discovery-and-property.spec.js");
    expect(script).toContain("29-a025-private-auth-boundary.spec.js");
    expect(script).toContain("52-analytics-consent.spec.js");
    expect(script).toContain("53-property-inquiry.spec.js");
    expect(script).toContain("--project=chromium");
  });

  it("executes both verify:public-appearance and verify:core-journeys in GitHub CI before required-ci-result", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toContain("npm run verify:public-appearance");
    expect(ci).toContain("npm run verify:core-journeys");
    expect(ci).toContain("NEXT_PUBLIC_SCOUTIT_E2E: \"1\"");
    expect(ci).toContain("needs: verify");
    expect(ci).toContain("if [ \"$VERIFY_RESULT\" != \"success\" ]; then");
  });
});
