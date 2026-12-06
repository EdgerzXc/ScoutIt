import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { resolveUserId } from "@/lib/serverAuth";
import { sanitizeError } from "@/lib/sanitizeError";
import { calculateQueuePosition } from "@/lib/queuePosition";

function privateJson(data, init = {}) {
  return NextResponse.json(data, { ...init, headers: { ...init.headers, "Cache-Control": "private, no-store" } });
}

export async function GET(request) {
  try {
    const userId = await resolveUserId(request);
    if (!userId) {
      return privateJson({ error: "Unauthorized" }, { status: 401 });
    }

    if (!supabaseAdmin) {
      return privateJson(
        { error: "PDF processing is temporarily unavailable." },
        { status: 503 }
      );
    }

    const { searchParams } = new URL(request.url);
    const propertyId = searchParams.get("propertyId") || searchParams.get("id");

    if (!propertyId) {
      return privateJson({ error: "Missing propertyId parameter." }, { status: 400 });
    }

    const { data: property, error: fetchError } = await supabaseAdmin
      .from("properties")
      .select("id, owner_id, title, location, type, space_category, price, description, pipeline_status, created_at, details")
      .eq("id", propertyId)
      .eq("owner_id", userId)
      .maybeSingle();

    if (fetchError) {
      console.error("[queue-status] Query failed:", fetchError.code);
      return privateJson({ error: "Could not check queue status." }, { status: 503 });
    }
    if (!property) {
      return privateJson({ error: "Property listing not found." }, { status: 404 });
    }

    if (property.pipeline_status !== "ai_drafting") {
      return privateJson({
        isDone: true,
        pipelineStatus: property.pipeline_status,
        property,
      });
    }

    // Still in queue: Calculate current queue position deterministically
    const queueNumber = await calculateQueuePosition(supabaseAdmin, property.id);

    return privateJson({
      isDone: false,
      pipelineStatus: "ai_drafting",
      queueNumber,
      queuedAt: property.details?.queued_at || property.created_at,
      title: property.title,
    });
  } catch (err) {
    console.error("[queue-status] Unexpected error:", err);
    return privateJson(
      { error: sanitizeError(err, "Could not check queue status.") },
      { status: 500 }
    );
  }
}
