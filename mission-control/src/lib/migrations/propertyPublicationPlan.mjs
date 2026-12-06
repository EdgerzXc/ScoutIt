import { createHash } from "node:crypto";

export const PUBLICATION_MIGRATIONS = Object.freeze([
  { version: "20260802000007", filename: "20260802000007_property_lifecycle_safety_guards.sql",
    sha256: "4c8daf0e6b0241a87bed45f8d854d59147ba800e7e46973c2f3034a0e2cb4421", wrapped: false },
  { version: "20261121000001", filename: "20261121000001_protect_owner_publication_identity.sql",
    sha256: "3afcea398c1cdf6620d641914040bcc10337ae3acb8d2e5c74a663d6433a8c5a", wrapped: true },
  { version: "20261121000003", filename: "20261121000003_reconcile_property_publication.sql",
    sha256: "0c382f5adfd5517476dbbe04f147391970b7b7180d29deb37383bdf8069df15f", wrapped: true },
]);

const protectionColumns = [
  "canonical_slug", "canonical_slug_locked_at", "published_at", "archived_at", "withdrawn_at",
  "quietly_open_to_offers", "permanently_removed_at", "publication_sync_state",
  "publication_sync_attempt_id", "publication_sync_started_at", "publication_external_record_id",
  "publication_external_slug", "publication_sync_error",
];
const triggers = [
  ["properties", "trg_enforce_property_lifecycle_safety", "enforce_property_lifecycle_safety"],
  ["property_slug_redirects", "trg_enforce_property_slug_redirect_reservation", "enforce_property_slug_redirect_reservation"],
  ["property_slug_redirects", "trg_prevent_property_slug_redirect_delete", "prevent_retained_lifecycle_evidence_deletion"],
  ["property_lifecycle_events", "trg_prevent_property_lifecycle_event_mutation", "prevent_retained_lifecycle_evidence_deletion"],
];
const bindingColumns = [
  ["publication_sync_state", "text"], ["publication_sync_attempt_id", "uuid"],
  ["publication_sync_started_at", "timestamp with time zone"], ["publication_external_record_id", "text"],
  ["publication_external_slug", "text"], ["publication_sync_error", "text"],
];
const lifecycleConstraints = [
  "properties_canonical_slug_normalized_check", "properties_quiet_offers_state_check", "properties_publication_sync_state_check",
];
const sqlList = (values) => values.map((value) => `'${value}'`).join(", ");
const stages = PUBLICATION_MIGRATIONS.map(({ version }) => version);
const reconciliationSignature = "public.reconcile_property_publication(uuid,uuid,text,text,text,jsonb,text)";

export const PUBLICATION_PREFLIGHT_QUERY = `select
  array(select version from supabase_migrations.schema_migrations
    where version in (${sqlList(stages)}) order by version) as applied_versions,
  to_regprocedure('${reconciliationSignature}') is not null as reconciliation_exists,
  exists (select 1 from pg_proc p where p.oid = to_regprocedure('${reconciliationSignature}')
    and not p.prosecdef and has_function_privilege('service_role', p.oid, 'EXECUTE')
    and not has_function_privilege('anon', p.oid, 'EXECUTE')
    and not has_function_privilege('authenticated', p.oid, 'EXECUTE')) as reconciliation_service_only,
  to_regprocedure('public.get_property_lead_recipients(uuid,text)') is not null as inquiry_routing_exists,
  (select count(*)::int from pg_attribute where attrelid = 'public.properties'::regclass
    and attnum > 0 and not attisdropped and attname in (${sqlList(bindingColumns.map(([name]) => name))})) as binding_columns,
  (select count(*)::int from (values ${bindingColumns.map((tuple) => `(${sqlList(tuple)})`).join(", ")}) as reviewed(column_name, data_type)
    join pg_attribute a on a.attrelid = 'public.properties'::regclass and a.attname = reviewed.column_name
    where not a.attisdropped and not a.attnotnull and a.atttypid = to_regtype(reviewed.data_type)
      and has_column_privilege('service_role', a.attrelid, a.attnum, 'UPDATE')) as writable_binding_columns,
  (select count(*)::int from (values ${triggers.map((tuple) => `(${sqlList(tuple)})`).join(", ")}) as reviewed(table_name, trigger_name, function_name)
    join pg_trigger t on t.tgrelid = to_regclass('public.' || reviewed.table_name) and t.tgname = reviewed.trigger_name
    join pg_proc p on p.oid = t.tgfoid
    where t.tgenabled in ('O', 'A') and p.proname = reviewed.function_name and p.pronamespace = 'public'::regnamespace) as lifecycle_guards,
  (select count(*)::int from pg_constraint where conrelid = 'public.properties'::regclass
    and contype = 'c' and convalidated and conname in (${sqlList(lifecycleConstraints)})) as lifecycle_constraints,
  (select bool_and(c.relrowsecurity) from pg_class c where c.oid in ('public.property_slug_redirects'::regclass, 'public.property_lifecycle_events'::regclass))
    and not exists (select 1 from (values ('anon'), ('authenticated')) roles(name)
      cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) rights(operation)
      cross join (values ('public.property_slug_redirects'), ('public.property_lifecycle_events')) tables(name)
      where has_table_privilege(roles.name, tables.name, rights.operation)) as lifecycle_evidence_protected,
  to_regclass('public.properties_publication_external_record_id_idx') is not null as index_exists,
  exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attname = 'publication_external_record_id'
    where i.indexrelid = to_regclass('public.properties_publication_external_record_id_idx')
      and i.indrelid = 'public.properties'::regclass and i.indisunique and i.indisvalid and i.indisready
      and i.indnatts = 1 and i.indkey[0] = a.attnum
      and pg_get_expr(i.indpred, i.indrelid) = '(publication_external_record_id IS NOT NULL)') as binding_unique,
  not exists (select 1 from pg_attribute a cross join (values ('anon'), ('authenticated')) as roles(name)
    where a.attrelid = 'public.properties'::regclass and a.attnum > 0 and not a.attisdropped and (
      (a.attname in (${sqlList(protectionColumns)}) and has_column_privilege(roles.name, a.attrelid, a.attnum, 'INSERT'))
      or (a.attname in (${sqlList([...protectionColumns, "slug", "pipeline_status"])})
          and has_column_privilege(roles.name, a.attrelid, a.attnum, 'UPDATE'))))
  and not exists (select 1 from (values ('anon'), ('authenticated')) as roles(name)
    cross join (values ('INSERT'), ('UPDATE'), ('DELETE')) as privilege(operation)
    where has_table_privilege(roles.name, 'public.property_slug_history', privilege.operation)
      or (privilege.operation <> 'DELETE' and has_any_column_privilege(roles.name, 'public.property_slug_history', privilege.operation))) as browser_locked,
  not exists (select 1 from unnest(array['owner_id','title','type','space_category','slug','location','price','description',
      'media_link','completeness_score','pipeline_status','creation_source','details','coordinates']) as draft(column_name)
    where not has_column_privilege('authenticated', 'public.properties', draft.column_name, 'INSERT')) as draft_writes,
  has_column_privilege('service_role', 'public.properties', 'canonical_slug', 'UPDATE')
    and has_column_privilege('service_role', 'public.properties', 'published_at', 'UPDATE') as service_writes,
  not exists (select 1 from public.properties where lifecycle_state is null
      or (quietly_open_to_offers and lifecycle_state is distinct from 'off_market'))
    and not exists (select 1 from public.properties where canonical_slug is not null group by lower(trim(canonical_slug)) having count(*) > 1)
    and not exists (select 1 from public.property_slug_redirects group by lower(trim(old_slug)) having count(*) > 1) as data_compatible,
  (select count(*)::int from public.properties where canonical_slug is distinct from lower(trim(canonical_slug))) +
    (select count(*)::int from public.property_slug_redirects where old_slug is distinct from lower(trim(old_slug))
      or current_slug is distinct from lower(trim(current_slug))) as normalization_rows`;

function stageCondition(stage, prefix = "") {
  const col = (name) => prefix + name;
  const stageSchema = stage > 0
    ? [`${col("binding_columns")} = 6`, `${col("writable_binding_columns")} = 6`,
      `${col("lifecycle_guards")} = 4`, `${col("lifecycle_constraints")} = 3`,
      col("lifecycle_evidence_protected"), `${col("normalization_rows")} = 0`]
    : [`${col("binding_columns")} = 0`, `${col("lifecycle_guards")} = 0`, `${col("lifecycle_constraints")} = 0`];
  const stageAccess = stage >= 2
    ? [col("index_exists"), col("binding_unique"), col("browser_locked")]
    : [`not ${col("index_exists")}`];
  const versions = stage ? `array[${sqlList(stages.slice(0, stage))}]::text[]` : "array[]::text[]";
  const reconciliation = stage === 3
    ? [col("reconciliation_exists"), col("reconciliation_service_only"), col("inquiry_routing_exists")]
    : [`not ${col("reconciliation_exists")}`, ...(stage === 2 ? [col("inquiry_routing_exists")] : [])];
  return [
    `${col("applied_versions")}::text[] = ${versions}`,
    col("data_compatible"), col("draft_writes"), col("service_writes"),
    ...stageSchema, ...stageAccess, ...reconciliation,
  ].join("\n    and ");
}

export const PUBLICATION_STATUS_QUERY = `select observed.*,
  case when ${stageCondition(0)} then 0
       when ${stageCondition(1)} then 1
       when ${stageCondition(2)} then 2
       when ${stageCondition(3)} then 3
       else null end as stage
  from (${PUBLICATION_PREFLIGHT_QUERY}) observed`;

export function publicationPreflight(row) {
  if (!row || !Array.isArray(row.applied_versions)) return { state: "unknown", next: null, binding: "Unavailable" };
  const stage = row.stage;
  return {
    state: PUBLICATION_MIGRATIONS[stage] ? "pending" : stage === 3 ? "applied" : "drift",
    next: PUBLICATION_MIGRATIONS[stage] || null,
    binding: stage >= 2 ? "Protected" : stage === 1 ? "Awaiting permission changes" : stage === 0 ? "Awaiting lifecycle guards" : "Review needed",
    appliedVersions: row.applied_versions,
    normalizationRows: row.normalization_rows,
  };
}

function assertStage(stage) {
  return `do $publication_guard$
declare observed record;
begin
  select * into observed from (${PUBLICATION_PREFLIGHT_QUERY}) as state;
  if (${stageCondition(stage, "observed.")}) is not true then
    raise exception 'Publication migration ledger, grants or schema do not match the reviewed state';
  end if;
end $publication_guard$;`;
}

export function buildPublicationTransaction(version, bytes) {
  const stage = stages.indexOf(version);
  if (stage < 0) throw new Error("Unknown publication migration version");
  const migration = PUBLICATION_MIGRATIONS[stage];
  if (createHash("sha256").update(bytes).digest("hex") !== migration.sha256) {
    throw new Error("Publication migration checksum does not match the reviewed file");
  }
  const source = Buffer.from(bytes).toString("utf8");
  const sql = migration.wrapped ? source.match(/^BEGIN;\s*([\s\S]+?)\s*COMMIT;\s*$/)?.[1] : source;
  if (!sql) throw new Error("Expected a transactional publication migration");
  return `begin;
set local lock_timeout = '5s';
lock table supabase_migrations.schema_migrations in share row exclusive mode;
lock table public.properties, public.property_slug_redirects in share row exclusive mode;
${assertStage(stage)}
${sql}
insert into supabase_migrations.schema_migrations (version, name, statements)
values ('${version}', '${migration.filename.slice(15, -4)}', array[$publication_sql$${sql}$publication_sql$]);
${assertStage(stage + 1)}
commit;`;
}
