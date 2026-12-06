"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";

export class SessionActorChangedError extends Error {
  constructor(message = "Your session changed. Reopen this workspace before continuing.") {
    super(message);
    this.name = "SessionActorChangedError";
    this.code = "session_changed";
  }
}

export function useSessionActorKey() {
  const [actor, setActor] = useState(null);
  useEffect(() => {
    let cancelled = false;
    let eventReceived = false;
    const update = (session) => {
      if (!cancelled) setActor(session?.access_token && session?.user?.id ? session.user.id : null);
    };
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      eventReceived = true;
      update(session);
    });
    supabase.auth.getSession().then(({ data, error }) => {
      if (!eventReceived) update(error ? null : data?.session);
    }).catch(() => { if (!eventReceived) update(null); });
    return () => { cancelled = true; data?.subscription?.unsubscribe(); };
  }, []);
  return actor;
}

export async function buildActorAuthHeaders(expectedActor) {
  const { data, error } = await supabase.auth.getSession();
  const session = data?.session;
  if (error || !session?.access_token || !expectedActor || session?.user?.id !== expectedActor) {
    throw new SessionActorChangedError();
  }
  return { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` };
}
