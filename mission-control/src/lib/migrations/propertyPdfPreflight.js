import "server-only";

import { getPilotCohortOperationConfiguration } from "../pilotCohortMigrationOperation";
import { classifyPdfPreflight, PROPERTY_PDF_PREFLIGHT_QUERY } from "./propertyPdfPlan.mjs";
import { databaseBackupEvidence } from "./databaseBackupEvidence.mjs";

export async function getPropertyPdfPreflight() {
  const { ready, projectRef } = getPilotCohortOperationConfiguration();
  if (!ready) return { state: "unconfigured", next: null, bucket: "unknown" };

  const base = `https://api.supabase.com/v1/projects/${projectRef}/database`;
  async function read(path, options = {}) {
    const response = await fetch(`${base}/${path}`, {
      ...options,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, "Content-Type": "application/json" },
    });
    if (!response.ok) throw new Error("PDF preflight request failed");
    return response.json();
  }

  const [schema, backups] = await Promise.allSettled([
    read("query", {
      method: "POST",
      body: JSON.stringify({ query: PROPERTY_PDF_PREFLIGHT_QUERY, read_only: true }),
    }),
    read("backups"),
  ]);
  const result = schema.status === "fulfilled" ? schema.value : null;
  const row = (Array.isArray(result) ? result : result?.result || result?.data)?.[0];
  const backup = backups.status === "fulfilled" ? databaseBackupEvidence(backups.value) : null;
  return { ...classifyPdfPreflight(row), projectRef, appliedVersions: row?.applied_versions,
    backup: backup ? { ready: backup.ready, ageHours: backup.ageHours } : null };
}
