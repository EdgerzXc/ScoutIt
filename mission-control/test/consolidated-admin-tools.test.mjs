import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  validateRefundRequest,
  validateGrantRequest,
  formatTransactionKind,
} from "../src/lib/walletPolicy.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("validateRefundRequest enforces positive amounts, max 500, and >= 10 char reasons", () => {
  assert.equal(validateRefundRequest({ amount: 0, reason: "Valid detailed reason here" }).valid, false);
  assert.equal(validateRefundRequest({ amount: -5, reason: "Valid detailed reason here" }).valid, false);
  assert.equal(validateRefundRequest({ amount: 501, reason: "Valid detailed reason here" }).valid, false);
  assert.equal(validateRefundRequest({ amount: 10, reason: "short" }).valid, false);
  assert.equal(validateRefundRequest({ amount: 10, reason: "Platform double debit on proposal submit" }).valid, true);
});

test("validateGrantRequest enforces positive amounts, max 1000, and >= 5 char reasons", () => {
  assert.equal(validateGrantRequest({ amount: 0, reason: "Bonus" }).valid, false);
  assert.equal(validateGrantRequest({ amount: 1001, reason: "Bonus grant" }).valid, false);
  assert.equal(validateGrantRequest({ amount: 50, reason: "abc" }).valid, false);
  assert.equal(validateGrantRequest({ amount: 50, reason: "Founding member bonus" }).valid, true);
});

test("formatTransactionKind produces consistent sign and label mappings", () => {
  const refund = formatTransactionKind("refund");
  assert.equal(refund.sign, "+");
  assert.equal(refund.label, "Refund");

  const spend = formatTransactionKind("spend");
  assert.equal(spend.sign, "-");
  assert.equal(spend.label, "Connects Spent");

  const grant = formatTransactionKind("grant");
  assert.equal(grant.sign, "+");
  assert.equal(grant.label, "Monthly Grant");
});

test("layout.js registers Submissions, PRC Licenses, and Connects Wallet at Ops Manager tier", async () => {
  const layoutSource = await readFile(path.join(root, "src", "app", "dashboard", "layout.js"), "utf8");
  assert.match(layoutSource, /name:\s*"Submissions & PDF",\s*href:\s*"\/dashboard\/submissions",\s*icon:[^,]+,\s*minTier:\s*TIERS\.OPS_MANAGER/);
  assert.match(layoutSource, /name:\s*"PRC Licenses",\s*href:\s*"\/dashboard\/prc",\s*icon:[^,]+,\s*minTier:\s*TIERS\.OPS_MANAGER/);
  assert.match(layoutSource, /name:\s*"Connects Wallet",\s*href:\s*"\/dashboard\/wallet",\s*icon:[^,]+,\s*minTier:\s*TIERS\.OPS_MANAGER/);
});

test("Server Actions strictly enforce RBAC across all consolidated admin tools", async () => {
  const walletActions = await readFile(path.join(root, "src", "app", "dashboard", "wallet", "actions.js"), "utf8");
  assert.match(walletActions, /lookupUserWallet[\s\S]*?assertTier\(staff,\s*TIERS\.OPS_MANAGER\)/);
  assert.match(walletActions, /refundConnectsAction[\s\S]*?assertTier\(staff,\s*TIERS\.OPS_MANAGER\)/);
  assert.match(walletActions, /grantDiscretionaryConnectsAction[\s\S]*?assertTier\(staff,\s*TIERS\.SUPER_ADMIN\)/);

  const prcActions = await readFile(path.join(root, "src", "app", "dashboard", "prc", "actions.js"), "utf8");
  assert.match(prcActions, /loadPrcProfiles[\s\S]*?assertTier\(staff,\s*TIERS\.OPS_MANAGER\)/);
  assert.match(prcActions, /updatePrcVerificationAction[\s\S]*?assertTier\(staff,\s*TIERS\.OPS_MANAGER\)/);

  const subActions = await readFile(path.join(root, "src", "app", "dashboard", "submissions", "actions.js"), "utf8");
  assert.match(subActions, /loadSubmissionsQueue[\s\S]*?assertTier\(staff,\s*TIERS\.OPS_MANAGER\)/);
  assert.match(subActions, /verifyPdfDraftAction[\s\S]*?assertTier\(staff,\s*TIERS\.OPS_MANAGER\)/);
  assert.match(subActions, /approveSubmissionAction[\s\S]*?assertTier\(staff,\s*TIERS\.OPS_MANAGER\)/);
  assert.match(subActions, /generatePropertySeoAction[\s\S]*?assertTier\(staff,\s*TIERS\.OPS_MANAGER\)/);
});

test("Mission Control pre-push schema and SSR safety regressions stay fixed", async () => {
  const inboxPage = await readFile(path.join(root, "src", "app", "dashboard", "inbox", "page.js"), "utf8");
  assert.match(inboxPage, /OPEN_CLAIM_STATUSES/);
  assert.match(inboxPage, /\.in\("status",\s*OPEN_CLAIM_STATUSES\)/);
  assert.match(inboxPage, /formatTriageSummary\(c\.triage_summary,\s*c\.property_id\)/);

  const walletActions = await readFile(path.join(root, "src", "app", "dashboard", "wallet", "actions.js"), "utf8");
  for (const col of [
    "before_granted",
    "after_granted",
    "before_purchased",
    "after_purchased",
    "before_reward",
    "after_reward",
  ]) {
    assert.match(walletActions, new RegExp(`\\b${col}\\s*:`), `grantDiscretionaryConnectsAction must populate NOT NULL column ${col}`);
  }
  assert.match(walletActions, /wallet balance was rolled back/);

  const subActions = await readFile(path.join(root, "src", "app", "dashboard", "submissions", "actions.js"), "utf8");
  assert.doesNotMatch(subActions, /pdf_verified_at\s*:/);
  assert.doesNotMatch(subActions, /\.select\([^)]*\b(?:city|rental_rate|floor_sqm)\b/);
  assert.match(subActions, /return approveStaffListing\(input/);
  assert.match(subActions, /details:\s*\{\s*\.\.\.property\.details,\s*seo_title:/);
  assert.doesNotMatch(subActions, /updatePropertyInAirtable|publishPropertyToAirtable/);
});

test("WalletClient accepts isFinance and gates refund and grant controls on finance authority", async () => {
  const walletClient = await readFile(path.join(root, "src", "app", "dashboard", "wallet", "WalletClient.js"), "utf8");
  assert.match(walletClient, /isFinance\s*=\s*false/);
  assert.match(walletClient, /canRefund\s*=\s*isOpsManager\s*&&\s*Boolean\(isFinance\)/);
  assert.match(walletClient, /canGrant\s*=\s*isSuperAdmin\s*&&\s*Boolean\(isFinance\)/);
  assert.match(walletClient, /\{canRefund\s*&&/);
  assert.match(walletClient, /\{canGrant\s*&&/);
});

test("ClaimDocInspectButton uses >=12px readable error copy and calls getClaimDocumentUrlAction", async () => {
  const button = await readFile(path.join(root, "src", "components", "claims", "ClaimDocInspectButton.js"), "utf8");
  assert.doesNotMatch(button, /text-\[(?:[0-9]|1[01])px\]/);
  assert.match(button, /getClaimDocumentUrlAction/);
});

test("claim evidence uses the independently verified private download route", async () => {
  const actions = await readFile(path.join(root, "src", "app", "dashboard", "claims", "actions.js"), "utf8");
  const download = await readFile(path.join(root, "src/lib/claimEvidenceDownload.mjs"), "utf8");
  assert.match(actions, /url: `\/api\/claims\/documents\//);
  assert.doesNotMatch(actions, /createSignedUrl/);
  assert.match(download, /malware_scan_status === "clean"/);
  assert.match(download, /malware_scan_object_version/);
  assert.match(download, /await audit\(/);
});

test("Demo authority transfer queries live user_connect_wallets.role column instead of removed role_scope", async () => {
  const op = await readFile(path.join(root, "src", "lib", "demoAuthorityTransferOperation.js"), "utf8");
  assert.match(op, /select:\s*["']user_id,\s*role["']/);
  assert.doesNotMatch(op, /role_scope/);
});

test("Mission Control claim handoff promotes claimant owner role and clears prior broker/operator authority", async () => {
  const actions = await readFile(path.join(root, "src", "app", "dashboard", "claims", "actions.js"), "utf8");
  const sql = await readFile(path.join(root, "..", "supabase/migrations/20261121000002_atomic_staff_claim_review.sql"), "utf8");
  assert.match(actions, /reviewPropertyClaim\(/);
  assert.match(sql, /UPDATE public.user_profiles SET active_roles = v_roles/);
  assert.match(sql, /UPDATE public.property_broker_representations SET status = 'ended'/);
  assert.match(sql, /UPDATE public.property_units SET operator_id = NULL/);
});
