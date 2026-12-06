"use client";

import { useState } from "react";
import { Eye, Loader2, ShieldAlert } from "lucide-react";
import { getClaimDocumentUrlAction } from "@/app/dashboard/claims/actions";

export default function ClaimDocInspectButton({ docId, scanStatus }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const isClean = scanStatus === "clean";

  if (!isClean) {
    return (
      <span
        className="inline-flex items-center gap-1 text-[12px] text-amber-300/90 italic"
        title="Documents remain locked until malware scanning reports clean"
      >
        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
        Blocked until clean scan
      </span>
    );
  }

  const handleInspect = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getClaimDocumentUrlAction(docId);
      if (!res?.ok || !res.url) {
        setError(res?.error || "Could not open document.");
        return;
      }
      const response = await fetch(res.url, {cache: "no-store", credentials: "same-origin"});
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        setError(failure?.error || "Could not download verified evidence. Try again.");
        return;
      }
      const href = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = href;
      link.download = /filename="([a-z0-9._-]{1,180})"/i.exec(response.headers.get("Content-Disposition") || "")?.[1] || "claim-evidence";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (err) {
      setError(err?.message || "Failed to generate document link.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="inline-flex min-w-0 max-w-full flex-col items-end gap-1">
      <button
        type="button"
        onClick={handleInspect}
        disabled={loading}
        className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1 px-2.5 py-1 rounded bg-gold-bright hover:bg-gold text-black font-mono font-semibold text-[12px] tracking-wider uppercase transition-colors disabled:opacity-60 cursor-pointer"
      >
        {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Eye className="w-3 h-3" />}
        {loading ? "Checking..." : "Download evidence"}
      </button>
      {error && <span role="alert" className="max-w-full whitespace-normal break-words text-left text-xs text-red-400">{error}</span>}
    </div>
  );
}
