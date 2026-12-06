"use client";

import { useId, useState } from "react";
import { releaseHeldCatalogue, verifyHeldCatalogue } from "./actions";

const INPUT = "mt-1 min-h-11 w-full rounded-lg border border-line bg-black/40 px-3 py-2 text-white";
const BUTTON = "min-h-11 rounded-lg border border-line px-4 py-2 text-sm text-white disabled:opacity-50";

function HoldCard({ listing, confirmation }) {
  const titleId = useId();
  const [review, setReview] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  async function verify() {
    setBusy(true);
    setReview(null);
    setResult(null);
    try {
      const outcome = await verifyHeldCatalogue(listing.id);
      if (outcome.review) setReview(outcome.review);
      else setResult({ error: outcome.error });
    } catch {
      setResult({ error: "Could not verify this hold." });
    } finally {
      setBusy(false);
    }
  }

  async function release(event) {
    event.preventDefault();
    setBusy(true);
    setResult(null);
    const data = new FormData(event.currentTarget);
    try {
      setResult(await releaseHeldCatalogue(data));
    } catch {
      setResult({ error: "Release could not be confirmed. Verify provider evidence before retrying." });
    } finally {
      setBusy(false);
      setReview(null);
    }
  }

  return (
    <article className="min-w-0 space-y-3 rounded-lg border border-line bg-black/25 p-4" aria-labelledby={titleId}>
      <h3 id={titleId} className="break-words font-medium text-white">{listing.title || "Untitled listing"}</h3>
      {listing.address && <p className="break-all font-mono text-xs text-white/70">{listing.address}</p>}
      {listing.status && !result?.ok && <p className="text-sm text-white/80">{listing.status}</p>}
      {listing.startedAt && <p className="font-mono text-xs text-white/65"><time dateTime={listing.startedAt}>{listing.startedAt.replace("T", " ").slice(0, 16)} UTC</time></p>}
      {listing.block && <p className="text-sm text-white/70">{listing.block}</p>}
      {listing.needsEvidence && !review && !result?.ok && (
        <button type="button" className={BUTTON} disabled={busy} onClick={verify}>{busy ? "Verifying…" : "Verify provider evidence"}</button>
      )}
      {review && (
        <form onSubmit={release} className="space-y-3">
          <p className="break-all font-mono text-xs text-white/70">Airtable record {review.recordId}</p>
          <p className="text-sm text-white/85">{review.summary}</p>
          <input type="hidden" name="propertyId" value={listing.id} />
          <input type="hidden" name="fingerprint" value={review.fingerprint} />
          <label className="block text-sm text-white/80">Review reason
            <textarea name="reason" required minLength={12} maxLength={500} rows={2} className={INPUT} disabled={busy} />
          </label>
          <label className="block text-sm text-white/80">Confirmation phrase
            <span className="mt-1 block break-words font-mono text-gold">{confirmation}</span>
            <input name="confirmation" required autoComplete="off" spellCheck={false} className={INPUT} disabled={busy} />
          </label>
          <button type="submit" disabled={busy} className={BUTTON}>
            {busy ? "Checking…" : review.discardStage ? "Remove private stage and release hold" : "Release publication hold"}
          </button>
        </form>
      )}
      {result?.error && <p role="alert" className="text-sm text-danger">{result.error}</p>}
      {result?.ok && (
        <>
          <p role="status" className="text-sm text-ok">{result.message}</p>
          <button type="button" className={BUTTON} onClick={() => window.location.reload()}>Refresh review</button>
        </>
      )}
    </article>
  );
}

export default function HeldCatalogueForms({ result, confirmation }) {
  if (result.error) return <p role="alert" className="text-sm text-warn">{result.error}</p>;
  if (!result.listings?.length) return <p className="text-sm text-white/70">No listing-level publication holds.</p>;
  return (
    <div className="space-y-3">
      {result.truncated && <p className="text-sm text-warn">Showing the 50 oldest holds.</p>}
      {result.listings.map((listing) => <HoldCard key={listing.id} listing={listing} confirmation={confirmation} />)}
    </div>
  );
}
