import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { databaseBackupEvidence } from "../src/lib/migrations/databaseBackupEvidence.mjs";
import {
  buildPublicationTransaction, publicationPreflight, PUBLICATION_MIGRATIONS, PUBLICATION_STATUS_QUERY,
} from "../src/lib/migrations/propertyPublicationPlan.mjs";
import { PUBLICATION_MIGRATION_BYTES } from "../src/lib/migrations/propertyPublicationMigrationBytes.mjs";

const [first, second, third] = PUBLICATION_MIGRATIONS;
const sourceBytes = (migration) => readFileSync(new URL(`../../supabase/migrations/${migration.filename}`, import.meta.url));

test("the publication operation sends only the exact reviewed migration files", () => {
  for (const migration of PUBLICATION_MIGRATIONS) {
    const bytes = sourceBytes(migration);
    assert.deepEqual(Buffer.from(PUBLICATION_MIGRATION_BYTES[migration.version], "base64"), bytes);
    const transaction = buildPublicationTransaction(migration.version, bytes);
    assert.match(transaction, /^begin;\n/);
    assert.match(transaction, /lock table supabase_migrations\.schema_migrations/);
    assert.match(transaction, /lock table public\.properties, public\.property_slug_redirects/);
    assert.match(transaction, /insert into supabase_migrations\.schema_migrations/);
    assert.equal(transaction.match(/do \$publication_guard\$/g).length, 2);
    assert.match(transaction, /commit;$/);
  }
  assert.throws(() => buildPublicationTransaction(second.version, sourceBytes(first)), /checksum/);
  assert.throws(() => buildPublicationTransaction("other", sourceBytes(first)), /Unknown publication migration/);
});

test("preflight maps the verified database states to an operation", () => {
  assert.equal(publicationPreflight(null).state, "unknown");
  assert.equal(publicationPreflight({ stage: null, applied_versions: [second.version] }).state, "drift");
  assert.equal(publicationPreflight({ stage: 0, applied_versions: [] }).next, first);
  assert.equal(publicationPreflight({ stage: 1, applied_versions: [first.version] }).next, second);
  assert.equal(publicationPreflight({ stage: 2, applied_versions: [first.version, second.version] }).next, third);
  assert.equal(publicationPreflight({ stage: 3, applied_versions: [first.version, second.version, third.version] }).state, "applied");
});

function setupOperation(stage, backupHours = 1) {
  const operation = readFileSync(new URL("../src/lib/migrations/propertyPublicationOperation.js", import.meta.url), "utf8")
    .replace(/^import .*;\r?\n/gm, "").replaceAll("export ", "");
  const calls = [];
  const env = {};
  const dependencies = {
    getPilotCohortOperationConfiguration: () => ({ ready: true, projectRef: "fixture-project" }),
    databaseBackupEvidence, buildPublicationTransaction, publicationPreflight, PUBLICATION_MIGRATIONS,
    PUBLICATION_MIGRATION_BYTES, PUBLICATION_STATUS_QUERY, process: { env },
    fetch: async (url, options) => {
      const body = options.body && JSON.parse(options.body);
      calls.push({ path: new URL(url).pathname, body });
      const response = url.endsWith("/backups")
        ? { backups: [{ status: "COMPLETED", inserted_at: new Date(Date.now() - backupHours * 3600_000).toISOString() }] }
        : [{ stage, applied_versions: stage === 1 ? [first.version] : [] }];
      return { ok: true, json: async () => response };
    },
  };
  const exported = new Function(...Object.keys(dependencies), `${operation}\nreturn { getPublicationPreflight, preparePublicationMigration };`)(...Object.values(dependencies));
  return { ...exported, calls, env };
}

test("approval is bound to the current project, exact next version, and fresh backup", async () => {
  const { preparePublicationMigration, calls, env } = setupOperation(0);
  assert.equal(await preparePublicationMigration(first.version, first.sha256), null);
  env.SCOUTIT_PUBLICATION_MIGRATION_APPROVAL = `other-project:${first.version}:${first.sha256}`;
  assert.equal(await preparePublicationMigration(first.version, first.sha256), null);
  assert.equal(calls.length, 0);
  env.SCOUTIT_PUBLICATION_MIGRATION_APPROVAL = `fixture-project:${second.version}:${second.sha256}`;
  assert.equal(await preparePublicationMigration(second.version, second.sha256), null);
  assert.equal(calls.filter(({ body }) => body?.read_only === false).length, 0);
  const stale = setupOperation(0, 37);
  stale.env.SCOUTIT_PUBLICATION_MIGRATION_APPROVAL = `fixture-project:${first.version}:${first.sha256}`;
  assert.equal(await stale.preparePublicationMigration(first.version, first.sha256), null);
});

test("sending rechecks approval and emits the compiled transaction once prepared", async () => {
  const { preparePublicationMigration, calls, env } = setupOperation(0);
  const approval = `fixture-project:${first.version}:${first.sha256}`;
  env.SCOUTIT_PUBLICATION_MIGRATION_APPROVAL = approval;
  const prepared = await preparePublicationMigration(first.version, first.sha256);
  env.SCOUTIT_PUBLICATION_MIGRATION_APPROVAL = "";
  await assert.rejects(prepared.send(), /authorization changed/);
  assert.equal(calls.filter(({ body }) => body?.read_only === false).length, 0);
  env.SCOUTIT_PUBLICATION_MIGRATION_APPROVAL = approval;
  await prepared.send();
  const writes = calls.filter(({ body }) => body?.read_only === false);
  assert.deepEqual(writes, [{
    path: "/v1/projects/fixture-project/database/query",
    body: { read_only: false, query: buildPublicationTransaction(first.version, sourceBytes(first)) },
  }]);
});

test("the server action logs intent before a send, and completion only after observing the applied version", async () => {
  const source = readFileSync(new URL("../src/app/dashboard/operations/actions.js", import.meta.url), "utf8");
  const declaration = source.slice(source.indexOf("export async function applyPublicationMigration"), source.indexOf("export async function applyPropertyPdfMigration")).replace("export ", "");
  const form = new FormData();
  form.set("version", first.version);
  form.set("checksum", first.sha256);
  form.set("reason", "Review publication permissions");
  form.set("confirmation", `APPLY ${first.version}`);
  for (const mode of ["aal1", "audit-unavailable", "unconfirmed", "complete"]) {
    const calls = [];
    const dependencies = {
      getCurrentStaff: async () => ({ tier: 3, aal: mode === "aal1" ? "aal1" : "aal2" }),
      TIERS: { SUPER_ADMIN: 3 }, assertTier: (staff, required) => assert.equal(staff.tier, required),
      preparePublicationMigration: async () => ({ projectRef: "fixture-project", async send() { calls.push("send"); } }),
      getPublicationPreflight: async () => ({ projectRef: "fixture-project", state: "pending", appliedVersions: mode === "complete" ? [first.version] : [] }),
      logActionStrict: async ({ action, metadata }) => {
        const outcome = action.split(".").at(-1);
        calls.push(outcome);
        if (mode === "audit-unavailable") throw new Error("Audit failed");
        if (outcome !== "intent") assert.equal(metadata.intent_id, "intent");
        return "intent";
      },
      revalidatePath: () => {},
    };
    const apply = new Function(...Object.keys(dependencies), `${declaration}\nreturn applyPublicationMigration;`)(...Object.values(dependencies));
    const result = await apply(null, form);
    assert.equal(result.ok, mode === "complete");
    assert.deepEqual(calls, {
      aal1: [], "audit-unavailable": ["intent"],
      unconfirmed: ["intent", "send", "unconfirmed"], complete: ["intent", "send", "complete"],
    }[mode]);
  }
});
