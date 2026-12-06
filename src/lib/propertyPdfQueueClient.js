import { supabase } from "@/lib/supabaseClient";
import { PRIVATE_QUEUE_BUCKET, PROPERTY_PDF_MAX_BYTES } from "@/lib/propertyQueueStorage";
import { buildActorAuthHeaders, SessionActorChangedError } from "@/lib/useSessionActorKey";

const MAX_RELAY_BYTES = 4 * 1024 * 1024;
const UPLOAD_ROUTE = "/api/properties/queue/upload";
const activeUploads = new WeakMap();
const queuedDrafts = new WeakMap();
const pendingDrafts = new WeakMap();

function ownerState(cache, file) {
  let owners = cache.get(file);
  if (!owners) { owners = new Map(); cache.set(file, owners); }
  return owners;
}

async function actorFetch(ownerId, url, options = {}) {
  const { Authorization } = await buildActorAuthHeaders(ownerId);
  const headers = new Headers(options.headers);
  headers.set("Authorization", Authorization);
  const response = await fetch(url, { ...options, headers });
  await buildActorAuthHeaders(ownerId);
  if (response.status === 401) throw new SessionActorChangedError("Please sign in again before continuing.");
  if (response.status === 403) throw new Error("You do not have access to this PDF draft.");
  return response;
}

function uploadRequest(ownerId, method, body) {
  return actorFetch(ownerId, UPLOAD_ROUTE, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(60_000) : undefined,
  });
}

async function uploadDirectly(file, ownerId) {
  const intents = ownerState(activeUploads, file);
  let intent = intents.get(ownerId);
  if (!intent) {
    const response = await uploadRequest(ownerId, "POST", { filename: file.name, size: file.size });
    const reservation = await response.json().catch(() => null);
    if (!response.ok || !reservation?.uploadId || !reservation.path || !reservation.token) {
      throw new Error(reservation?.error || "Could not start the PDF upload.");
    }
    intent = { ...reservation, stored: false };
    intents.set(ownerId, intent);
  }

  if (!intent.stored) {
    await buildActorAuthHeaders(ownerId);
    const pdf = file.slice(0, file.size, "application/pdf");
    const { error } = await supabase.storage.from(PRIVATE_QUEUE_BUCKET)
      .uploadToSignedUrl(intent.path, intent.token, pdf, { upsert: false });
    intent.stored = !error;
  }

  // A dropped storage response can leave a complete object, so ask the server before retrying the transfer.
  const response = await uploadRequest(ownerId, "PATCH", { uploadId: intent.uploadId });
  const queued = await response.json().catch(() => null);
  if (!response.ok || !queued?.propertyId) {
    if ([404, 415, 422].includes(response.status)) intents.delete(ownerId);
    throw new Error(queued?.error || "Could not queue the PDF. Try again.");
  }
  intents.delete(ownerId);
  return queued.propertyId;
}

async function relayPdf(file, ownerId) {
  const form = new FormData();
  form.append("file", file);
  const response = await actorFetch(ownerId, "/api/properties/queue/intake", {
    method: "POST",
    body: form,
  });
  const queued = await response.json().catch(() => ({}));
  if (response.status === 413) {
    throw new Error(queued.error || "The PDF exceeds the upload limit. Choose a smaller file.");
  }
  if (!response.ok) throw new Error(queued.error || "Could not queue the PDF.");
  if (!queued.propertyId) throw new Error("The queue did not return a property ID. Try again.");
  return queued.propertyId;
}

export async function submitPropertyPdfDraft(file, ownerId) {
  await buildActorAuthHeaders(ownerId);
  const drafts = ownerState(queuedDrafts, file);
  const existing = drafts.get(ownerId);
  if (existing) return existing;
  if (file.size > PROPERTY_PDF_MAX_BYTES) throw new Error("Choose a PDF up to 25 MB.");

  const pending = ownerState(pendingDrafts, file);
  let submission = pending.get(ownerId);
  if (!submission) {
    submission = (async () => {
      const propertyId = file.size > MAX_RELAY_BYTES
        ? await uploadDirectly(file, ownerId)
        : await relayPdf(file, ownerId);
      await buildActorAuthHeaders(ownerId);
      drafts.set(ownerId, propertyId);
      return propertyId;
    })();
    pending.set(ownerId, submission);
  }
  try {
    const propertyId = await submission;
    await buildActorAuthHeaders(ownerId);
    return propertyId;
  } finally {
    if (pending.get(ownerId) === submission) pending.delete(ownerId);
  }
}

export async function requestPropertyPdfProcessing(propertyId, ownerId) {
  const response = await actorFetch(ownerId, "/api/properties/queue/process", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ propertyId }),
  });
  const processed = await response.json().catch(() => null);
  await buildActorAuthHeaders(ownerId);
  if (response.ok && processed?.done) return "pending";
  if (response.status === 422 && processed?.quarantined) return "quarantined";

  const status = await actorFetch(ownerId, `/api/properties/queue/status?propertyId=${encodeURIComponent(propertyId)}`);
  const current = status.ok ? await status.json() : null;
  await buildActorAuthHeaders(ownerId);
  return current?.isDone ? current.pipelineStatus : "queued";
}

export async function readProcessedPropertyPdfDraft(propertyId, ownerId) {
  const response = await actorFetch(ownerId, `/api/properties/queue/status?propertyId=${encodeURIComponent(propertyId)}`);
  if (!response.ok) throw new Error("Could not load the PDF draft. Try again.");
  const receipt = await response.json();
  await buildActorAuthHeaders(ownerId);
  if (receipt?.isDone !== true || receipt.pipelineStatus !== "pending" || receipt.property?.id !== propertyId || receipt.property.owner_id !== ownerId) {
    throw new Error("The PDF draft is not ready to edit.");
  }
  return receipt.property;
}
