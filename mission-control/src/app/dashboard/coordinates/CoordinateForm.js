"use client";

import { useEffect, useRef, useState } from "react";
import { setVerifiedCoordinates } from "./actions";

export default function CoordinateForm({ listing }) {
  const [result, setResult] = useState(null);
  const [saving, setSaving] = useState(false);
  const [latitude, setLatitude] = useState(() => String(listing.point?.lat ?? ""));
  const [longitude, setLongitude] = useState(() => String(listing.point?.lng ?? ""));
  const feedback = useRef(null);
  const title = listing.title || listing.slug || "listing";
  const address = listing.pipeline_status === "approved" ? listing.canonical_slug : null;

  useEffect(() => {
    const node = feedback.current;
    if (!result || !node) return;
    node.focus({preventScroll: true});
    const bounds = node.getBoundingClientRect();
    if (bounds.top < 0 || bounds.bottom > window.innerHeight - 48) node.scrollIntoView({block: "center"});
  }, [result]);

  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSaving(true);
    setResult(null);
    try {
      setResult(await setVerifiedCoordinates(data));
    } catch {
      setResult({ ok: false, message: "Could not confirm the position update. Reload the listing before retrying." });
    } finally {
      setSaving(false);
    }
  }

  const input = "min-h-11 w-32 max-w-full rounded border border-line bg-black/40 px-2 py-1.5 font-mono text-sm text-white";
  const reviewRequired = Boolean(listing.publication_sync_state || listing.publication_sync_attempt_id ||
    (address && ["pending", "cache_pending"].includes(listing.geo?.publicSync?.state)));
  return (
    <form onSubmit={submit} className="min-w-0 max-w-full space-y-2">
      <fieldset disabled={saving || result?.ok || result?.retryable === false || reviewRequired} className="flex min-w-0 flex-wrap items-center gap-2">
        <input type="hidden" name="id" value={listing.id} />
        <input name="lat" aria-label={`Latitude for ${title}`} inputMode="decimal" placeholder="Latitude"
          value={latitude} onChange={event => setLatitude(event.target.value)} required className={input} />
        <input name="lng" aria-label={`Longitude for ${title}`} inputMode="decimal" placeholder="Longitude"
          value={longitude} onChange={event => setLongitude(event.target.value)} required className={input} />
        <button type="submit" className="min-h-11 rounded bg-gold px-3 font-mono text-xs uppercase text-black disabled:opacity-50">
          {saving ? "Checking…" : reviewRequired ? "Review required" : "Verify position"}
        </button>
      </fieldset>
      {address && <a href={`https://www.scoutit.space/property/${encodeURIComponent(address)}`}
        target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center px-2 text-xs underline">View public listing</a>}
      {reviewRequired && !result && <p className="text-sm text-warn">This listing has an unresolved update. Staff review is required before moving its pin.</p>}
      {result && <p ref={feedback} tabIndex={-1} role={result.ok ? "status" : "alert"} className={`text-sm ${result.ok && !result.warning ? "text-ok" : "text-warn"}`}>{result.message}</p>}
      {(result?.ok || result?.reservationPending || reviewRequired) && <button type="button" onClick={() => window.location.reload()} className="block min-h-11 text-xs underline">Refresh queue</button>}
    </form>
  );
}
