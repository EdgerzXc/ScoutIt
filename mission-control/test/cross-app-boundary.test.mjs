import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { MAIN_SITE_HOSTS, RETIRED_ENV_VARS } from "../src/lib/crossAppPolicy.mjs";
import { escapeRegExpLiteral } from "../../scripts/test-url-hosts.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(root, "src");

test("both applications share the account publication reservation protocol", async () => {
  const main = await readFile(path.join(root, "../src/lib/publicationAccount.mjs"), "utf8");
  const staff = await readFile(path.join(root, "src/lib/publicationAccount.mjs"), "utf8");
  assert.equal(main, staff);
});

async function allSourceFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await allSourceFiles(full)));
    else if (/\.(js|mjs|jsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const files = await allSourceFiles(srcDir);
const sources = new Map(
  await Promise.all(files.map(async (f) => [path.relative(root, f), await readFile(f, "utf8")])),
);

/** The policy file documents the hosts, so it is allowed to name them. */
const POLICY_FILE = path.join("src", "lib", "crossAppPolicy.mjs");

// ── The decision, enforced ───────────────────────────────────────────────────
// A rule nothing checks is a preference. These fail the build if the long way
// round comes back.

test("nothing in Mission Control calls the main site's API", () => {
  const offenders = [];
  for (const [file, text] of sources) {
    if (file === POLICY_FILE) continue;
    for (const host of MAIN_SITE_HOSTS) {
      // A plain link for a human to click is fine; a fetch is not.
      const fetchToHost = new RegExp(`fetch\\(\\s*[\`"'][^\`"']*${escapeRegExpLiteral(host)}`);
      if (fetchToHost.test(text)) offenders.push(`${file} → ${host}`);
    }
    if (/fetch\(\s*[`"'][^`"']*\/api\/admin\//.test(text)) {
      offenders.push(`${file} → the main site's /api/admin/*`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    "Mission Control reaches Supabase and Airtable directly under its own RBAC — " +
      "see src/lib/crossAppPolicy.mjs for why a forwarded token and a shared " +
      "service secret were both rejected",
  );
});

test("the retired cross-app environment variable is not read again", () => {
  const offenders = [];
  for (const [file, text] of sources) {
    if (file === POLICY_FILE) continue;
    for (const name of RETIRED_ENV_VARS) {
      if (text.includes(`process.env.${name}`)) offenders.push(`${file} → ${name}`);
    }
  }
  assert.deepEqual(offenders, [], "reintroducing this variable is how the broken page came back");
});

// ── The capability that replaced it ──────────────────────────────────────────

const actions = sources.get(path.join("src", "app", "dashboard", "osint", "actions.js"));
const component = sources.get(path.join("src", "components", "osint", "OSINTControlCenter.js"));

test("the OSINT actions exist as server actions in this app", () => {
  assert.ok(actions, "no OSINT actions module");
  assert.match(actions, /^"use server";/);
  for (const fn of [
    "loadOsintWorkspace",
    "addOsintSignal",
    "generateOsintPrompt",
    "publishOsintBriefing",
  ]) {
    assert.match(actions, new RegExp(`export async function ${fn}\\(`), `${fn} is missing`);
  }
});

test("every OSINT action checks the tier before it touches data", () => {
  const bodies = actions.split("export async function ").slice(1);
  for (const body of bodies) {
    const name = body.slice(0, body.indexOf("("));
    const guard = body.indexOf("assertTier(staff,");
    const firstUse = body.search(/await admin\b|createAdminClient\(\)/);
    assert.notEqual(guard, -1, `${name} never enforces a tier`);
    assert.ok(guard < firstUse || firstUse === -1, `${name} touches data before enforcing the tier`);
  }
});

test("publishing an article is Ops Manager, not Agent", () => {
  const body = actions.slice(actions.indexOf("export async function publishOsintBriefing"));
  assert.match(body.slice(0, 1200), /assertTier\(staff, TIERS\.OPS_MANAGER\)/);
});

test("publishing writes an audit entry and a system event", () => {
  const body = actions.slice(actions.indexOf("export async function publishOsintBriefing"));
  assert.match(body, /action: "osint\.briefing\.publish"/);
  assert.match(body, /recordSystemEvent/);
  assert.match(body, /EVENTS\.AIRTABLE_PUBLISH_FAILED/);
});

test("the published flag is never set without a real Airtable record id", () => {
  // publishedMarkers throws without one; nothing may set the column directly.
  assert.match(actions, /publishedMarkers\(recordId\)/);
  assert.doesNotMatch(
    actions,
    /published_to_airtable:\s*true/,
    "a schema must never certify something that did not happen",
  );
  assert.match(actions, /published_to_airtable: false/, "a briefing must land as a draft");
});

test("the result says what actually happened, not what was intended", () => {
  // The old component reported "published live & synced to 3D Map" whatever the
  // Airtable hop did, including when it failed.
  assert.doesNotMatch(component, /published live & synced/);
  assert.match(component, /data\.airtable\?\.status === "published"/);
});

test("an unreadable queue is shown, not logged to a console nobody reads", () => {
  assert.match(component, /Could not read the OSINT queue/);
});

// ── The vendored bridge ──────────────────────────────────────────────────────

test("the vendored intel bridge keeps the main app's field mapping", async () => {
  const mine = await readFile(path.join(root, "src", "lib", "intelPublish.js"), "utf8");
  const theirs = await readFile(path.join(root, "..", "src", "lib", "intelPublish.js"), "utf8");

  const fieldsOf = (text) => {
    const start = text.indexOf("export function buildIntelFields");
    assert.notEqual(start, -1, "buildIntelFields missing");
    const body = text.slice(start, text.indexOf("export ", start + 1));
    return [...body.matchAll(/^\s{4}([A-Z][A-Za-z0-9_]*):/gm)].map((m) => m[1]).sort();
  };

  assert.deepEqual(
    fieldsOf(mine),
    fieldsOf(theirs),
    "the two copies publish different article shapes depending on which app pressed the button",
  );
});

// ── A-156: pipeline supply input chain ───────────────────────────────

test("both intel bridges map lifecycle the same way", async () => {
  const mine = await readFile(path.join(root, "src", "lib", "intelPublish.js"), "utf8");
  const theirs = await readFile(path.join(root, "..", "src", "lib", "intelPublish.js"), "utf8");
  for (const needle of [
    "fields.Lifecycle_Status = pipelineLifecycle;",
    "fields.Opening_Date = pipelineOpening;",
  ]) {
    assert.ok(mine.includes(needle), `Mission Control bridge lost: ${needle}`);
    assert.ok(theirs.includes(needle), `main-site bridge lost: ${needle}`);
  }
});

test("the OSINT insert degrades when the lifecycle migration is unapplied", () => {
  assert.match(actions, /lifecycleDropped/);
  assert.match(actions, /PGRST204|schema cache|does not exist/);
  // The human-readable reason lives in the component that renders it, not
  // in the action that flags it — assert each where it actually sits.
  assert.match(
    component,
    /lifecycle migration is not applied yet/,
    "staff must be told why pipeline fields did not persist",
  );
});

test("the publish modal carries pipeline fields into the briefing", () => {
  assert.match(component, /publishLifecycle/);
  assert.match(component, /publishOpeningDate/);
  assert.match(component, /type="date"/);
  // Staff override wins over AI JSON; blank means ordinary intel.
  assert.match(component, /lifecycle: publishLifecycle \|\| parsedPreview\.lifecycle/);
});

// ── A-309: test inventory coverage ────────────────────────────────────

test("A-309: test:security in package.json enumerates every test file in mission-control/test", async () => {
  const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  const testScript = pkg.scripts?.["test:security"] || "";
  const testFiles = (await readdir(path.join(root, "test"))).filter((f) => f.endsWith(".test.mjs"));
  const listedFiles = testScript.split(/\s+/)
    .filter((part) => part.startsWith("test/") && part.endsWith(".test.mjs"))
    .map((part) => part.slice("test/".length));
  assert.deepEqual(listedFiles.sort(), testFiles.sort(), "test:security must enumerate every security suite once");
});

test("both staff approval entry points use byte-identical capacity policy", async () => {
  assert.equal(await readFile(path.join(root, "src/lib/staffPublicationCapacity.mjs"), "utf8"),
    await readFile(path.join(root, "../src/lib/staffPublicationCapacity.mjs"), "utf8"));
});
