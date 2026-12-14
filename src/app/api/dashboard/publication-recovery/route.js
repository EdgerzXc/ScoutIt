import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isGlobalReadOnly } from "@/lib/featureFlags";
import { createRateLimiter } from "@/lib/rateLimit";
import { clientIp } from "@/lib/clientIp";
import {
  evaluateAndRecoverOwnerHold,
  readOwnerPublicationHold,
} from "@/lib/ownerPublicationSelfRecovery";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export const checkPublicationRecoveryRate = createRateLimiter({
  limit: 10,
  windowMs: 60_000,
  maxKeys: 10_000,
});

async function authenticateOwner(request) {
  const authHeader = request.headers.get("Authorization");
  const token = /^Bearer\s+(.+)$/i.exec(authHeader || "")?.[1]?.trim() || "";
  if (!token) {
    return { user: null, response: NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE_HEADERS }) };
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      user: null,
      response: NextResponse.json({ error: "Authentication service unavailable" }, { status: 503, headers: NO_STORE_HEADERS }),
    };
  }

  const authClient = createClient(supabaseUrl, supabaseAnonKey);
  const { data: { user }, error } = await authClient.auth.getUser(token);
  if (error || !user) {
    return {
      user: null,
      response: NextResponse.json({ error: "Unauthorized: Invalid session" }, { status: 401, headers: NO_STORE_HEADERS }),
    };
  }
  return { user, response: null };
}

export async function GET(request) {
  const { user, response } = await authenticateOwner(request);
  if (!user) return response;

  if (!supabaseAdmin) {
    return NextResponse.json(
      { error: "Sync status is temporarily unavailable." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const { hold, holds, error } = await readOwnerPublicationHold(supabaseAdmin, user.id);
  if (error) {
    return NextResponse.json(
      { error: "Could not read sync status." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  return NextResponse.json({ hold, holds }, { status: 200, headers: NO_STORE_HEADERS });
}

export async function POST(request) {
  if (await isGlobalReadOnly()) {
    return NextResponse.json(
      { error: "System is in emergency maintenance read-only mode. Sync recovery is temporarily paused." },
      { status: 423, headers: NO_STORE_HEADERS },
    );
  }

  const { user, response } = await authenticateOwner(request);
  if (!user) return response;

  const rate = checkPublicationRecoveryRate(`${clientIp(request)}:${user.id}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many sync checks. Please wait a moment and try again." },
      {
        status: 429,
        headers: { ...NO_STORE_HEADERS, "Retry-After": String(rate.retryAfterSeconds) },
      },
    );
  }

  if (!supabaseAdmin) {
    return NextResponse.json(
      { error: "Sync recovery is temporarily unavailable." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const body = await request.json().catch(() => null);
  const propertyId =
    typeof body?.propertyId === "string" && body.propertyId.trim() ? body.propertyId.trim() : null;

  const result = await evaluateAndRecoverOwnerHold({
    admin: supabaseAdmin,
    ownerId: user.id,
    propertyId,
    apiKey: process.env.AIRTABLE_API_KEY,
    baseId: process.env.AIRTABLE_BASE_ID,
  });

  if (result.status === "service_unavailable") {
    return NextResponse.json(
      { ok: false, ...result, error: result.message },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  if (!result.ok) {
    const { hold, holds } = await readOwnerPublicationHold(supabaseAdmin, user.id, { propertyId });
    return NextResponse.json(
      { ok: false, ...result, hold, holds, error: result.message },
      { status: 409, headers: NO_STORE_HEADERS },
    );
  }

  const remaining = await readOwnerPublicationHold(supabaseAdmin, user.id);
  return NextResponse.json(
    { ...result, hold: remaining.hold, holds: remaining.holds },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}
