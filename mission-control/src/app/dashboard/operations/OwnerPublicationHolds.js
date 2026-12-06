"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { inspectOwnerPublication, releaseOwnerPublication } from "./actions";

const BUTTON = "min-h-11 rounded-lg border border-gold/40 px-3 py-2 font-mono text-xs uppercase tracking-wide text-gold hover:bg-gold/10 disabled:opacity-50";
const visibility = (value) => value === true ? "Public" : value === false ? "Hidden" : "Unverified";

function ReviewRecord({ label, record }) {
  return (
    <div className="min-w-0 space-y-1">
      <h4 className="text-sm font-semibold text-white">{label}</h4>
      <p className="break-words text-sm text-white/80">{record.title || "Listing title unavailable"}</p>
      {record.slug && <p className="break-all font-mono text-xs text-white/70">{record.slug}</p>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-sm text-white/80">
        <dt>ScoutIt</dt><dd>{visibility(record.private)}</dd>
        <dt>Airtable</dt><dd>{visibility(record.airtable)}</dd>
      </dl>
    </div>
  );
}

function HeldPublication({ attempt, onReleased }) {
  const id = useId();
  const [review, setReview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const feedback = useRef(null);
  useEffect(() => { if (result?.error) feedback.current?.focus(); }, [result]);

  async function inspect() {
    setBusy(true);
    setReview(null);
    setResult(null);
    try {
      const answer = await inspectOwnerPublication(attempt.attempt_id);
      setReview(answer.review ?? null);
      if (answer.error) setResult(answer);
    } catch {
      setResult({ error: "Could not verify the records. Try again." });
    } finally {
      setBusy(false);
    }
  }

  async function release(event) {
    event.preventDefault();
    if (!review?.hash || busy) return;
    const form = new FormData(event.currentTarget);
    form.set("attemptId", attempt.attempt_id);
    form.set("reviewHash", review.hash);
    setBusy(true);
    setResult(null);
    try {
      const answer = await releaseOwnerPublication(form);
      if (answer.message) onReleased(attempt.attempt_id, answer.message);
      else setResult(answer);
    } catch {
      setResult({ error: "Could not confirm the release. Refresh before retrying." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="min-w-0 space-y-3 rounded-lg border border-line bg-black/25 p-4">
      <p className="break-all text-xs text-white/70">Listing {attempt.property_id}</p>
      <button type="button" onClick={inspect} disabled={busy} className={BUTTON}>
        {busy && !review ? "Checking…" : review ? "Refresh comparison" : "Compare listing records"}
      </button>
      {review && (
        <div className="grid gap-4 sm:grid-cols-2">
          <ReviewRecord label="Publication" record={review.listing} />
          {review.former && <ReviewRecord label="Former listing" record={review.former} />}
        </div>
      )}
      {review?.reason && <p className="text-sm text-warn">{review.reason}</p>}
      {review?.hash && (
        <form onSubmit={release} className="max-w-lg space-y-2">
          <label className="block text-sm text-white/80" htmlFor={id}>Reason for release</label>
          <textarea id={id} name="reason" required minLength={12} maxLength={500} rows={2} disabled={busy}
            className="min-h-11 w-full rounded-lg border border-line bg-black/40 px-3 py-2 text-white" />
          <button type="submit" disabled={busy} className={BUTTON}>{busy ? "Confirming…" : "Release publication hold"}</button>
        </form>
      )}
      {result?.error && <p ref={feedback} tabIndex={-1} role="alert" className="text-sm text-danger">{result.error}</p>}
    </article>
  );
}

export default function OwnerPublicationHolds({ holds }) {
  const [receipts, setReceipts] = useState([]);
  const feedback = useRef(null);
  useEffect(() => { if (receipts.length) feedback.current?.focus(); }, [receipts]);
  const rows = holds.rows.filter((attempt) => !receipts.some(({ id }) => id === attempt.attempt_id));

  function addReceipt(id, message) {
    setReceipts((current) => [...current, { id, message }]);
  }

  return (
    <section aria-labelledby="owner-publication-holds" className="space-y-4 rounded-xl border border-line bg-surface p-6">
      <h2 id="owner-publication-holds" className="text-lg font-semibold">Account publication holds</h2>
      <p className="text-sm text-white/70">Compare the exact records before releasing an account reservation. Resolve listing-level holds above first. Claim reservations stay in the <Link href="/dashboard/claims" className="inline-flex min-h-11 items-center text-gold underline">Claims queue</Link>.</p>
      {holds.unavailable && <p className="text-sm text-warn">Publication holds could not be loaded.</p>}
      {!holds.unavailable && rows.length === 0 && <p className="text-sm text-white/70">No publication holds need review.</p>}
      {holds.limited && <p className="text-sm text-white/70">Showing the 20 oldest holds.</p>}
      {receipts.length > 0 && <p ref={feedback} tabIndex={-1} role="status" className="text-sm text-ok">{receipts.at(-1)?.message}</p>}
      <div className="grid gap-3">
        {rows.map((attempt) => <HeldPublication key={attempt.attempt_id} attempt={attempt} onReleased={addReceipt} />)}
      </div>
    </section>
  );
}
