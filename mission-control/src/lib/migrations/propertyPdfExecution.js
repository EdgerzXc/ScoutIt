import "server-only";

import { getPilotCohortOperationConfiguration } from "../pilotCohortMigrationOperation";
import { PDF_MIGRATIONS } from "./propertyPdfPlan.mjs";
import { PDF_MIGRATION_BYTES } from "./propertyPdfMigrationBytes.mjs";
import { buildPropertyPdfTransaction } from "./propertyPdfTransaction.mjs";
import { getPropertyPdfPreflight } from "./propertyPdfPreflight";

export function isPropertyPdfMigrationApproved(migration, projectRef) {
  return Boolean(projectRef && migration && process.env.SCOUTIT_PDF_MIGRATION_APPROVAL ===
    `${projectRef}:${migration.version}:${migration.sha256}`);
}

export async function preparePropertyPdfExecution(version, checksum) {
  const { ready, projectRef } = getPilotCohortOperationConfiguration();
  const migration = PDF_MIGRATIONS.find((item) => item.version === version && item.sha256 === checksum);
  if (!ready || !isPropertyPdfMigrationApproved(migration, projectRef)) return null;
  const status = await getPropertyPdfPreflight();
  if (status.projectRef !== projectRef || status.state !== "pending" || status.next?.version !== version || status.backup?.ready !== true) return null;
  const bytes = Buffer.from(PDF_MIGRATION_BYTES[version], "base64");
  const query = buildPropertyPdfTransaction(version, bytes);
  return { migration, projectRef, backup: status.backup, async send() {
    if (!isPropertyPdfMigrationApproved(migration, projectRef)) throw new Error("Migration authorization changed");
    const response = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
      headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, read_only: false }),
    });
    if (!response.ok) throw new Error("The provider did not confirm the migration");
  } };
}
