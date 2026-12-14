import { COOKIE_CONSENT_GRANTED, getCookieConsent } from "@/lib/cookieConsent";
import { analyticsPagePath } from "@/lib/analyticsPagePath";

export function filterSpeedInsightsEvent(event, consent = getCookieConsent()) {
  if (!event || consent !== COOKIE_CONSENT_GRANTED) return null;
  if (typeof event.url === "string") {
    try {
      const isRelative = event.url.startsWith("/") && !event.url.startsWith("//");
      const parsed = new URL(event.url, "https://scoutit.invalid");
      const safePath = analyticsPagePath(parsed.pathname);
      if (!safePath) return null;
      return { ...event, url: isRelative ? safePath : parsed.origin + safePath };
    } catch {
      return null;
    }
  }
  return event;
}
