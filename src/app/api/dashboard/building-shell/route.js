import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { resolveUserId, assertAdultEligibility } from "@/lib/serverAuth";
import { sanitizeError } from "@/lib/sanitizeError";
import { sanitizeObject } from "@/lib/sanitize";
import { isGlobalReadOnly } from "@/lib/featureFlags";
import { createRateLimiter } from "@/lib/rateLimit";
import { clientIp } from "@/lib/clientIp";
import { insertProperty, deletePropertyById } from "@/lib/airtable";
import { invalidateCmsBundle } from "@/lib/cmsCache";
import { syncPropertyUnitsToAirtable } from "@/lib/unitsSync";
import {
  BUILDING_SHELL_TYPOGRAPHY,
  buildHollowShellPropertyRow,
  canAttachUnitToShell,
  findDuplicateBuildingCandidate,
} from "@/lib/buildingShell";
import { UNIT_CATEGORIES, LISTING_PURPOSES } from "@/lib/unitCategory";

const privateJson = (body, options = {}) =>
  NextResponse.json(body, { ...options, headers: { "Cache-Control": "private, no-store" } });

const checkReadRate = createRateLimiter({ limit: 40, windowMs: 60_000, maxKeys: 10_000 });
const checkWriteRate = createRateLimiter({ limit: 15, windowMs: 60_000, maxKeys: 5_000 });

const unitInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  floor: z.union([z.string(), z.number()]).optional().default(""),
  size: z.union([z.string(), z.number()]).optional(),
  price: z.union([z.string(), z.number()]).optional(),
  unitCategory: z.enum(UNIT_CATEGORIES).nullable().optional(),
  listingPurpose: z.enum(LISTING_PURPOSES).nullable().optional(),
  details: z.record(z.any()).optional().default({}),
});

const attachSchema = z.object({
  action: z.literal("attach"),
  shellPropertyId: z.string().uuid(),
  unit: unitInputSchema,
});

const createShellSchema = z.object({
  action: z.literal("create_shell_and_unit"),
  building: z.object({
    title: z.string().trim().min(2).max(160),
    location: z.string().trim().min(2).max(240),
    city: z.string().trim().max(120).optional().default(""),
    spaceCategory: z.string().trim().min(2).max(60).optional().default("Residential"),
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
  }),
  unit: unitInputSchema,
});

const postSchema = z.discriminatedUnion("action", [attachSchema, createShellSchema]);

function isMissingShellSchemaError(err) {
  const code = String(err?.code || "");
  const msg = String(err?.message || "");
  return code === "42703" || msg.includes("is_building_shell") || msg.includes("shell_created_by");
}

function buildUnitRow(unit, propertyId, operatorId) {
  const numericSize =
    unit.size === "" || unit.size === undefined || unit.size === null
      ? null
      : Number(unit.size);
  return {
    id: randomUUID(),
    property_id: propertyId,
    operator_id: operatorId,
    name: unit.name.trim(),
    floor: unit.floor != null ? String(unit.floor).trim() : "",
    size_sqm: Number.isFinite(numericSize) && numericSize > 0 ? numericSize : null,
    price: unit.price != null ? String(unit.price).trim() : "",
    availability_status: "available",
    unit_category: unit.unitCategory || null,
    listing_purpose: unit.listingPurpose || null,
    features: [],
    photos: [],
    image: "",
    details: sanitizeObject(unit.details || {}),
    subdivision_scenarios: [],
    sort_order: 0,
    updated_at: new Date().toISOString(),
  };
}

export async function GET(request) {
  const rate = checkReadRate(clientIp(request));
  if (!rate.allowed) {
    return privateJson({ ok: false, error: "Too many requests" }, { status: 429 });
  }
  try {
    const userId = await resolveUserId(request);
    if (!userId) {
      return privateJson({ ok: false, error: "Sign in required" }, { status: 401 });
    }
    if (!supabaseAdmin) {
      return privateJson({ ok: false, error: "Server configuration missing" }, { status: 500 });
    }

    const q = new URL(request.url).searchParams.get("q")?.trim() || "";
    if (!q || q.length < 2) {
      return privateJson({ ok: true, schemaPending: false, matches: [] });
    }
    const cleanQ = q.replace(/[%_,()]/g, " ").trim().slice(0, 80);

    let schemaPending = false;
    let { data, error } = await supabaseAdmin
      .from("properties")
      .select("id, title, slug, canonical_slug, location, space_category, owner_id, type, is_building_shell, lifecycle_state, pipeline_status")
      .or(`title.ilike.%${cleanQ}%,location.ilike.%${cleanQ}%`)
      .limit(12);

    if (error && isMissingShellSchemaError(error)) {
      schemaPending = true;
      const fallback = await supabaseAdmin
        .from("properties")
        .select("id, title, slug, canonical_slug, location, space_category, owner_id, type, lifecycle_state, pipeline_status")
        .or(`title.ilike.%${cleanQ}%,location.ilike.%${cleanQ}%`)
        .limit(12);
      data = fallback.data;
      error = fallback.error;
    }

    if (error) throw error;

    const matches = (data || [])
      .filter(
        (row) =>
          !["permanently_removed", "suspended", "staff_suspended"].includes(row.lifecycle_state) &&
          !["permanently_removed", "suspended", "staff_suspended"].includes(row.pipeline_status)
      )
      .map((row) => ({
        id: row.id,
        title: row.title || "Untitled Building",
        slug: row.canonical_slug || row.slug || null,
        location: row.location || "",
        spaceCategory: row.space_category || "",
        isBuildingShell: Boolean(row.is_building_shell || row.type === BUILDING_SHELL_TYPOGRAPHY),
        claimed: Boolean(row.owner_id),
      }));

    return privateJson({ ok: true, schemaPending, matches });
  } catch (err) {
    console.error("[BUILDING SHELL API] GET error:", err);
    return privateJson({ ok: false, error: sanitizeError(err) }, { status: 500 });
  }
}

export async function POST(request) {
  const rate = checkWriteRate(clientIp(request));
  if (!rate.allowed) {
    return privateJson({ ok: false, error: "Too many requests. Please wait a minute." }, { status: 429 });
  }
  try {
    const userId = await resolveUserId(request);
    if (!userId) {
      return privateJson({ ok: false, error: "Sign in required" }, { status: 401 });
    }
    if (!(await assertAdultEligibility(userId))) {
      return privateJson({ ok: false, error: "Adult account verification required" }, { status: 403 });
    }
    if (await isGlobalReadOnly()) {
      return privateJson({ ok: false, error: "Platform is in maintenance mode" }, { status: 503 });
    }
    if (!supabaseAdmin) {
      return privateJson({ ok: false, error: "Server configuration missing" }, { status: 500 });
    }

    const rawBody = await request.json().catch(() => null);
    const parsed = postSchema.safeParse(rawBody);
    if (!parsed.success) {
      return privateJson(
        { ok: false, error: "Check your building and unit details and try again." },
        { status: 400 }
      );
    }

    const schemaProbe = await supabaseAdmin
      .from("properties")
      .select("id, is_building_shell")
      .limit(1);
    if (schemaProbe.error && isMissingShellSchemaError(schemaProbe.error)) {
      return privateJson(
        {
          ok: false,
          code: "SCHEMA_MIGRATION_PENDING",
          error: "Hollow building shells require the pending O-004 database migration before creation.",
        },
        { status: 503 }
      );
    }
    if (schemaProbe.error) throw schemaProbe.error;

    const input = sanitizeObject(parsed.data);

    if (input.action === "attach") {
      const { data: targetProperty, error: targetErr } = await supabaseAdmin
        .from("properties")
        .select("*")
        .eq("id", input.shellPropertyId)
        .maybeSingle();
      if (targetErr) throw targetErr;

      const gate = canAttachUnitToShell(targetProperty);
      if (!gate.allowed) {
        return privateJson({ ok: false, error: gate.reason }, { status: gate.status });
      }

      const unitRow = buildUnitRow(input.unit, targetProperty.id, userId);
      const { error: insertUnitErr } = await supabaseAdmin.from("property_units").insert(unitRow);
      if (insertUnitErr) throw insertUnitErr;

      let publicCachePending = false;
      try {
        const sync = await syncPropertyUnitsToAirtable(supabaseAdmin, targetProperty);
        publicCachePending = Boolean(sync?.publicCachePending);
      } catch (syncErr) {
        console.warn("[BUILDING SHELL API] Units sync deferred:", syncErr?.message);
        publicCachePending = true;
        await invalidateCmsBundle().catch(() => null);
      }

      return privateJson(
        {
          ok: true,
          propertyId: targetProperty.id,
          slug: targetProperty.canonical_slug || targetProperty.slug,
          unitId: unitRow.id,
          publicCachePending,
        },
        { status: 201 }
      );
    }

    // action === "create_shell_and_unit"
    const apiKey = process.env.AIRTABLE_API_KEY;
    const baseId = process.env.AIRTABLE_BASE_ID;
    if (!apiKey || !baseId) {
      return privateJson(
        { ok: false, error: "Catalogue sync is not configured right now." },
        { status: 503 }
      );
    }

    const { data: existingRows, error: dupErr } = await supabaseAdmin
      .from("properties")
      .select("id, title, slug, canonical_slug, location, owner_id, type, is_building_shell, lifecycle_state")
      .neq("lifecycle_state", "permanently_removed")
      .limit(400);
    if (dupErr) throw dupErr;

    const duplicate = findDuplicateBuildingCandidate(existingRows || [], {
      title: input.building.title,
      lat: input.building.lat,
      lng: input.building.lng,
    });
    if (duplicate) {
      return privateJson(
        {
          ok: false,
          code: "BUILDING_EXISTS",
          error: "A matching building already exists on ScoutIt. Select it instead of creating a duplicate shell.",
          candidate: {
            id: duplicate.id,
            title: duplicate.title,
            slug: duplicate.canonical_slug || duplicate.slug || null,
            location: duplicate.location || "",
            isBuildingShell: Boolean(
              duplicate.is_building_shell || duplicate.type === BUILDING_SHELL_TYPOGRAPHY
            ),
            claimed: Boolean(duplicate.owner_id),
          },
        },
        { status: 409 }
      );
    }

    const plannedUnitId = randomUUID();
    const initialAirtableUnits = [
      {
        id: plannedUnitId,
        name: input.unit.name,
        size: input.unit.size ?? "",
        floor: input.unit.floor ?? "",
        features: [],
        photos: [],
        image: "",
        price: input.unit.price ?? "",
        availability_status: "available",
        operator_id: userId,
        operator_display_name: null,
        unit_category: input.unit.unitCategory || null,
        listing_purpose: input.unit.listingPurpose || null,
        details: input.unit.details || {},
        subdivision_scenarios: [],
      },
    ];

    const createdRecord = await insertProperty(
      apiKey,
      baseId,
      {
        title: input.building.title,
        location: input.building.location,
        type: BUILDING_SHELL_TYPOGRAPHY,
        space_category: input.building.spaceCategory,
        approved_for_scoutit: true,
        is_building_shell: true,
        ...(input.building.lat != null && input.building.lng != null
          ? { latitude: input.building.lat, longitude: input.building.lng }
          : {}),
        details: {
          is_building_shell: true,
          city: input.building.city || undefined,
        },
      },
      initialAirtableUnits
    );

    const airtableRecordId = createdRecord?.id || null;
    const canonicalSlug = createdRecord?.fields?.Slug || null;
    if (!airtableRecordId || !canonicalSlug) {
      if (airtableRecordId) {
        await deletePropertyById(apiKey, baseId, airtableRecordId).catch(() => null);
      }
      throw new Error("Airtable did not return a confirmed shell slug and record ID.");
    }

    const shellRow = buildHollowShellPropertyRow({
      title: input.building.title,
      location: input.building.location,
      city: input.building.city,
      spaceCategory: input.building.spaceCategory,
      slug: canonicalSlug,
      airtableRecordId,
      lat: input.building.lat,
      lng: input.building.lng,
      createdByUserId: userId,
    });

    const { data: insertedProperty, error: insertPropErr } = await supabaseAdmin
      .from("properties")
      .insert(shellRow)
      .select("*")
      .single();

    if (insertPropErr || !insertedProperty) {
      await deletePropertyById(apiKey, baseId, airtableRecordId).catch(() => null);
      throw insertPropErr || new Error("Could not store hollow building shell.");
    }

    const unitRow = {
      ...buildUnitRow(input.unit, insertedProperty.id, userId),
      id: plannedUnitId,
    };
    const { error: insertUnitErr } = await supabaseAdmin.from("property_units").insert(unitRow);
    if (insertUnitErr) {
      await supabaseAdmin.from("properties").delete().eq("id", insertedProperty.id).catch(() => null);
      await deletePropertyById(apiKey, baseId, airtableRecordId).catch(() => null);
      throw insertUnitErr;
    }

    await syncPropertyUnitsToAirtable(supabaseAdmin, insertedProperty).catch(() => null);
    await invalidateCmsBundle().catch(() => null);

    return privateJson(
      {
        ok: true,
        propertyId: insertedProperty.id,
        slug: canonicalSlug,
        unitId: unitRow.id,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("[BUILDING SHELL API] POST error:", err);
    return privateJson({ ok: false, error: sanitizeError(err) }, { status: 500 });
  }
}
