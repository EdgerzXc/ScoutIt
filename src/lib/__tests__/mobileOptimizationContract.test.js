import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (relPath) => readFileSync(resolve(process.cwd(), relPath), "utf8");

describe("Mobile Optimization, Simplification & Continuity Contract", () => {
  it("scopes ProfileButton Link styles with :global(.profile-btn) and enforces 44px mobile touch targets", () => {
    const src = read("src/components/ui/ProfileButton.js");
    expect(src).toContain(".profile-action-group :global(.profile-btn)");
    expect(src).not.toContain("width: 38px");
    expect(src).not.toContain("height: 38px");
    expect(src).toContain('localStorage.getItem("scoutit_user")');
  });

  it("simplifies Homepage hero copy and keeps plain-English layer discovery", () => {
    const src = read("src/app/HomeClient.js");
    expect(src).not.toContain('className="title-badge"');
    expect(src).not.toContain('className="title-tagline-2"');
    expect(src).toContain("Explore by Layer");
    expect(src).not.toContain("6-Layer Descent");
    expect(src).toContain("Explore ScoutIt");
  });

  it("keeps Space Directory mobile controls concise and 44px-compliant", () => {
    const dirSrc = read("src/app/property/DirectoryClient.js");
    const cssSrc = read("src/app/property/property.css");
    expect(dirSrc).toContain("MapPin");
    expect(dirSrc).not.toContain("🗺️");
    expect(dirSrc).toContain("Search city, building, or type...");
    expect(dirSrc).toContain("View Space");
    expect(dirSrc).not.toContain("Enter Showcase");
    expect(cssSrc).toContain(".granularity-segmented");
    expect(cssSrc).toMatch(/\.granularity-pill\s*\{[\s\S]*?min-height:\s*44px/);
  });

  it("keeps Dashboard mobile tools drawer, touch targets, and Portfolio Strength CTA intact", () => {
    const drawerSrc = read("src/components/dashboard/WorkspaceDeckDrawer.js");
    expect(drawerSrc).toContain("Workspace Tools");
    expect(drawerSrc).not.toContain("Click to drag · Connected Deck");

    const dashSrc = read("src/app/dashboard/page.js");
    expect(dashSrc).toContain("ChevronDown");
    expect(dashSrc).toContain("md:hidden w-11 h-11 rounded-full");

    const mcSrc = read("src/components/dashboard/MissionControlMode.js");
    expect(mcSrc).toContain("Review {weakListings.length} incomplete →");
    expect(mcSrc).toContain("Open Portfolio →");
    expect(mcSrc).not.toContain("min-h-[40px]");
  });

  it("avoids em dashes across updated mobile copy surfaces", () => {
    const stripComments = (source) =>
      source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|\s)\/\/.*$/gm, "");

    const files = [
      "src/app/enterprise/page.js",
      "src/components/dashboard/WorkspaceDeckDrawer.js",
      "src/components/layout/BottomNav.js",
      "src/components/layout/Footer.js",
    ];
    for (const file of files) {
      const content = stripComments(read(file));
      expect(content, `${file} JSX/UI copy should not contain em dashes`).not.toContain("\u2014");
    }
  });
});
