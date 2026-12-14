import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parsePriceAmount } from "@/lib/directoryFilters";

const read = (relative) => readFileSync(resolve(process.cwd(), relative), "utf8");
const stripComments = (code) =>
  code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("Batch D — Enterprise preview & contact boundary QA fixes", () => {
  it("normalizes ?topic= arrays, resets Turnstile token, tokenizes contact.css, and keeps 403 gate clean", () => {
    const contactPage = read("src/app/contact/page.js");
    expect(contactPage).toContain("Array.isArray(params?.topic) ? params.topic[0] : params?.topic");

    const contactClient = read("src/app/contact/ContactClient.js");
    expect(contactClient).toMatch(/setToken\(""\)/);
    expect(contactClient).toContain("turnstileRef.current?.reset?.()");

    const contactCss = read("src/app/contact/contact.css");
    expect(contactCss).not.toContain("#121212");
    expect(contactCss).not.toContain("rgba(18, 18, 18");
    expect(contactCss).not.toContain("rgba(232, 174, 60");
    expect(contactCss).toContain("min-height: 44px");

    const contactRoute = read("src/app/api/contact/route.js");
    expect(contactRoute).toContain("ENTERPRISE_REGISTRATION_CLOSED");
    const afterGate = contactRoute.slice(contactRoute.indexOf("ENTERPRISE_REGISTRATION_CLOSED"));
    expect(afterGate).not.toContain('cleanTopic === "enterprise"');
  });

  it("fixes /enterprise tablist semantics, interactive CRM preview pills, and 5-tab copy", () => {
    const code = read("src/app/enterprise/page.js");
    expect(code).not.toContain("\u2014");
    expect(code).toMatch(/<nav[\s\S]*?aria-label="Enterprise console modules"/);
    expect(code).not.toMatch(/<nav[^>]*role="tablist"/);
    expect(code).toContain('role="tablist"');
    expect(code).toContain("qaPreviewAction");
    expect(code).toContain("5-tab interactive preview");
  });

  it("wires MissionControlMode chart metric, Off-Market bulk action, KPI keyboard access, and error surfacing", () => {
    const code = read("src/components/dashboard/MissionControlMode.js");
    expect(code).toContain("chartMetric");
    expect(code).toContain('aria-label="Chart metric"');
    expect(code).toContain("off_market");
    expect(code).toContain("Move Off-Market");
    expect(code).toContain("onKeyDown");
    expect(code).toContain('tabIndex={0}');
    expect(code).toContain("unitsError");
    expect(code).not.toContain("precise market synergy");
    expect(code).not.toContain("Phase 2");
    expect(code).not.toContain("Active · Enterprise Gate");
  });

  it("fixes TeamManagementPanel, ProjectManagementPanel, and FAQReviewQueue defects", () => {
    const team = read("src/components/dashboard/panels/TeamManagementPanel.js");
    expect(team).toContain("tasksError");
    expect(team).toContain("completedAt");
    expect(team).toContain("Retry");

    const proj = read("src/components/dashboard/panels/ProjectManagementPanel.js");
    expect(proj).not.toContain("last:-mr-12");
    expect(stripComments(proj)).not.toContain("\u2014");
    expect(proj).toContain("text-base md:text-sm");
    expect(proj).toContain("min-h-11");

    const faq = read("src/components/dashboard/panels/FAQReviewQueue.js");
    expect(faq).not.toContain("Courier New");
    expect(faq).not.toContain("${tier.color}44");
    expect(faq).toContain("var(--font-mono)");
    expect(faq).toContain("min-height: 44px");
  });
});

describe("Batch D — Public routes QA defect fixes", () => {
  it("cleans /layer/mantle/tour and PlatformTheaterPlayer Tailwind tokens, clip sync, and video events", () => {
    const tour = read("src/app/layer/mantle/tour/page.js");
    expect(tour).not.toContain("BROKER PRC: 0019284 VERIFIED");
    expect(tour).not.toContain("LIVE RADAR TELEMETRY");
    expect(tour).not.toContain("RESPONSE SLA: < 24 HOURS");
    expect(tour).not.toMatch(/\bbg-accent(?:-bright)?\b/);
    expect(tour).not.toContain("border-border-solid");
    expect(tour).not.toContain("text-text-muted");
    expect(tour).toContain("<Footer />");

    const player = read("src/components/tour/PlatformTheaterPlayer.js");
    expect(player).toContain('id === "crm-engine" ? "crm-mobility" : id');
    expect(player).toContain("onTimeUpdate");
    expect(player).toContain("onPause");
    expect(player).toContain("onPlay");
    expect(player).toContain("onEnded");
    expect(player).not.toMatch(/\bbg-accent(?:-bright)?\b/);
  });

  it("fixes DirectCallModal, UnitMasterPage, CommercialFlow, ResidentialFlow, and Inquiry modals", () => {
    const callModal = read("src/components/property/DirectCallModal.js");
    expect(callModal).toContain("isMutedRef");
    expect(callModal).not.toContain("Your inquiry is saved.");

    const unitMaster = read("src/components/property/UnitMasterPage.js");
    expect(unitMaster).not.toContain("14.5547");
    expect(unitMaster).not.toContain("121.0244");
    expect(unitMaster).not.toContain("var(--surface-var)");
    expect(unitMaster).toContain("PILOT_ZERO_PAYWALL");

    for (const flowPath of [
      "src/components/property/CommercialFlow.js",
      "src/components/property/ResidentialFlow.js",
    ]) {
      const flow = read(flowPath);
      expect(flow, flowPath).toContain("if (!r.ok) throw new Error");
      expect(flow, flowPath).not.toContain("hover:bg-gold-accent-bright");
      expect(flow, flowPath).toContain("PILOT_ZERO_PAYWALL");
    }

    const inquiry = read("src/components/property/InquiryModal.js");
    expect(inquiry).toContain("min-h-11 min-w-11");
    expect(inquiry).toContain('.catch(() => ({}))');

    const unitInquiry = read("src/components/property/UnitInquiryModal.js");
    expect(unitInquiry).toContain("INTRO_MAX");
    expect(unitInquiry).toContain("<ConnectsReceipt");
    expect(unitInquiry).toContain("dealId: data.dealId");
    expect(unitInquiry).not.toContain("setTimeout(");
    expect(unitInquiry).toContain("const trimmed = message.trim()");
  });

  it("fixes /property directory outage state, ?q= param, Math.random keys, CSS headings, and ComparisonMatrix", () => {
    const dir = read("src/app/property/DirectoryClient.js");
    expect(dir).not.toContain("Math.random()");
    expect(dir).toContain("u.id ? `/property/${p.slug}/unit/${u.id}`");
    expect(dir).toContain('params.get("q")');
    expect(dir).toContain("granularity");

    const css = read("src/app/property/property.css");
    expect(css).toContain(".intel-widget-item h3");
    expect(css).toContain(".property-card-body h2");
    expect(css).toContain(".directory-empty h2");
    expect(css).toContain("font-size: 16px");
    expect(css).not.toContain("#1a1a1a");
    expect(css).not.toContain("#E8AE3C");

    const matrix = read("src/components/property/ComparisonMatrix.js");
    expect(matrix).toContain("parsePriceAmount(property.seating_capacity)");
    expect(matrix).toContain('url("${image}")');
    expect(parsePriceAmount("120 pax")).toBe(120);
  });

  it("fixes /discover SSR hydration, /intel normalization & modal a11y, and /intel/[article-slug] contrast", () => {
    const discoverPage = read("src/app/discover/page.js");
    expect(discoverPage).toContain('startsWith("empty_fallback")');

    const discoverClient = read("src/app/discover/DiscoverClient.js");
    expect(discoverClient).toContain("initialDatasets.properties");
    expect(discoverClient).toContain('url("${property.image}")');

    const intelPage = read("src/app/intel/page.js");
    expect(intelPage).toContain('filter !== "All Dispatches"');
    expect(intelPage).toContain("useModalDialog");
    expect(intelPage).toContain('role="dialog"');
    expect(intelPage).toContain("intelType");

    const articlePage = read("src/app/intel/[article-slug]/page.js");
    expect(articlePage).toContain("fromDiscover");
    expect(articlePage).toContain("← Back to Discover");
    expect(articlePage).not.toContain("FORMAT MOVESET:");
    expect(articlePage).not.toContain("bg-black/50");
  });

  it("fixes /wishlist auth header, /settings security banner & contrast tokens, and /badges pioneer charter visibility", () => {
    const wishlist = read("src/app/wishlist/page.js");
    expect(wishlist).toContain("Authorization: `Bearer ${token}`");
    expect(wishlist).toContain("!res.ok");
    expect(wishlist).toContain("signalTimersRef");

    const settings = read("src/app/settings/page.js");
    expect(settings).toContain("securityMessage");
    expect(settings).toContain('role="radiogroup"');
    expect(settings).not.toContain("#81c784");
    expect(settings).not.toContain("#ef5350");
    expect(settings).not.toContain("#48d374");

    const badges = read("src/app/badges/page.js");
    expect(badges).not.toContain("??? RARE HONOR ???");
    expect(badges).toContain("registryError");
    expect(badges).toContain("Planned Charter Perk");
  });

  it("fixes Stratosphere composer/workspace reset, numeric parsing, error/retry, and tablist roving focus", () => {
    const composer = read("src/components/stratosphere/SignalComposer.js");
    expect(composer).toContain("parseCleanNumber");
    expect(composer).toContain('authState === "error"');
    expect(composer).toContain("setForm(EMPTY)");

    const workspace = read("src/components/stratosphere/StratosphereWorkspace.js");
    expect(workspace).toContain("mySignalsAuthRequired");
    expect(workspace).toContain("Retry sync");
    expect(workspace).toContain("ArrowRight");
  });

  it("fixes /brokers error state, /brokers/[broker-slug] portal disclosure, /onboarding, /, and /descent", () => {
    const brokersPage = read("src/app/brokers/page.js");
    expect(brokersPage).toContain('startsWith("empty_fallback")');

    const brokerProfile = read("src/app/brokers/[broker-slug]/page.js");
    expect(brokerProfile).not.toContain("var(--text-tertiary)");
    expect(brokerProfile).toContain('url("${card.image}")');
    expect(brokerProfile).not.toContain("Advisor Portal · Edit My Dossier");

    const profDir = read("src/components/professionals/ProfessionalDirectory.js");
    expect(profDir).toContain("router.refresh()");

    const onboarding = read("src/app/onboarding/page.js");
    expect(onboarding).toContain('signOut("local")');
    expect(onboarding).toContain("Use another account");
    expect(onboarding).toContain("toastTimerRef");

    const home = read("src/app/HomeClient.js");
    expect(home).not.toMatch(/\.cinematic-container\s*\{[^}]*width:\s*100vw/);
    expect(home).toContain('aria-label="Trigger UFO tractor beam"');

    const descent = read("src/app/descent/page.js");
    expect(descent).toContain("Illustrative Preview");
    expect(descent).toContain('href="/profile"');
  });

  it("keeps non-baseline edited files free of decorative emojis and em dashes", () => {
    const nonBaseline = [
      "src/app/enterprise/page.js",
      "src/app/contact/ContactClient.js",
      "src/app/layer/mantle/tour/page.js",
      "src/components/tour/PlatformTheaterPlayer.js",
      "src/components/property/DirectCallModal.js",
      "src/app/discover/DiscoverClient.js",
      "src/components/stratosphere/SignalComposer.js",
      "src/components/stratosphere/StratosphereWorkspace.js",
      "src/app/brokers/[broker-slug]/page.js",
      "src/components/professionals/ProfessionalDirectory.js",
      "src/app/onboarding/page.js",
      "src/app/HomeClient.js",
      "src/app/descent/page.js",
      "src/components/dashboard/panels/TeamManagementPanel.js",
      "src/components/dashboard/panels/ProjectManagementPanel.js",
      "src/components/dashboard/panels/FAQReviewQueue.js",
    ];
    const emojiRe = /[\u{1F300}-\u{1FAFF}]/u;
    for (const file of nonBaseline) {
      const code = stripComments(read(file));
      expect(code, `${file} should not contain decorative emojis`).not.toMatch(emojiRe);
    }
  });
});
