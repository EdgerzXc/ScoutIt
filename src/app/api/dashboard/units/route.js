import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { sanitizeObject } from "@/lib/sanitize";
import {applyUnitInventoryEdit} from "@/lib/unitInventoryEdit";
import { notifyAttachedBrokers } from "@/lib/notifications";
import { resolveUserId } from "@/lib/serverAuth";
import { sanitizeError } from "@/lib/sanitizeError";

const privateJson = (body, options = {}) => NextResponse.json(body, {...options, headers: {"Cache-Control": "private, no-store"}});


const unitSchema = z.object({
  id: z.string().max(64),
  name: z.string().max(200).optional().default(""),
  size: z.union([z.string(), z.number()]).optional(),
  floor: z.union([z.string(), z.number()]).optional(),
  features: z.array(z.string().max(100)).optional().default([]),
  photos: z.array(z.string().max(2000)).optional().default([]),
  image: z.string().max(2000).optional().default(""),
  price: z.union([z.string(), z.number()]).optional(),
  availabilityStatus: z.enum(["available", "occupied", "coming_soon"]).nullable().optional(),
  unitCategory: z.enum([
    "residential_lease", "residential_sale", "str", "commercial_flex",
    "fastfood", "restaurant", "cafe", "retail", "kiosk", "services", "entertainment"
  ]).nullable().optional(),
  listingPurpose: z.enum(["lease", "sale", "short_stay", "flex"]).nullable().optional(),
  // Unit Master Page rich fields (co-working detail) + the subdivision
  // scenarios that power the "This space flexes" toggle. Free-form jsonb —
  // shape validated at the editor, stored as display data.
  details: z.record(z.any()).optional().default({}),
  subdivisionScenarios: z.array(z.any()).max(50).optional().default([]),
});

const bodySchema = z.object({
  propertyId: z.string(),
  units: z.array(unitSchema).max(500),
  });

function authClientFor() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return createClient(supabaseUrl, supabaseAnonKey);
}

function serviceClientFor() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  // Ownership is verified in application code below. `property_units` has RLS
  // enabled with ZERO policies (verified against the live database 2026-08-13),
  // which is deny-all — so the service client is required, not just convenient.
  //
  // This used to fall back to the anon key. That was silent data loss, not a
  // safety net: against a deny-all table an anon client returns an empty set
  // rather than an error, so a missing env var blanked the Unit Master Page with
  // nothing logged anywhere. Same lesson as the GA measurement-id fallback
  // (§25.5) — a fallback that hides a misconfiguration is worse than no fallback.
  if (!serviceRoleKey) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is not configured; refusing to fall back to the anon key.");
  }
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });
}



// Shape a DB row the way the dashboard client (InventoryGridManager) expects.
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
    operatorDisplayName: row.operator_display_name || null,
    availabilityStatus: row.availability_status || row.details?.availabilityStatus || null,
    unitCategory: row.unit_category || null,
    listingPurpose: row.listing_purpose || null,
    details: row.details || {},
    subdivisionScenarios: row.subdivision_scenarios || [],
  };
}

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const propertyId = searchParams.get("propertyId");
    if (!propertyId) {
      return privateJson({ error: "Missing propertyId" }, { status: 400 });
    }

    const userId = await resolveUserId(request);
    if (!userId) {
      return privateJson({ error: "Unauthorized: Invalid session or missing token" }, { status: 401 });
    }

    const serviceClient = serviceClientFor();
    const { data: property, error: propErr } = await serviceClient
      .from("properties")
      .select("*")
      .eq("id", propertyId)
      .single();

    if (propErr || !property) {
      return privateJson({ error: "Property not found" }, { status: 404 });
    }
    if (property.owner_id !== userId) {
      return privateJson({ error: "Unauthorized: You do not own this property" }, { status: 403 });
    }

    const { data: units, error: unitsErr } = await serviceClient
      .from("property_units")
      .select("*")
      .eq("property_id", propertyId)
      .order("sort_order", { ascending: true });

    if (unitsErr) {
      console.error("[UNITS API] Failed to fetch units:", unitsErr);
      return privateJson({ error: "Failed to fetch units" }, { status: 500 });
    }

    const displayNames = await resolveOperatorDisplayNames(serviceClient, units);
    return privateJson({
      units: units.map((u) => toClientUnit({ ...u, operator_display_name: displayNames[u.operator_id] })),
      reviewRequired: Boolean(property.publication_sync_state || property.publication_sync_attempt_id),
    });
  } catch (err) {
    console.error("[UNITS API] GET error:", err);
    return privateJson({ error: sanitizeError(err) }, { status: 500 });
  }
}

async function resolveOperatorDisplayNames(serviceClient, units) {
  const operatorIds = [...new Set(units.map((u) => u.operator_id).filter(Boolean))];
  if (operatorIds.length === 0) return {};
  const { data: profiles } = await serviceClient
    .from("user_profiles")
    .select("id, display_name")
    .in("id", operatorIds);
  const map = {};
  for (const p of profiles || []) map[p.id] = p.display_name;
  return map;
}

export async function POST(request) {
  try {
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return privateJson({error: "Invalid data format"}, {status: 400});
    const {propertyId, units: incomingRaw} = parsed.data;
    const incoming = sanitizeObject(incomingRaw);
    if (new Set(incoming.map(({id}) => id)).size !== incoming.length) return privateJson({error: "Each unit can appear only once."}, {status: 400});
    const userId = await resolveUserId(request);
    if (!userId) return privateJson({error: "Unauthorized: Invalid session or missing token"}, {status: 401});
    const serviceClient = serviceClientFor();
    const {data: property, error} = await serviceClient.from("properties").select("*").eq("id", propertyId).single();
    if (error || !property) return privateJson({error: "Property not found"}, {status: 404});
    if (property.owner_id !== userId) return privateJson({error: "Unauthorized: You do not own this property"}, {status: 403});
    const result = await applyUnitInventoryEdit({admin: serviceClient, initial: property, actorId: userId, mode: "owner", incoming});
    if (result.body.success) {
      const names = await resolveOperatorDisplayNames(serviceClient, result.body.units).catch(() => ({}));
      result.body.units = result.body.units.map(row => toClientUnit({...row, operator_display_name: names[row.operator_id]}));
      if (property.pipeline_status === "approved" && result.structuralChange) {
        try {await notifyAttachedBrokers(serviceClient, {propertyId, title: "Unit inventory changed",
          desc: '"' + property.title + '" had units added or removed.', icon: "🏢", notificationType: "property_changed", excludeUserId: userId});}
        catch (notifyError) {console.warn("[UNITS API] Broker alert not delivered:", notifyError?.message);}
      }
    }
    return privateJson(result.body, {status: result.status});
  } catch (err) {
    console.error("[UNITS API] POST error:", err);
    return privateJson({error: sanitizeError(err)}, {status: 500});
  }
}
