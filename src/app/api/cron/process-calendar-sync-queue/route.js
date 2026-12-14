import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { authorizeCronRequest } from "@/lib/cronAuth";
import { withCronEventLog } from "@/lib/cronEventLog";
import { processCalendarSyncQueue } from "@/lib/calendar/meetLink";

export const dynamic = "force-dynamic";

export async function handleProcessCalendarSyncQueue(request) {
  const denied = authorizeCronRequest(request);
  if (denied) return denied;

  if (!supabaseAdmin) {
    return NextResponse.json(
      { error: "Supabase service role unavailable" },
      { status: 503, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  try {
    const summary = await processCalendarSyncQueue(supabaseAdmin, { limit: 25 });
    return NextResponse.json(
      { ok: true, ...summary },
      { status: 200, headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    console.error("[cron/process-calendar-sync-queue] error:", err);
    return NextResponse.json(
      { error: "Failed to process calendar sync queue" },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}

const loggedHandler = withCronEventLog("process-calendar-sync-queue", handleProcessCalendarSyncQueue);

export async function GET(request) {
  return loggedHandler(request);
}

export async function POST(request) {
  return loggedHandler(request);
}
