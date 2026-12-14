const PUBLIC_ROOTS = new Set([
  "about", "about-you", "badges", "brokers", "descent", "discover",
  "enterprise", "event-planners", "hubs", "intel", "layer", "login",
  "off-market", "onboarding", "photographers", "pricing", "privacy",
  "profile", "property", "researchers", "settings", "showcase", "terms",
  "transit", "wishlist",
]);
const DASHBOARD_SECTIONS = new Set(["calendar", "crm", "inbox", "inventory"]);
const LAYER_SECTIONS = new Set(["core", "crust", "mantle", "metropolis", "orbit", "stratosphere"]);
const PRICING_SECTIONS = new Set(["broker", "bundles", "creator", "owner", "seeker"]);
const DYNAMIC_ROOTS = new Set(["brokers", "event-planners", "hubs", "intel", "photographers", "profile", "property", "researchers"]);

export function classifyTelemetryPath(path) {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) return "/other";
  const cleanPath = path.split(/[?#]/, 1)[0];
  if (cleanPath === "/") return "/";
  const parts = cleanPath.split("/").filter(Boolean);
  const root = parts[0];
  if (root === "dashboard") {
    const section = DASHBOARD_SECTIONS.has(parts[1]) ? parts[1] : null;
    return section ? `/dashboard/${section}` : "/dashboard";
  }
  if (!PUBLIC_ROOTS.has(root)) return "/other";
  if (root === "layer") return LAYER_SECTIONS.has(parts[1]) ? `/layer/${parts[1]}` : "/layer/other";
  if (root === "pricing") return PRICING_SECTIONS.has(parts[1]) ? `/pricing/${parts[1]}` : "/pricing/other";
  if (DYNAMIC_ROOTS.has(root) && parts.length > 1) return `/${root}/:item`;
  if (root === "wishlist" && parts.length > 1) return "/wishlist/:state";
  return `/${root}`;
}
