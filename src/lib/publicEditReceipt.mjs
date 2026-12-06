const normalize = value => Array.isArray(value) ? value.map(normalize)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, normalize(value[key])])) : value;

export function matchesPublicEditReceipt(binding, record, expected) {
  if (record?.id !== binding.recordId || record.fields?.Slug !== binding.slug || record.fields.Approved_For_ScoutIt !== true) return false;
  return Object.entries(expected).every(([key, value]) => {
    if (value === undefined) return true;
    const actual = record.fields[key];
    if (actual === undefined && (value === null || value === "" || value === false || (Array.isArray(value) && !value.length))) return true;
    return JSON.stringify(normalize(actual)) === JSON.stringify(normalize(value));
  });
}
