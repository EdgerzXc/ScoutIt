import {
  getPublicationBinding, isMarketVisible, isPermanentlyRemoved,
  isStaffSuspended, matchPublicationSnapshot,
} from "@/lib/propertyLifecycle";

export function canConfirmPropertyFreshness(property) {
  return !isPermanentlyRemoved(property) && !isStaffSuspended(property);
}

export function expectsPublicFreshness(property) {
  return canConfirmPropertyFreshness(property) && !property.archived_at &&
    !property.withdrawn_at && (isMarketVisible(property) || property.pipeline_status === "published");
}

export function getFreshnessBinding(property) {
  if (!expectsPublicFreshness(property) || property.publication_sync_state || property.publication_sync_attempt_id) return null;
  return getPublicationBinding(property);
}

export function writeFreshnessTimestamp(db, property, previous, next) {
  let query = db.from("properties").update({ last_verified_date: next }).eq("id", property.id);
  query = property.owner_id == null ? query.is("owner_id", null) : query.eq("owner_id", property.owner_id);
  query = matchPublicationSnapshot(query, property);
  if (Object.hasOwn(property, "archived_at")) {
    query = property.archived_at == null
      ? query.is("archived_at", null)
      : query.eq("archived_at", property.archived_at);
  }
  query = previous == null
    ? query.is("last_verified_date", null)
    : query.eq("last_verified_date", previous);
  return query.select("id").maybeSingle();
}
