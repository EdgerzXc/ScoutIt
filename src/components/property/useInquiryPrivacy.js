"use client";

import { useEffect, useState } from "react";
import { getSession } from "../../lib/authClient";

export function useInquiryPrivacy(isOpen, target) {
  const [profileAnonymous, setProfileAnonymous] = useState(true);
  const [choice, setChoice] = useState(null);
  const [guest, setGuest] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setProfileAnonymous(true);
    setChoice(null);
    setGuest(false);
    const controller = new AbortController();
    const { signal } = controller;
    async function loadDefault() {
      try {
        const { data: { session } } = await getSession();
        if (signal.aborted) return;
        const token = session?.access_token;
        if (!token) {
          setGuest(true);
          return;
        }
        const res = await fetch("/api/user/privacy-settings", {
          headers: { Authorization: `Bearer ${token}` },
          signal,
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!signal.aborted) setProfileAnonymous(data?.settings?.isProfilePublic !== true);
      } catch {
        // Keep the anonymous default when the profile is unavailable.
      }
    }
    loadDefault();
    return () => controller.abort();
  }, [isOpen, target]);

  useEffect(() => {
    if (!isOpen || !guest) return;
    let active = true;
    async function onReturn() {
      if (document.hidden) return;
      const { data: { session } } = await getSession();
      if (active && session?.access_token) setGuest(false);
    }
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      active = false;
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [guest, isOpen, target]);

  return { sendAnonymously: choice ?? profileAnonymous, setChoice, guest, setGuest };
}
