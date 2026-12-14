export default function CrmReadError({ message, label, onRetry, pending = false }) {
  return (
    <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-x-3 border-l-2 border-gold-accent bg-surface-alt px-3 py-1 text-sm text-on-surface">
      <p>{message}</p>
      <button
        type="button"
        disabled={pending}
        onClick={onRetry}
        className="min-h-11 font-mono text-xs uppercase tracking-wider text-gold-accent hover:text-gold-bright disabled:opacity-60"
      >
        {pending ? "Retrying…" : label}
      </button>
    </div>
  );
}
