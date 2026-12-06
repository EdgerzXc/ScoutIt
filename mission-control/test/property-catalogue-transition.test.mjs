import assert from "node:assert/strict";
import test from "node:test";
import { applyCatalogueTransition, planCatalogueTransition } from "../src/lib/propertyCatalogueTransition.mjs";
import { approveCatalogueListing, canApproveCatalogueListing } from "../src/lib/propertyCatalogueApproval.mjs";
import { confirmHeldCatalogueRelease, heldIdentity, reviewHeldCatalogue } from "../src/lib/heldCataloguePolicy.mjs";
import { reservePublicationAccount } from "../src/lib/publicationAccount.mjs";
import { confirmOwnerPublicationRelease } from "../src/lib/ownerPublicationRelease.mjs";
import { checkStaffPublicationCapacity, publicationAccountCap, publicationPilotMode } from "../src/lib/staffPublicationCapacity.mjs";

test("staff capacity blocks an account's next listing and fails closed on allowance read errors", async () => {
  for (const failure of [null, "profile", "count"]) {
    const admin = {from(table) {
      const query = {select() {return query;}, eq() {return query;}, in() {return query;},
        async maybeSingle() {return {data: {role: "owner", subscription_tier: "starry"}, error: failure === "profile" ? {} : null};},
        then(resolve) {resolve({data: table === "properties" ? [{id: "existing"}] : [], error: failure === "count" ? {} : null});}};
      return query;
    }};
    const result = await checkStaffPublicationCapacity(admin, {id: "new", owner_id: "owner"}, {environment: {}});
    assert.equal(result.status, failure ? 503 : 409);
  }
});

test("staff publication preserves broker quotas, explicit pilot access and enforcement precedence", async () => {
  assert.equal(publicationAccountCap({role: "broker", subscription_tier: "solar"}), 15);
  assert.equal(publicationAccountCap({role: "owner", subscription_tier: "solar"}), 5);
  assert.equal(publicationPilotMode({}, {pilot_zero_paywall: true}), true);
  assert.equal(publicationPilotMode({}, {pilot_zero_paywall: true, monetization_enforced: true}), false);
  const unused = {from() {throw new Error("Unowned staff content has no owner allowance");}};
  assert.equal((await checkStaffPublicationCapacity(unused, {owner_id: null})).ok, true);
});

test("account hold release rechecks provider evidence after the shared cache purge", async () => {
  const calls = [];
  const evidence = { preview: { hash: "reviewed" }, snapshot: { epoch: 1 }, records: { listing: { recordId: "recKnown", slug: "known", approved: false }, former: null } };
  const result = await confirmOwnerPublicationRelease({
    reviewHash: "reviewed",
    review: async () => { calls.push("review"); return evidence; },
    purge: async (options) => { calls.push("purge"); assert.deepEqual(options, { withdrawal: true }); return { purged: true }; },
    release: async (latest) => { calls.push("release"); assert.equal(latest, evidence); return true; },
  });
  assert.ok(result.message);
  assert.deepEqual(calls, ["review", "purge", "review", "release"]);
});

test("changed evidence and an unconfirmed cache purge keep the account hold", async () => {
  for (const failure of ["before", "cache", "after"]) {
    let reads = 0, releases = 0;
    const result = await confirmOwnerPublicationRelease({
      reviewHash: "reviewed",
      review: async () => ({ preview: { hash: failure === "before" || (failure === "after" && reads++ > 0) ? null : "reviewed" }, records: {} }),
      purge: async () => ({ purged: failure !== "cache" }),
      release: async () => { releases++; return true; },
    });
    assert.ok(result.error, failure); assert.equal(releases, 0, failure);
  }
});

test("a busy account cannot start another staff publication", async () => {
  const result = await reservePublicationAccount({rpc: async () => ({data: "busy"})}, {ownerId: "owner", propertyId: "listing"});
  assert.equal(result.ok, false); assert.equal(result.status, 409);
});

test("staff publication checkpoints retain the known provider identity and reject a lost lease", async () => {
  const calls = [];
  let valid = true;
  const admin = {async rpc(name, args) { calls.push([name, args]); return {data: name === "begin_owner_publication" ? "reserved" : valid}; }};
  const {lease} = await reservePublicationAccount(admin, {ownerId: "owner", propertyId: "listing"});
  await lease.update("start", {stage: "prepare"});
  await lease.update("checkpoint", {recordId: "recKnown", slug: "known"});
  await lease.update("checkpoint", {stage: "activate", recordId: undefined});
  assert.equal(calls.at(-1)[1].p_record_id, "recKnown"); assert.equal(calls.at(-1)[1].p_slug, "known");
  valid = false;
  await assert.rejects(lease.update("checkpoint", {stage: "rollback"}), /could not be confirmed/);
});

const row = {
  id: "listing-1",
  owner_id: "owner-1",
  title: "Fixture Tower",
  slug: "draft-slug",
  canonical_slug: "fixture-tower",
  publication_external_record_id: "recFixtureTower",
  lifecycle_state: "live",
  pipeline_status: "approved",
  moderation_status: "approved",
  publication_sync_state: null,
  publication_sync_attempt_id: null,
  quietly_open_to_offers: false,
};

function fixture(current, { loseCommit = false, providerFailure = false, refuseIntent = false } = {}) {
  const events = [];
  const state = { ...current };
  const admin = { from: () => ({
    select() { return { eq: () => ({ maybeSingle: async () => ({ data: { ...state } }) }) }; },
    update(values) {
      const filters = new Map();
      const query = {
        eq(key, value) { filters.set(key, value); return query; },
        is(key, value) { filters.set(key, value); return query; },
        select() { return query; },
        async maybeSingle() {
          if ([...filters].some(([key, value]) => (state[key] ?? null) !== value)) return { data: null };
          const kind = values.pipeline_status || values.publication_sync_state;
          events.push(kind);
          if (loseCommit && values.pipeline_status) return { data: null };
          Object.assign(state, values);
          return { data: { ...state } };
        },
      };
      return query;
    },
  }) };
  const apply = (plan) => applyCatalogueTransition({
    admin, plan,
    recordIntent: async () => {
      events.push("audit");
      if (refuseIntent) throw new Error("Audit unavailable");
    },
    withdraw: async (binding) => {
      assert.deepEqual(binding, { slug: row.canonical_slug, recordId: row.publication_external_record_id });
      events.push("provider");
      if (providerFailure) throw new Error("Provider unconfirmed");
      return { purged: false };
    },
    recordFailure: async (detail) => {
      events.push("failure");
      assert.equal(detail.holdConfirmed, true);
      assert.equal(detail.providerConfirmed, !providerFailure);
    },
  });
  return { admin, state, apply, events };
}

test("requires the dedicated binding and protects suspended, removed or held rows", () => {
  for (const patch of [
    { publication_external_record_id: null, details: { airtable_record_id: "recFixtureTower" } },
    { publication_sync_state: "pending" },
    { lifecycle_state: "staff_suspended" },
    { permanently_removed_at: "2026-12-03" },
  ]) {
    assert.ok(planCatalogueTransition({ ...row, ...patch }, "archive", "Review").error);
  }
});

test("reserves the live listing, confirms provider removal, then records archive", async () => {
  const { apply, state, events } = fixture(row);
  const result = await apply(planCatalogueTransition(row, "archive", "Review"));
  assert.equal(result.publicCachePending, true);
  assert.equal(state.pipeline_status, "archived");
  assert.equal(state.canonical_slug, row.canonical_slug);
  assert.equal(state.publication_sync_attempt_id, null);
  assert.deepEqual(events, ["audit", "pending", "provider", "archived"]);
});

test("keeps a live listing in review when the provider cannot confirm rejection", async () => {
  const { apply, state, events } = fixture(row, { providerFailure: true });
  const result = await apply(planCatalogueTransition(row, "reject", "Review"));
  assert.equal(result.reconciliationRequired, true);
  assert.equal(state.pipeline_status, "approved");
  assert.equal(state.publication_sync_state, "reconciliation_required");
  assert.deepEqual(events, ["audit", "pending", "provider", "reconciliation_required", "failure"]);
});

test("keeps the provider withdrawal when the guarded private archive loses the row comparison", async () => {
  const { apply, state, events } = fixture(row, { loseCommit: true });
  const result = await apply(planCatalogueTransition(row, "archive", "Review"));
  assert.equal(result.publicCachePending, true);
  assert.equal(result.reconciliationRequired, true);
  assert.equal(state.publication_sync_error, "staff_queue_write_unconfirmed");
  assert.deepEqual(events, ["audit", "pending", "provider", "archived", "reconciliation_required", "failure"]);
});

test("restores a historically published listing to pending while keeping Airtable private", async () => {
  const archived = { ...row, pipeline_status: "archived", moderation_status: "archived", lifecycle_state: "off_market" };
  const { apply, state, events } = fixture(archived);
  assert.equal((await apply(planCatalogueTransition(archived, "restore", null))).success, true);
  assert.deepEqual(events, ["audit", "pending", "provider", "pending"]);
  assert.equal(state.archived_at, null);
  assert.equal(state.canonical_slug, row.canonical_slug);
});

test("archives a never-published draft with no provider calls, after audit intent", async () => {
  const draft = { id: row.id, slug: "private-slug", pipeline_status: "draft", lifecycle_state: "draft" };
  const { apply, events } = fixture(draft);
  assert.equal((await apply(planCatalogueTransition(draft, "archive", "Review"))).success, true);
  assert.deepEqual(events, ["audit", "archived"]);
});

test("stops before the first write if staff audit intent is unavailable", async () => {
  const { apply, events } = fixture(row, { refuseIntent: true });
  await assert.rejects(apply(planCatalogueTransition(row, "archive", "Review")), /Audit unavailable/);
  assert.deepEqual(events, ["audit"]);
});

const pending = {
  ...row, lifecycle_state: "draft", moderation_status: "pending", pipeline_status: "pending",
  canonical_slug: null, publication_external_record_id: null,
  details: { seo_title: "Prepared search title" },
};
const staged = { id: "recNewRoom", fields: { Slug: "new-room" } };

function approvalFixture(property = pending, { reserved = false, loseCommit = false, failActivation = false } = {}) {
  const { admin, state, events } = fixture(property, { loseCommit });
  const provider = {
    async stage(listing) { assert.equal(listing.seo_title, "Prepared search title"); events.push("stage"); return staged; },
    async isReserved() { events.push("address"); return reserved; },
    async activate(binding) {
      assert.equal(state.publication_external_record_id, binding.recordId);
      events.push("activate");
      if (failActivation) {
        const error = new Error("The provider record is already public");
        error.code = "AIRTABLE_APPROVAL_PREFLIGHT";
        throw error;
      }
    },
    async remove(recordId) { assert.equal(recordId, staged.id); events.push("remove"); },
    async withdraw() { events.push("withdraw"); return { purged: true }; },
    async refresh(options) { events.push(options?.withdrawal ? "withdrawal-purge" : "refresh"); return { purged: false }; },
  };
  const approve = () => approveCatalogueListing({
    admin, property, provider,
    recordIntent: async () => events.push("audit"),
    recordFailure: async () => events.push("failure"),
  });
  return { state, events, approve };
}

test("first approval stages private metadata and commits only the provider-confirmed identity", async () => {
  const { state, events, approve } = approvalFixture();
  const result = await approve();
  assert.deepEqual(result, { success: true, slug: "new-room", recordId: staged.id, publicCachePending: true });
  assert.equal(state.canonical_slug, "new-room");
  assert.equal(state.publication_external_record_id, staged.id);
  assert.ok(events.indexOf("audit") < events.indexOf("stage"));
  assert.ok(events.indexOf("address") < events.indexOf("activate"));
  assert.ok(events.indexOf("activate") < events.indexOf("approved"));
});

test("a reserved computed address never reaches activation", async () => {
  const { state, events, approve } = approvalFixture(pending, { reserved: true });
  const result = await approve();
  assert.equal(result.error, "This public address is already reserved.");
  assert.ok(events.includes("remove"));
  assert.ok(!events.includes("activate"));
  assert.equal(state.publication_sync_state, null);
});

test("restore approval uses the existing identity and preserves the locked address", async () => {
  const { state, events, approve } = approvalFixture({
    ...pending, publication_external_record_id: row.publication_external_record_id, canonical_slug: row.canonical_slug,
  });
  assert.equal((await approve()).success, true);
  assert.equal(state.canonical_slug, row.canonical_slug);
  assert.ok(!events.includes("stage"));
});

test("a failed restore preflight does not withdraw an already-public record", async () => {
  const { state, events, approve } = approvalFixture({
    ...pending, publication_external_record_id: row.publication_external_record_id, canonical_slug: row.canonical_slug,
  }, { failActivation: true });
  assert.equal((await approve()).reconciliationRequired, true);
  assert.equal(state.publication_sync_state, "reconciliation_required");
  assert.ok(!events.includes("withdraw"));
});

test("a missed first approval commit removes the exact staged record and purges withdrawal snapshots", async () => {
  const { state, events, approve } = approvalFixture(pending, { loseCommit: true });
  const result = await approve();
  assert.equal(result.reconciliationRequired, false);
  assert.equal(state.pipeline_status, "pending");
  assert.equal(state.publication_external_record_id, null);
  assert.ok(events.indexOf("remove") < events.indexOf("withdrawal-purge"));
});

test("a live card or an unapproved private draft cannot start the approval operation", async () => {
  assert.equal(canApproveCatalogueListing(row), false);
  assert.equal(canApproveCatalogueListing({ ...pending, pipeline_status: "draft" }), false);
  const { events, approve } = approvalFixture(row);
  assert.match((await approve()).error, /active pending submission/);
  assert.deepEqual(events, []);
});

const held = {
  ...pending,
  publication_sync_state: "reconciliation_required",
  publication_sync_attempt_id: "20000000-0000-4000-8000-000000000001",
  publication_sync_error: "staff_approval_unconfirmed",
  publication_external_record_id: staged.id,
  publication_external_slug: staged.fields.Slug,
};
const evidenceFor = (record) => ({ tableId: "tblFixture", baseId: "appFixture", sample: false, duplicate: false, record });

function reviewed(row, record) {
  const identity = heldIdentity(row);
  const evidence = evidenceFor(record);
  return { ...evidence, identity, row, review: reviewHeldCatalogue(row, identity, evidence) };
}

test("held review distinguishes a private provisional record from an aligned published record", () => {
  assert.equal(reviewed(held, staged).review.discardStage, true);
  assert.equal(reviewed(held, null).review.discardStage, false);
  const live = { ...held, ...row, publication_sync_state: "reconciliation_required", publication_sync_attempt_id: held.publication_sync_attempt_id };
  const record = { id: row.publication_external_record_id, fields: { Slug: row.canonical_slug, Approved_For_ScoutIt: true } };
  assert.equal(reviewed(live, record).review.discardStage, false);
  assert.match(reviewed(live, null).review.error, /could not be found/);
  assert.match(reviewed(live, { ...record, fields: { Slug: row.canonical_slug } }).review.error, /disagree/);
});

test("pending, unbound and retained sample cases have no release evidence", () => {
  assert.match(heldIdentity({ ...held, publication_sync_state: "pending" }).error, /still pending/);
  assert.match(heldIdentity({ ...held, publication_external_record_id: null }).error, /No exact/);
  const identity = heldIdentity(held);
  assert.match(reviewHeldCatalogue(held, identity, { ...evidenceFor(staged), sample: true }).error, /does not match/);
  assert.match(reviewHeldCatalogue(held, identity, { ...evidenceFor(staged), duplicate: true }).error, /does not match/);
});

test("release audits the reviewed private stage, verifies deletion and cache refresh, then clears the hold", async () => {
  let stage = staged;
  const events = [];
  const result = await confirmHeldCatalogueRelease({
    review: async () => reviewed(held, stage),
    fingerprint: reviewed(held, stage).review.fingerprint,
    recordIntent: async () => { events.push("intent"); return "audit-1"; },
    discard: async (selected) => { assert.equal(selected.identity.recordId, staged.id); stage = null; events.push("discard"); },
    purge: async (options) => { assert.equal(options.withdrawal, true); events.push("purge"); return { purged: true }; },
    release: async (after) => { assert.equal(after.record, null); events.push("release"); return true; },
    recordCompletion: async (intent) => { assert.equal(intent, "audit-1"); events.push("complete"); },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(events, ["intent", "discard", "purge", "release", "complete"]);
});

test("failed cache refresh or a changed Supabase row cannot release the hold", async () => {
  for (const changed of [false, true]) {
    let reads = 0;
    const result = await confirmHeldCatalogueRelease({
      fingerprint: reviewed(held, null).review.fingerprint,
      review: async () => reviewed(++reads > 1 ? { ...held, title: "Changed title" } : held, null),
      recordIntent: async () => "audit-1",
      discard: async () => assert.fail("No stage to discard"),
      purge: async () => ({ purged: changed }),
      release: async () => assert.fail("Hold must stay in place"),
      recordCompletion: async () => assert.fail("No completion expected"),
    });
    assert.match(result.error, /hold is still in place/);
  }
});

test("a stale fingerprint stops before logging intent or contacting the provider to mutate", async () => {
  const result = await confirmHeldCatalogueRelease({
    fingerprint: "stale",
    review: async () => reviewed(held, staged),
    recordIntent: async () => assert.fail("No write expected"),
  });
  assert.match(result.error, /evidence changed/);
});
