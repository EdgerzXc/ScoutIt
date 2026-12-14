export const PROPERTY_REACTIONS_EVENT = "scoutit:property-reactions-changed";
export const PROPERTY_REACTIONS_KEY = "scoutit_reactions";

export function readLocalPropertyReactions() {
  const items = JSON.parse(localStorage.getItem(PROPERTY_REACTIONS_KEY) || "[]");
  return Array.isArray(items) ? items : [];
}

export function writeLocalPropertyReactions(items) {
  localStorage.setItem(PROPERTY_REACTIONS_KEY, JSON.stringify(items));
  window.dispatchEvent(new Event(PROPERTY_REACTIONS_EVENT));
}

export function reconcilePropertyReaction(items, recordId, slug) {
  if (!recordId || !slug || recordId === slug) return items;
  const matches = items.filter((item) => !item?.is_broker && [recordId, slug].includes(item?.property_id));
  if (!matches.some((item) => item.property_id === recordId)) return items;
  const latest = matches.reduce((a, b) => Number(b.timestamp || 0) > Number(a.timestamp || 0) ? b : a);
  return [
    ...items.filter((item) => !matches.includes(item)),
    { ...latest, property_id: slug },
  ];
}

export function migrateLocalPropertyReaction(recordId, slug) {
  const items = readLocalPropertyReactions();
  const reconciled = reconcilePropertyReaction(items, recordId, slug);
  if (items !== reconciled) writeLocalPropertyReactions(reconciled);
}
