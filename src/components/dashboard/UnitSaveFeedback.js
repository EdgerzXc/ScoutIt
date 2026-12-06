"use client";

import {useEffect, useRef} from "react";
import {motionSafeScrollBehavior} from "@/lib/scrollBehavior";

export default function UnitSaveFeedback({message, held, onReload, busy}) {
  const ref = useRef(null);
  useEffect(() => {
    if (!message) return;
    ref.current?.focus({preventScroll: true});
    ref.current?.scrollIntoView({behavior: motionSafeScrollBehavior(), block: "center"});
  }, [message]);
  if (!message) return null;
  return <div ref={ref} role="alert" tabIndex={-1} className="min-w-0 rounded-lg border border-surface-variant bg-surface p-4 mb-4 focus-visible:outline-2 focus-visible:outline-gold-accent">
    <p className="text-sm text-gold-accent break-words [overflow-wrap:anywhere]">{message}</p>
    {held && <p className="text-sm text-text-secondary mt-2">Your edits stay here. Reloading replaces them with the saved inventory.</p>}
    <button type="button" disabled={busy} onClick={onReload} className="min-h-11 mt-3 px-4 py-2 border border-gold-accent rounded-md text-gold-accent font-mono text-xs uppercase tracking-wider disabled:opacity-50">Reload saved inventory</button>
  </div>;
}
