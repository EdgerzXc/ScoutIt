const normalize = value => Array.isArray(value) ? value.map(normalize)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, normalize(value[key])])) : value;
export const unitEditDigestInput = value => JSON.stringify(normalize(value));
export const equalUnitValue = (a, b) => unitEditDigestInput(a) === unitEditDigestInput(b);
export const sameUnitInventory = (a, b) => Array.isArray(a) && Array.isArray(b) && equalUnitValue(
  [...a].sort((x, y) => x.id.localeCompare(y.id)), [...b].sort((x, y) => x.id.localeCompare(y.id)));
