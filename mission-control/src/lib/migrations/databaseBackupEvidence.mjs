const MAX_AGE_HOURS = 36;

export function databaseBackupEvidence(raw, now = Date.now()) {
  const backups = Array.isArray(raw?.backups) ? raw.backups : [];
  const latestBackup = backups.filter((item) => item?.status === "COMPLETED" && Number.isFinite(Date.parse(item.inserted_at)))
    .sort((a, b) => Date.parse(b.inserted_at) - Date.parse(a.inserted_at))[0] ?? null;
  const pitrEnabled = raw?.pitr_enabled === true;
  const physicalMs = Number(raw?.physical_backup_data?.latest_physical_backup_date_unix) * 1000;
  const physicalDate = new Date(physicalMs);
  const pitrAt = pitrEnabled && physicalMs > 0 && Number.isFinite(physicalDate.getTime()) ? physicalDate.toISOString() : null;
  const recoveryPoints = [latestBackup?.inserted_at, pitrAt].map(Date.parse).filter(Number.isFinite);
  const newest = Math.max(...recoveryPoints);
  const ageHours = Number.isFinite(newest) ? (now - newest) / 3_600_000 : null;
  return { ready: ageHours !== null && ageHours >= 0 && ageHours <= MAX_AGE_HOURS, latestBackup, pitrEnabled, pitrAt, ageHours };
}
