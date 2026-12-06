import {NextResponse} from "next/server";
import {z} from "zod";
import {supabaseAdmin} from "@/lib/supabaseAdmin";
import {resolveUserId} from "@/lib/serverAuth";
import {applyUnitDelegation, isUnitDelegationRequest} from "@/lib/unitDelegationEdit";
import {notifyAttachedBrokers, notifyUser} from "@/lib/notifications";
import {canRevealCounterpartyIdentity} from "@/lib/identityDisclosure";
import {sanitizeError} from "@/lib/sanitizeError";

const json = (body, status = 200) => NextResponse.json(body, {status, headers: {"Cache-Control": "private, no-store"}});
const bodySchema = z.object({dealId: z.string().uuid(), unitIds: z.array(z.string().uuid()).max(200).optional().default([]),
  action: z.enum(["accept", "decline"]).default("accept")});

export async function GET(request) {
  try {
    const actorId = await resolveUserId(request);
    if (!actorId) return json({error: "Unauthorized: Invalid session"}, 401);
    if (!supabaseAdmin) return json({error: "Delegation is temporarily unavailable."}, 503);
    const parsed = z.string().uuid().safeParse(new URL(request.url).searchParams.get("propertyId"));
    if (!parsed.success) return json({error: "Invalid property selection."}, 400);
    const propertyRead = await supabaseAdmin.from("properties").select("id, owner_id, publication_sync_state, publication_sync_attempt_id").eq("id", parsed.data).maybeSingle();
    const property = propertyRead.data;
    if (propertyRead.error || !property) return json({error: "Property not found."}, 404);
    if (property.owner_id !== actorId) return json({error: "Only the current owner can view these requests."}, 403);
    const [dealRead, activityRead] = await Promise.all([
      supabaseAdmin.from("deals").select("id, property_id, buyer_id, pitch_message, created_at, unit_id, status, sender_anonymous, expires_at")
        .eq("property_id", property.id).in("status", ["pending", "connected"]).order("created_at", {ascending: false}),
      supabaseAdmin.from("crm_activity_log").select("deal_id, actor_id").eq("property_id", property.id).eq("activity_type", "operator_request"),
    ]);
    if (dealRead.error || activityRead.error) return json({error: "Could not confirm the delegation queue. Reload your requests."}, 503);
    const deals = dealRead.data || [], applicantIds = [...new Set(deals.map(deal => deal.buyer_id).filter(Boolean))];
    const profiles = applicantIds.length ? await supabaseAdmin.from("user_profiles").select("id, display_name, role, active_roles, is_profile_public").in("id", applicantIds) : {data: []};
    if (profiles.error) return json({error: "Could not verify the applicants. Reload your requests."}, 503);
    const byId = new Map((profiles.data || []).map(profile => [profile.id, profile]));
    const requests = deals.filter(deal => deal.buyer_id && deal.buyer_id !== actorId && isUnitDelegationRequest(deal, byId.get(deal.buyer_id),
      activityRead.data?.some(event => event.deal_id === deal.id && event.actor_id === deal.buyer_id)));
    const unitIds = [...new Set(requests.map(deal => deal.unit_id).filter(Boolean))];
    const names = unitIds.length ? await supabaseAdmin.from("property_units").select("id, name").eq("property_id", property.id).in("id", unitIds) : {data: []};
    if (names.error) return json({error: "Could not confirm requested units. Reload your requests."}, 503);
    const unitNames = new Map((names.data || []).map(unit => [unit.id, unit.name]));
    return json({reviewRequired: Boolean(property.publication_sync_state || property.publication_sync_attempt_id), requests: requests.map(deal => {
      const profile = byId.get(deal.buyer_id), reveal = canRevealCounterpartyIdentity({dealStatus: "pending",
        counterpartyIsPublic: profile?.is_profile_public === true, senderAnonymous: deal.sender_anonymous === true});
      return {dealId: deal.id, ...(reveal ? {operatorId: deal.buyer_id} : {}), operatorDisplayName: reveal ? profile?.display_name || "An operator" : "An operator",
        message: deal.pitch_message, createdAt: deal.created_at, requestedUnitId: deal.unit_id || null,
        requestedUnitName: deal.unit_id ? unitNames.get(deal.unit_id) || "Requested unit" : null};
    })});
  } catch (error) {
    console.error("[DELEGATION API] Queue unavailable:", error);
    return json({error: sanitizeError(error)}, 503);
  }
}

export async function POST(request) {
  try {
    const actorId = await resolveUserId(request);
    if (!actorId) return json({error: "Unauthorized: Invalid session"}, 401);
    if (!supabaseAdmin) return json({error: "Delegation is temporarily unavailable."}, 503);
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({error: "Invalid delegation response."}, 400);
    const {dealId, unitIds, action} = parsed.data;
    if (new Set(unitIds).size !== unitIds.length) return json({error: "Each unit can appear only once."}, 400);
    const dealRead = await supabaseAdmin.from("deals").select("id, property_id").eq("id", dealId).maybeSingle();
    if (dealRead.error || !dealRead.data) return json({error: "Delegation request not found."}, 404);
    const parentRead = await supabaseAdmin.from("properties").select("*").eq("id", dealRead.data.property_id).maybeSingle();
    const property = parentRead.data;
    if (parentRead.error || !property) return json({error: "Property not found."}, 404);
    if (property.owner_id !== actorId) return json({error: "Only the current owner can respond to this request."}, 403);
    const result = await applyUnitDelegation({admin: supabaseAdmin, initial: property, actorId, dealId, action, unitIds});
    if (result.body.success) {
      const accepted = action === "accept";
      const notifyApplicant = async () => {
        const receipt = await notifyUser(supabaseAdmin, {userId: result.recipientId,
        title: accepted ? "Delegation request accepted" : "Delegation request declined",
        desc: accepted ? `The owner delegated ${result.body.delegatedUnitIds.length} unit(s) in "${property.title}" to you.`
          : `The owner declined the unit delegation request for "${property.title}".`,
        propertyId: property.id, notificationType: accepted ? "delegation_accepted" : "delegation_declined"});
        if (receipt !== true) throw new Error("Applicant notification is unconfirmed");
      };
      const notices = [notifyApplicant()];
      if (accepted && property.pipeline_status === "approved") notices.push(notifyAttachedBrokers(supabaseAdmin, {propertyId: property.id,
        title: "Units delegated to an operator", desc: `${result.body.delegatedUnitIds.length} unit(s) in "${property.title}" are now delegated.`,
        notificationType: "property_changed", excludeUserId: actorId}));
      const settled = await Promise.allSettled(notices);
      if (settled.some(result => result.status === "rejected")) result.body.warning = [result.body.warning,
        "Your response was saved. A notification could not be confirmed."].filter(Boolean).join(" ");
    }
    return json(result.body, result.status);
  } catch (error) {
    console.error("[DELEGATION API] Response unavailable:", error);
    return json({error: sanitizeError(error)}, 503);
  }
}
