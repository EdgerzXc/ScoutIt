// ═══════════════════════════════════════════════════════════════
// STAFF PROPERTY SECTION SAVE
//
// The staff-console counterpart to the main app's /api/admin/property.
// PropertySectionEditor is vendored here byte-identical (the drift test in the
// MAIN repo asserts that), so this route must match the shape that component
// already speaks: PATCH { id, details } -> { success, property, warning? }.
//
// Why a route handler and not a Server Action: the vendored component calls
// `fetch(endpoint, { method: "PATCH" })`. Changing it to use an action would
// fork the copy and defeat the drift guard — the exact failure (W3) this whole
// change set exists to fix.
//
// AUTH: cookie session -> getCurrentStaff() -> assertTier. Unlike the main app
// there is no bearer token; every staff request here is already cookie-scoped.
// ═══════════════════════════════════════════════════════════════

import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentStaff, assertTier, logActionStrict, TIERS } from "@/lib/rbac";
import {
  canonicalSlugFor,
  titleChangeWouldDriftCanonicalUrl,
} from "@/lib/canonicalSlugPolicy.mjs";
import { editBoundProperty } from "@/lib/airtable";
// Internal/staff-only keys must never arrive from a client payload. Import the
// registry's own predicate rather than re-deriving one here: it is the single
// definition of what "internal" means, and a second guess would drift from it
// the moment a field's visibility changes.
import { isInternal } from "@/lib/propertyFieldRegistry";
import { mergePropertySectionDetails } from "@/lib/propertyFieldMapping";
import { applyStaffPropertyEdit } from "@/lib/staffPropertyEdit.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { "Cache-Control": "private, no-store" };
const respond = (body, options = {}) => NextResponse.json(body, {...options, headers: {...options.headers, ...NO_STORE}});
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype", "airtable_record_id", "canonical_slug", "slug", "units_inventory", "units_json"]);

function isPlainObject(val) {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

// ── GET /api/property?id=… ──────────────────────────────────────
// Returns the FULL row (including `details`), fetched only when a staff member
// actually expands a row. The CMS list query deliberately omits `details` so a
// 200-listing queue stays one cheap request instead of hauling every blob.
export async function GET(request) {
  let staff;
  try {
    staff = await getCurrentStaff();
    assertTier(staff, TIERS.OPS_MANAGER);
  } catch {
    return respond({ error: "Not authorized" }, { status: 403, headers: NO_STORE });
  }

  const id = new URL(request.url).searchParams.get("id")?.trim();
  if (!id || !UUID.test(id)) return respond({ error: "Missing or invalid id" }, { status: 400, headers: NO_STORE });

  try {
    const admin = createAdminClient();
    const { data, error } = await admin.from("properties").select("*").eq("id", id).single();

    if (error || !data) {
      return respond({ error: "Property not found" }, { status: 404, headers: { "Cache-Control": "private, no-store" } });
    }
    return respond({ property: data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    console.error("[MC PROPERTY] GET failed:", err);
    return respond({ error: "Property operation failed" }, { status: 500, headers: { "Cache-Control": "private, no-store" } });
  }
}

export async function PATCH(request) {
  let staff;
  try {
    staff = await getCurrentStaff();
    assertTier(staff, TIERS.OPS_MANAGER);
  } catch {
    return respond({ error: "Not authorized" }, { status: 403, headers: NO_STORE });
  }

  try {
    const body = await request.json().catch(() => null);
    if (!isPlainObject(body)) {
      return respond({ error: "Request body must be a JSON object" }, { status: 400 });
    }
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!UUID.test(id)) return respond({ error: "Missing or invalid id" }, { status: 400, headers: NO_STORE });

    if (body.details !== undefined && !isPlainObject(body.details)) {
      return respond({ error: "details must be a plain object" }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: current, error: loadError } = await admin
      .from("properties")
      .select("*")
      .eq("id", id)
      .single();

    if (loadError || !current) {
      return respond({ error: "Property not found" }, { status: 404 });
    }

    const result = await applyStaffPropertyEdit({
      admin, initial: current,
      plan: async (current, binding) => {
        const live = Boolean(binding);
        if (titleChangeWouldDriftCanonicalUrl(current, body.title)) {
          const canonicalSlug = canonicalSlugFor(current);
          await logActionStrict({
            staff,
            action: "property.title_change_blocked",
            targetTable: "properties",
            targetId: id,
            reason: "Blocked an ordinary edit that would change a locked public URL",
            metadata: {
              canonical_slug: canonicalSlug,
              current_title: current.title,
              attempted_title: String(body.title).slice(0, 300),
            },
          });
          return {error: "This published title is locked because Airtable derives the public URL from it. Use the separately approved, audited URL-migration workflow.", status: 409,
            extra: {code: "CANONICAL_SLUG_LOCKED", canonicalSlug}};
        }

        const incoming = body.details || {};
        const rejected = [];
        const safeDetails = {};
        for (const [key, value] of Object.entries(incoming)) {
          if (FORBIDDEN_KEYS.has(key.toLowerCase()) || /^publication_/i.test(key) || isInternal(key)) {
            rejected.push(key);
            continue;
          }
          const boundedVal = typeof value === "string" ? value.slice(0, 10000) : value;
          Object.defineProperty(safeDetails, key, {
            value: boundedVal,
            enumerable: true,
            writable: true,
            configurable: true,
          });
        }
        if (rejected.length) {
          console.warn(`[MC PROPERTY] Ignored internal/disallowed keys from client: ${rejected.join(", ")}`);
        }

        // MERGE, never replace. Saving "Commercial" must not wipe "Residential" —
        // the editor deliberately posts one section at a time.
        const patch = {};
        if (Object.keys(safeDetails).length) {
          patch.details = mergePropertySectionDetails(current.details, safeDetails, current.space_category || current.type);
        }
        if (body.title !== undefined) {
          if (typeof body.title !== "string" || !body.title.trim()) {
            return {error: "title must be a non-empty string", status: 400};
          }
          if (body.title !== current.title) patch.title = body.title.trim().slice(0, 300);
        }
        if (body.location !== undefined) {
          if (typeof body.location !== "string") {
            return {error: "location must be a string", status: 400};
          }
          patch.location = body.location.trim().slice(0, 500);
        }

        // seo_title / seo_description are Airtable-only fields (not Supabase columns);
        // strip from the Supabase update patch and forward only to Airtable publish.
        const airtableSeoOverrides = {};
        if (typeof body.seo_title === "string") {
          airtableSeoOverrides.seo_title = body.seo_title.trim().slice(0, 200);
        }
        if (typeof body.seo_description === "string") {
          airtableSeoOverrides.seo_description = body.seo_description.trim().slice(0, 500);
        }

        if (!live && Object.keys(airtableSeoOverrides).length) {
          return {error: "Public metadata can be edited once the listing is live.", status: 409};
        }
        return {patch, publicOverrides: airtableSeoOverrides, ignoredFields: rejected, fields: [...Object.keys(safeDetails), ...Object.keys(patch).filter(key => key !== "details"), ...Object.keys(airtableSeoOverrides)]};
      },
      writePublic: (binding, property, options) => editBoundProperty(binding, property, options),
      recordIntent: ({prepared, attempt}) => logActionStrict({staff, action: "property.section_edit.intent",
        targetTable: "properties", targetId: id, reason: "Staff requested a coordinated property edit",
        metadata: {attempt, fields: prepared.fields}}),
      recordCompletion: ({prepared, attempt, publicCachePending}) => logActionStrict({staff, action: "property.section_edit",
        targetTable: "properties", targetId: id, reason: `Edited ${prepared.fields.length} field(s) from the staff editor`,
        metadata: {attempt, fields: prepared.fields, publicCachePending}}),
      recordFailure: metadata => logActionStrict({staff, action: "property.section_edit.unconfirmed",
        targetTable: "properties", targetId: id, metadata}),
    });
    return respond(result.body, {status: result.status, headers: NO_STORE});
  } catch (err) {
    console.error("[MC PROPERTY] PATCH failed:", err);
    return respond({ error: "Property operation failed" }, { status: 500, headers: { "Cache-Control": "private, no-store" } });
  }
}
