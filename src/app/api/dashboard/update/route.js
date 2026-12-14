import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { updateProperty } from "@/lib/airtable";
import { z } from "zod";
import { sanitizeObject, stripAllTags } from "@/lib/sanitize";
import { notifyAttachedBrokers } from "@/lib/notifications";
import { canChangeDisplayTitle, isPermanentlyRemoved, normalizeLifecycleState, PROPERTY_LIFECYCLE_STATES } from "@/lib/propertyLifecycle";
import { invalidateCmsBundle } from "@/lib/cmsCache";
import { applyPropertyEdit } from "@/lib/propertyEdit.mjs";

const BROKER_ALERT_WATCH_KEYS = ["price", "rentPerSqm", "camc", "acCharges", "nightlyRate", "rent", "rentalRate",
  "listedPrice", "Listed_Price", "priceStatus", "Price_Status", "availability"];
const SERVER_OWNED_DETAIL_KEYS = new Set([
  "temp_storage_path", "airtable_record_id", "process_attempts", "pdf_verification_required", "pdf_deleted_at",
  "ai_confidence", "ai_gaps", "processed_at", "pdf_verified", "verified", "quarantine_reason", "quarantined_at",
  "canonical_slug", "slug", "owner_id", "units_inventory", "units_json", "__proto__", "constructor", "prototype",
]);

function stripServerOwnedDetails(details) {
  if (!details || typeof details !== "object" || Array.isArray(details)) return {};
  return Object.fromEntries(Object.entries(details).filter(([key]) => {
    const normalized = key.toLowerCase();
    return !SERVER_OWNED_DETAIL_KEYS.has(normalized) && !key.startsWith("_") && !normalized.startsWith("internal_") && !normalized.startsWith("publication_");
  }));
}

function cleanOptionalHttpUrl(raw) {
  if (raw == null) return {ok: true, value: null};
  if (!String(raw).trim()) return {ok: true, value: ""};
  try {
    const url = new URL(String(raw).trim());
    return ["https:", "http:"].includes(url.protocol) ? {ok: true, value: url.toString()} : {ok: false};
  } catch {return {ok: false};}
}

const updateSchema = z.object({
  title: z.string().max(255).optional(), type: z.string().max(100).optional(), category: z.string().max(100).optional(),
  space_category: z.string().max(100).optional(), location: z.string().max(255).optional(),
  price: z.union([z.string().max(100), z.number().finite().nonnegative()]).optional(), description: z.string().max(10000).optional(),
  mediaLink: z.string().max(2000).optional(), media_link: z.string().max(2000).optional(),
  photos: z.array(z.string().max(2000)).max(50).optional(), matterportTourUrl: z.string().max(2000).optional(),
  completenessScore: z.number().finite().min(0).max(100).optional(), details: z.record(z.string(), z.unknown()).optional(),
  quietly_open_to_offers: z.boolean().optional(), contact_preference: z.enum(["owner_only", "broker_only", "owner_and_brokers"]).optional(),
});
const respond = (body, options = {}) => NextResponse.json(body, {...options, headers: {"Cache-Control": "private, no-store"}});

export async function POST(request) {
  try {
    const body = await request.json().catch(() => null);
    const {submissionId, data, expectedUpdatedAt} = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    if (!submissionId || !data) return respond({error: "Missing submissionId or data"}, {status: 400});
    if (expectedUpdatedAt != null && (typeof expectedUpdatedAt !== "string" || expectedUpdatedAt.length > 64)) {
      return respond({error: "Invalid expectedUpdatedAt timestamp"}, {status: 400});
    }
    const token = /^Bearer\s+(.+)$/i.exec(request.headers.get("Authorization") || "")?.[1]?.trim();
    let userId = null;
    if (token) {
      const auth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
      const result = await auth.auth.getUser(token);
      if (!result.error) userId = result.data?.user?.id;
    }
    if (!userId) return respond({error: "Unauthorized: Invalid session or missing token"}, {status: 401});
    const parsed = updateSchema.safeParse(data);
    if (!parsed.success) return respond({error: "Invalid data format"}, {status: 400});
    const validatedData = parsed.data;
    if (!supabaseAdmin) return respond({error: "Server error: missing service role configuration"}, {status: 500});
    const serviceClient = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {auth: {persistSession: false}});
    const found = await serviceClient.from("properties").select("*").eq("id", submissionId).single();
    const initial = found.data;
    if (found.error || !initial) return respond({error: "Submission not found or error fetching"}, {status: 404});
    if (initial.owner_id !== userId) return respond({error: "Unauthorized: You do not own this property"}, {status: 403});
    if (isPermanentlyRemoved(initial)) return respond({error: "Permanently removed listings cannot be edited"}, {status: 410});
    const apiKey = process.env.AIRTABLE_API_KEY;
    const baseId = process.env.AIRTABLE_BASE_ID;
    let preparedPatch = {};
    let before = initial;
    let publicUpdated = false;
    const record = async (phase, {current = before, saved = current, attempt, privateSaved, providerConfirmed}) => {
      const event = await serviceClient.from("property_lifecycle_events").insert({
        property_id: submissionId, actor_id: userId,
        from_state: normalizeLifecycleState(current), to_state: normalizeLifecycleState(saved),
        reason: `owner_edit_${phase}`, operation_key: `owner_edit:${attempt}:${phase}`,
        metadata: {phase, attempt, fields: Object.keys(preparedPatch), privateSaved, providerConfirmed},
      }).select("id").single();
      if (event.error || !event.data?.id) throw new Error("Could not confirm the edit audit");
    };
    const result = await applyPropertyEdit({
      admin: serviceClient, initial, expectedUpdatedAt, operation: "owner", reasonPrefix: "owner_edit",
      async plan(current, binding) {
        before = current;
        publicUpdated = Boolean(binding);
        const lifecycleState = normalizeLifecycleState(current);
        if (lifecycleState === PROPERTY_LIFECYCLE_STATES.STAFF_SUSPENDED) return {error: "Contact ScoutIt support to review the listing suspension.", status: 409};
        if (validatedData.title !== undefined && stripAllTags(validatedData.title) !== current.title && !canChangeDisplayTitle(current)) {
          return {error: "Live listing titles are locked to protect the canonical public URL", status: 409};
        }
        if (binding && (!apiKey || !baseId)) return {error: "Live property updates are unavailable while the Airtable CMS is unavailable", status: 503, extra: {retryable: true}};
        const category = validatedData.space_category || validatedData.category;
        const patch = {
          title: validatedData.title ? stripAllTags(validatedData.title) : current.title,
          type: validatedData.type ? stripAllTags(validatedData.type) : current.type,
          location: validatedData.location ? stripAllTags(validatedData.location) : current.location,
          space_category: category ? stripAllTags(category) : current.space_category,
        };
        if (validatedData.price !== undefined) patch.price = typeof validatedData.price === "string" ? stripAllTags(validatedData.price) : validatedData.price;
        if (validatedData.description !== undefined) patch.description = stripAllTags(validatedData.description);
        const media = validatedData.media_link !== undefined ? validatedData.media_link : validatedData.mediaLink;
        if (media !== undefined) {
          const checked = cleanOptionalHttpUrl(media);
          if (!checked.ok) return {error: "Invalid media URL protocol", status: 400};
          patch.media_link = checked.value;
        }
        if (typeof validatedData.quietly_open_to_offers === "boolean") {
          if (lifecycleState !== PROPERTY_LIFECYCLE_STATES.OFF_MARKET) return {error: "Quietly open to offers is only available for off-market listings", status: 409};
          patch.quietly_open_to_offers = validatedData.quietly_open_to_offers;
        }
        const details = {...(current.details || {}), ...sanitizeObject(stripServerOwnedDetails(validatedData.details))};
        if (validatedData.photos !== undefined) details.photos = validatedData.photos.map(cleanOptionalHttpUrl).filter(url => url.ok && url.value).map(url => url.value);
        if (validatedData.matterportTourUrl !== undefined) {
          const checked = cleanOptionalHttpUrl(validatedData.matterportTourUrl);
          if (!checked.ok) return {error: "Invalid 3D tour URL protocol", status: 400};
          details.matterportTourUrl = checked.value;
        }
        if (validatedData.completenessScore !== undefined) details.completenessScore = validatedData.completenessScore;
        if (validatedData.contact_preference) details.contact_preference = validatedData.contact_preference;
        if (validatedData.details || validatedData.photos !== undefined || validatedData.matterportTourUrl !== undefined ||
            validatedData.completenessScore !== undefined || validatedData.contact_preference) patch.details = details;
        preparedPatch = patch;
        return {patch};
      },
      async writePublic(binding, saved) {
        const payload = {...saved, airtable_record_id: binding.recordId};
        delete payload.title;
        await updateProperty(apiKey, baseId, binding.slug, payload, null, {ordinaryEdit: true});
        try {return {purged: (await invalidateCmsBundle()).sharedCachePurged === true};}
        catch (cacheError) {
          console.warn("[UPDATE] Catalogue cache purge failed after an edit:", cacheError?.name);
          return {purged: false};
        }
      },
      recordIntent: event => record("intent", event), recordCompletion: event => record("complete", event),
      recordFailure: event => record("unconfirmed", event),
    });
    if (result.body.success) {
      const saved = result.body.property;
      result.body.changes = Object.fromEntries(Object.keys(preparedPatch).map(field => [field, saved[field]]));
      result.body.updatedAt = saved.updated_at ?? null;
      delete result.body.property;
      result.body.publicUpdated = publicUpdated;
      result.body.publicCachePending = result.body.publicCachePending === true;
      if (publicUpdated && validatedData.details && BROKER_ALERT_WATCH_KEYS.some(key =>
        Object.hasOwn(validatedData.details, key) && before.details?.[key] !== saved.details?.[key])) {
        try {
          await notifyAttachedBrokers(serviceClient, {propertyId: submissionId, title: "Listing updated",
            desc: `"${saved.title}" was updated — check the latest details.`, icon: "📋",
            notificationType: "property_changed", excludeUserId: userId});
        } catch {console.warn("[DASHBOARD UPDATE] Broker alert delivery unconfirmed");}
      }
    }
    if (!result.body.success && !result.body.code) result.body.code = result.body.reservationPending ? "OWNER_EDIT_REVIEW_REQUIRED" : "OWNER_EDIT_REFUSED";
    return respond(result.body, {status: result.status});
  } catch {
    return respond({success: false, error: "Could not confirm the listing update. Reopen the listing before trying again."}, {status: 500});
  }
}
