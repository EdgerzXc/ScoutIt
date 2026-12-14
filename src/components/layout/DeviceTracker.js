"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { COOKIE_CONSENT_GRANTED, COOKIE_CONSENT_KEY, getCookieConsent } from "@/lib/cookieConsent";
import { clearLegacyDeviceId, pingDeviceTelemetry } from "@/lib/deviceTracker";

export default function DeviceTracker() {
  const pathname = usePathname();
  const wasGrantedRef = useRef(false);

  useEffect(() => {
    clearLegacyDeviceId();
  }, []);

  useEffect(() => {
    const granted = getCookieConsent() === COOKIE_CONSENT_GRANTED;
    wasGrantedRef.current = granted;
    if (granted) {
      pingDeviceTelemetry({ path: pathname });
    }
  }, [pathname]);

  useEffect(() => {
    function syncConsent() {
      const granted = getCookieConsent() === COOKIE_CONSENT_GRANTED;
      if (granted && !wasGrantedRef.current) {
        wasGrantedRef.current = true;
        pingDeviceTelemetry({ path: pathname });
      } else if (!granted) {
        wasGrantedRef.current = false;
      }
    }

    const handleStorage = (event) => {
      if (event.key === COOKIE_CONSENT_KEY || event.key === null) syncConsent();
    };

    window.addEventListener("scoutit:cookie-consent-chosen", syncConsent);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("scoutit:cookie-consent-chosen", syncConsent);
      window.removeEventListener("storage", handleStorage);
    };
  }, [pathname]);

  return null;
}
