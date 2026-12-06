import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { requireAdmin } from "@/lib/adminGuard";
import { updateProperty } from "@/lib/airtable";
import { invalidateCmsBundle } from "@/lib/cmsCache";
import { sanitizeError } from "@/lib/sanitizeError";
import { sanitizeObject, stripAllTags } from "@/lib/sanitize";
import { isInternal, fieldMeta } from "@/lib/propertyFieldRegistry";
import { mergePropertySectionDetails } from "@/lib/propertyFieldMapping";
import {
  canChangeDisplayTitle, isPermanentlyRemoved,
} from "@/lib/propertyLifecycle";
import { looksLikeUuid } from "@/lib/propertyLookup";
import { applyAdminPropertyEdit } from "@/lib/adminPropertyEdit";
import { matchesPublicEditReceipt } from "@/lib/publicEditReceipt.mjs";

const listingText = z.string().max(255).transform(stripAllTags).pipe(z.string().min(1));
const reservedDetailKeys = new Set(["airtable_record_id", "canonical_slug", "slug", "units_inventory", "units_json"]);
const editSchema = z.object({
  id: z.uuid(),
  title: listingText.optional(),
  location: listingText.optional(),
  details: z.record(z.string(), z.unknown()).optional(),
  seo_title: z.string().max(255).transform(stripAllTags).pipe(z.string().min(1)).optional(),
  seo_description: z.string().max(500).transform(stripAllTags).pipe(z.string().min(1)).optional(),
  seo_json_ld: z.string().max(65000).refine((value) => {
    try {
      const parsed = JSON.parse(value);
      return Boolean(parsed && typeof parsed === "object" && !Array.isArray(parsed));
    } catch {
      return false;
    }
  }).optional(),
});

function json(body, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function loadProperty(id) {
  return supabaseAdmin.from("properties").select("*").eq("id", id).maybeSingle();
}

export async function GET(request) {
  try {
    const auth = await requireAdmin(request, { label: "ADMIN PROPERTY", minTier: 1, requireAal2: true });
    if (auth.error) return json({ error: auth.error }, auth.status);

    const id = new URL(request.url).searchParams.get("id");
    if (!looksLikeUuid(id)) return json({ error: "Invalid property ID." }, 400);
    const { data: property, error } = await loadProperty(id.trim());
    if (error) throw error;
    if (!property) return json({ error: "Property not found." }, 404);

    return json({ property, schema: Object.keys(property.details || {}).map(fieldMeta) });
  } catch (error) {
    console.error("[ADMIN PROPERTY] Load failed:", error?.code || error?.name);
    return json({ error: sanitizeError(error, "Could not load the property.") }, 500);
  }
}

export async function PATCH(request) {
  try {
    const auth = await requireAdmin(request, { label: "ADMIN PROPERTY", minTier: 2, requireAal2: true });
    if (auth.error) return json({ error: auth.error }, auth.status);

    const parsed = editSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: "Invalid property edit." }, 400);
    const { id, title, location, details, ...seo } = parsed.data;
    const { data: current, error: loadError } = await loadProperty(id);
    if (loadError) throw loadError;
    if (!current) return json({ error: "Property not found." }, 404);
    if (isPermanentlyRemoved(current)) return json({ error: "Permanently removed listings cannot be edited." }, 410);
    const apiKey = process.env.AIRTABLE_API_KEY;
    const baseId = process.env.AIRTABLE_BASE_ID;
    const result = await applyAdminPropertyEdit({
      admin: supabaseAdmin, actorId: auth.userId, initial: current, operation: "public_admin",
      async plan(fresh, binding) {
        if (title !== undefined && title !== fresh.title && !canChangeDisplayTitle(fresh)) {
          return {error: "This title is locked to preserve the public address.", status: 409};
        }
        if (!binding && Object.keys(seo).length) return {error: "Public metadata can be edited once the listing is live.", status: 409};
        if (binding && (!apiKey || !baseId)) return {error: "The public catalogue is temporarily unavailable.", status: 503};

        const incoming = details ? sanitizeObject(details) : {};
        const rejected = Object.keys(incoming).filter((key) =>
          isInternal(key) || reservedDetailKeys.has(key.toLowerCase()) || /^publication_/i.test(key));
        const safeDetails = Object.fromEntries(Object.entries(incoming).filter(([key]) => !rejected.includes(key)));
        const patch = {};
        if (Object.keys(safeDetails).length) {
          patch.details = mergePropertySectionDetails(fresh.details, safeDetails, fresh.space_category || fresh.type);
        }
        if (title !== undefined && title !== fresh.title) patch.title = title;
        if (location !== undefined) patch.location = location;
        return {patch, publicOverrides: seo, ignoredFields: rejected,
          fields: [...Object.keys(patch).filter(key => key !== "details"), ...Object.keys(safeDetails), ...Object.keys(seo)]};
      },
      async writePublic(binding, saved, {privateFieldsChanged}) {
        const publicDetails = {...saved.details};
        delete publicDetails.units_inventory;
        const receipt = await updateProperty(apiKey, baseId, binding.slug, {
          ...(privateFieldsChanged ? {location: saved.location, type: saved.type, space_category: saved.space_category,
            price: saved.price, details: publicDetails} : {}),
          ...seo, airtable_record_id: binding.recordId, expected_current_approval: true,
        }, null, {ordinaryEdit: true});
        if (!matchesPublicEditReceipt(binding, receipt, {})) throw new Error("The public edit receipt is unconfirmed");
        try {return {purged: (await invalidateCmsBundle()).sharedCachePurged === true};}
        catch {return {purged: false};}
      },
    });
    return json(result.body, result.status);
  } catch (error) {
    console.error("[ADMIN PROPERTY] Save failed:", error?.code || error?.name);
    return json({ error: sanitizeError(error, "Could not save the property.") }, 500);
  }
}
