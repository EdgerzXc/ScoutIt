"use client";

import { useActionState, useEffect } from "react";

export default function PropertyQueueAction({ action, children, successMessage, className, fieldsClassName }) {
  const [result, submit, pending] = useActionState(async (_state, formData) => {
    try {
      return await action(formData);
    } catch {
      return { error: "The listing update could not be confirmed. Refresh the queue and check its status." };
    }
  }, null);
  useEffect(() => {
    if (result?.success && !result.warning) window.location.reload();
  }, [result]);

  return (
    <form action={submit} className={className}>
      <fieldset disabled={pending || result?.success === true} className={fieldsClassName}>
        {children}
      </fieldset>
      {pending && <p role="status" className="mt-2 text-xs text-white/70">Saving listing status…</p>}
      {result?.error && (
        <p role="alert" className="mt-2 text-xs text-red-300">
          {result.error} {result.publicCachePending && "Public catalogue refresh is unconfirmed."}
        </p>
      )}
      {result?.success && (
        <p role="status" className="mt-2 text-xs text-white/80">{successMessage} {result.warning}</p>
      )}
      {result?.warning && (
        <button type="button" className="mt-2 min-h-10 text-xs underline" onClick={() => window.location.reload()}>
          Refresh queue
        </button>
      )}
    </form>
  );
}
