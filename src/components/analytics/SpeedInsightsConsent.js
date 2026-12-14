"use client";

import { useEffect, useState } from "react";
import { SpeedInsights } from "@vercel/speed-insights/next";
import {
  COOKIE_CONSENT_GRANTED,
  COOKIE_CONSENT_KEY,
  getCookieConsent,
} from "@/lib/cookieConsent";
import { filterSpeedInsightsEvent } from "@/lib/speedInsightsConsent";

export { filterSpeedInsightsEvent };

export default function SpeedInsightsConsent() {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    function syncConsent() {
      const granted = getCookieConsent() === COOKIE_CONSENT_GRANTED;
      if (!granted && typeof window !== "undefined" && typeof window.si === "function") {
        window.si("beforeSend", () => null);
      }
      setEnabled(granted);
    }

    const handleStorage = (event) => {
      if (event.key === COOKIE_CONSENT_KEY || event.key === null) syncConsent();
    };

    window.addEventListener("scoutit:cookie-consent-chosen", syncConsent);
    window.addEventListener("storage", handleStorage);
    syncConsent();

    return () => {
      window.removeEventListener("scoutit:cookie-consent-chosen", syncConsent);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  if (!enabled) return null;
  return <SpeedInsights beforeSend={filterSpeedInsightsEvent} />;
}
