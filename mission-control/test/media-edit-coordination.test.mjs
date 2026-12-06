import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import {applyStaffPropertyEdit} from "../src/lib/staffPropertyEdit.mjs";
import {getPublicCorrectionTarget} from "../src/lib/propertyPublicCorrection.mjs";
import {matchCatalogueSnapshot} from "../src/lib/propertyCatalogueTransition.mjs";
import {publicMediaUrl} from "../src/lib/publicMediaUrl.mjs";
import {parseSynthesis, scoreCompleteness} from "../src/lib/ingestSchema.js";

const id = "30000000-0000-4000-8000-000000000001";
const source = (await readFile(new URL("../src/app/dashboard/media/actions.js", import.meta.url), "utf8"))
  .replace(/^import[\s\S]*?from\s*["'][^"']+["'];\r?\n/gm, "").replace(/export /g, "");
function fixture({admission = "reserved", privateListing = false, unowned = false, providerFailure = false,
  cacheFailure = false, lostSave = false, lostReservation = false, finalizeFailure = false, intentFailure = false,
  changeOnAdmission = null, changeBeforeSave = null, staff = {id: "staff", tier: 2, aal: "aal2"}} = {}) {
  const row = {id, owner_id: unowned ? null : "owner", title: "Media fixture", slug: "fixture",
    canonical_slug: privateListing ? null : "fixture", publication_external_record_id: privateListing ? null : "recFixture",
    pipeline_status: privateListing ? "draft" : "approved", lifecycle_state: privateListing ? "draft" : "live",
    moderation_status: "approved", media_link: "https://media.fixture.invalid/old.jpg",
    publication_sync_state: null, publication_sync_attempt_id: null, publication_sync_started_at: null,
    publication_sync_error: null, details: {photos: ["keep-gallery"], retained: "keep"}};
  const calls = [], writes = []; let lease = null, publicCalls = 0;
  const admin = {async rpc(name, args) {
    calls.push([name, args]);
    if (name === "begin_owner_publication") {
      if (changeOnAdmission) Object.assign(row, changeOnAdmission);
      if (lease) return {data: lease.state === "held" ? "reconciliation_required" : "busy"};
      if (admission === "reserved") lease = {attempt: args.p_attempt, state: "checking"};
      return {data: admission};
    }
    assert.equal(lease?.attempt, args.p_attempt);
    if (args.p_action === "start") lease.state = "writing";
    if (args.p_action === "hold") {assert.equal(lease.state, "writing"); lease.state = "held";}
    if (args.p_action === "release") lease = null;
    return {data: true};
  }, from(table) {
    assert.equal(table, "properties"); const filters = []; let patch;
    const query = {select() {return query;}, update(value) {patch = value; return query;},
      eq(key, value) {filters.push([key, value]); return query;}, is(key, value) {filters.push([key, value]); return query;},
      async single() {return query.maybeSingle();}, async maybeSingle() {
        if (!patch) return {data: structuredClone(row)};
        writes.push(structuredClone(patch));
        if (Object.hasOwn(patch, "media_link") && changeBeforeSave) Object.assign(row, changeBeforeSave);
        if (!filters.every(([key, value]) => key === "details" && typeof value === "string"
          ? JSON.stringify(row.details) === value : (row[key] ?? null) === (value ?? null))) return {data: null};
        if (finalizeFailure && patch.publication_sync_state === null) return {error: {message: "Synthetic finalize loss"}};
        Object.assign(row, patch);
        if ((lostSave && Object.hasOwn(patch, "media_link")) || (lostReservation && patch.publication_sync_state === "pending")) {
          return {error: {message: "Synthetic acknowledgement loss"}};
        }
        return {data: structuredClone(row)};
      }}; return query;
  }};
  const logActionStrict = async args => {
    calls.push(["audit", args]); if (intentFailure && args.action.endsWith(".intent")) throw new Error("Synthetic audit loss");
    return "intent-fixture";
  };
  const actions = new Function("createAdminClient", "getCurrentStaff", "assertTier", "TIERS", "logActionStrict",
    "getPublicCorrectionTarget", "matchCatalogueSnapshot", "publicMediaUrl", "applyStaffPropertyEdit",
    "syncMediaToAirtable", "purgePublicCatalogueCache", "recordSystemEvent", "EVENTS", "revalidatePath", "parseSynthesis", "scoreCompleteness", source + ";return {updateMedia,saveSynthesis};")(
    () => admin, async () => staff, (actor, minimum) => {if (!actor || actor.tier < minimum) throw new Error("denied");},
    {AGENT: 1, OPS_MANAGER: 2}, logActionStrict, getPublicCorrectionTarget, matchCatalogueSnapshot, publicMediaUrl,
    applyStaffPropertyEdit, async args => {publicCalls++; calls.push(["provider", args]); if (providerFailure) throw new Error("Synthetic provider diagnostic"); return {recordId: "recFixture"};},
    async () => ({purged: !cacheFailure}), async args => calls.push(["event", args]), new Proxy({}, {get: (_object, key) => key}), () => {}, parseSynthesis, scoreCompleteness);
  const form = new FormData(); form.set("propertyId", id); form.set("media_link", "https://media.fixture.invalid/new.jpg");
  form.set("rawJson", JSON.stringify({title: "Private synthesis", media_link: "https://media.fixture.invalid/new.jpg", details: {floor_sqm: 80}}));
  return {invoke: () => actions.updateMedia(form), synthesize: () => actions.saveSynthesis(form), form, row, calls, writes, get publicCalls() {return publicCalls;}};
}

test("actual media action refuses a busy publication account before either store changes", async () => {
  const f = fixture({admission: "busy"}), result = await f.invoke();
  assert.ok(result.error); assert.equal(f.writes.length, 0); assert.equal(f.publicCalls, 0);
});
for (const admission of ["reconciliation_required", "unknown", null]) test(`media refuses admission ${admission}`, async () => {
  const f = fixture({admission}); assert.ok((await f.invoke()).error); assert.equal(f.writes.length, 0);
});
test("media rereads ownership and public permissions after admission", async () => {
  const changed = fixture({changeOnAdmission: {owner_id: "another-owner"}});
  assert.ok((await changed.invoke()).error); assert.equal(changed.writes.length, 0);
  const promoted = fixture({privateListing: true, changeOnAdmission: {pipeline_status: "approved", lifecycle_state: "live", canonical_slug: "fixture", publication_external_record_id: "recFixture"}, staff: {id: "agent", tier: 1, aal: "aal1"}});
  assert.ok((await promoted.invoke()).error); assert.equal(promoted.writes.length, 0);
});
test("confirmed media edits preserve gallery and settle both reservations", async () => {
  const f = fixture(), result = await f.invoke(); assert.equal(result.success, true);
  assert.equal(result.savedLink, "https://media.fixture.invalid/new.jpg"); assert.deepEqual(f.row.details.photos, ["keep-gallery"]);
  assert.equal(f.row.publication_sync_state, null);
  assert.ok(f.writes.some(patch => patch.publication_sync_state === "pending"));
  assert.deepEqual(f.calls.filter(([name]) => name === "update_owner_publication_attempt").map(([, args]) => args.p_action), ["start", "checkpoint", "checkpoint", "release"]);
});
for (const options of [{providerFailure: true}, {lostSave: true}, {lostReservation: true}, {finalizeFailure: true}]) test(`uncertain media effects retain reservations ${JSON.stringify(options)}`, async () => {
  const f = fixture(options), result = await f.invoke(); assert.ok(result.error);
  assert.equal(result.reservationPending, true); assert.equal(result.retryable, false);
  assert.equal(f.row.publication_sync_state, "reconciliation_required");
  assert.ok(!f.calls.some(([name, args]) => name === "update_owner_publication_attempt" && args.p_action === "release"));
  assert.ok((await f.invoke()).error); assert.doesNotMatch(JSON.stringify(result), /Synthetic/);
});
test("cache uncertainty acknowledges saved media but refuses ordinary retry", async () => {
  const f = fixture({cacheFailure: true}), result = await f.invoke(); assert.equal(result.success, true);
  assert.equal(result.reservationPending, true); assert.equal(result.retryable, false); assert.ok(result.warning);
});
test("private Agent media stays private and holds its account after a lost acknowledgement", async () => {
  const f = fixture({privateListing: true, staff: {id: "agent", tier: 1, aal: "aal1"}});
  assert.equal((await f.invoke()).success, true); assert.equal(f.publicCalls, 0);
  const lost = fixture({privateListing: true, lostSave: true}); assert.equal((await lost.invoke()).reservationPending, true);
});
test("unowned public media has a listing hold without an account", async () => {
  const f = fixture({unowned: true}); assert.equal((await f.invoke()).success, true);
  assert.ok(f.writes.some(patch => patch.publication_sync_state === "pending"));
  assert.ok(!f.calls.some(([name]) => name === "begin_owner_publication"));
});
test("media intent failure and concurrent private change prevent provider effects", async () => {
  for (const options of [{intentFailure: true}, {changeBeforeSave: {details: {newer: true}}}]) {
    const f = fixture(options); assert.ok((await f.invoke()).error); assert.equal(f.publicCalls, 0);
  }
});
test("empty media explicitly clears the link and signed links are refused", async () => {
  const f = fixture(); f.form.set("media_link", ""); assert.equal((await f.invoke()).savedLink, null);
  const signed = fixture(); signed.form.set("media_link", "https://media.fixture.invalid/file?token=secret");
  assert.ok((await signed.invoke()).error); assert.equal(signed.writes.length, 0);
});
test("actual synthesis action refuses a busy account before changing a private draft", async () => {
  const f = fixture({privateListing: true, admission: "busy"}); assert.ok((await f.synthesize()).error);
  assert.equal(f.writes.length, 0); assert.equal(f.publicCalls, 0);
});
test("synthesis intent failure refuses private effects and lost acknowledgement retains review", async () => {
  const denied = fixture({privateListing: true, intentFailure: true}); assert.ok((await denied.synthesize()).error); assert.equal(denied.writes.length, 0);
  const lost = fixture({privateListing: true, lostSave: true}); const receipt = await lost.synthesize();
  assert.ok(receipt.error); assert.equal(receipt.reservationPending, true); assert.equal(receipt.retryable, false);
});
test("private synthesis merges a fresh draft and remains unpublished", async () => {
  const f = fixture({privateListing: true, changeOnAdmission: {details: {newer: "keep"}}});
  assert.equal((await f.synthesize()).success, true); assert.equal(f.row.details.newer, "keep");
  assert.equal(f.row.pipeline_status, "pending"); assert.equal(f.row.moderation_status, "pending"); assert.equal(f.publicCalls, 0);
});
test("unowned private media and synthesis hold uncertain writes and settle confirmed ones", async () => {
  for (const method of ["invoke", "synthesize"]) {
    const confirmed = fixture({privateListing: true, unowned: true}); assert.equal((await confirmed[method]()).success, true);
    assert.ok(confirmed.writes.some(patch => patch.publication_sync_state === "pending")); assert.equal(confirmed.row.publication_sync_state, null);
    const lost = fixture({privateListing: true, unowned: true, lostSave: true}); const result = await lost[method]();
    assert.equal(result.reservationPending, true); assert.equal(result.retryable, false); assert.equal(lost.row.publication_sync_state, "reconciliation_required");
    assert.ok((await lost[method]()).error); assert.equal(lost.publicCalls, 0);
  }
});
test("synthesis cannot change a live listing or a draft promoted during admission", async () => {
  for (const options of [{}, {privateListing: true, changeOnAdmission: {pipeline_status: "approved", lifecycle_state: "live", canonical_slug: "fixture", publication_external_record_id: "recFixture"}}]) {
    const f = fixture(options); assert.ok((await f.synthesize()).error); assert.equal(f.writes.length, 0);
  }
});
