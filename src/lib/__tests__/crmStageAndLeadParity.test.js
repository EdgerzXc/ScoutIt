import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canTransitionWorkflow } from "@/lib/workflowStateMachines";
import { ACTIVE_DEAL_STATUSES, canPostInDealStatus } from "@/lib/deals/dealStatus";
import { isBookableDealStatus } from "@/lib/viewings/bookingService";
import { IDENTITY_REVEALING_STATUSES, canSeeCounterpartyName } from "@/lib/identityDisclosure";
import { contactRowFromInput, contactToPipelineCard } from "@/lib/crmContactMerge";
import { detectAndParseLeads } from "@/lib/leadImport";

const mocks = vi.hoisted(() => ({
  userId: null,
  isAdult: true,
  dealRow: null,
  dealUpdates: [],
  contactRow: null,
  contactUpdatePayloads: [],
  contactUpdateError: null,
  contactDeletedId: null,
  isRoutedRecipient: false,
}));

vi.mock("@/lib/serverAuth", () => ({
  resolveUserId: vi.fn(async () => mocks.userId),
  assertAdultEligibility: vi.fn(async () => mocks.isAdult),
}));

vi.mock("@/lib/dealParty", () => ({
  isRoutedDealRecipient: vi.fn(async () => mocks.isRoutedRecipient),
}));

vi.mock("@/lib/brokerRepresentation", () => ({
  representationStatusUpdate: vi.fn(() => ({ status: "active" })),
}));

vi.mock("@/lib/deals/delegationDisclosure", () => ({
  isBrokerRepresentationDeal: vi.fn(() => false),
  mayAnswerBrokerRequest: vi.fn(() => true),
  representationStateForAnswer: vi.fn(() => null),
}));

vi.mock("@/lib/crmActivity", () => ({
  logActivity: vi.fn(async () => true),
}));

vi.mock("@/lib/notifications", () => ({
  notifyUser: vi.fn(async () => true),
}));

vi.mock("@/lib/supabaseAdmin", () => ({
  supabaseAdmin: {
    rpc: vi.fn(async () => ({
      data: [{ success: true, handshake_status: "pending", rating_updated: false }],
      error: null,
    })),
    from: vi.fn((table) => {
      if (table === "deals") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              single: vi.fn(async () => ({ data: mocks.dealRow, error: mocks.dealRow ? null : { message: "Not found" } })),
              maybeSingle: vi.fn(async () => ({ data: mocks.dealRow, error: null })),
            })),
          })),
          update: vi.fn((patch) => {
            mocks.dealUpdates.push(patch);
            return { eq: vi.fn(async () => ({ error: null })) };
          }),
        };
      }
      if (table === "properties") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({ data: { owner_id: "owner-1" }, error: null })),
            })),
          })),
        };
      }
      if (table === "deal_handshakes") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn(async () => ({ data: null, error: null })),
              })),
            })),
          })),
        };
      }
      if (table === "crm_contacts") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn((_c1, id) => ({
              eq: vi.fn((_c2, ownerId) => ({
                maybeSingle: vi.fn(async () => {
                  if (mocks.contactRow && mocks.contactRow.id === id && mocks.contactRow.owner_user_id === ownerId) {
                    return { data: mocks.contactRow, error: null };
                  }
                  return { data: null, error: null };
                }),
              })),
            })),
          })),
          update: vi.fn((patch) => {
            mocks.contactUpdatePayloads.push(patch);
            return {
              eq: vi.fn(() => ({
                eq: vi.fn(() => ({
                  select: vi.fn(() => ({
                    single: vi.fn(async () => {
                      if (mocks.contactUpdateError) {
                        return { data: null, error: mocks.contactUpdateError };
                      }
                      const updated = {
                        ...mocks.contactRow,
                        ...patch,
                      };
                      mocks.contactRow = updated;
                      return { data: updated, error: null };
                    }),
                  })),
                })),
              })),
            };
          }),
          delete: vi.fn(() => ({
            eq: vi.fn((_c1, id) => ({
              eq: vi.fn(async (_c2, ownerId) => {
                if (mocks.contactRow && mocks.contactRow.id === id && mocks.contactRow.owner_user_id === ownerId) {
                  mocks.contactDeletedId = id;
                }
                return { error: null };
              }),
            })),
          })),
        };
      }
      return {
        select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: vi.fn(async () => ({ data: null, error: null })) })) })),
      };
    }),
  },
}));

const { PATCH: patchDeal } = await import("@/app/api/deals/[id]/route");
const { POST: postHandshake } = await import("@/app/api/deals/handshake/route");
const { PATCH: patchContact, DELETE: deleteContact } = await import("@/app/api/crm/contacts/[id]/route");

const read = (rel) => readFileSync(resolve(process.cwd(), rel), "utf8");

describe("CRM Stage Reconciliation & Viewing Parity (B.1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.userId = "broker-1";
    mocks.isAdult = true;
    mocks.isRoutedRecipient = false;
    mocks.dealUpdates = [];
    mocks.dealRow = {
      id: "11111111-1111-4111-8111-111111111111",
      status: "connected",
      closed_at: null,
      property_id: "prop-1",
      buyer_id: "buyer-1",
      broker_id: "broker-1",
      properties: { owner_id: "owner-1" },
    };
  });

  it("supports viewing_scheduled across workflow machine, dealStatus, bookingService, and identityDisclosure", () => {
    expect(canTransitionWorkflow("inquiry", "pending", "viewing_scheduled")).toBe(true);
    expect(canTransitionWorkflow("inquiry", "connected", "viewing_scheduled")).toBe(true);
    expect(canTransitionWorkflow("inquiry", "viewing_scheduled", "accepted")).toBe(true);
    expect(canTransitionWorkflow("inquiry", "viewing_scheduled", "connected")).toBe(true);
    expect(canTransitionWorkflow("inquiry", "accepted", "viewing_scheduled")).toBe(true);
    expect(canTransitionWorkflow("inquiry", "accepted", "withdrawn")).toBe(false);

    expect(ACTIVE_DEAL_STATUSES).toContain("viewing_scheduled");
    expect(canPostInDealStatus("viewing_scheduled")).toBe(true);
    expect(isBookableDealStatus("viewing_scheduled")).toBe(true);
    expect(IDENTITY_REVEALING_STATUSES).toContain("viewing_scheduled");
    expect(canSeeCounterpartyName({ dealStatus: "viewing_scheduled", counterpartyIsPublic: false })).toBe(true);
  });

  it("PATCH /api/deals/[id] allows recipient to move to viewing_scheduled and blocks sender", async () => {
    mocks.userId = "buyer-1";
    const senderRes = await patchDeal(
      new Request("https://scoutit.space/api/deals/11111111-1111-4111-8111-111111111111", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "viewing_scheduled" }),
      }),
      { params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) }
    );
    expect(senderRes.status).toBe(403);

    mocks.userId = "broker-1";
    const recipientRes = await patchDeal(
      new Request("https://scoutit.space/api/deals/11111111-1111-4111-8111-111111111111", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "viewing_scheduled" }),
      }),
      { params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) }
    );
    expect(recipientRes.status).toBe(200);
    expect(mocks.dealUpdates[0]).toMatchObject({ status: "viewing_scheduled", closed_at: null });
  });

  it("POST /api/deals/handshake accepts deals in viewing_scheduled status", async () => {
    mocks.dealRow.status = "viewing_scheduled";
    const res = await postHandshake(
      new Request("https://scoutit.space/api/deals/handshake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dealId: "11111111-1111-4111-8111-111111111111", action: "sign" }),
      })
    );
    expect(res.status).toBe(200);
  });
});

describe("CRM Contacts Parity, Merge & [id] CRUD API (B.3)", () => {
  const CONTACT_UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.userId = "owner-1";
    mocks.contactUpdatePayloads = [];
    mocks.contactUpdateError = null;
    mocks.contactDeletedId = null;
    mocks.contactRow = {
      id: CONTACT_UUID,
      owner_user_id: "owner-1",
      full_name: "Ana Santos",
      email: "ana@example.com",
      phone: "+639171112222",
      company_name: "Metro Realty",
      contact_type: "buyer",
      source: "manual_entry",
      requirements: {
        budget: 250000,
        propertyTitle: "One High Street",
        propertyId: "prop-1",
        propertySlug: "one-high-street",
        notes: "Prefers corner unit",
        stage: "connected",
      },
      created_at: "2026-12-01T00:00:00.000Z",
      updated_at: "2026-12-01T00:00:00.000Z",
    };
  });

  it("contactRowFromInput coalesces nested requirements and contactToPipelineCard preserves editable metadata", () => {
    const row = contactRowFromInput(
      {
        fullName: "Ana Santos",
        email: "ANA@Example.com",
        source: "csv_import",
        requirements: {
          budget: "320000",
          propertyTitle: "BGC Corporate Center",
          propertyId: "prop-22",
          propertySlug: "bgc-corporate-center",
          notes: "Q1 move-in",
          stage: "viewing_scheduled",
        },
      },
      "owner-1"
    );
    expect(row.requirements).toEqual({
      budget: 320000,
      propertyTitle: "BGC Corporate Center",
      propertyId: "prop-22",
      propertySlug: "bgc-corporate-center",
      notes: "Q1 move-in",
      stage: "viewing_scheduled",
    });

    const card = contactToPipelineCard(
      {
        id: CONTACT_UUID,
        full_name: "Ana Santos",
        email: "ana@example.com",
        phone: "+639171112222",
        company_name: "Metro Realty",
        contact_type: "buyer",
        source: "manual_entry",
        requirements: row.requirements,
      },
      "owner"
    );
    expect(card.contactId).toBe(CONTACT_UUID);
    expect(card.companyName).toBe("Metro Realty");
    expect(card.contactType).toBe("buyer");
    expect(card.propertyId).toBe("prop-22");
    expect(card.propertySlug).toBe("bgc-corporate-center");
    expect(card.private_notes).toBe("Q1 move-in");
    expect(card.propertyPrice).toBeUndefined();
  });

  it("leadImport deduplicates against otherPartyPhone on existing pipeline cards", () => {
    const res = detectAndParseLeads("Name,Email,Phone\nDup Phone,,0917 111 2222\n", [
      { otherPartyPhone: "0917-111-2222" },
    ]);
    expect(res.success).toBe(true);
    expect(res.duplicateCount).toBe(1);
    expect(res.rows[0].isDuplicate).toBe(true);
  });

  it("PATCH /api/crm/contacts/[id] enforces auth, UUID check, ownership, and merges requirements cleanly", async () => {
    const badId = await patchContact(
      new Request("https://scoutit.space/api/crm/contacts/not-a-uuid", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage: "accepted" }),
      }),
      { params: Promise.resolve({ id: "not-a-uuid" }) }
    );
    expect(badId.status).toBe(400);

    mocks.userId = null;
    const unauth = await patchContact(
      new Request(`https://scoutit.space/api/crm/contacts/${CONTACT_UUID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage: "accepted" }),
      }),
      { params: Promise.resolve({ id: CONTACT_UUID }) }
    );
    expect(unauth.status).toBe(401);

    mocks.userId = "stranger-2";
    const otherOwner = await patchContact(
      new Request(`https://scoutit.space/api/crm/contacts/${CONTACT_UUID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage: "accepted" }),
      }),
      { params: Promise.resolve({ id: CONTACT_UUID }) }
    );
    expect(otherOwner.status).toBe(404);

    mocks.userId = "owner-1";
    const okRes = await patchContact(
      new Request(`https://scoutit.space/api/crm/contacts/${CONTACT_UUID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage: "accepted" }),
      }),
      { params: Promise.resolve({ id: CONTACT_UUID }) }
    );
    expect(okRes.status).toBe(200);
    const json = await okRes.json();
    expect(json.contact.requirements).toEqual({
      budget: 250000,
      propertyTitle: "One High Street",
      propertyId: "prop-1",
      propertySlug: "one-high-street",
      notes: "Prefers corner unit",
      stage: "accepted",
    });

    mocks.contactUpdateError = { code: "23505", message: "duplicate key" };
    const dupRes = await patchContact(
      new Request(`https://scoutit.space/api/crm/contacts/${CONTACT_UUID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "taken@example.com" }),
      }),
      { params: Promise.resolve({ id: CONTACT_UUID }) }
    );
    expect(dupRes.status).toBe(409);
  });

  it("DELETE /api/crm/contacts/[id] enforces ownership and deletes contact", async () => {
    mocks.userId = "stranger-2";
    const denied = await deleteContact(
      new Request(`https://scoutit.space/api/crm/contacts/${CONTACT_UUID}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: CONTACT_UUID }) }
    );
    expect(denied.status).toBe(404);
    expect(mocks.contactDeletedId).toBeNull();

    mocks.userId = "owner-1";
    const ok = await deleteContact(
      new Request(`https://scoutit.space/api/crm/contacts/${CONTACT_UUID}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: CONTACT_UUID }) }
    );
    expect(ok.status).toBe(200);
    expect(mocks.contactDeletedId).toBe(CONTACT_UUID);
  });
});

describe("CRM UI Contracts: Chrome, SlideOver, NewDealModal, KanbanBoard & TaskRail", () => {
  it("crm/page.js wraps in DashboardLayout, gates pilot upsells, keeps LockKeyhole, and handles contacts parity", () => {
    const crm = read("src/app/dashboard/crm/page.js");
    expect(crm).toContain("DashboardLayout");
    expect(crm).not.toContain("<AtmosphereBackground");
    expect(crm).not.toContain('role="main"');
    expect(crm).toContain("MONETIZATION_PHASES.PILOT_ZERO_PAYWALL");
    expect(crm).toContain("LockKeyhole");
    expect(crm).not.toContain("🔒");
    expect(crm).not.toContain("text-[12px]");
    expect(crm).not.toMatch(/text-\[1[01]px\]/);
    expect(crm).not.toMatch(/#[0-9a-f]{3,8}/i);
    expect(crm).not.toMatch(/(?:text|bg|border|ring)-blue-\d+/);
    expect(crm).toContain('"manual_entry"');
    expect(crm).toContain('"referral"');
    expect(crm).toContain("/api/crm/contacts/${target.contactId}");
  });

  it("KanbanBoard.js handles dealId/deal_id viewing precedence, clickable contacts, and touch Move stage select", () => {
    const kanban = read("src/components/dashboard/crm/KanbanBoard.js");
    expect(kanban).toContain("const did = a.dealId || a.deal_id");
    expect(kanban).toContain("Viewing Confirmed");
    expect(kanban).toContain("Viewing Requested");
    expect(kanban).toContain("bg-gold-accent/10 border border-gold-accent/30 text-xs font-mono text-gold-accent");
    expect(kanban).toContain("Move stage for ${deal.propertyTitle}");
    expect(kanban).toContain("min-h-11 w-full min-w-0");
    expect(kanban).toContain("text-base md:text-sm");
    expect(kanban).not.toContain("text-[12px]");
    expect(kanban).not.toMatch(/text-\[1[01]px\]/);
    expect(kanban).not.toMatch(/#[0-9a-f]{3,8}/i);
    expect(kanban).not.toMatch(/(?:text|bg|border|ring)-blue-\d+/);
  });

  it("DealFileSlideOver.js uses Open in Inbox, LockKeyhole, role-aware labels, and CRM contact CRUD", () => {
    const slideOver = read("src/components/dashboard/crm/DealFileSlideOver.js");
    expect(slideOver).toContain("dealThreadHref(deal.id)");
    expect(slideOver).toContain("Open in Inbox");
    expect(slideOver).toContain("LockKeyhole");
    expect(slideOver).not.toContain("🔒");
    expect(slideOver).toContain("deal.otherPartyRole");
    expect(slideOver).not.toContain("deal.broker_id");
    expect(slideOver).not.toContain("({col.id})");
    expect(slideOver).toContain("/api/crm/contacts/${deal.contactId}");
    expect(slideOver).toContain("Confirm Remove");
    expect(slideOver).not.toContain("text-[12px]");
    expect(slideOver).not.toMatch(/text-\[1[01]px\]/);
  });

  it("NewDealModal.js eliminates raw UUID inputs and provides Add CRM Lead + Start Platform Connect", () => {
    const modal = read("src/components/dashboard/crm/NewDealModal.js");
    expect(modal).not.toContain("recXXXXX");
    expect(modal).not.toContain("User UUID");
    expect(modal).toContain("Add CRM Lead");
    expect(modal).toContain("Start Platform Connect");
    expect(modal).toContain('href="/property"');
    expect(modal).toContain('href="/brokers"');
    expect(modal).toContain("Browse Spaces");
    expect(modal).toContain("Find Property Advisors");
    expect(modal).toContain("useModalDialog");
    expect(modal).toContain("text-base md:text-sm");
  });

  it("TaskRail.js includes readVersion race guard and passes pending={loading} to CrmReadError", () => {
    const rail = read("src/components/dashboard/crm/TaskRail.js");
    expect(rail).toContain("readVersion");
    expect(rail).toContain("pending={loading}");
  });
});
