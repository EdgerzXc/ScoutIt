import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { resolveUserId } from "@/lib/serverAuth";
import { z } from "zod";
import { logActivity } from "@/lib/crmActivity";
import { notifyUser } from "@/lib/notifications";
import { sanitizeError } from "@/lib/sanitizeError";
import { isRoutedDealRecipient } from "@/lib/dealParty";
import { canTransitionWorkflow } from "@/lib/workflowStateMachines";
import { representationStatusUpdate } from "@/lib/brokerRepresentation";
import {
  isBrokerRepresentationDeal,
  mayAnswerBrokerRequest,
  representationStateForAnswer,
} from "@/lib/deals/delegationDisclosure";
import { createRateLimiter } from "@/lib/rateLimit";
import { clientIp } from "@/lib/clientIp";

export const checkDealPatchRate = createRateLimiter({
  limit: 60,
  windowMs: 60_000,
  maxKeys: 10_000,
});

// 'withdrawn' = the SENDER took their own pending request back (§40.15).
// Kept distinct from 'declined' on purpose: declined means the recipient said
// no, withdrawn means the sender changed their mind. Collapsing them would
// show an owner a "declined" badge for a decision they never made.
const schema = z.object({
  status: z.enum(["connected", "pending", "viewing_scheduled", "accepted", "closed", "declined", "reported", "withdrawn"]),
  });

// Statuses that end a conversation and therefore stamp closed_at.
const TERMINAL_STATUSES = ["closed", "declined", "reported", "withdrawn"];

export async function PATCH(request, { params }) {
  try {
    const { id: dealId } = await params;
    const userId = await resolveUserId(request);
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    if (!supabaseAdmin) {
      return NextResponse.json({ error: "Database service unavailable" }, { status: 503 });
    }

    let rawBody;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const parsed = schema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid data format" }, { status: 400 });
    }
    const { status } = parsed.data;

    const rate = checkDealPatchRate(clientIp(request) + ":" + userId);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Too many deal updates. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
      );
    }

    const { data: deal, error: dealError } = await supabaseAdmin
      .from("deals")
      .select("status, closed_at, property_id, buyer_id, broker_id, properties(owner_id)")
      .eq("id", dealId)
      .single();

    if (dealError || !deal) return NextResponse.json({ error: "Deal not found" }, { status: 404 });

    const isRoutedRecipient = await isRoutedDealRecipient(supabaseAdmin, dealId, userId);

    const isParty =
      deal.buyer_id === userId ||
      deal.broker_id === userId ||
      deal.properties?.owner_id === userId ||
      isRoutedRecipient;

    if (!isParty) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    // The recipient may answer with accept/decline; the buyer (sender) may only withdraw.
    // A free Open Gate request belongs strictly to its routed recipient. Property
    // ownership alone does not authorize answering a delegated operator or
    // broker's inbound request, and the buyer cannot accept their own send.
    if (["pending", "accepted", "declined", "connected", "viewing_scheduled"].includes(status)) {
      if (deal.buyer_id && deal.buyer_id === userId) {
        return NextResponse.json(
          { error: "Only the recipient may answer this inquiry. The sender may only withdraw." },
          { status: 403 },
        );
      }
      const { data: gateDeal, error: gateError } = await supabaseAdmin.from("deals")
        .select("open_gate_inbound").eq("id", dealId).single();
      const missingGateColumn = gateError?.code === "42703" || /does not exist|undefined_column/i.test(gateError?.message || "");
      if (gateError && !missingGateColumn) return NextResponse.json({ error: "Request authority unavailable" }, { status: 503 });
      if (gateDeal?.open_gate_inbound === true && !isRoutedRecipient) {
        return NextResponse.json({ error: "Only the routed recipient may answer this Open Gate request." }, { status: 403 });
      }
    }

    // Only the SENDER may withdraw, and only while the request is still
    // pending. Without this, a recipient could call PATCH {status:'withdrawn'}
    // and make it look as though the seeker walked away from their own
    // request — rewriting who ended the conversation. `isParty` above is not
    // enough here, because both sides are parties.
    if (status === "withdrawn") {
      if (deal.buyer_id !== userId) {
        return NextResponse.json(
          { error: "Only the person who sent this request can withdraw it." },
          { status: 403 },
        );
      }
      if (deal.status !== "pending") {
        return NextResponse.json(
          { error: "This request has already been answered and can no longer be withdrawn." },
          { status: 409 },
        );
      }
    }

    if (!canTransitionWorkflow("inquiry", deal.status, status)) {
      return NextResponse.json(
        { error: "Inquiry cannot move from " + deal.status + " to " + status },
        { status: 409 },
      );
    }

    // U-032 / A-134 — a broker↔owner request is answered only by the side that
    // did not start it, and answering it moves the representation. The inbox
    // reaches this route; before this it changed the deal and left the
    // representation 'pending', so an owner who accepted a broker from the inbox
    // got an accepted conversation and no broker on the listing.
    const representationState = isBrokerRepresentationDeal(deal)
      ? representationStateForAnswer(status)
      : null;
    if (representationState && !mayAnswerBrokerRequest(deal, userId)) {
      return NextResponse.json(
        { error: "Only the other side of this request can answer it." },
        { status: 403 },
      );
    }

    const updateData = { status };
    if (TERMINAL_STATUSES.includes(status)) {
       updateData.closed_at = new Date().toISOString();
    } else {
       updateData.closed_at = null;
    }

    const shouldAssignAcceptedRoutedBroker =
      status === "accepted" &&
      !isBrokerRepresentationDeal(deal) &&
      isRoutedRecipient &&
      userId !== deal.buyer_id &&
      userId !== deal.properties?.owner_id;
    if (shouldAssignAcceptedRoutedBroker) {
      updateData.broker_id = userId;
    }

    const { error: updateError } = await supabaseAdmin
      .from("deals")
      .update(updateData)
      .eq("id", dealId);

    if (updateError) {
      console.error("[DEALS API] Failed to update status:", updateError);
      return NextResponse.json({ error: "Failed to update status" }, { status: 500 });
    }

    if (shouldAssignAcceptedRoutedBroker) {
      try {
        const drr = supabaseAdmin.from("deal_routing_recipients");
        if (typeof drr?.delete === "function") {
          await drr.delete().eq("deal_id", dealId).eq("recipient_type", "broker").neq("recipient_id", userId);
        }
      } catch (pruneErr) {
        console.error("[DEALS API] Failed to prune non-winning routed brokers:", pruneErr);
      }
    }

    if (representationState) {
      const { error: representationError } = await supabaseAdmin
        .from("property_broker_representations")
        .update(representationStatusUpdate({ status: representationState }))
        .eq("property_id", deal.property_id)
        .eq("broker_id", deal.broker_id)
        .in("status", ["pending", "active"]);
      if (representationError) {
        console.error("[DEALS API] Representation state update failed:", representationError);
        try {
          await supabaseAdmin
            .from("deals")
            .update({ status: deal.status, closed_at: deal.closed_at ?? null })
            .eq("id", dealId);
        } catch (rollbackErr) {
          console.error("[DEALS API] Failed to roll back deal status:", rollbackErr);
        }
        return NextResponse.json(
          { error: "Deal status could not be updated because representation sync failed", retryable: true },
          { status: 503 },
        );
      }
    }

    // A-144 §16 audit: map status moves to analytics events so spend and
    // outcome are never conflated. Acceptance preserves the accepted thread
    // even if the originating signal/property later closes (invariant #8 —
    // enforced by never deleting accepted rows; see sweep which touches only
    // `pending`).
    const analytics_event =
      status === "accepted" ? "connect_accepted" : status === "declined" ? "connect_declined" : status === "reported" ? "connect_blocked" : null;
    await logActivity(supabaseAdmin, {
      dealId,
      propertyId: deal.property_id,
      activityType: "status_change",
      actorId: userId,
      metadata: { from: deal.status, to: status, ...(analytics_event ? { analytics_event } : {}) },
    });

    // GAP-113: Notify counterparty of deal status changes across all directions (inquiries, pitches, invites)
    const counterpartyId = userId === deal.buyer_id
      ? (deal.broker_id || deal.properties?.owner_id)
      : deal.buyer_id;

    if (counterpartyId && counterpartyId !== userId) {
      if (status === "accepted") {
        await notifyUser(supabaseAdmin, {
          userId: counterpartyId,
          title: "Deal request accepted",
          desc: "Your connection request was accepted.",
          propertyId: deal.property_id,
          notificationType: "deal_accepted",
        });
      } else if (status === "declined") {
        await notifyUser(supabaseAdmin, {
          userId: counterpartyId,
          title: "Deal request declined",
          desc: "Your connection request was declined.",
          propertyId: deal.property_id,
          notificationType: "deal_declined",
        });
      } else if (status === "connected") {
        await notifyUser(supabaseAdmin, {
          userId: counterpartyId,
          title: "Deal connected",
          desc: "Your connection has been established.",
          propertyId: deal.property_id,
          notificationType: "deal_connected",
        });
      }
    } else if (status === "withdrawn" && userId === deal.buyer_id) {
      let routedRecipientIds = [];
      try {
        const { data: routedRows } = await supabaseAdmin
          .from("deal_routing_recipients")
          .select("recipient_id")
          .eq("deal_id", dealId);
        routedRecipientIds = (routedRows || []).map((r) => r?.recipient_id).filter(Boolean);
      } catch {
        // Non-fatal if routing table is unavailable
      }
      const recipientIds = new Set(
        [deal.broker_id, deal.properties?.owner_id, ...routedRecipientIds].filter(
          (id) => id && id !== userId
        )
      );
      for (const recipientId of recipientIds) {
        await notifyUser(supabaseAdmin, {
          userId: recipientId,
          title: "Request withdrawn",
          desc: "A pending connection request was withdrawn by the sender.",
          propertyId: deal.property_id,
          notificationType: "deal_withdrawn",
        });
      }
    }

    return NextResponse.json({ success: true, status: updateData.status, ...(analytics_event ? { analytics_event } : {}) });
  } catch (err) {
    console.error("[DEALS API] Error:", err);
    return NextResponse.json({ error: sanitizeError(err) }, { status: 500 });
  }
}
