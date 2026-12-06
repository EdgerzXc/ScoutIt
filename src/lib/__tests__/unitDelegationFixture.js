import {expect} from "vitest";

export const ids = {
  property: "30000000-0000-4000-8000-000000000001",
  deal: "60000000-0000-4000-8000-000000000001",
  unit: "40000000-0000-4000-8000-000000000001",
  second: "40000000-0000-4000-8000-000000000002",
};

export const state = {};

export function reset() {
  const unit = {
    property_id: ids.property,
    operator_id: null,
    name: "Suite",
    sort_order: 0,
    updated_at: "2026-12-01T00:00:00.000Z",
    details: {keep: "unit"},
  };
  Object.assign(state, {
    actor: "owner",
    lease: null,
    calls: [],
    writes: [],
    settings: {},
    properties: [{
      id: ids.property,
      owner_id: "owner",
      title: "Delegation fixture",
      pipeline_status: "approved",
      lifecycle_state: "live",
      canonical_slug: "fixture",
      publication_external_record_id: "recFixture",
      details: {private_fact: "must not return"},
      publication_sync_state: null,
      publication_sync_attempt_id: null,
      publication_sync_started_at: null,
      publication_sync_error: null,
    }],
    deals: [{
      id: ids.deal,
      property_id: ids.property,
      buyer_id: "operator",
      broker_id: null,
      unit_id: null,
      status: "pending",
      pitch_message: "Operate",
      sender_anonymous: false,
      expires_at: "2027-01-01T00:00:00.000Z",
      routing_snapshot: [],
      created_at: "2026-12-01T00:00:00.000Z",
    }],
    property_units: [
      {...unit, id: ids.unit},
      {...structuredClone(unit), id: ids.second, name: "Suite B", sort_order: 1},
    ],
    user_profiles: [{
      id: "operator",
      role: "owner",
      active_roles: ["owner", "operator"],
      display_name: "Private operator name",
      is_profile_public: false,
    }],
    crm_activity_log: [{
      id: "request-event",
      deal_id: ids.deal,
      property_id: ids.property,
      actor_id: "operator",
      activity_type: "operator_request",
    }],
    property_lifecycle_events: [],
  });
}

const clone = value => structuredClone(value);

export const service = {
  async rpc(name, args) {
    state.calls.push([name, clone(args)]);
    if (name === "begin_owner_publication") {
      if (state.settings.changeOnAdmission) Object.assign(state.properties[0], state.settings.changeOnAdmission);
      if (state.settings.admission) return {data: state.settings.admission};
      if (state.lease) return {data: state.lease.state === "held" ? "reconciliation_required" : "busy"};
      state.lease = {attempt: args.p_attempt, state: "checking"};
      return {data: "reserved"};
    }
    if (name === "update_owner_publication_attempt") {
      expect(state.lease.attempt).toBe(args.p_attempt);
      if (args.p_action === "release") {
        if (state.settings.releaseFailure) return {data: false};
        state.lease = null;
      } else {
        state.lease.state = args.p_action === "hold" ? "held" : "writing";
      }
      return {data: true};
    }
    if (name === "apply_unit_delegation") {
      if (args.p_check_only) {
        if (state.settings.rpcMissing) return {error: {message: "Could not find the function public.apply_unit_delegation"}};
        return {data: {ready: true, version: 1}};
      }
      expect(state.lease?.state).toBe("writing");
      expect(state.lease?.attempt).toBe(args.p_account_attempt);
      expect(state.properties[0].publication_sync_state).toBe("pending");
      expect(state.properties[0].publication_sync_attempt_id).toBe(args.p_attempt);
      if (state.settings.rpcFailure) return {error: {message: "Synthetic apply_unit_delegation RPC failure"}};

      const deal = state.deals.find(row => row.id === args.p_deal?.id);
      if (!deal) return {error: {message: "DELEGATION_REQUEST_CHANGED"}};
      if (args.p_action === "decline") {
        deal.status = state.settings.readbackMismatch ? "pending" : "declined";
        state.crm_activity_log.push({
          id: `act-${state.crm_activity_log.length + 1}`,
          deal_id: deal.id,
          property_id: deal.property_id,
          activity_type: "delegation_declined",
          actor_id: args.p_actor,
        });
        state.writes.push({rpc: "apply_unit_delegation", action: "decline", dealId: deal.id});
        return {
          data: {
            version: 1,
            action: "decline",
            propertyId: deal.property_id,
            dealId: deal.id,
            attempt: args.p_attempt,
            operatorId: deal.buyer_id,
            delegatedUnitIds: [],
            siblingDealIds: [],
            units: [],
          },
        };
      }

      const stamp = "2026-12-06T00:00:00.000Z";
      for (const unitId of args.p_selected) {
        const unit = state.property_units.find(row => row.id === unitId);
        if (!unit) return {error: {message: "DELEGATION_INVENTORY_CHANGED"}};
        unit.operator_id = deal.buyer_id;
        unit.updated_at = stamp;
      }
      deal.unit_id = args.p_selected[0];
      deal.status = state.settings.readbackMismatch ? "pending" : "accepted";

      for (let index = 0; index < args.p_siblings.length; index++) {
        const siblingId = args.p_siblings[index];
        state.deals.push({
          id: siblingId,
          property_id: deal.property_id,
          buyer_id: deal.buyer_id,
          broker_id: deal.broker_id,
          unit_id: args.p_selected[index + 1],
          status: state.settings.siblingMismatch ? "pending" : "accepted",
          pitch_message: deal.pitch_message,
          expires_at: deal.expires_at,
          routing_snapshot: deal.routing_snapshot,
          sender_anonymous: deal.sender_anonymous,
        });
      }
      state.crm_activity_log.push({
        id: `act-${state.crm_activity_log.length + 1}`,
        deal_id: deal.id,
        property_id: deal.property_id,
        activity_type: "delegation_accepted",
        actor_id: args.p_actor,
      });
      state.writes.push({
        rpc: "apply_unit_delegation",
        action: "accept",
        dealId: deal.id,
        selected: clone(args.p_selected),
        siblings: clone(args.p_siblings),
      });
      const receiptUnits = clone(state.property_units);
      if (state.settings.inventoryReceiptMismatch && receiptUnits[0]) {
        receiptUnits[0].name = "Mismatched unit receipt";
      }
      return {
        data: {
          version: 1,
          action: "accept",
          propertyId: deal.property_id,
          dealId: deal.id,
          attempt: args.p_attempt,
          operatorId: deal.buyer_id,
          delegatedUnitIds: clone(args.p_selected),
          siblingDealIds: clone(args.p_siblings),
          units: receiptUnits,
        },
      };
    }
    throw new Error(`Unexpected RPC ${name}`);
  },

  from(table) {
    let patch, inserted, completed;
    const filters = [];
    const matches = row => filters.every(([key, value, op]) => op === "in"
      ? value.includes(row[key])
      : key === "details" && typeof value === "string"
        ? JSON.stringify(row.details) === value
        : (row[key] ?? null) === (value ?? null));
    const run = async () => {
      if (completed) return completed;
      if (inserted) {
        if (table === "property_lifecycle_events" && state.settings.intentFailure && inserted.reason?.endsWith("_intent")) {
          completed = {error: {message: "Synthetic intent audit failure"}};
          return completed;
        }
        const values = (Array.isArray(inserted) ? inserted : [inserted]).map((value, index) => ({id: `event-${index}`, ...value}));
        state.writes.push({table, inserted: clone(inserted)});
        state[table].push(...clone(values));
        completed = {data: values};
      } else {
        const rows = (state[table] || []).filter(matches);
        if (patch) {
          if (table === "properties" && patch.publication_sync_state === null && state.settings.finalizeFailure) {
            completed = {error: {message: "Synthetic finalize failure"}};
            return completed;
          }
          if (table === "properties" && patch.publication_sync_state === "pending" && state.settings.lostReservationReceipt) {
            completed = {error: {message: "Synthetic reservation receipt loss"}};
            return completed;
          }
          state.writes.push({table, patch: clone(patch), filters: clone(filters)});
          for (const row of rows) Object.assign(row, patch);
        }
        completed = {data: rows.map(clone)};
      }
      return completed;
    };
    const query = {
      select: () => query,
      eq(key, value) {filters.push([key, value]); return query;},
      is(key, value) {filters.push([key, value]); return query;},
      in(key, value) {filters.push([key, value, "in"]); return query;},
      order: () => query,
      limit: () => query,
      update(value) {patch = value; return query;},
      insert(value) {inserted = value; return query;},
      async single() {const result = await run(); return {...result, data: result.data?.[0] ?? null};},
      async maybeSingle() {return query.single();},
      then(resolve, reject) {return run().then(resolve, reject);},
    };
    return query;
  },
};

export const request = (action = "accept", unitIds = [ids.unit]) => new Request("http://localhost/api/dashboard/units/delegate", {
  method: "POST",
  headers: {Authorization: "Bearer synthetic-token", "Content-Type": "application/json"},
  body: JSON.stringify({dealId: ids.deal, action, unitIds}),
});
