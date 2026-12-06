import {expect} from "vitest";
export const propertyId = "30000000-0000-4000-8000-000000000001";
export const unitId = "40000000-0000-4000-8000-000000000001";
export const state = {};
export function reset(mode = "owner") {
  Object.assign(state, {actor: mode === "operator" ? "operator" : "owner", lease: null, calls: [], writes: [], events: [], settings: {}, reads: 0,
    row: {id: propertyId, owner_id: "owner", title: "Fixture", canonical_slug: "fixture", publication_external_record_id: "recFixture",
      pipeline_status: "approved", lifecycle_state: "live", details: {private_fact: "do not expose"},
      publication_sync_state: null, publication_sync_attempt_id: null, publication_sync_started_at: null, publication_sync_error: null},
    units: [{id: unitId, property_id: propertyId, operator_id: mode === "operator" ? "operator" : null,
      name: "Suite", size_sqm: 100, floor: "2", features: [], photos: [], image: "", price: "",
      sort_order: 0, details: {}, subdivision_scenarios: [], availability_status: "available", unit_category: null, listing_purpose: null,
      updated_at: "2026-12-01T00:00:00.000Z"}],
  });
}
const clone = value => structuredClone(value);
export const service = {
  async rpc(name, args) {
    state.calls.push([name, args]);
    if (name === "begin_owner_publication") {
      expect(args.p_owner).toBe("owner");
      if (state.settings.changeOnAdmission) Object.assign(state.row, state.settings.changeOnAdmission);
      if (state.settings.admission) return {data: state.settings.admission};
      if (state.lease) return {data: state.lease.state === "held" ? "reconciliation_required" : "busy"};
      state.lease = {attempt: args.p_attempt, state: "checking"}; return {data: "reserved"};
    }
    expect(name).toBe("update_owner_publication_attempt"); expect(state.lease.attempt).toBe(args.p_attempt);
    if (args.p_action === "start") state.lease.state = "writing";
    if (args.p_action === "hold") {expect(state.lease.state).toBe("writing"); state.lease.state = "held";}
    if (args.p_action === "release") {
      if (state.settings.releaseFailure) return {data: false};
      state.lease = null;
    }
    return {data: true};
  },
  from(table) {
    let patch, inserted, deleting = false, selection, completed;
    const filters = [];
    const matches = row => filters.every(([key, value, op]) => op === "in" ? value.includes(row[key])
      : key === "details" && typeof value === "string" ? JSON.stringify(row.details) === value : (row[key] ?? null) === (value ?? null));
    const finish = async () => {
      if (table === "property_lifecycle_events") {
        state.events.push(clone(inserted));
        return state.settings.intentFailure && inserted.reason.endsWith("_intent") ? {error: true} : {data: [{id: "audit"}]};
      }
      if (table === "user_profiles") return {data: []};
      const rows = table === "properties" ? [state.row] : state.units;
      if (patch || inserted || deleting) {
        if (table === "property_units") {
          expect(state.lease?.state).toBe("writing"); expect(state.row.publication_sync_state).toBe("pending");
        }
        state.writes.push({table, patch: patch && clone(patch), inserted: inserted && clone(inserted), deleting, filters: clone(filters)});
      }
      if (inserted) {
        state.units.push(...clone(inserted));
        if (state.settings.lostInsert) return {error: true};
        return {data: [...inserted].reverse().map(clone)};
      }
      const found = rows.filter(matches);
      if (deleting) {
        state.units = state.units.filter(row => !found.includes(row));
        return state.settings.lostDelete ? {error: true} : {data: found.map(clone)};
      }
      if (patch) {
        if (table === "properties" && patch.publication_sync_state === null && state.settings.finalizeFailure) return {error: true};
        if (table === "property_units" && state.settings.emptyUpdate) return {data: []};
        for (const row of found) Object.assign(row, patch);
        if (table === "properties" && patch.publication_sync_state === "pending" && state.settings.changeBeforeWrite) Object.assign(state.units[0], state.settings.changeBeforeWrite);
        if (table === "property_units" && state.settings.lostUpdate) return {error: true};
        return {data: found.map(row => ({...clone(row), ...(table === "property_units" && state.settings.wrongReceipt ? {name: "Wrong receipt"} : {})}))};
      }
      if (table === "property_units" && selection === "*") {
        state.reads++;
        if (state.reads >= 3 && state.settings.readbackFailure) return {error: true};
      }
      return {data: found.map(clone)};
    };
    const run = () => completed ||= finish();
    const query = {select(value = "*") {selection = value; return query;},
      eq(key, value) {filters.push([key, value]); return query;}, is(key, value) {filters.push([key, value]); return query;},
      in(key, value) {filters.push([key, value, "in"]); return query;}, order: () => query,
      update(value) {patch = value; return query;}, insert(value) {inserted = value; return query;}, delete() {deleting = true; return query;},
      async maybeSingle() {const result = await run(); return {...result, data: result.data?.[0] ?? null};},
      async single() {return query.maybeSingle();}, then(resolve, reject) {return run().then(resolve, reject);},
    }; return query;
  },
};
export const request = (units = [{id: unitId, name: "Edited", details: {description: "<b>Fitted</b>"}}]) => new Request("http://localhost/api/dashboard/units", {
  method: "POST", body: JSON.stringify({propertyId, units}),
});
