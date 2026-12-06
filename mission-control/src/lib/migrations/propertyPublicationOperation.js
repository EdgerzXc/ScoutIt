import "server-only";

import { getPilotCohortOperationConfiguration } from "../pilotCohortMigrationOperation";
import { databaseBackupEvidence } from "./databaseBackupEvidence.mjs";
import { buildPublicationTransaction, publicationPreflight, PUBLICATION_MIGRATIONS, PUBLICATION_STATUS_QUERY } from "./propertyPublicationPlan.mjs";
import { PUBLICATION_MIGRATION_BYTES } from "./propertyPublicationMigrationBytes.mjs";

async function requestDatabase(projectRef, path, query, readOnly = true) {
  const response = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/${path}`, {
    ...(query ? { method: "POST", body: JSON.stringify({ query, read_only: readOnly }) } : {}),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(readOnly ? 8000 : 25_000),
    headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, "Content-Type": "application/json" },
  });
  if (!response.ok) throw new Error("The provider did not confirm the publication migration request");
  return readOnly ? response.json() : undefined;
}

export function isPublicationMigrationApproved(migration, projectRef) {
  return Boolean(projectRef && migration && process.env.SCOUTIT_PUBLICATION_MIGRATION_APPROVAL ===
    `${projectRef}:${migration.version}:${migration.sha256}`);
}

export async function getPublicationPreflight() {
  const { projectRef, ready } = getPilotCohortOperationConfiguration();
  if (!ready) return { state: "unconfigured", next: null, binding: "Unavailable" };
  const [database, backups] = await Promise.allSettled([
    requestDatabase(projectRef, "query", PUBLICATION_STATUS_QUERY),
    requestDatabase(projectRef, "backups"),
  ]);
  const raw = database.status === "fulfilled" ? database.value : null;
  const row = (Array.isArray(raw) ? raw : raw?.result || raw?.data)?.[0];
  const backup = backups.status === "fulfilled" ? databaseBackupEvidence(backups.value) : null;
  return { ...publicationPreflight(row), projectRef, backup: backup && { ready: backup.ready, ageHours: backup.ageHours } };
}

export async function preparePublicationMigration(version, checksum) {
  const { projectRef, ready } = getPilotCohortOperationConfiguration();
  const migration = PUBLICATION_MIGRATIONS.find((item) => item.version === version && item.sha256 === checksum);
  if (!ready || !isPublicationMigrationApproved(migration, projectRef)) return null;
  const status = await getPublicationPreflight();
  if (status.projectRef !== projectRef || status.state !== "pending" || status.next?.version !== version || status.backup?.ready !== true) return null;
  const query = buildPublicationTransaction(version, Buffer.from(PUBLICATION_MIGRATION_BYTES[version], "base64"));
  return { projectRef, backup: status.backup, async send() {
    if (!isPublicationMigrationApproved(migration, projectRef)) throw new Error("Migration authorization changed");
    await requestDatabase(projectRef, "query", query, false);
  } };
}
