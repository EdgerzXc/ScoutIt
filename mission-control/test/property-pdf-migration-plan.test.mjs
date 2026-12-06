import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyPdfPreflight, nextPdfMigration, PDF_MIGRATIONS, PDF_SCHEMA_OBJECTS } from "../src/lib/migrations/propertyPdfPlan.mjs";
import { databaseBackupEvidence } from "../src/lib/migrations/databaseBackupEvidence.mjs";
import { buildPropertyPdfTransaction } from "../src/lib/migrations/propertyPdfTransaction.mjs";
import { PDF_MIGRATION_BYTES } from "../src/lib/migrations/propertyPdfMigrationBytes.mjs";

const schemaObjects = (applied) => Object.fromEntries(PDF_SCHEMA_OBJECTS.map(([version, , object]) => [object, applied.includes(version)]));

test("transaction compilation is bound to a known version and its exact reviewed bytes", () => {
  const [first, second] = PDF_MIGRATIONS;
  const source = readFileSync(new URL(`../../supabase/migrations/${first.filename}`, import.meta.url));
  assert.throws(() => buildPropertyPdfTransaction("unknown", source), /Unknown PDF migration version/);
  assert.throws(() => buildPropertyPdfTransaction(second.version, source), /checksum/);
  assert.throws(() => buildPropertyPdfTransaction(first.version, Buffer.concat([source, Buffer.from("\n")])), /checksum/);
  const verified = buildPropertyPdfTransaction(first.version, source);
  assert.match(verified, /^begin;\n/);
  assert.match(verified, /lock table supabase_migrations\.schema_migrations in share row exclusive mode/);
  assert.match(verified, /insert into supabase_migrations\.schema_migrations/);
  assert.match(verified, /commit;$/);
});

test("backup evidence requires a recent completed backup or enabled PITR point", () => {
  const now = Date.parse("2026-12-03T00:00:00Z");
  const backup = (hours, status = "COMPLETED") => ({ status, inserted_at: new Date(now - hours * 3_600_000).toISOString() });
  assert.equal(databaseBackupEvidence({ backups: [backup(36)] }, now).ready, true);
  assert.equal(databaseBackupEvidence({ backups: [backup(37), backup(1, "RUNNING")] }, now).ready, false);
  assert.equal(databaseBackupEvidence({ backups: [backup(-1)] }, now).ready, false);
  assert.equal(databaseBackupEvidence({ backups: [null, { status: "COMPLETED", inserted_at: "invalid" }] }, now).ready, false);
  const physical = { latest_physical_backup_date_unix: (now - 3600_000) / 1000 };
  const response = { backups: [backup(40)], physical_backup_data: physical };
  assert.equal(databaseBackupEvidence({ ...response, pitr_enabled: false }, now).ready, false);
  assert.equal(databaseBackupEvidence({ ...response, pitr_enabled: true }, now).ageHours, 1);
});

test("the fixed PDF plan matches the five reviewed migration files byte for byte", () => {
  assert.deepEqual(PDF_MIGRATIONS.map(({ version }) => version), [
    "20261119000003", "20261119000004", "20261119000005", "20261120000002", "20261120000003",
  ]);
  for (const { filename, sha256 } of PDF_MIGRATIONS) {
    const bytes = readFileSync(new URL(`../../supabase/migrations/${filename}`, import.meta.url));
    assert.deepEqual(Buffer.from(PDF_MIGRATION_BYTES[filename.slice(0, 14)], "base64"), bytes);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), sha256, filename);
  }
});

test("only the next reviewed version is eligible after a contiguous applied prefix", () => {
  const versions = PDF_MIGRATIONS.map(({ version }) => version);
  for (let index = 0; index < versions.length; index++) {
    assert.deepEqual(nextPdfMigration(["20261112000001", ...versions.slice(0, index)]), {
      state: "pending", next: PDF_MIGRATIONS[index],
    });
  }
  assert.deepEqual(nextPdfMigration(versions), { state: "applied", next: null });
  assert.deepEqual(nextPdfMigration([versions[1]]), { state: "drift", next: null });
  assert.deepEqual(nextPdfMigration(null), { state: "unknown", next: null });
});

test("preflight suppresses the next step for missing, public or unexpected storage", () => {
  const [first, second] = PDF_MIGRATIONS;
  const bucket = { public: false, limit: 26214400, types: ["application/pdf"] };
  assert.equal(classifyPdfPreflight({ applied_versions: [], bucket: null, storage_policy_present: false, storage_policy: false, source_locked: false, schema_objects: schemaObjects([]) }).next, first);
  assert.equal(classifyPdfPreflight({ applied_versions: [first.version], bucket, storage_policy_present: true, storage_policy: true, source_locked: false, schema_objects: schemaObjects([first.version]) }).next, second);
  assert.equal(classifyPdfPreflight({ applied_versions: [first.version], bucket: null }).state, "drift");
  assert.deepEqual(classifyPdfPreflight({ applied_versions: [first.version], bucket: { ...bucket, public: true } }), { state: "drift", next: null, bucket: "mismatched" });
  assert.equal(classifyPdfPreflight({ applied_versions: [], bucket }).next, null);
  assert.equal(classifyPdfPreflight({ applied_versions: [] }).state, "unknown");
});

test("preflight rejects missing or unrecorded relations and exact function signatures", () => {
  const versions = PDF_MIGRATIONS.map(({ version }) => version);
  const row = { applied_versions: versions, bucket: { public: false, limit: 26214400, types: ["application/pdf"] }, schema_objects: schemaObjects(versions), schema_access: schemaObjects(versions), storage_policy_present: true, storage_policy: true, source_locked: true };
  assert.equal(classifyPdfPreflight(row).state, "applied");
  for (const [, , name] of PDF_SCHEMA_OBJECTS) {
    assert.equal(classifyPdfPreflight({ ...row, schema_objects: { ...row.schema_objects, [name]: false } }).state, "drift");
  }
  assert.equal(classifyPdfPreflight({ ...row, applied_versions: versions.slice(0, 2) }).state, "drift");
  assert.equal(classifyPdfPreflight({ ...row, schema_objects: {} }).state, "unknown");
  assert.equal(classifyPdfPreflight({ ...row, schema_access: {} }).state, "unknown");
  assert.equal(classifyPdfPreflight({ ...row, source_locked: false }).state, "drift");
  assert.equal(classifyPdfPreflight({ ...row, storage_policy: false }).state, "drift");
  for (const [, , name] of PDF_SCHEMA_OBJECTS) {
    assert.equal(classifyPdfPreflight({ ...row, schema_access: { ...row.schema_access, [name]: false } }).state, "drift");
  }
});

test("the preflight is server-only and the page checks staff tier before calling it", () => {
  const preflight = readFileSync(new URL("../src/lib/migrations/propertyPdfPreflight.js", import.meta.url), "utf8");
  const page = readFileSync(new URL("../src/app/dashboard/operations/page.js", import.meta.url), "utf8");
  assert.match(preflight, /import "server-only"/);
  assert.match(preflight, /read_only: true/);
  assert.doesNotMatch(preflight, /read_only: false/);
  assert.match(page, /if \([^\n]*staff.tier < TIERS.SUPER_ADMIN\) redirect[^\n]+\n\s+const pdfPreflight = getPropertyPdfPreflight\(\)/);
});

test("the operation requires server approval, AAL2, a recovery point and audited intent before sending", () => {
  const executor = readFileSync(new URL("../src/lib/migrations/propertyPdfExecution.js", import.meta.url), "utf8");
  const actions = readFileSync(new URL("../src/app/dashboard/operations/actions.js", import.meta.url), "utf8");
  const action = actions.slice(actions.indexOf("export async function applyPropertyPdfMigration"), actions.indexOf("export async function applyPilotCohortMigration"));
  assert.match(executor, /import "server-only"/);
  assert.match(executor, /SCOUTIT_PDF_MIGRATION_APPROVAL ===\s+`\$\{projectRef\}:\$\{migration.version\}:\$\{migration.sha256\}`/);
  assert.match(executor, /status\.backup\?\.ready !== true/);
  assert.match(executor, /buildPropertyPdfTransaction\(version, bytes\)/);
  assert.match(action, /assertTier\(staff, TIERS\.SUPER_ADMIN\)/);
  assert.match(action, /staff\.aal !== "aal2"/);
  assert.ok(action.indexOf("database.property_pdf_migration.intent") < action.indexOf("await execution.send()"));
  assert.ok(action.indexOf("after.appliedVersions?.includes(version)") < action.indexOf("database.property_pdf_migration.complete"));
  assert.match(action, /database\.property_pdf_migration\.unconfirmed/);
});

function loadPdfAction(dependencies) {
  const actions = readFileSync(new URL("../src/app/dashboard/operations/actions.js", import.meta.url), "utf8");
  const start = actions.indexOf("export async function applyPropertyPdfMigration");
  const end = actions.indexOf("export async function applyPilotCohortMigration", start);
  assert.ok(start >= 0 && end > start);
  const body = actions.slice(start + "export ".length, end);
  return new Function(...Object.keys(dependencies), `${body}\nreturn applyPropertyPdfMigration;`)(...Object.values(dependencies));
}

test("the PDF action stops before sending on denied access, failed preflight or failed intent", async () => {
  const [migration] = PDF_MIGRATIONS;
  const form = new Map([["version", migration.version], ["checksum", migration.sha256], ["confirmation", `APPLY ${migration.version}`], ["reason", "Reviewed PDF operation"]]);
  const calls = [];
  let staff = { tier: 4, aal: "aal2" };
  let ready = false;
  const action = loadPdfAction({
    TIERS: { SUPER_ADMIN: 5 },
    getCurrentStaff: async () => staff,
    assertTier: (current, tier) => { if (current.tier < tier) throw new Error("Denied"); },
    preparePropertyPdfExecution: async () => { calls.push("prepare"); return ready ? { send: async () => calls.push("send") } : null; },
    getPropertyPdfPreflight: async () => { throw new Error("Postflight must not run"); },
    logActionStrict: async () => { calls.push("intent"); throw new Error("Audit unavailable"); },
    revalidatePath: () => {},
  });
  await assert.rejects(action(null, form), /Denied/);
  staff = { tier: 5, aal: "aal1" };
  assert.equal((await action(null, form)).ok, false);
  assert.deepEqual(calls, []);
  staff = { tier: 5, aal: "aal2" };
  assert.equal((await action(null, form)).ok, false);
  ready = true;
  assert.equal((await action(null, form)).ok, false);
  assert.deepEqual(calls, ["prepare", "prepare", "intent"]);
});

test("the PDF action confirms success only after the expected ledger state and records uncertainty", async () => {
  const [migration] = PDF_MIGRATIONS;
  const form = new Map([["version", migration.version], ["checksum", migration.sha256], ["confirmation", `APPLY ${migration.version}`], ["reason", "Reviewed PDF operation"]]);
  for (const outcome of ["confirmed", "transport lost", "ledger missing"]) {
    const calls = [];
    const action = loadPdfAction({
      TIERS: { SUPER_ADMIN: 5 }, getCurrentStaff: async () => ({ aal: "aal2" }), assertTier: () => {},
      preparePropertyPdfExecution: async () => ({ projectRef: "fixture-project", backup: { ready: true }, async send() {
        calls.push("send");
        if (outcome === "transport lost") throw Error("Timeout");
      } }),
      getPropertyPdfPreflight: async () => {
        calls.push("verify");
        return { projectRef: "fixture-project", state: "pending", appliedVersions: outcome === "confirmed" ? [migration.version] : [] };
      },
      logActionStrict: async ({ action: label, metadata }) => { calls.push(label.split(".").at(-1)); if (!label.endsWith(".intent")) assert.equal(metadata.intent_id, "intent-id"); return "intent-id"; },
      revalidatePath: () => {},
    });
    const result = await action(null, form);
    assert.equal(result.ok, outcome === "confirmed");
    assert.deepEqual(calls, ["intent", "send", ...(outcome === "transport lost" ? [] : ["verify"]), outcome === "confirmed" ? "complete" : "unconfirmed"]);
  }
});

test("the executor sends only the approved target and refuses a revoked approval", async () => {
  const [migration, other] = PDF_MIGRATIONS;
  const source = readFileSync(new URL("../src/lib/migrations/propertyPdfExecution.js", import.meta.url), "utf8")
    .replace(/^import .*;\r?$/gm, "").replace(/^export /gm, "");
  const env = { SUPABASE_ACCESS_TOKEN: "fixture-token" };
  const calls = [];
  const status = { projectRef: "fixture-ref", state: "pending", next: migration, backup: { ready: true } };
  const deps = {
    getPilotCohortOperationConfiguration: () => ({ ready: true, projectRef: "fixture-ref" }),
    PDF_MIGRATIONS, PDF_MIGRATION_BYTES, buildPropertyPdfTransaction,
    getPropertyPdfPreflight: async () => status,
    process: { env }, fetch: async (...args) => { calls.push(args); return { ok: true }; },
  };
  const prepare = new Function(...Object.keys(deps), `${source}\nreturn preparePropertyPdfExecution;`)(...Object.values(deps));
  assert.equal(await prepare(migration.version, migration.sha256), null);
  env.SCOUTIT_PDF_MIGRATION_APPROVAL = `other-ref:${migration.version}:${migration.sha256}`;
  assert.equal(await prepare(migration.version, migration.sha256), null);
  const approval = `fixture-ref:${migration.version}:${migration.sha256}`;
  env.SCOUTIT_PDF_MIGRATION_APPROVAL = approval;
  assert.equal(await prepare(other.version, other.sha256), null);
  status.backup.ready = false;
  assert.equal(await prepare(migration.version, migration.sha256), null);
  status.backup.ready = true;
  const execution = await prepare(migration.version, migration.sha256);
  delete env.SCOUTIT_PDF_MIGRATION_APPROVAL;
  await assert.rejects(execution.send(), /authorization changed/);
  assert.equal(calls.length, 0);
  env.SCOUTIT_PDF_MIGRATION_APPROVAL = approval;
  await execution.send();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "https://api.supabase.com/v1/projects/fixture-ref/database/query");
  const body = JSON.parse(calls[0][1].body);
  assert.equal(body.read_only, false);
  assert.equal(body.query, buildPropertyPdfTransaction(migration.version, Buffer.from(PDF_MIGRATION_BYTES[migration.version], "base64")));
});
