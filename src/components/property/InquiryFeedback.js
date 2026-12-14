import Link from "next/link";

export default function InquiryFeedback({ guest, error, needsSignIn }) {
  return (
    <div role="status" className="text-sm leading-relaxed empty:-my-2">
      {error && <p className="text-error">{error}</p>}
      {needsSignIn && !guest && <p>Signed in. Review your message before sending.</p>}
      {guest && (
        <div className="text-text-secondary">
          <p>{needsSignIn && "Request not sent. "}Sign in, then return here to send your draft.</p>
          <Link className="inline-flex min-h-11 items-center text-gold-accent underline" href="/onboarding" target="_blank" rel="noopener noreferrer">
            Sign in (new tab)
          </Link>
        </div>
      )}
    </div>
  );
}
