import { createHash } from "node:crypto";
import { PDF_MIGRATIONS, PDF_SCHEMA_OBJECTS, PROPERTY_PDF_PREFLIGHT_QUERY } from "./propertyPdfPlan.mjs";

function assertDatabaseState(versions) {
  const recorded = versions.length ? `array[${versions.map((version) => `'${version}'`).join(", ")}]::text[]` : "array[]::text[]";
  const bucket = versions.length
    ? `observed.bucket->>'public' = 'false' and observed.bucket->>'limit' = '26214400'
       and (observed.bucket->'types')::jsonb = '["application/pdf"]'::jsonb
       and observed.storage_policy and observed.storage_policy_present`
    : "observed.bucket is null and not observed.storage_policy_present";
  const objects = PDF_SCHEMA_OBJECTS.map(([version, , name]) => {
    const present = versions.includes(version);
    return present
      ? `(observed.schema_objects->>'${name}') = 'true' and (observed.schema_access->>'${name}') = 'true'`
      : `(observed.schema_objects->>'${name}') = 'false'`;
  });
  return `do $pdf_guard$
declare observed record;
begin
  ${PROPERTY_PDF_PREFLIGHT_QUERY.replace(/^select\s+/, "select ").replace(/;\s*$/, "")} into observed;
  if (${["observed.applied_versions::text[] = " + recorded, bucket,
    ...(versions.length >= 2 ? ["observed.source_locked"] : []), ...objects].join("\n      and ")}) is not true then
    raise exception 'PDF migration ledger or schema does not match the reviewed state';
  end if;
end $pdf_guard$;`;
}

export function buildPropertyPdfTransaction(version, reviewedBytes) {
  const index = PDF_MIGRATIONS.findIndex((entry) => entry.version === version);
  if (index < 0) throw new Error("Unknown PDF migration version");
  const migration = PDF_MIGRATIONS[index];
  if (createHash("sha256").update(reviewedBytes).digest("hex") !== migration.sha256) {
    throw new Error("PDF migration checksum does not match the reviewed file");
  }
  const wrapped = Buffer.from(reviewedBytes).toString("utf8").match(/^BEGIN;\s*([\s\S]+?)\s*COMMIT;\s*$/);
  if (!wrapped) throw new Error("Expected a transactional PDF migration");
  const previous = PDF_MIGRATIONS.slice(0, index).map((entry) => entry.version);
  const migrationName = migration.filename.slice(15, -4);

  return `begin;
set local lock_timeout = '5s';
lock table supabase_migrations.schema_migrations in share row exclusive mode;
${assertDatabaseState(previous)}
${wrapped[1]}
insert into supabase_migrations.schema_migrations (version, name, statements)
values ('${version}', '${migrationName}', array[$pdf_reviewed_sql$${wrapped[1]}$pdf_reviewed_sql$]);
${assertDatabaseState([...previous, version])}
commit;`;
}
