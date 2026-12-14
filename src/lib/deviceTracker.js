"use client";

import { COOKIE_CONSENT_GRANTED, getCookieConsent } from "./cookieConsent";
import { classifyTelemetryPath } from "./telemetryPath";

const LEGACY_DEVICE_ID_KEY = "scout_did";

export function clearLegacyDeviceId() {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(LEGACY_DEVICE_ID_KEY);
  } catch {
    // Storage may be disabled in private browsing
  }
  try {
    if (typeof document !== "undefined") {
      document.cookie = `${LEGACY_DEVICE_ID_KEY}=; path=/; max-age=0; SameSite=Lax`;
    }
  } catch {
    // Cookie writes may be blocked
  }
}

export function detectDeviceType() {
  if (typeof window === "undefined") return "desktop";
  const ua = navigator.userAgent || "";
  if (/tablet|ipad|playbook|silk/i.test(ua)) return "tablet";
  if (/mobile|iphone|android|touch/i.test(ua)) return "mobile";
  return "desktop";
}

export async function pingDeviceTelemetry(extraData = {}) {
  if (typeof window === "undefined") return false;
  if (getCookieConsent() !== COOKIE_CONSENT_GRANTED) return false;

  try {
    const deviceType = detectDeviceType();
    const safePath = classifyTelemetryPath(extraData.path || window.location.pathname);

    fetch("/api/telemetry/device", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...extraData,
        eventType: extraData.eventType || "pageview",
        deviceType,
        path: safePath,
      }),
      keepalive: true,
    }).catch(() => {});
    return true;
  } catch {
    // Best-effort telemetry; never block user interaction
    return false;
  }
}

export function trackFrictionPoint(frictionType, _details = {}) {
  const allowed = new Set(["abandoned_inquiry_modal", "zero_search_results", "slow_page"]);
  if (!allowed.has(frictionType)) return;
  pingDeviceTelemetry({ eventType: "friction", frictionType });
}
