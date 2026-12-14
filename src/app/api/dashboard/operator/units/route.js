import { NextResponse } from "next/server";
import { z } from "zod";
import { sanitizeObject } from "@/lib/sanitize";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {applyUnitInventoryEdit} from "@/lib/unitInventoryEdit";
import { resolveUserId } from "@/lib/serverAuth";
import { sanitizeError } from "@/lib/sanitizeError";

const privateJson = (body, options = {}) => NextResponse.json(body, {...options, headers: {"Cache-Control": "private, no-store"}});

// Operator's restricted view/edit surface (SCOUTIT_MASTER_BUILD_SPEC.md §9.2):
// operators can rename, re-photo, and set availability on units delegated to
// them — never size/floor/features, never units belonging to someone else.
// Unlike /api/dashboard/units, this route never inserts or deletes rows —
// operators can't add/remove units, only edit fields on ones already
// delegated to them.



function toClientUnit(row) {
  return {
    id: row.id,
    name: row.name || "",
    size: row.size_sqm ?? "",
    floor: row.floor || "",
    features: row.features || [],
    photos: row.photos || [],
    image: row.image || (row.photos && row.photos.find(Boolean)) || "",
    price: row.price || "",
    operatorId: row.operator_id || null,
    availabilityStatus: row.availability_status || null,
    unitCategory: row.unit_category || null,
    listingPurpose: row.listing_purpose || null,
    details: row.details || {},
  };
}

// Lists every unit delegated to the caller, grouped by building.
export async function GET(request) {
  try {
    const userId = await resolveUserId(request);
    if (!userId) {
      return privateJson({ error: "Unauthorized: Invalid session or missing token" }, { status: 401 });
    }
    if (!supabaseAdmin) {
      return privateJson({ error: "Server error: missing service role configuration" }, { status: 500 });
    }

    const { data: units, error } = await supabaseAdmin
      .from("property_units")
      .select("*, properties(id, title, slug, publication_sync_state, publication_sync_attempt_id)")
      .eq("operator_id", userId)
      .order("property_id", { ascending: true })
      .order("sort_order", { ascending: true });

    if (error) {
      console.error("[OPERATOR UNITS API] GET error:", error);
      return privateJson({ error: "Failed to load delegated units" }, { status: 500 });
    }

    const byProperty = new Map();
    for (const row of units) {
      const prop = row.properties;
      if (!prop) continue; // orphaned row safety — should not happen in practice
      if (!byProperty.has(prop.id)) {
        byProperty.set(prop.id, { propertyId: prop.id, propertyTitle: prop.title, propertySlug: prop.slug, reviewRequired: Boolean(prop.publication_sync_state || prop.publication_sync_attempt_id), units: [] });
      }
      byProperty.get(prop.id).units.push(toClientUnit(row));
    }

    return privateJson({ buildings: [...byProperty.values()] });
  } catch (err) {
    console.error("[OPERATOR UNITS API] GET error:", err);
    return privateJson({ error: sanitizeError(err) }, { status: 500 });
  }
}

const unitSchema = z.object({
  id: z.string(),
  name: z.string().max(200).optional().default(""),
  photos: z.array(z.string().max(2000)).optional().default([]),
  image: z.string().max(2000).optional().default(""),
  availabilityStatus: z.enum(["available", "occupied", "coming_soon"]).nullable().optional(),
  unitCategory: z.enum([
    "residential_lease", "residential_sale", "str", "commercial_flex",
    "fastfood", "restaurant", "cafe", "retail", "kiosk", "services", "entertainment"
  ]).nullable().optional(),
  listingPurpose: z.enum(["lease", "sale", "short_stay", "flex"]).nullable().optional(),
  price: z.union([z.string(), z.number()]).optional(),
  details: z.record(z.any()).optional(),
});

const bodySchema = z.object({
  propertyId: z.string(),
  units: z.array(unitSchema).max(500),
});

export async function POST(request) {
  try {
    const userId = await resolveUserId(request);
    if (!userId) return privateJson({error: "Unauthorized: Invalid session or missing token"}, {status: 401});
    if (!supabaseAdmin) return privateJson({error: "Server error: missing service role configuration"}, {status: 500});
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return privateJson({error: "Invalid data format"}, {status: 400});
    const {propertyId, units: incomingRaw} = parsed.data;
    const incoming = sanitizeObject(incomingRaw);
    if (new Set(incoming.map(({id}) => id)).size !== incoming.length) return privateJson({error: "Each unit can appear only once."}, {status: 400});
    const {data: property, error} = await supabaseAdmin.from("properties").select("*").eq("id", propertyId).single();
    if (error || !property) return privateJson({error: "Property not found"}, {status: 404});
    const assignment = await supabaseAdmin.from("property_units").select("id").eq("property_id", propertyId).eq("operator_id", userId);
    if (assignment.error) return privateJson({error: "Failed to verify delegated units"}, {status: 503});
    const ids = new Set((assignment.data || []).map(row => row.id));
    if (!incoming.length || incoming.some(row => !ids.has(row.id))) return privateJson({error: "A unit assignment changed. Reload the units before saving."}, {status: 409});
    const result = await applyUnitInventoryEdit({admin: supabaseAdmin, initial: property, actorId: userId, mode: "operator", incoming});
    if (result.body.success) result.body.units = result.body.units.filter(row => row.operator_id === userId).map(toClientUnit);
    return privateJson(result.body, {status: result.status});
  } catch (err) {
    console.error("[OPERATOR UNITS API] POST error:", err);
    return privateJson({error: sanitizeError(err)}, {status: 500});
  }
}
