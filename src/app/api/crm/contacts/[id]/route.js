import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { resolveUserId } from "@/lib/serverAuth";
import { sanitizeError } from "@/lib/sanitizeError";
import { createRateLimiter } from "@/lib/rateLimit";
import { clientIp } from "@/lib/clientIp";
import { normaliseImportStage } from "@/lib/crmContactMerge";

export const dynamic = "force-dynamic";

const checkCrmContactMutationRate = createRateLimiter({
  limit: 60,
  windowMs: 60_000,
  maxKeys: 5000,
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const CONTACT_COLUMNS =
  "id, owner_user_id, full_name, email, phone, company_name, contact_type, source, requirements, created_at, updated_at";

const VALID_CONTACT_TYPES = [
  "prospective_tenant",
  "buyer",
  "broker_partner",
  "event_organizer",
  "investor",
  "other",
];

const patchContactSchema = z
  .object({
    fullName: z.string().trim().min(1, "Contact name cannot be empty").max(200).optional(),
    email: z.string().trim().max(254).nullable().optional(),
    phone: z.string().trim().max(60).nullable().optional(),
    companyName: z.string().trim().max(200).nullable().optional(),
    contactType: z.enum(VALID_CONTACT_TYPES).optional(),
    stage: z.string().trim().max(64).optional(),
    propertyTitle: z.string().trim().max(200).nullable().optional(),
    propertyId: z.string().trim().max(120).nullable().optional(),
    propertySlug: z.string().trim().max(200).nullable().optional(),
    budget: z.union([z.number().nonnegative(), z.string(), z.null()]).optional(),
    notes: z.string().max(4000).nullable().optional(),
    requirements: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

function normalizeOptionalString(val) {
  if (val === undefined) return undefined;
  if (val === null) return null;
  const trimmed = String(val).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function mergeRequirementsField(existingReqs, key, value) {
  if (value === undefined) return;
  if (value === null || (typeof value === "string" && value.trim() === "")) {
    delete existingReqs[key];
  } else {
    existingReqs[key] = typeof value === "string" ? value.trim() : value;
  }
}

export async function PATCH(request, { params }) {
  try {
    const { id: contactId } = await params;
    if (!UUID_RE.test(contactId || "")) {
      return NextResponse.json({ error: "Invalid contact ID" }, { status: 400 });
    }

    const userId = await resolveUserId(request);
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rate = checkCrmContactMutationRate(`${clientIp(request)}:${userId}`);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Too many contact updates. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
      );
    }

    if (!supabaseAdmin) {
      return NextResponse.json({ error: "Server error: missing service role configuration" }, { status: 500 });
    }

    let rawBody;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const parsed = patchContactSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues?.[0]?.message || "Invalid contact update format" },
        { status: 400 },
      );
    }
    const input = parsed.data;

    const { data: existing, error: fetchError } = await supabaseAdmin
      .from("crm_contacts")
      .select(CONTACT_COLUMNS)
      .eq("id", contactId)
      .eq("owner_user_id", userId)
      .maybeSingle();

    if (fetchError) {
      console.error("[CRM CONTACT ID API] PATCH lookup error:", fetchError);
      return NextResponse.json({ error: sanitizeError(fetchError) }, { status: 500 });
    }
    if (!existing) {
      return NextResponse.json({ error: "Contact not found" }, { status: 404 });
    }

    const nextRequirements =
      existing.requirements && typeof existing.requirements === "object"
        ? { ...existing.requirements }
        : {};

    if (input.requirements) {
      for (const [key, val] of Object.entries(input.requirements)) {
        if (key === "stage") {
          nextRequirements.stage = normaliseImportStage(val);
        } else if (key === "budget") {
          const parsedBudget = val ? Number(val) || null : null;
          mergeRequirementsField(nextRequirements, "budget", parsedBudget);
        } else {
          mergeRequirementsField(nextRequirements, key, val);
        }
      }
    }

    if (input.stage !== undefined) {
      nextRequirements.stage = normaliseImportStage(input.stage);
    }
    if (input.propertyTitle !== undefined) {
      mergeRequirementsField(nextRequirements, "propertyTitle", input.propertyTitle);
    }
    if (input.propertyId !== undefined) {
      mergeRequirementsField(nextRequirements, "propertyId", input.propertyId);
    }
    if (input.propertySlug !== undefined) {
      mergeRequirementsField(nextRequirements, "propertySlug", input.propertySlug);
    }
    if (input.budget !== undefined) {
      const parsedBudget =
        input.budget === null || input.budget === "" ? null : Number(input.budget) || null;
      mergeRequirementsField(nextRequirements, "budget", parsedBudget);
    }
    if (input.notes !== undefined) {
      mergeRequirementsField(nextRequirements, "notes", input.notes);
    }

    const updateData = {
      requirements: nextRequirements,
      updated_at: new Date().toISOString(),
    };
    if (input.fullName !== undefined) updateData.full_name = input.fullName;
    if (input.email !== undefined) {
      const cleanEmail = normalizeOptionalString(input.email);
      updateData.email = cleanEmail ? cleanEmail.toLowerCase() : null;
    }
    if (input.phone !== undefined) updateData.phone = normalizeOptionalString(input.phone);
    if (input.companyName !== undefined) updateData.company_name = normalizeOptionalString(input.companyName);
    if (input.contactType !== undefined) updateData.contact_type = input.contactType;

    const { data: updated, error: updateError } = await supabaseAdmin
      .from("crm_contacts")
      .update(updateData)
      .eq("id", contactId)
      .eq("owner_user_id", userId)
      .select(CONTACT_COLUMNS)
      .single();

    if (updateError) {
      if (updateError.code === "23505") {
        return NextResponse.json({ error: "A contact with this email already exists." }, { status: 409 });
      }
      console.error("[CRM CONTACT ID API] PATCH error:", updateError);
      return NextResponse.json({ error: sanitizeError(updateError, "Failed to update contact.") }, { status: 500 });
    }

    return NextResponse.json({ success: true, contact: updated });
  } catch (err) {
    console.error("[CRM CONTACT ID API] PATCH unexpected error:", err);
    return NextResponse.json({ error: sanitizeError(err) }, { status: 500 });
  }
}

export async function DELETE(request, { params }) {
  try {
    const { id: contactId } = await params;
    if (!UUID_RE.test(contactId || "")) {
      return NextResponse.json({ error: "Invalid contact ID" }, { status: 400 });
    }

    const userId = await resolveUserId(request);
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rate = checkCrmContactMutationRate(`${clientIp(request)}:${userId}`);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Too many contact updates. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
      );
    }

    if (!supabaseAdmin) {
      return NextResponse.json({ error: "Server error: missing service role configuration" }, { status: 500 });
    }

    const { data: existing, error: fetchError } = await supabaseAdmin
      .from("crm_contacts")
      .select("id")
      .eq("id", contactId)
      .eq("owner_user_id", userId)
      .maybeSingle();

    if (fetchError) {
      console.error("[CRM CONTACT ID API] DELETE lookup error:", fetchError);
      return NextResponse.json({ error: sanitizeError(fetchError) }, { status: 500 });
    }
    if (!existing) {
      return NextResponse.json({ error: "Contact not found" }, { status: 404 });
    }

    const { error: deleteError } = await supabaseAdmin
      .from("crm_contacts")
      .delete()
      .eq("id", contactId)
      .eq("owner_user_id", userId);

    if (deleteError) {
      console.error("[CRM CONTACT ID API] DELETE error:", deleteError);
      return NextResponse.json({ error: sanitizeError(deleteError, "Failed to delete contact.") }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[CRM CONTACT ID API] DELETE unexpected error:", err);
    return NextResponse.json({ error: sanitizeError(err) }, { status: 500 });
  }
}
