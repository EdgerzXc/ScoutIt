const PRIVATE_WORKSPACE = /^\/(?:dashboard|inbox|admin|settings|onboarding|login|reset-password|auth)(?:\/|$)/i;

export function analyticsPagePath(pathname) {
  if (typeof pathname !== "string" || !pathname.startsWith("/") || pathname.startsWith("//")) return null;
  const path = pathname.split(/[?#]/, 1)[0];
  if (PRIVATE_WORKSPACE.test(path)) return null;
  if (/^\/claim(?:\/|$)/i.test(path)) return "/claim";
  if (/^\/wishlist\/shared(?:\/|$)/i.test(path)) return "/wishlist/shared";
  if (/^\/property\/[^/]+\/via(?:\/|$)/i.test(path)) return "/property/via";
  return path;
}
