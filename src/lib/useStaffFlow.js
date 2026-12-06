"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";

export function useStaffFlow() {
  const [state, setState] = useState({ data: null, status: "loading" });
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let controller;
    let requestVersion = 0;
    async function load(session) {
      const version = ++requestVersion;
      controller?.abort();
      controller = new AbortController();
      if (cancelled) return;
      setState({ data: null, status: "loading" });
      if (!session?.access_token) {
        setState({ data: null, status: "denied" });
        return;
      }
      try {
        const response = await fetch("/api/admin/flow", {
          headers: { Authorization: `Bearer ${session.access_token}` },
          cache: "no-store",
          signal: controller.signal,
        });
        const data = response.ok ? await response.json() : null;
        if (cancelled || version !== requestVersion) return;
        if (!response.ok) {
          setState({ data: null, status: [401, 403].includes(response.status) ? "denied" : "error" });
        } else if (!Array.isArray(data?.nodes) || data.nodes.length === 0 || !Array.isArray(data.edges) || !data.scenarios?.CMS_BRIDGE_OUTAGE) {
          setState({ data: null, status: "error" });
        } else {
          setState({ data, status: "ready" });
        }
      } catch {
        if (!cancelled && version === requestVersion) setState({ data: null, status: "error" });
      }
    }
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => { void load(session); });
    const initialVersion = requestVersion;
    supabase.auth.getSession().then(({ data, error }) => {
      if (!cancelled && requestVersion === initialVersion) void load(error ? null : data?.session);
    }).catch(() => {
      if (!cancelled && requestVersion === initialVersion) setState({ data: null, status: "error" });
    });
    return () => { cancelled = true; controller?.abort(); listener?.subscription?.unsubscribe(); };
  }, [revision]);

  return { ...state, retry: () => setRevision((value) => value + 1) };
}
