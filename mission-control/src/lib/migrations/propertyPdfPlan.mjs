// Reviewed U-048 proposals, in execution order.
export const PDF_MIGRATIONS = Object.freeze([
  Object.freeze({ version: "20261119000003",
    filename: "20261119000003_provision_private_property_queue_documents.sql",
    sha256: "43eb6c7f374cafea1f9439da526fd9caea14cc6343e95337fb04fe2a2f5bd393",
  }),
  Object.freeze({ version: "20261119000004",
    filename: "20261119000004_require_audited_property_pdf_review.sql",
    sha256: "3b732419b2f64108eb1bab3c38f8f6922be7284bdbe72d45bfd88101fea7ecba",
  }),
  Object.freeze({ version: "20261119000005",
    filename: "20261119000005_stage_direct_property_pdf_uploads.sql",
    sha256: "a21951f3adfe5282c4750c4d89675e706ac0f7708ff78db25604bf4c4ae4095b",
  }),
  Object.freeze({ version: "20261120000002",
    filename: "20261120000002_complete_pdf_review_snapshot.sql",
    sha256: "91d454359504315ca8840cb6623062f190ace2d363d6eadb797edd2b7f64c678",
  }),
  Object.freeze({ version: "20261120000003",
    filename: "20261120000003_record_quarantined_pdf_disposition.sql",
    sha256: "dac1af9cb56e9b904e728abdda42e1cce485e31ef41e4b982e865f0cebd677b1",
  }),
]);

export const PDF_SCHEMA_OBJECTS = Object.freeze([
  ["20261119000004", "procedure", "public.record_property_pdf_review(uuid,text,uuid,jsonb)"],
  ["20261119000005", "relation", "public.property_pdf_uploads"],
  ["20261119000005", "procedure", "public.reserve_property_pdf_upload(uuid,text,integer)"],
  ["20261119000005", "procedure", "public.finalize_property_pdf_upload(uuid,uuid,text,boolean)"],
  ["20261120000002", "procedure", "public.property_pdf_review_facts(public.properties)"],
  ["20261120000002", "procedure", "public.read_property_pdf_review_facts(uuid,text)"],
  ["20261120000003", "relation", "public.property_pdf_source_dispositions"],
  ["20261120000003", "procedure", "public.record_quarantined_property_pdf_disposition(uuid,text,uuid)"],
].map(Object.freeze));

export function nextPdfMigration(appliedVersions) {
  if (!Array.isArray(appliedVersions) || appliedVersions.some((version) => typeof version !== "string")) {
    return { state: "unknown", next: null };
  }
  const applied = new Set(appliedVersions);
  const pendingIndex = PDF_MIGRATIONS.findIndex(({ version }) => !applied.has(version));
  if (pendingIndex === -1) return { state: "applied", next: null };
  if (PDF_MIGRATIONS.slice(pendingIndex + 1).some(({ version }) => applied.has(version))) {
    return { state: "drift", next: null };
  }
  return { state: "pending", next: PDF_MIGRATIONS[pendingIndex] };
}

export function classifyPdfPreflight(row) {
  const plan = nextPdfMigration(row?.applied_versions);
  if (plan.state === "unknown" || !Object.hasOwn(row, "bucket")) {
    return { state: "unknown", next: null, bucket: "unknown" };
  }
  const config = row.bucket;
  const validBucket = config?.public === false && config.limit === 26214400 &&
    Array.isArray(config.types) && config.types.length === 1 && config.types[0] === "application/pdf";
  const bucket = config === null ? "absent" : validBucket ? "private" : "mismatched";
  const expectedBucket = row.applied_versions.includes(PDF_MIGRATIONS[0].version) ? "private" : "absent";
  if (bucket !== expectedBucket) return { state: "drift", next: null, bucket };
  if (typeof row.storage_policy_present !== "boolean" || typeof row.storage_policy !== "boolean" || typeof row.source_locked !== "boolean") {
    return { state: "unknown", next: null, bucket };
  }
  if (row.storage_policy_present !== (expectedBucket === "private") ||
      row.storage_policy !== (expectedBucket === "private") ||
      (row.applied_versions.includes(PDF_MIGRATIONS[1].version) && !row.source_locked)) {
    return { state: "drift", next: null, bucket };
  }
  for (const [version, , object] of PDF_SCHEMA_OBJECTS) {
    const present = row.schema_objects?.[object];
    if (typeof present !== "boolean") return { state: "unknown", next: null, bucket };
    if (present !== row.applied_versions.includes(version)) return { state: "drift", next: null, bucket };
    if (present) {
      const access = row.schema_access?.[object];
      if (typeof access !== "boolean") return { state: "unknown", next: null, bucket };
      if (!access) return { state: "drift", next: null, bucket };
    }
  }
  return { ...plan, bucket };
}

const versions = PDF_MIGRATIONS.map(({ version }) => `'${version}'`).join(", ");
const schemaChecks = PDF_SCHEMA_OBJECTS.map(([, kind, object]) => {
  const lookup = kind === "relation" ? "to_regclass" : "to_regprocedure";
  return `'${object}', ${lookup}('${object}') is not null`;
}).join(", ");
const accessChecks = PDF_SCHEMA_OBJECTS.map(([, kind, object]) => {
  const relation = kind === "relation";
  const lookup = relation ? "to_regclass" : "to_regprocedure";
  const catalog = relation ? "pg_class" : "pg_proc";
  const privilege = relation ? "has_table_privilege" : "has_function_privilege";
  const browserPrivileges = relation ? "SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER" : "EXECUTE";
  const servicePrivileges = relation
    ? object === "public.property_pdf_uploads" ? ["SELECT", "INSERT", "UPDATE", "DELETE"] : ["SELECT", "INSERT"]
    : ["EXECUTE"];
  const serviceCheck = servicePrivileges.map((name) => `${privilege}('service_role', oid, '${name}')`).join(" and ");
  return `'${object}', (select ${relation ? "relrowsecurity" : "not prosecdef"}
    and not ${privilege}('anon', oid, '${browserPrivileges}')
    and not ${privilege}('authenticated', oid, '${browserPrivileges}')
    and ${serviceCheck}
    from pg_catalog.${catalog} where oid = ${lookup}('${object}'))`;
}).join(", ");
export const PROPERTY_PDF_PREFLIGHT_QUERY = `select
  array(select version from supabase_migrations.schema_migrations where version in (${versions}) order by version) as applied_versions,
  json_build_object(${schemaChecks}) as schema_objects,
  json_build_object(${accessChecks}) as schema_access,
  exists(select 1 from pg_catalog.pg_policy where polrelid = 'storage.objects'::regclass
    and polname = 'Property queue documents require server access') as storage_policy_present,
  exists(select 1 from pg_catalog.pg_policy where polrelid = 'storage.objects'::regclass
    and polname = 'Property queue documents require server access' and not polpermissive
    and polcmd = '*' and polroles @> array['anon'::regrole::oid, 'authenticated'::regrole::oid]
    and pg_get_expr(polqual, polrelid) = '(bucket_id <> ''property-documents-temp''::text)'
    and pg_get_expr(polwithcheck, polrelid) = '(bucket_id <> ''property-documents-temp''::text)'
    and (select relrowsecurity from pg_catalog.pg_class where oid = polrelid)) as storage_policy,
  (not has_column_privilege('anon', 'public.properties', 'pdf_source_url', 'INSERT,UPDATE')
   and not has_column_privilege('authenticated', 'public.properties', 'pdf_source_url', 'INSERT,UPDATE')) as source_locked,
  (select json_build_object('public', public, 'limit', file_size_limit, 'types', allowed_mime_types)
     from storage.buckets where id = 'property-documents-temp') as bucket`;

