import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  canonicalSlugFor,
  hasLockedCanonicalUrl,
  titleChangeWouldDriftCanonicalUrl,
} from "../src/lib/canonicalSlugPolicy.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("draft titles remain editable before first publication", () => {
  const draft = { title: "Draft A", lifecycle_state: "draft", pipeline_status: "pending" };
  assert.equal(hasLockedCanonicalUrl(draft), false);
  assert.equal(titleChangeWouldDriftCanonicalUrl(draft, "Draft B"), false);
});

test("live and legacy-approved titles are locked", () => {
  assert.equal(
    titleChangeWouldDriftCanonicalUrl(
      { title: "Live A", lifecycle_state: "live", canonical_slug: "live-a" },
      "Live B"
    ),
    true
  );
  assert.equal(
    titleChangeWouldDriftCanonicalUrl(
      { title: "Legacy A", pipeline_status: "approved", slug: "legacy-a" },
      "Legacy B"
    ),
    true
  );
});

test("an unchanged live title and non-title edits are allowed", () => {
  const live = { title: "Live A", lifecycle_state: "live", canonical_slug: "live-a" };
  assert.equal(titleChangeWouldDriftCanonicalUrl(live, "Live A"), false);
  assert.equal(titleChangeWouldDriftCanonicalUrl(live, undefined), false);
  assert.equal(canonicalSlugFor(live), "live-a");
});

test("the staff property route rejects title drift before any update or Airtable publish", async () => {
  const source = await readFile(path.join(root, "src", "app", "api", "property", "route.js"), "utf8");
  const guard = source.indexOf("titleChangeWouldDriftCanonicalUrl(current, body.title)");
  assert.ok(guard >= 0, "Expected the canonical-title guard in the fresh-row edit plan");
  assert.match(source, /applyStaffPropertyEdit/);
  assert.match(source, /writePublic: \(binding, property, options\) => editBoundProperty\(binding, property, options\)/);
  assert.doesNotMatch(source, /publishPropertyToAirtable/);
  assert.match(source, /CANONICAL_SLUG_LOCKED/);
  assert.doesNotMatch(
    source,
    /update\(\{\s*slug:\s*result\.slug\s*\}\)/,
    "Ordinary staff edits must never overwrite the stored slug from Airtable"
  );
});

test("historical property URLs use a permanent redirect", async () => {
  const page = await readFile(
    path.join(root, "..", "src", "app", "property", "[id]", "page.js"),
    "utf8"
  );
  assert.match(page, /import \{ notFound, permanentRedirect \} from "next\/navigation"/);
  assert.match(page, /permanentRedirect\(`\/property\/\$\{redirectSlug\}`\)/);
});

test("the unapplied lifecycle migration has a complete sync-state constraint", async () => {
  const sql = await readFile(
    path.join(root, "..", "supabase", "migrations", "20260802000007_property_lifecycle_safety_guards.sql"),
    "utf8"
  );
  assert.match(
    sql,
    /'reconciliation_required'\s*\)\s*\);\s*ALTER TABLE public\.property_lifecycle_events/
  );
});

test("audit replay rejects property events before any property or provider mutation", async () => {
  const source = await readFile(path.join(root, "src/app/dashboard/audit/actions.js"), "utf8");
  const body = source.replace(/^import .*;\r?$/gm, "").replace(/export /g, "");
  for (const action of ["property.approve", "property.archive", "coordinates.verify", "media.update"]) {
    const tables = [];
    const writes = [];
    const replay = new Function("createAdminClient", "getCurrentStaff", "assertTier", "TIERS", "logActionStrict", "revalidatePath", "unpublishPropertyFromAirtable", "updatePropertyInAirtable", `${body}\nreturn revertAction;`)(
      () => ({from(table) {
        tables.push(table);
        return {
          select() { return this; }, eq() { return this; },
          async single() { return {data: {target_table: "properties", target_id: "fixture-listing", action, metadata: {previous_state: {moderation_status: "approved"}}}}; },
          async maybeSingle() { return {data: {slug: "fixture"}}; },
          update(value) { writes.push(value); return this; },
        };
      }}),
      async () => ({active: true, tier: 2, aal: "aal2"}), () => {}, {OPS_MANAGER: 2},
      async () => writes.push("audit"), () => {}, async () => writes.push("unpublish"), async () => writes.push("publish"),
    );
    const form = new FormData(); form.set("actionId", "fixture-action");
    await assert.rejects(replay(form), /Property Review Queue|System Operations/);
    assert.deepEqual(tables, ["mission_control_actions"]);
    assert.deepEqual(writes, []);
  }
});

test("the audit page directs property recovery to its reviewed workspace", async () => {
  const page = await readFile(path.join(root, "src/app/dashboard/audit/page.js"), "utf8");
  assert.match(page, /canRevert\s*=[^;]*a\.target_table !== "properties"/);
  assert.match(page, /href="\/dashboard\/cms"/);
  assert.match(page, /Review listing/);
});
