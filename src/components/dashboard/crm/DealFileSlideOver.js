"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useModalDialog } from "../../ui/useModalDialog";
import entrance from "@/components/ui/OverlayEntrance.module.css";
import {
  X,
  Building2,
  UserCircle2,
  Calendar,
  FileText,
  CheckCircle2,
  MapPin,
  Clock,
  Download,
  ShieldCheck,
  ChevronDown,
  LockKeyhole,
  MessageSquareText,
  Trash2,
} from "lucide-react";
import { crmFetch } from "../../../lib/crmClient";
import { getSession } from "../../../lib/authClient";
import { isDevelopmentMockAllowed } from "../../../lib/developmentMock";
import {
  leadToVCard,
  exportFilename,
  normalizeLeadIds,
  requestLeadExportAudit,
  hasValidLeadExportReceipt,
} from "../../../lib/leadExport";
import { PIPELINE_COLUMNS, columnIdForDeal } from "@/lib/deals/dealStages";
import { dealThreadHref } from "@/lib/deals/dealThreadLink";
import { contactToPipelineCard } from "@/lib/crmContactMerge";
import { sanitizeError } from "@/lib/sanitizeError";
import DealTimeline from "./DealTimeline";

const CONTACT_TYPE_LABELS = {
  prospective_tenant: "Prospective Tenant",
  buyer: "Buyer",
  broker_partner: "Broker Partner",
  event_organizer: "Event Organizer",
  investor: "Investor",
  other: "Other",
};

export default function DealFileSlideOver({
  isOpen,
  onClose,
  deal,
  viewingAs = "owner",
  onDealUpdate,
  onStatusChange,
  onContactUpdated,
  onContactDeleted,
  mockUserId,
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  const [notes, setNotes] = useState("");
  const [savingState, setSavingState] = useState("idle"); // idle, saving, saved
  const [exportingTranscript, setExportingTranscript] = useState(false);
  const [contactFeedback, setContactFeedback] = useState(null);
  const [actionError, setActionError] = useState(null);
  const saveTimeout = useRef(null);
  const drawerRef = useRef(null);
  const closeDrawer = useCallback(() => {
    onClose?.();
  }, [onClose]);
  useModalDialog(drawerRef, { active: Boolean(isOpen && deal), onClose: closeDrawer });

  // Editable CRM contact state (when deal.isImportedContact is true)
  const [contactForm, setContactForm] = useState({
    fullName: "",
    email: "",
    phone: "",
    companyName: "",
    contactType: "prospective_tenant",
    propertyTitle: "",
    budget: "",
    stage: "connected",
    notes: "",
  });
  const [savingContact, setSavingContact] = useState(false);
  const [contactSaved, setContactSaved] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removingContact, setRemovingContact] = useState(false);

  const stageLabelForCol = (col) => {
    if (!col) return "";
    if (viewingAs === "broker") return col.brokerLabel;
    if (viewingAs === "owner") return col.ownerLabel;
    return col.ownerLabel === col.brokerLabel ? col.ownerLabel : `${col.ownerLabel} / ${col.brokerLabel}`;
  };

  const handleDownloadVCard = async () => {
    setContactFeedback(null);
    const vcard = leadToVCard({
      ...deal,
      name: deal.name || deal.otherParty,
      email: deal.email || deal.otherPartyEmail,
      phone: deal.phone || deal.otherPartyPhone,
    });
    if (!vcard) {
      setContactFeedback("No contact details to save yet.");
      return;
    }
    const leadIds = normalizeLeadIds([deal]);
    if (!leadIds) {
      setContactFeedback("Only verified deal contacts can be exported.");
      return;
    }
    const { data: { session } } = await getSession();
    const receipt = await requestLeadExportAudit({
      leadIds,
      format: "vcard",
      accessToken: session?.access_token || null,
    });
    if (!hasValidLeadExportReceipt(receipt, 1, "vcard")) {
      setContactFeedback(
        receipt?.data?.message || receipt?.data?.error || "Export audit authorization is required before saving contacts."
      );
      return;
    }
    const blob = new Blob([vcard], { type: "text/vcard;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = exportFilename(`contact-${deal.otherParty || "lead"}`, "vcf");
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportTranscript = async () => {
    setExportingTranscript(true);
    setActionError(null);
    try {
      const { data: { session } } = await getSession();
      const token = session?.access_token;
      const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}) };
      if (!token && typeof window !== "undefined" && isDevelopmentMockAllowed({
        nodeEnv: process.env.NODE_ENV,
        hostname: window.location.hostname,
        userId: mockUserId,
      })) {
        headers["x-mock-user-id"] = mockUserId;
      }
      const res = await fetch(`/api/deals/${deal.id}/export`, { headers });
      if (!res.ok) throw new Error("Failed to export transcript");
      const text = await res.text();
      const blob = new Blob([text], { type: "text/plain;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `transcript-deal-${deal.id.slice(0, 8)}.txt`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      console.error(err);
      setActionError("Could not export transcript. Please try again.");
    } finally {
      setExportingTranscript(false);
    }
  };

  useEffect(() => {
    return () => {
      if (saveTimeout.current) clearTimeout(saveTimeout.current);
    };
  }, []);

  useEffect(() => {
    if (saveTimeout.current) {
      clearTimeout(saveTimeout.current);
      saveTimeout.current = null;
    }
    setSavingState("idle");
    if (deal) {
      setNotes(deal.private_notes || "");
      setActionError(null);
      setContactFeedback(null);
      setContactSaved(false);
      setConfirmRemove(false);
      if (deal.isImportedContact) {
        setContactForm({
          fullName: deal.otherParty || deal.other_party || "",
          email: deal.otherPartyEmail || "",
          phone: deal.otherPartyPhone || "",
          companyName: deal.companyName || "",
          contactType: deal.contactType || "prospective_tenant",
          propertyTitle: deal.propertyTitle || deal.property_title || "",
          budget: deal.budget != null ? String(deal.budget) : "",
          stage: columnIdForDeal(deal),
          notes: deal.lastMessage || deal.last_message || deal.private_notes || "",
        });
      }
    }
  }, [deal?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dealColumnId = deal ? columnIdForDeal(deal) : "connected";
  useEffect(() => {
    if (deal?.isImportedContact) {
      setContactForm((prev) =>
        prev.stage === dealColumnId ? prev : { ...prev, stage: dealColumnId }
      );
    }
  }, [deal?.id, deal?.isImportedContact, dealColumnId]);

  const handleNotesChange = (e) => {
    const newNotes = e.target.value;
    setNotes(newNotes);
    setSavingState("saving");
    setActionError(null);

    if (saveTimeout.current) clearTimeout(saveTimeout.current);

    saveTimeout.current = setTimeout(async () => {
      try {
        await crmFetch(`/api/deals/${deal.id}/notes`, {
          method: "PATCH",
          mockUserId,
          body: { note: newNotes },
        });
        setSavingState("saved");
        setTimeout(() => setSavingState("idle"), 2000);
        if (onDealUpdate) onDealUpdate(deal.id, { private_notes: newNotes });
      } catch (e) {
        console.error(e);
        setSavingState("idle");
        setActionError("Failed to save private notes. Please check your connection.");
      }
    }, 1000);
  };

  const handleSaveContact = async (e) => {
    e.preventDefault();
    if (!deal?.contactId || savingContact) return;
    if (!contactForm.fullName.trim()) {
      setActionError("Contact name cannot be empty.");
      return;
    }
    setSavingContact(true);
    setActionError(null);
    setContactSaved(false);
    try {
      const parsedBudget = contactForm.budget ? Number(contactForm.budget) : null;
      const res = await crmFetch(`/api/crm/contacts/${deal.contactId}`, {
        method: "PATCH",
        mockUserId,
        body: {
          fullName: contactForm.fullName.trim(),
          email: contactForm.email.trim() || null,
          phone: contactForm.phone.trim() || null,
          companyName: contactForm.companyName.trim() || null,
          contactType: contactForm.contactType,
          propertyTitle: contactForm.propertyTitle.trim() || null,
          budget: Number.isFinite(parsedBudget) && parsedBudget >= 0 ? parsedBudget : null,
          stage: contactForm.stage,
          notes: contactForm.notes.trim() || null,
        },
      });
      if (res?.contact) {
        const roleForCard = viewingAs === "all" ? (deal.myRole || "owner") : (viewingAs || deal.myRole || "owner");
        const updatedCard = contactToPipelineCard(res.contact, roleForCard);
        onContactUpdated?.(updatedCard);
      }
      setContactSaved(true);
      setTimeout(() => setContactSaved(false), 2500);
    } catch (err) {
      console.error(err);
      setActionError(sanitizeError(err, "Couldn't save contact changes."));
    } finally {
      setSavingContact(false);
    }
  };

  const handleDeleteContact = async () => {
    if (!deal?.contactId || removingContact) return;
    setRemovingContact(true);
    setActionError(null);
    try {
      await crmFetch(`/api/crm/contacts/${deal.contactId}`, {
        method: "DELETE",
        mockUserId,
      });
      onContactDeleted?.(deal.id);
      onClose?.();
    } catch (err) {
      console.error(err);
      setActionError(sanitizeError(err, "Couldn't remove this contact."));
    } finally {
      setRemovingContact(false);
    }
  };

  const getStatusColor = (status) => {
    if (status === "accepted" || status === "closed" || status === "active") return "bg-success text-background";
    if (status === "declined" || status === "withdrawn" || status === "expired" || status === "reported") return "bg-error text-background";
    if (status === "connected" || status === "pending" || status === "viewing_scheduled" || status === "pitching" || status === "invited") {
      return "bg-gold-accent text-background";
    }
    return "bg-surface-alt text-on-surface";
  };

  const isImported = Boolean(deal?.isImportedContact);
  const isIdentityRevealed = Boolean(
    deal && (isImported || deal.identityRevealed || deal.status === "accepted" || deal.status === "closed")
  );
  const activeCol = deal ? PIPELINE_COLUMNS.find((c) => c.id === columnIdForDeal(deal)) : null;
  const activeStageLabel = stageLabelForCol(activeCol) || "In Progress";

  const listingHref = deal?.propertySlug
    ? `/property/${deal.propertySlug}`
    : !isImported && deal?.myRole === "owner" && deal?.propertyId
      ? `/dashboard/inventory/${deal.propertyId}`
      : null;

  if (!mounted || !isOpen || !deal) return null;

  return createPortal(
    <>
      <div
        onClick={onClose}
        className={`fixed inset-0 backdrop-blur-sm z-[1090] ${entrance.backdrop}`}
        style={{ background: "var(--modal-scrim)" }}
      />

      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label={isImported ? "CRM Lead Details" : "Deal Details"}
        className={`fixed right-0 top-0 bottom-0 w-full md:w-[480px] bg-surface border-l border-surface-variant z-[1100] shadow-2xl flex flex-col ${entrance.drawerRight}`}
      >
            <div className="flex items-center justify-between p-6 border-b border-surface-variant">
              <h2 className="font-headline-editorial text-2xl text-on-surface flex items-center gap-2">
                {isImported ? "CRM Lead Details" : "Deal Details"}
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="min-h-11 min-w-11 flex items-center justify-center rounded-full hover:bg-surface-alt text-text-secondary transition"
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 pb-[max(2rem,calc(1.5rem+env(safe-area-inset-bottom)))] flex flex-col gap-8">
              {actionError && (
                <div role="alert" className="p-3 rounded-lg border border-error/40 bg-error/10 text-error text-xs font-mono">
                  {actionError}
                </div>
              )}

              {/* Status Pill & Stage Transition Selector */}
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs uppercase tracking-widest font-label-caps text-text-secondary">Stage</span>
                    <span className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-widest ${getStatusColor(deal.status)}`}>
                      {activeStageLabel}
                    </span>
                  </div>
                  {deal.open_gate_inbound && (
                    <span className="px-2.5 py-1 rounded bg-gold-accent/10 border border-gold-accent/30 text-gold-accent text-xs font-mono font-bold uppercase tracking-wider flex items-center gap-1.5">
                      <ShieldCheck size={12} aria-hidden="true" /> Open Gate
                    </span>
                  )}
                </div>

                {onStatusChange && (
                  <div className="flex flex-col gap-1.5 pt-1">
                    <label htmlFor="deal-stage-select" className="text-xs uppercase tracking-wider font-label-caps text-text-secondary">
                      Move Stage
                    </label>
                    <div className="relative">
                      <select
                        id="deal-stage-select"
                        value={columnIdForDeal(deal)}
                        onChange={(e) => onStatusChange(deal.id, e.target.value)}
                        className="w-full min-h-11 px-3.5 py-2.5 rounded bg-surface border border-surface-variant text-base md:text-sm font-mono uppercase text-on-surface focus:outline-none focus:border-gold-accent transition appearance-none cursor-pointer pr-10"
                      >
                        {PIPELINE_COLUMNS.map((col) => (
                          <option key={col.id} value={col.id} className="bg-surface text-on-surface font-sans">
                            {stageLabelForCol(col)}
                          </option>
                        ))}
                      </select>
                      <ChevronDown size={16} aria-hidden="true" className="absolute right-3.5 top-1/2 -translate-y-1/2 text-text-secondary pointer-events-none" />
                    </div>
                  </div>
                )}

                {!isImported && (
                  <Link
                    href={dealThreadHref(deal.id)}
                    className="min-h-11 inline-flex items-center justify-center gap-2 rounded border border-gold-accent/40 bg-gold-accent/10 px-4 py-2 font-label-caps text-label-caps uppercase text-gold-accent hover:border-gold-accent hover:bg-gold-accent/20 transition"
                  >
                    <MessageSquareText size={15} aria-hidden="true" /> Open in Inbox
                  </Link>
                )}
              </div>

              {/* Property Summary */}
              <div className="bg-surface-alt border border-surface-variant rounded-lg p-5">
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 rounded bg-surface-container flex items-center justify-center shrink-0">
                    <Building2 className="text-gold-accent" size={24} aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-working-title text-lg text-on-surface mb-1 break-words [overflow-wrap:anywhere]">{deal.propertyTitle || deal.property_title || "Untitled Property"}</h3>
                    {listingHref ? (
                      <Link
                        href={listingHref}
                        className="min-h-11 inline-flex items-center gap-1.5 text-sm text-gold-accent hover:text-gold-bright transition"
                      >
                        <MapPin size={14} aria-hidden="true" /> View listing details
                      </Link>
                    ) : (
                      <p className="text-sm text-text-secondary flex items-center gap-1.5">
                        <MapPin size={14} aria-hidden="true" />
                        {isImported ? (deal.companyName || "CRM contact record") : "Listing details unavailable"}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Contact Card */}
              <div className="bg-gradient-to-br from-surface-alt to-surface border border-surface-variant rounded-lg p-5 relative overflow-hidden group hover:border-gold-accent/30 transition">
                <div className="flex items-start gap-4 relative z-10">
                  <div className="w-12 h-12 rounded-full bg-surface-container flex items-center justify-center shrink-0 border border-surface-variant">
                    <UserCircle2 className="text-text-muted" size={24} aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-working-title text-base text-on-surface break-words [overflow-wrap:anywhere]">
                      {isIdentityRevealed ? (
                        deal.otherParty || deal.other_party || "Verified User"
                      ) : (
                        <span className="inline-flex items-center gap-1.5">
                          <LockKeyhole size={14} aria-hidden="true" className="text-gold-accent" />
                          Hidden
                        </span>
                      )}
                    </h3>
                    <p className="text-xs text-text-secondary uppercase tracking-wider font-label-caps mt-1">
                      {isImported
                        ? (CONTACT_TYPE_LABELS[deal.contactType] || "CRM Contact")
                        : (deal.otherPartyRole || (deal.myRole === "broker" ? "Owner" : "Counterparty"))}
                    </p>
                  </div>
                </div>

                {!isIdentityRevealed && (
                  <div className="mt-4 pt-4 border-t border-surface-variant/50 text-xs text-text-muted flex items-center gap-2">
                    <Calendar size={14} aria-hidden="true" /> Contact info unlocks when deal is accepted.
                  </div>
                )}

                {isIdentityRevealed && !isImported && (
                  <div className="mt-4 pt-4 border-t border-surface-variant flex flex-col gap-2">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={handleDownloadVCard}
                        className="min-h-11 px-3 py-1.5 rounded border border-surface-variant bg-surface hover:border-gold-accent/50 text-xs font-mono uppercase text-on-surface flex items-center gap-1.5 transition"
                      >
                        <Download size={14} className="text-gold-accent" aria-hidden="true" /> Save Contact (.vcf)
                      </button>
                    </div>
                    {contactFeedback && (
                      <p role="status" className="text-xs text-error">
                        {contactFeedback}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {isImported ? (
                <form onSubmit={handleSaveContact} className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-working-title text-sm text-on-surface">Edit CRM Contact</h3>
                    {contactSaved && (
                      <span className="text-xs uppercase text-success flex items-center gap-1">
                        <CheckCircle2 size={12} aria-hidden="true" /> Saved
                      </span>
                    )}
                  </div>

                  <div>
                    <label htmlFor="slideover-contact-name" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5">
                      Full Name
                    </label>
                    <input
                      id="slideover-contact-name"
                      required
                      type="text"
                      value={contactForm.fullName}
                      onChange={(e) => setContactForm({ ...contactForm, fullName: e.target.value })}
                      className="min-h-11 w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="slideover-contact-email" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5">
                        Email
                      </label>
                      <input
                        id="slideover-contact-email"
                        type="email"
                        value={contactForm.email}
                        onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })}
                        className="min-h-11 w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                      />
                    </div>
                    <div>
                      <label htmlFor="slideover-contact-phone" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5">
                        Phone
                      </label>
                      <input
                        id="slideover-contact-phone"
                        type="tel"
                        value={contactForm.phone}
                        onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })}
                        className="min-h-11 w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="slideover-contact-company" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5">
                        Company
                      </label>
                      <input
                        id="slideover-contact-company"
                        type="text"
                        value={contactForm.companyName}
                        onChange={(e) => setContactForm({ ...contactForm, companyName: e.target.value })}
                        className="min-h-11 w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                      />
                    </div>
                    <div>
                      <label htmlFor="slideover-contact-budget" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5">
                        Budget (PHP)
                      </label>
                      <input
                        id="slideover-contact-budget"
                        type="number"
                        min="0"
                        step="any"
                        value={contactForm.budget}
                        onChange={(e) => setContactForm({ ...contactForm, budget: e.target.value })}
                        className="min-h-11 w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="slideover-contact-property" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5">
                      Property / Space Title
                    </label>
                    <input
                      id="slideover-contact-property"
                      type="text"
                      value={contactForm.propertyTitle}
                      onChange={(e) => setContactForm({ ...contactForm, propertyTitle: e.target.value })}
                      className="min-h-11 w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                    />
                  </div>

                  <div>
                    <label htmlFor="slideover-contact-stage" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5">
                      Pipeline Stage
                    </label>
                    <select
                      id="slideover-contact-stage"
                      value={contactForm.stage}
                      onChange={(e) => setContactForm({ ...contactForm, stage: e.target.value })}
                      className="min-h-11 w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                    >
                      {PIPELINE_COLUMNS.map((col) => (
                        <option key={col.id} value={col.id} className="bg-surface text-on-surface">
                          {stageLabelForCol(col)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="slideover-contact-notes" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5">
                      Notes
                    </label>
                    <textarea
                      id="slideover-contact-notes"
                      rows={4}
                      value={contactForm.notes}
                      onChange={(e) => setContactForm({ ...contactForm, notes: e.target.value })}
                      placeholder="Lead requirements, follow-up notes..."
                      className="w-full bg-surface-alt border border-surface-variant rounded-lg p-3.5 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition resize-none placeholder:text-text-muted"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <button
                      type="submit"
                      disabled={savingContact}
                      className="min-h-11 px-5 py-2 rounded bg-gold-accent text-background font-label-caps text-label-caps uppercase hover:bg-gold-bright transition disabled:opacity-50"
                    >
                      {savingContact ? "Saving..." : "Save Changes"}
                    </button>

                    {!confirmRemove ? (
                      <button
                        type="button"
                        onClick={() => setConfirmRemove(true)}
                        className="min-h-11 px-3.5 py-2 rounded border border-error/40 text-error hover:bg-error/10 font-label-caps text-label-caps uppercase inline-flex items-center gap-1.5 transition"
                      >
                        <Trash2 size={14} aria-hidden="true" /> Remove
                      </button>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleDeleteContact}
                          disabled={removingContact}
                          className="min-h-11 px-3.5 py-2 rounded bg-error text-background font-label-caps text-label-caps uppercase transition disabled:opacity-50"
                        >
                          {removingContact ? "Removing..." : "Confirm Remove"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRemove(false)}
                          className="min-h-11 px-3 py-2 rounded border border-surface-variant text-text-secondary hover:text-on-surface font-label-caps text-label-caps uppercase transition"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                </form>
              ) : (
                <>
                  {/* Private Notes */}
                  <div>
                    <div className="flex justify-between items-end mb-3">
                      <h3 className="font-working-title text-sm text-on-surface flex items-center gap-2">
                        <FileText size={16} className="text-gold-accent" aria-hidden="true" /> Private Notes
                      </h3>
                      {savingState === "saving" && <span className="text-xs uppercase text-text-muted animate-pulse">Saving...</span>}
                      {savingState === "saved" && (
                        <span className="text-xs uppercase text-success flex items-center gap-1">
                          <CheckCircle2 size={12} aria-hidden="true" /> Saved
                        </span>
                      )}
                    </div>
                    <textarea
                      value={notes}
                      onChange={handleNotesChange}
                      placeholder="Jot down notes about this deal. Only you can see this."
                      className="w-full h-40 bg-surface-alt border border-surface-variant rounded-lg p-4 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition resize-none placeholder:text-text-muted"
                    />
                  </div>

                  {/* Evidentiary Transcript Export */}
                  <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg bg-surface-alt border border-surface-variant">
                    <div>
                      <h4 className="font-working-title text-sm text-on-surface flex items-center gap-2">
                        <FileText size={15} className="text-gold-accent" aria-hidden="true" /> Evidentiary Transcript
                      </h4>
                      <p className="text-xs text-text-secondary font-mono mt-0.5">
                        RFC-compliant timestamped legal record (.txt)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleExportTranscript}
                      disabled={exportingTranscript}
                      className="min-h-11 px-3 py-1.5 rounded border border-surface-variant bg-surface hover:border-gold-accent/50 text-xs font-mono uppercase text-on-surface flex items-center gap-1.5 transition disabled:opacity-50"
                    >
                      <Download size={14} className="text-gold-accent" aria-hidden="true" /> {exportingTranscript ? "Exporting..." : "Export .txt"}
                    </button>
                  </div>

                  {/* Activity — real crm_activity_log rows, newest first */}
                  <div>
                    <h3 className="font-working-title text-sm text-on-surface flex items-center gap-2 mb-4">
                      <Clock size={16} className="text-gold-accent" aria-hidden="true" /> Activity Timeline
                    </h3>
                    <DealTimeline dealId={deal.id} mockUserId={mockUserId} />
                  </div>
                </>
              )}
            </div>
          </div>
        </>,
    document.body,
  );
}
