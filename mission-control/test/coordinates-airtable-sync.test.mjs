import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { parsePointToLatLng } from "../src/lib/geoPoint.mjs";
import { getPublicCorrectionTarget } from "../src/lib/propertyPublicCorrection.mjs";
import { publicMediaUrl } from "../src/lib/publicMediaUrl.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const actions = await readFile(
  path.join(root, "src", "app", "dashboard", "coordinates", "actions.js"),
  "utf8",
);
const airtable = await readFile(path.join(root, "src", "lib", "airtable.js"), "utf8");
const cache = await readFile(path.join(root, "src", "lib", "publicCatalogueCache.js"), "utf8");

// ── The parse the two sides share ────────────────────────────────────────────
// Supabase writes POINT(lng lat) — longitude FIRST. Airtable holds Latitude and
// Longitude as separate numbers. Reading that pair backwards is the single most
// common way to put a Manila listing in the Pacific, so it is pinned by value
// rather than by inspection.

test("POINT is read longitude-first, the way PostGIS writes it", () => {
  assert.deepEqual(parsePointToLatLng("POINT(121.0437 14.5547)"), {
    lng: 121.0437,
    lat: 14.5547,
  });
});

test("a missing or malformed position yields nothing rather than a guess", () => {
  for (const bad of [null, undefined, "", "14.5547,121.0437", "POINT()", 42]) {
    assert.equal(parsePointToLatLng(bad), null, `accepted ${JSON.stringify(bad)}`);
  }
});

test("an encoded PostGIS point preserves both coordinates and rejects a different SRID", () => {
  const point = Buffer.alloc(25);
  point.writeUInt8(1);
  point.writeUInt32LE(0x20000001, 1);
  point.writeUInt32LE(4326, 5);
  point.writeDoubleLE(121.0437, 9);
  point.writeDoubleLE(14.5547, 17);
  assert.deepEqual(parsePointToLatLng(point.toString("hex")), { lng: 121.0437, lat: 14.5547 });
  point.writeUInt32LE(3857, 5);
  assert.equal(parsePointToLatLng(point.toString("hex")), null);
});

test("correcting a live listing requires the exact binding and stable lifecycle", () => {
  const listing = {
    pipeline_status: "approved", lifecycle_state: "live", canonical_slug: "verified-tower",
    slug: "legacy", publication_external_record_id: "recVerified",
  };
  assert.deepEqual(getPublicCorrectionTarget(listing), { binding: { slug: "verified-tower", recordId: "recVerified" } });
  for (const change of [
    { publication_external_record_id: null },
    { lifecycle_state: "draft" },
    { publication_sync_state: "pending" },
    { permanently_removed_at: "2026-12-03" },
  ]) assert.ok(getPublicCorrectionTarget({ ...listing, ...change }).error);
});

test("public media requires HTTPS and rejects private object paths and signed credentials", () => {
  assert.equal(publicMediaUrl("https://media.example.com/tower.jpg"), "https://media.example.com/tower.jpg");
  for (const value of [
    "http://media.example.com/tower.jpg",
    "https://media.example.com/storage/v1/object/sign/private/tower.jpg",
    "https://media.example.com/tower.jpg?X-Amz-Signature=fixture",
    "https://name:pass@media.example.com/tower.jpg",
  ]) assert.equal(publicMediaUrl(value), null);
});

// ── The defect A-060 names ───────────────────────────────────────────────────

test("a staff correction retains a pending map update until the exact provider change is confirmed", () => {
  assert.match(actions, /syncCoordinatesToAirtable\(\{\s*binding, lat, lng\s*\}\)/);
  assert.match(actions, /uncertain: Boolean\(binding\)/);
  assert.match(actions, /state: binding \? "pending" : "not_published"/);
  assert.match(actions, /uncertain: publicCachePending/);
  assert.match(actions, /applyStaffPropertyEdit\(/);
  assert.match(actions, /confirmPrivate\(saved/);
});

test("a failed public sync reports the private save and is audited", () => {
  assert.match(actions, /coordinates\.verify\.failed/);
  assert.match(actions, /recordFailure\(metadata\)/);
  assert.match(actions, /reservationPending: true, retryable: false/);
});

test("only a published listing is corrected in Airtable", () => {
  assert.match(actions, /getPublicCorrectionTarget\(row\)/);
  assert.match(actions, /async writePublic\(binding\)/);
});

test("the public cache in front of Airtable is dropped after a correction", () => {
  assert.match(actions, /purgePublicCatalogueCache/);
  assert.match(cache, /cms_bundle/, "purges a key the main app does not own");
  assert.match(cache, /method: "POST"/);
});

test("the correction is written to the human action log with its real outcome", () => {
  assert.match(actions, /action: "coordinates\.verify"/);
  assert.match(actions, /public_sync: publicListing/);
  assert.match(actions, /"cache_pending" : "synced" : "not_published"/);
});

// ── The narrow PATCH ─────────────────────────────────────────────────────────
// Republishing to move two numbers would rewrite ~90 fields and re-assert the
// live gate. A correction must not be able to publish, unpublish, or overwrite
// anything an owner has since changed.

test("the coordinate sync writes latitude and longitude and nothing else", () => {
  const fn = airtable.slice(airtable.indexOf("export async function syncCoordinatesToAirtable"));
  const body = fn.slice(0, fn.indexOf("\n}\n") + 1);
  const patched = body.match(/patchBoundPublicCorrection\(binding, \{([^}]*)\}/);
  assert.ok(patched, "no PATCH body found");
  const keys = patched[1].split(",").map((s) => s.split(":")[0].trim()).filter(Boolean);
  assert.deepEqual(keys.sort(), ["Latitude", "Longitude"]);
  assert.doesNotMatch(body, /Approved_For_ScoutIt/, "a pin correction can flip the live gate");
  assert.doesNotMatch(body, /Slug:/, "never write Airtable's computed Slug");
});

test("the sync refuses a listing that is not actually in the public CMS", () => {
  const fn = airtable.slice(airtable.indexOf("async function patchBoundPublicCorrection"));
  assert.match(fn.slice(0, 2300), /record.fields\?\.Approved_For_ScoutIt === true/);
  assert.match(fn.slice(0, 2300), /if \(!lookup.ok \|\| !verified\(await lookup.json\(\)\)\)/);
});

// ── The gap that made the queue pointless even at publish time ───────────────

test("publishing from Mission Control carries the pin", () => {
  assert.match(airtable, /\.\.\.coordinateFields\(property\),/);
  assert.match(airtable, /Latitude: point\.lat, Longitude: point\.lng/);
});

test("an unreachable cache never throws over a correction that already landed", () => {
  assert.match(cache, /catch \(err\)/);
  assert.doesNotMatch(cache, /throw new Error/);
});
