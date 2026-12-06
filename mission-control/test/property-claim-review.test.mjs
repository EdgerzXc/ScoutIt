import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { reviewPropertyClaim } from "../src/lib/claimReview.mjs";

import {
  CLAIM_STATUSES,
  DECISION_REASON_CODES,
  NOT_YET_A_CLAIM,
  OPEN_CLAIM_STATUSES,
  REVIEW_TRANSITIONS,
  canTransition,
  describeConflict,
  validateDecision,
} from "../src/lib/propertyClaimPolicy.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const actions = await readFile(
  path.join(root, "src", "app", "dashboard", "claims", "actions.js"),
  "utf8",
);
const page = await readFile(path.join(root, "src", "app", "dashboard", "claims", "page.js"), "utf8");
const transaction = await readFile(path.join(root, "..", "supabase/migrations/20261121000002_atomic_staff_claim_review.sql"), "utf8");

const GOOD_NOTE = "The title document matches the claimant's identification.";

// ── The queue shows the right things ─────────────────────────────────────────

test("a draft is never put in front of a reviewer", () => {
  for (const s of NOT_YET_A_CLAIM) {
    assert.ok(
      !OPEN_CLAIM_STATUSES.includes(s),
      `${s} is the claimant's unfinished sentence and must not appear in the queue`,
    );
  }
});

test("every open status is a status the database accepts", () => {
  for (const s of OPEN_CLAIM_STATUSES) assert.ok(CLAIM_STATUSES.includes(s), s);
});

// ── Nobody decides a claim they have not opened ──────────────────────────────

test("a claim cannot be approved or rejected straight off the queue", () => {
  for (const from of ["submitted", "technical_review", "needs_information", "disputed"]) {
    assert.equal(canTransition(from, "approve"), false, `approved from ${from}`);
    assert.equal(canTransition(from, "reject"), false, `rejected from ${from}`);
  }
  assert.equal(canTransition("human_review", "approve"), true);
  assert.equal(canTransition("human_review", "reject"), true);
});

test("taking a claim somebody already holds is refused", () => {
  assert.equal(canTransition("human_review", "take"), false);
  assert.equal(canTransition("submitted", "take"), true);
});

test("a decided claim is finished — reopening is a new claim, not an edit", () => {
  for (const done of ["approved", "rejected", "withdrawn", "closed"]) {
    for (const t of Object.keys(REVIEW_TRANSITIONS)) {
      assert.equal(canTransition(done, t), false, `${t} from ${done}`);
    }
  }
});

test("an unknown status denies rather than defaulting to allowed", () => {
  assert.equal(canTransition("something_new", "approve"), false);
  assert.equal(canTransition(undefined, "take"), false);
  assert.equal(canTransition("submitted", "delete_everything"), false);
});

// ── A decision carries a reason somebody signed ──────────────────────────────

test("approving or rejecting without a reason code is refused", () => {
  for (const t of ["approve", "reject"]) {
    const r = validateDecision({ transition: t, fromStatus: "human_review", reasonCode: "", note: GOOD_NOTE });
    assert.equal(r.ok, false);
    assert.match(r.message, /reason/i);
  }
});

test("a reason code borrowed from a different outcome is refused", () => {
  const r = validateDecision({
    transition: "approve",
    fromStatus: "human_review",
    reasonCode: "insufficient_evidence", // a rejection reason
    note: GOOD_NOTE,
  });
  assert.equal(r.ok, false);
});

test("'ok' is not an explanation for taking somebody's listing", () => {
  for (const note of ["", "ok", "n/a", "   ", "approved."]) {
    const r = validateDecision({
      transition: "approve",
      fromStatus: "human_review",
      reasonCode: "documents_verified",
      note,
    });
    assert.equal(r.ok, false, `accepted note: ${JSON.stringify(note)}`);
  }
});

test("a complete approval is accepted and is the only transition that moves a listing", () => {
  const r = validateDecision({
    transition: "approve",
    fromStatus: "human_review",
    reasonCode: "documents_verified",
    note: GOOD_NOTE,
  });
  assert.deepEqual(r, { ok: true, status: "approved", transfersListing: true });

  for (const t of ["take", "request_information", "reject"]) {
    assert.equal(REVIEW_TRANSITIONS[t].transfersListing, false, `${t} must not move a listing`);
  }
});

test("taking a claim needs no reason — it is not yet a decision", () => {
  const r = validateDecision({ transition: "take", fromStatus: "submitted" });
  assert.deepEqual(r, { ok: true, status: "human_review", transfersListing: false });
});

test("every reason code list belongs to a real outcome", () => {
  for (const outcome of Object.keys(DECISION_REASON_CODES)) {
    assert.ok(CLAIM_STATUSES.includes(outcome), `${outcome} is not a claim status`);
  }
});

// ── The comparison a reviewer actually needs ─────────────────────────────────

test("two people both claiming to own it is flagged as a direct conflict", () => {
  const c = describeConflict({ listerRelationship: "owner", claimedRelationship: "owner" });
  assert.equal(c.level, "direct");
  assert.match(c.text, /One of them is wrong/);
});

test("an owner claiming a broker's listing is the ordinary case, not an alarm", () => {
  const c = describeConflict({
    listerRelationship: "authorized_broker",
    claimedRelationship: "owner",
  });
  assert.equal(c.level, "expected");
});

test("a listing with no declared relationship says so instead of assuming owner", () => {
  const c = describeConflict({ listerRelationship: null, claimedRelationship: "owner" });
  assert.equal(c.level, "unknown");
  assert.match(c.text, /documents alone/);
});

// ── The action ───────────────────────────────────────────────────────────────

test("approval is Super Admin; the rest are Ops Manager", () => {
  assert.match(
    actions,
    /assertTier\(staff, rule\.transfersListing \? TIERS\.SUPER_ADMIN : TIERS\.OPS_MANAGER\)/,
  );
});

test("the status is re-checked against the live row, not the rendered page", () => {
  const readIdx = actions.indexOf('.from("property_claims")');
  const validateIdx = actions.indexOf("validateDecision({");
  assert.ok(readIdx !== -1 && validateIdx > readIdx, "the claim is validated before it is read");
  assert.match(actions, /fromStatus: claim\.status/);
});

test("the previous holder is recorded before the listing moves", () => {
  const capture = transaction.indexOf("'from_owner_id', v_property.owner_id");
  const write = transaction.indexOf("\n      owner_id = v_claim.claimant_user_id::text");
  assert.notEqual(capture, -1, "the previous owner is never captured");
  assert.ok(capture < write, "the listing moves before the previous holder is recorded");
});

test("a failed transfer never leaves a claim marked approved", () => {
  assert.match(actions, /if \(!result.ok\) return result/);
  assert.match(actions, /reviewPropertyClaim\(/);
  assert.doesNotMatch(actions, /previousPropertySnapshot|transferPayload|unpublishPropertyFromAirtable/);
  assert.match(transaction, /UPDATE public.property_claims SET status = v_status/);
});

test("a claim with no signed-in claimant cannot transfer a listing to nobody", () => {
  assert.match(transaction, /v_claim.claimant_user_id IS NULL/);
});

test("every decision writes a claim event, an audit entry, and a transfer writes a system event", () => {
  for (const table of ["property_claim_events", "mission_control_actions", "system_events"]) {
    assert.match(transaction, new RegExp(`INSERT INTO public\\.${table}`));
  }
  assert.match(transaction, /'listing.ownership.transferred', 'mission-control', 'warning'/);
  assert.match(transaction, /status = 'ended', ended_at = v_now/);
  assert.match(transaction, /operator_id = NULL/);
});

test("claim review carries the rendered revision and uses only the bound withdrawal", async () => {
  const form = await readFile(path.join(root, "src/components/claims/ClaimDecisionForm.js"), "utf8");
  assert.match(form, /form.append\("revision", revision/);
  assert.match(page, /revision=\{claim.updated_at\}/);
  assert.match(actions, /expectedUpdatedAt: revision/);
  assert.match(actions, /cache: await withdrawBoundProperty\(binding\)/);
});

const reviewInput = { claimId: "claim", staffId: "staff", transition: "approve", expectedUpdatedAt: "2026-12-03T00:00:00Z", reason: "corroborated_by_record", note: GOOD_NOTE };
function reviewFixture(results, unpublish = async (binding) => ({recordId: binding.recordId, cache: {purged: true}})) {
  const calls = [];
  return { calls, input: { ...reviewInput, unpublish, admin: { async rpc(name, input) {
    assert.equal(name, "review_property_claim"); calls.push(input);
    return { data: results.shift() };
  } } } };
}
const withdrawal = () => ({ state: "withdraw", slug: "fixture", recordId: "recFixture", lease: new Date().toISOString() });

test("claim review sends only the server phase override and leaves database policy to the transaction", async () => {
  for (const [environment, expected] of [
    [{}, null],
    [{NEXT_PUBLIC_MONETIZATION_PHASE: "pilot"}, true],
    [{SCOUTIT_MONETIZATION_PHASE: "production"}, false],
    [{NEXT_PUBLIC_MONETIZATION_PHASE: "production", SCOUTIT_MONETIZATION_PHASE: "pilot"}, false],
    [{SCOUTIT_PRE_200_PREMIUM_LOCKER: "1"}, true],
    [{NEXT_PUBLIC_MONETIZATION_PHASE: "unknown"}, false],
    [{NEXT_PUBLIC_MONETIZATION_PHASE: "unknown", SCOUTIT_MONETIZATION_PHASE: "pilot"}, true],
    [{SCOUTIT_PRE_200_PREMIUM_LOCKER: "0"}, false],
    [{SCOUTIT_PRE_200_PREMIUM_LOCKER: ""}, false],
  ]) {
    const fixture = reviewFixture([{state: "saved", status: "approved"}]);
    assert.equal((await reviewPropertyClaim({...fixture.input, environment})).ok, true);
    assert.equal(fixture.calls[0].p_pilot_mode, expected);
  }
});

test("claim ownership commits only after the provider and cache confirm", async () => {
  let provider = false;
  const held = withdrawal();
  const fixture = reviewFixture([held, {state: "saved", status: "approved", transfer: {defaultedToOffMarket: true}}], async binding => {
    provider = true; assert.deepEqual(binding, {slug: "fixture", recordId: "recFixture"});
    return {recordId: "recFixture", cache: {purged: true}};
  });
  const result = await reviewPropertyClaim(fixture.input);
  assert.equal(provider, true); assert.equal(result.ok, true);
  assert.deepEqual(fixture.calls.map(call => call.p_phase), ["decide", "confirm"]);
  assert.equal(fixture.calls[1].p_lease, held.lease);
});

test("provider mismatch or incomplete cache keeps the transfer pending", async () => {
  for (const receipt of [{recordId: "recOther", cache: {purged: true}}, {recordId: "recFixture", cache: {purged: false}}]) {
    const fixture = reviewFixture([withdrawal(), {state: "retry"}], async () => receipt);
    assert.equal((await reviewPropertyClaim(fixture.input)).ok, false);
    assert.deepEqual(fixture.calls.map(call => call.p_phase), ["decide", "release"]);
  }
});

test("an expired withdrawal cannot contact the provider", async () => {
  const fixture = reviewFixture([{...withdrawal(), lease: "2020-01-01T00:00:00Z"}], async () => {throw new Error("must not run");});
  assert.equal((await reviewPropertyClaim(fixture.input)).ok, false);
  assert.deepEqual(fixture.calls.map(call => call.p_phase), ["decide"]);
});

test("an unconfirmed commit after withdrawal retains reconciliation", async () => {
  const fixture = reviewFixture([withdrawal(), {state: "changed"}, {state: "retry"}]);
  const result = await reviewPropertyClaim(fixture.input);
  assert.equal(result.ok, false); assert.match(result.message, /confirmed removal/);
  assert.deepEqual(fixture.calls.map(call => call.p_phase), ["decide", "confirm", "release"]);
});

test("a missing claim transaction returns unavailable without provider work", async () => {
  const result = await reviewPropertyClaim({...reviewInput, admin: {async rpc(){return {error: {code: "PGRST202"}};}}, unpublish: async () => {throw new Error("must not run");}});
  assert.equal(result.ok, false); assert.match(result.message, /Could not confirm/);
});

test("a thrown database outage returns a safe failure", async () => {
  const result = await reviewPropertyClaim({...reviewInput, admin: {async rpc(){throw new Error("private provider detail");}}, unpublish: async () => {throw new Error("must not run");}});
  assert.equal(result.ok, false); assert.doesNotMatch(result.message, /private provider detail/);
});

// ── The surface ──────────────────────────────────────────────────────────────

test("the page is Ops Manager and above", () => {
  assert.match(page, /staff\.tier < TIERS\.OPS_MANAGER/);
});

test("the reviewer is shown the conflict, not left to work it out", () => {
  assert.match(page, /describeConflict/);
});

test("an unscanned document is called out rather than quietly listed", () => {
  assert.match(page, /malware_scan_status !== "clean"/);
  assert.match(page, /Do not\s*\n?\s*open them/);
});
