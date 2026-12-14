import { NextResponse } from "next/server";
import { authorizeCronRequest } from "@/lib/cronAuth";
import { withCronEventLog } from "@/lib/cronEventLog";
import {
  generateAutonomousIntelBriefing,
  listAvailableAgentBlueprints,
  getBlueprintById,
} from "@/lib/ai/autonomousIntelAgent";
import { requireAdmin } from "@/lib/adminGuard";
import { sanitizeError } from "@/lib/sanitizeError";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * ═════════════════════════════════════════════════════════════════════════
 * /api/cron/intel-agent — Autonomous Intel Article Generation Agent Bot (A-195)
 * ═════════════════════════════════════════════════════════════════════════
 * Status: PARKED for automated cron scheduling (A-309).
 * Intentionally unscheduled in vercel.json until owner publication cadence,
 * topic rotation, and review gates are configured. Available on-demand for
 * staff-authenticated POST triggers with specified blueprintId.
 *
 * Auth:
 * - Vercel Cron: `Authorization: Bearer CRON_SECRET`
 * - Staff Session: Supabase Auth JWT token (enforces staff/admin role)
 */

async function isStaffAuthorized(request) {
  try {
    const auth = await requireAdmin(request, { label: "INTEL AGENT CRON" });
    return Boolean(auth?.userId && !auth?.error);
  } catch {
    return false;
  }
}

async function verifyAuth(request) {
  // 1. Try cron secret
  const cronFailure = authorizeCronRequest(request);
  if (!cronFailure) return { ok: true, source: "cron" };

  // 2. Try staff session token
  const staffOk = await isStaffAuthorized(request);
  if (staffOk) return { ok: true, source: "staff" };

  // If neither, return the cron auth failure response
  return { ok: false, response: cronFailure };
}

export async function GET(request) {
  const auth = await verifyAuth(request);
  if (!auth.ok) return auth.response;

  const blueprints = listAvailableAgentBlueprints();

  return NextResponse.json(
    {
      status: "healthy",
      agent: "ScoutIt Autonomous Market Intelligence Bot v1.0",
      blueprintCount: blueprints.length,
      availableBlueprints: blueprints,
    },
    { headers: NO_STORE_HEADERS }
  );
}

export const POST = withCronEventLog("intel-agent", async function POST(request) {
  const auth = await verifyAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const { blueprintId = "the-estate-makati", dryRun = true, customTopic } = body;

    const blueprint = getBlueprintById(blueprintId);
    if (!blueprint) {
      return NextResponse.json(
        { error: `Invalid blueprintId: '${blueprintId}'. Must be one of available blueprints.` },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const result = await generateAutonomousIntelBriefing({
      blueprintId,
      customTopic,
      dryRun: Boolean(dryRun),
    });

    return NextResponse.json(result, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error("[AUTONOMOUS_INTEL_AGENT] Generation failed:", error);
    return NextResponse.json(
      { error: "Failed to generate autonomous intel briefing", details: sanitizeError(error) },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
});
