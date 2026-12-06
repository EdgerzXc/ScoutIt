import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { updateProperty } from "@/lib/airtable";
import { getCmsBundle, invalidateCmsBundle } from "@/lib/cmsCache";
import { requireAdmin } from "@/lib/adminGuard";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getPublicationBinding, isMarketVisible, isPermanentlyRemoved, isStaffSuspended } from "@/lib/propertyLifecycle";
import { buildPropertyJsonLd } from "@/lib/propertySchema";
import { stripAllTags } from "@/lib/sanitize";
import { sanitizeError } from "@/lib/sanitizeError";
import { applyAdminPropertyEdit } from "@/lib/adminPropertyEdit";
import { matchEditSnapshot } from "@/lib/propertyEditPolicy.mjs";
import { matchesPublicEditReceipt } from "@/lib/publicEditReceipt.mjs";

const METADATA_FIELDS = ["seo_title", "seo_description", "seo_json_ld"];
const metadataSchema = z.object({
  title: z.string().transform(stripAllTags).pipe(z.string().min(1).max(60)),
  description: z.string().transform(stripAllTags).pipe(z.string().min(1).max(160)),
});

function json(body, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function activeBinding(listing) {
  if (!listing || !isMarketVisible(listing) || isPermanentlyRemoved(listing) || isStaffSuspended(listing) ||
      listing.archived_at || listing.withdrawn_at || listing.publication_sync_state || listing.publication_sync_attempt_id) return null;
  return getPublicationBinding(listing);
}

async function createMetadata(property) {
  const title = stripAllTags(property.title || "") || "ScoutIt listing";
  const location = stripAllTags(property.location || property.city || "");
  const fallback = {
    title: `${title} | ScoutIt`.slice(0, 60).trim(),
    description: [title, location ? `in ${location}` : "", "on ScoutIt."].filter(Boolean).join(" ").slice(0, 160).trim(),
    generatedBy: "listing_facts",
  };
  if (!process.env.ANTHROPIC_API_KEY) return fallback;

  try {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 10000, maxRetries: 0 });
    const message = await client.messages.create({
      model: "claude-haiku-5-5",
      max_tokens: 300,
      system: "Return only a JSON object with a title up to 60 characters and a description up to 160. Use only the supplied public listing facts.",
      messages: [{
        role: "user",
        content: JSON.stringify({ title: title.slice(0, 255), location: location.slice(0, 255), category: property.spaceCategory }),
      }],
    });
    const content = message.content.find(({ type }) => type === "text")?.text || "";
    const parsed = metadataSchema.safeParse(JSON.parse(content.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "")));
    if (parsed.success) return { ...parsed.data, generatedBy: "anthropic" };
  } catch (error) {
    console.warn("[SEO GENERATE] Model output unavailable:", error?.status || error?.name);
  }
  return fallback;
}

export async function POST(request) {
  try {
    const auth = await requireAdmin(request, { label: "ADMIN GENERATE-SEO", minTier: 2, requireAal2: true });
    if (auth.error) return json({ error: auth.error }, auth.status);

    const body = await request.json().catch(() => null);
    const id = body?.id;
    if (typeof id !== "string" || !/^rec[A-Za-z0-9]{1,29}$/.test(id)) {
      return json({ error: "A valid public property ID is required." }, 400);
    }
    const apiKey = process.env.AIRTABLE_API_KEY;
    const baseId = process.env.AIRTABLE_BASE_ID;
    if (!apiKey || !baseId) return json({ error: "The public catalogue is temporarily unavailable." }, 503);

    const load = () => supabaseAdmin.from("properties").select("*").eq("publication_external_record_id", id).maybeSingle();
    const { data: listing, error } = await load();
    if (error?.code === "42703" || error?.code === "PGRST204") {
      return json({ error: "Publication identity storage is unavailable." }, 503);
    }
    if (error) throw error;
    const binding = activeBinding(listing);
    if (!binding) return json({ error: "Verify the live listing before updating its public metadata." }, 409);

    let property;
    let metadata;
    const result = await applyAdminPropertyEdit({
      admin: supabaseAdmin, actorId: auth.userId, initial: listing, operation: "generated_metadata",
      async plan(current, freshBinding) {
        if (!freshBinding || freshBinding.recordId !== id || freshBinding.slug !== binding.slug) {
          return {error: "The listing changed during generation. Refresh and try again.", status: 409};
        }
        const bundle = await getCmsBundle();
        property = bundle?.properties?.find(item => item.id === freshBinding.recordId && item.slug === freshBinding.slug);
        if (!property) return {error: "The verified listing is unavailable in the public catalogue.", status: 409};
        return {publicFields: METADATA_FIELDS, fields: METADATA_FIELDS};
      },
      async writePublic(verifiedBinding, reserved) {
        const {title, description, generatedBy} = await createMetadata(property);
        const checked = await matchEditSnapshot(supabaseAdmin.from("properties").select("*").eq("id", reserved.id), reserved).maybeSingle();
        if (checked.error || checked.data?.id !== reserved.id) throw new Error("The listing changed during metadata generation");
        const jsonLd = buildPropertyJsonLd({...property, seo_description: description}, verifiedBinding.slug);
        const receipt = await updateProperty(apiKey, baseId, verifiedBinding.slug, {
          airtable_record_id: verifiedBinding.recordId, expected_current_approval: true,
          seo_title: title, seo_description: description, seo_json_ld: jsonLd,
        }, null, {ordinaryEdit: true});
        if (!matchesPublicEditReceipt(verifiedBinding, receipt, {})) throw new Error("The metadata receipt is unconfirmed");
        metadata = {seo: {title, description, jsonLd}, generatedBy};
        try {return {purged: (await invalidateCmsBundle()).sharedCachePurged === true};}
        catch {return {purged: false};}
      },
    });
    if (result.body.success) {
      delete result.body.property;
      Object.assign(result.body, metadata, {publicCachePending: result.body.publicCachePending === true});
    }
    return json(result.body, result.status);
  } catch (error) {
    console.error("[SEO GENERATE] Update failed:", error?.code || error?.name);
    return json({ error: sanitizeError(error, "Could not update the public listing metadata.") }, 500);
  }
}
