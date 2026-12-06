"use client";

import {useEffect, useRef, useState} from "react";
import {runClaimDocumentChecks} from "@/app/dashboard/claims/actions";

export default function ClaimScanControl() {
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState(null);
  const feedback=useRef(null);
  useEffect(()=>{if(result&&!busy)feedback.current?.focus();},[result,busy]);
  async function check() {
    if(busy)return;
    setBusy(true);setResult(null);
    try {
      const response=await runClaimDocumentChecks();
      setResult(response);
    } catch {setResult({ok:false,message:"Document checks could not be confirmed. Refresh and try again."});}
    finally {setBusy(false);}
  }
  return <div className="min-w-0 space-y-2">
    <button type="button" onClick={check} disabled={busy}
      className="min-h-[44px] rounded border border-gold-muted px-3 py-2 font-mono text-xs uppercase tracking-wider text-gold-bright hover:bg-gold/10 disabled:opacity-60">
      {busy?"Checking documents…":"Check pending documents"}
    </button>
    {result&&<p ref={feedback} tabIndex={-1} role={result.ok?"status":"alert"}
      className="max-w-prose break-words text-sm text-foreground">{result.message}</p>}
    {result?.counts&&<a href="/dashboard/claims"
      className="inline-flex min-h-[44px] items-center rounded border border-gold-muted px-3 py-2 font-mono text-xs uppercase tracking-wider text-gold-bright hover:bg-gold/10">
      Reload claims queue
    </a>}
  </div>;
}
