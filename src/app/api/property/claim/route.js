// ═══════════════════════════════════════════════════════════════
// PROPERTY CLAIM (OWN-01 · §37 · WORK ORDER W8)
//
// The Owner Sovereignty promise, made actionable: a broker's listing is
// PROVISIONAL until the real title holder asserts. This is where they assert.
//
// ⚠️ VOCABULARY UNIFIED 2026-08-06 (§55). This route used to hardcode
// 'direct_owner' / 'authorized_manager' / 'authorized_broker' while
// `properties.lister_relationship` and `src/lib/listerRelationship.js` used
// 'owner' / 'property_manager' / 'authorized_broker'. Only the third matched.
// A claim asserting ownership would have been stored under a different word
// than the listing's own declaration, and the comparison a RESA dispute turns
// on — "does this claim contradict what the lister declared?" — would have
// silently found nothing.
//
// Requires migration `20260806000006_unify_claim_relationship_vocabulary.sql`.
// ═══════════════════════════════════════════════════════════════

import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/serverAuth";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { findProperty } from "@/lib/propertyLookup";
import {
  canonicalRelationship,
  isClaimable,
} from "@/lib/listerRelationship";
import { getActiveListingCap } from "@/lib/propertyLifecycle";
import { sanitizeError } from "@/lib/sanitizeError";
import { notifyUser } from "@/lib/notifications";
import { isPublicClaimListing } from "@/lib/claimDocumentPath.mjs";
import { submitClaimIntake } from "@/lib/claimIntake.mjs";
import { createRateLimiter } from "@/lib/rateLimit";
import { clientIp } from "@/lib/clientIp";

export const checkClaimRate = createRateLimiter({
  limit: 15,
  windowMs: 60_000,
  maxKeys: 10_000,
});

/** Statuses that mean a claim is still in play. */
const OPEN_STATUSES = [
  "draft",
  "submitted",
  "technical_review",
  "needs_information",
  "human_review",
  "disputed",
];

// ─────────────────────────────────────────────────────────────────────────
// GET /api/property/claim?propertyId=<slug_or_uuid>
//
// "Can I claim this, and have I already?" The UI needs both answers before it
// can decide what to render, and without this endpoint it would have to guess
// — which in practice means showing "Claim This Property" to someone whose
// claim is already under review.
// ─────────────────────────────────────────────────────────────────────────
const respond = (body, options = {}) => NextResponse.json(body, {...options, headers: {...options.headers, "Cache-Control": "private, no-store"}});

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const propertyId = searchParams.get("propertyId");
    if (!propertyId || propertyId.length > 200) {
      return respond({ error: "Missing propertyId" }, { status: 400 });
    }
    if (!supabaseAdmin) {
      return respond({ error: "Database service unavailable" }, { status: 503 });
    }

    const { property, error: lookupErr } = await findProperty(supabaseAdmin, propertyId, [
      "id",
      "slug",
      "canonical_slug",
      "title",
      "owner_id",
      "verified",
      "lister_relationship",
      "pipeline_status", "lifecycle_state", "moderation_status", "archived_at", "withdrawn_at", "permanently_removed_at",
    ]);
    if (lookupErr) {
      console.error("[PROPERTY CLAIM] Lookup failed:", lookupErr);
      return respond(
        { error: sanitizeError(lookupErr, "Could not look up that property.") },
        { status: 500 }
      );
    }
    if (!isPublicClaimListing(property)) {
      return respond({ error: "Property not found" }, { status: 404 });
    }

    const userId = await resolveUserId(request);

    // `owner_verified` is the field isClaimable() reads; the column is
    // `verified`. Mapped here rather than renaming a column that a dozen other
    // places already read.
    const claimable = isClaimable({
      lister_relationship: property.lister_relationship,
      owner_verified: property.verified === true,
    });

    // Anonymous callers learn the claimability of the LISTING and nothing about
    // any person. Whether somebody else has a claim open is not public — that
    // would leak "this property is contested" to anyone who asks.
    if (!userId) {
      return respond({
        success: true,
        claimable,
        signedIn: false,
        isOwnListing: false,
        myClaim: null,
      });
    }

    const isOwnListing = !!property.owner_id && String(property.owner_id) === String(userId);

    const { data: myClaim } = await supabaseAdmin
      .from("property_claims")
      .select("id, status, claimed_relationship, created_at")
      .eq("property_id", property.id)
      .eq("claimant_user_id", userId)
      .in("status", OPEN_STATUSES)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    let userTier = "starry";
    let userRoles = [];
    let isOwner = false;
    let activeLiveCount = 0;
    let listingCap = 1;
    let atListingCap = false;

    try {
      const { data: profile } = await supabaseAdmin
        .from("user_profiles")
        .select("id, role, active_roles, subscription_tier")
        .eq("id", userId)
        .maybeSingle();

      if (profile) {
        userTier = profile.subscription_tier || "starry";
        const role = profile.role || "owner";
        userRoles = Array.isArray(profile.active_roles) ? profile.active_roles : (profile.role ? [profile.role] : []);
        isOwner = userRoles.includes("owner");
        listingCap = getActiveListingCap({ tier: userTier, role });
      }

      const { data: liveRows } = await supabaseAdmin
        .from("properties")
        .select("id")
        .eq("owner_id", userId)
        .eq("pipeline_status", "approved");

      activeLiveCount = (liveRows || []).filter((p) => p.id !== property.id).length;
      atListingCap = activeLiveCount >= listingCap;
    } catch {
      // Graceful fallback for mock or isolated test environments
    }

    return respond({
      success: true,
      claimable,
      signedIn: true,
      isOwnListing,
      propertyId: property.id,
      propertyTitle: property.title,
      userTier,
      userRoles,
      isOwner,
      activeLiveCount,
      listingCap,
      atListingCap,
      myClaim: myClaim || null,
    });
  } catch (err) {
    console.error("[PROPERTY CLAIM] GET failed:", err);
    return respond(
      { error: sanitizeError(err, "Could not load claim status.") },
      { status: 500 }
    );
  }
}

export async function POST(request) {
  try {
    const userId = await resolveUserId(request);
    if (!userId) return respond({error: "Unauthorized: Sign in to submit a property claim"}, {status: 401});
    const rate = checkClaimRate(clientIp(request) + ":" + userId);
    if (!rate.allowed) return respond({error: "Too many claim submissions. Please wait a moment before trying again."}, {status: 429, headers: {"Retry-After": String(rate.retryAfterSeconds)}});
    if (!supabaseAdmin) return respond({error: "Database service unavailable"}, {status: 503});
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return respond({error: "Invalid claim form."}, {status: 400});
    const {propertyId, claimedRelationship, agreed, documents} = body;
    if (typeof propertyId !== "string" || !propertyId.trim() || propertyId.length > 200) return respond({error: "Missing or invalid propertyId"}, {status: 400});
    const relationship = canonicalRelationship(claimedRelationship);
    if (!relationship) return respond({error: "Select how you are related to this property."}, {status: 400});
    if (agreed !== true) return respond({error: "You must acknowledge the claim terms to continue."}, {status: 400});
    const result = await submitClaimIntake({admin: supabaseAdmin, userId, propertyId, relationship, documents});
    if (result.notification) {
      const {title, ownerId, propertyId: resolvedPropertyId} = result.notification;
      const notices = [notifyUser(supabaseAdmin, {userId, propertyId: resolvedPropertyId, title: "Property claim submitted", desc: `Your ownership claim for "${title}" has been submitted for review.`, notificationType: "claim_submitted", forceEmail: true})];
      if (ownerId) notices.push(notifyUser(supabaseAdmin, {userId: ownerId, propertyId: resolvedPropertyId, title: "Ownership claim filed", desc: `An ownership claim has been submitted for "${title}" and is currently under review.`, notificationType: "claim_filed", forceEmail: true}));
      await Promise.allSettled(notices);
    }
    return respond(result.body, {status: result.status});
  } catch {
    return respond({error: "Could not confirm the claim submission. Refresh before trying again."}, {status: 503});
  }
}
