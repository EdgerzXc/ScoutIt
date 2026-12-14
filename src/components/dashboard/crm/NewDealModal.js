"use client";

import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import useModalDialog from "@/components/ui/useModalDialog";
import { X, Building2, UserCircle2, Compass, ShieldCheck, ArrowUpRight } from "lucide-react";
import entrance from "@/components/ui/OverlayEntrance.module.css";
import { crmFetch } from "../../../lib/crmClient";
import { sanitizeError } from "@/lib/sanitizeError";
import { PIPELINE_COLUMNS } from "@/lib/deals/dealStages";
import { contactToPipelineCard } from "@/lib/crmContactMerge";

const OTHER_LISTING_OPTION = "__other__";

const CONTACT_TYPE_OPTIONS = [
  { value: "prospective_tenant", label: "Prospective Tenant" },
  { value: "buyer", label: "Buyer" },
  { value: "broker_partner", label: "Broker Partner" },
  { value: "event_organizer", label: "Event Organizer" },
  { value: "investor", label: "Investor" },
  { value: "other", label: "Other" },
];

const INITIAL_FORM = {
  selectedListingId: OTHER_LISTING_OPTION,
  customPropertyTitle: "",
  fullName: "",
  email: "",
  phone: "",
  companyName: "",
  contactType: "prospective_tenant",
  stage: "connected",
  budget: "",
  notes: "",
};

export default function NewDealModal({
  isOpen,
  onClose,
  onDealCreated,
  mockUserId,
  listings = [],
  viewingAs = "owner",
}) {
  const dialogRef = useRef(null);
  const [activeTab, setActiveTab] = useState("manual"); // "manual" | "connect"
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [formData, setFormData] = useState(() => ({
    ...INITIAL_FORM,
    selectedListingId: listings?.[0]?.id || OTHER_LISTING_OPTION,
  }));

  const handleClose = () => {
    if (loading) return;
    onClose?.();
  };

  useModalDialog(dialogRef, { active: isOpen, onClose: handleClose });

  useEffect(() => {
    if (!isOpen) return;
    setFormData((prev) => {
      if (prev.selectedListingId !== OTHER_LISTING_OPTION || prev.customPropertyTitle || !listings?.length) {
        return prev;
      }
      return { ...prev, selectedListingId: listings[0].id };
    });
  }, [isOpen, listings]);

  if (!isOpen || typeof document === "undefined") return null;

  const selectedListing = listings.find((l) => l.id === formData.selectedListingId) || null;
  const isOtherListing = !selectedListing || formData.selectedListingId === OTHER_LISTING_OPTION;

  const stageLabel = (col) => {
    if (viewingAs === "broker") return col.brokerLabel;
    if (viewingAs === "owner") return col.ownerLabel;
    return col.ownerLabel === col.brokerLabel ? col.ownerLabel : `${col.ownerLabel} / ${col.brokerLabel}`;
  };

  const resetForm = () => {
    setFormData({
      ...INITIAL_FORM,
      selectedListingId: listings?.[0]?.id || OTHER_LISTING_OPTION,
    });
    setError("");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.fullName.trim()) {
      setError("Contact name is required.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const propertyTitle = selectedListing
        ? selectedListing.title
        : formData.customPropertyTitle.trim() || null;

      const parsedBudget = formData.budget ? Number(formData.budget) : null;
      const res = await crmFetch("/api/crm/contacts", {
        method: "POST",
        mockUserId,
        body: {
          contacts: [
            {
              fullName: formData.fullName.trim(),
              email: formData.email.trim() || null,
              phone: formData.phone.trim() || null,
              companyName: formData.companyName.trim() || null,
              contactType: formData.contactType,
              source: "manual_entry",
              requirements: {
                budget: Number.isFinite(parsedBudget) && parsedBudget > 0 ? parsedBudget : null,
                propertyTitle,
                propertyId: selectedListing?.id || null,
                propertySlug: selectedListing?.canonicalSlug || selectedListing?.slug || null,
                notes: formData.notes.trim() || null,
                stage: formData.stage,
              },
            },
          ],
        },
      });

      const savedContact = res?.contacts?.[0];
      if (!savedContact) {
        throw new Error("Contact was not returned by the server.");
      }
      const roleForCard = viewingAs === "all" ? "owner" : (viewingAs || "owner");
      const card = contactToPipelineCard(savedContact, roleForCard);
      onDealCreated?.(card);
      resetForm();
      onClose?.();
    } catch (err) {
      console.error(err);
      setError(sanitizeError(err, "Couldn't save this CRM lead."));
    } finally {
      setLoading(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[1100] flex items-center justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div
        className={`absolute inset-0 backdrop-blur-sm ${entrance.backdrop}`}
        style={{ background: "var(--modal-scrim)" }}
        onClick={handleClose}
      />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-deal-modal-title"
        className={`relative w-full max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto bg-surface border border-surface-variant rounded-xl shadow-2xl ${entrance.panel}`}
      >
          <div className="flex justify-between items-center p-6 border-b border-surface-variant bg-surface/50">
            <h2 id="new-deal-modal-title" className="font-headline-editorial text-2xl text-on-surface flex items-center gap-2">
              Add to Pipeline
            </h2>
            <button
              type="button"
              onClick={handleClose}
              disabled={loading}
              aria-label="Close"
              className="min-h-11 min-w-11 flex items-center justify-center rounded-full text-text-muted hover:text-on-surface transition disabled:opacity-40"
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>

          <div role="tablist" aria-label="Pipeline entry type" className="grid grid-cols-2 border-b border-surface-variant bg-surface-alt/50">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "manual"}
              onClick={() => setActiveTab("manual")}
              className={`min-h-11 px-4 py-2.5 font-label-caps text-label-caps uppercase transition border-b-2 ${
                activeTab === "manual"
                  ? "border-gold-accent text-gold-accent bg-surface"
                  : "border-transparent text-text-secondary hover:text-on-surface"
              }`}
            >
              Add CRM Lead
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "connect"}
              onClick={() => setActiveTab("connect")}
              className={`min-h-11 px-4 py-2.5 font-label-caps text-label-caps uppercase transition border-b-2 ${
                activeTab === "connect"
                  ? "border-gold-accent text-gold-accent bg-surface"
                  : "border-transparent text-text-secondary hover:text-on-surface"
              }`}
            >
              Start Platform Connect
            </button>
          </div>

          {activeTab === "manual" ? (
            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              <div>
                <label htmlFor="crm-lead-listing" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5 flex items-center gap-2">
                  <Building2 size={14} aria-hidden="true" /> Property / Space
                </label>
                <select
                  id="crm-lead-listing"
                  className="min-h-11 w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2.5 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                  value={formData.selectedListingId}
                  onChange={(e) => setFormData({ ...formData, selectedListingId: e.target.value })}
                >
                  {listings.map((l) => (
                    <option key={l.id} value={l.id} className="bg-surface text-on-surface">
                      {l.title}
                    </option>
                  ))}
                  <option value={OTHER_LISTING_OPTION} className="bg-surface text-on-surface">
                    Other / General
                  </option>
                </select>
              </div>

              {isOtherListing && (
                <div>
                  <label htmlFor="crm-lead-custom-property" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5">
                    Space or Requirement Title (Optional)
                  </label>
                  <input
                    id="crm-lead-custom-property"
                    type="text"
                    placeholder="e.g. 2BR BGC Office Suite"
                    className="min-h-11 w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2.5 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                    value={formData.customPropertyTitle}
                    onChange={(e) => setFormData({ ...formData, customPropertyTitle: e.target.value })}
                  />
                </div>
              )}

              <div>
                <label htmlFor="crm-lead-name" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5 flex items-center gap-2">
                  <UserCircle2 size={14} aria-hidden="true" /> Contact Name
                </label>
                <input
                  id="crm-lead-name"
                  required
                  type="text"
                  placeholder="Full name of client or partner"
                  className="min-h-11 w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2.5 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                  value={formData.fullName}
                  onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="crm-lead-email" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5">
                    Email
                  </label>
                  <input
                    id="crm-lead-email"
                    type="email"
                    placeholder="name@company.com"
                    className="min-h-11 w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2.5 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor="crm-lead-phone" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5">
                    Phone
                  </label>
                  <input
                    id="crm-lead-phone"
                    type="tel"
                    placeholder="+63 917 000 0000"
                    className="min-h-11 w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2.5 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="crm-lead-company" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5">
                    Company
                  </label>
                  <input
                    id="crm-lead-company"
                    type="text"
                    placeholder="Company or brokerage"
                    className="min-h-11 w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2.5 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                    value={formData.companyName}
                    onChange={(e) => setFormData({ ...formData, companyName: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor="crm-lead-type" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5">
                    Contact Type
                  </label>
                  <select
                    id="crm-lead-type"
                    className="min-h-11 w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2.5 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                    value={formData.contactType}
                    onChange={(e) => setFormData({ ...formData, contactType: e.target.value })}
                  >
                    {CONTACT_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value} className="bg-surface text-on-surface">
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="crm-lead-stage" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5">
                    Initial Stage
                  </label>
                  <select
                    id="crm-lead-stage"
                    className="min-h-11 w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2.5 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                    value={formData.stage}
                    onChange={(e) => setFormData({ ...formData, stage: e.target.value })}
                  >
                    {PIPELINE_COLUMNS.map((col) => (
                      <option key={col.id} value={col.id} className="bg-surface text-on-surface">
                        {stageLabel(col)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="crm-lead-budget" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5">
                    Budget (PHP, Optional)
                  </label>
                  <input
                    id="crm-lead-budget"
                    type="number"
                    min="0"
                    step="any"
                    placeholder="e.g. 150000"
                    className="min-h-11 w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2.5 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                    value={formData.budget}
                    onChange={(e) => setFormData({ ...formData, budget: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="crm-lead-notes" className="block text-xs font-label-caps text-text-secondary uppercase tracking-wider mb-1.5">
                  Notes
                </label>
                <textarea
                  id="crm-lead-notes"
                  rows={3}
                  placeholder="Context, preferred move-in date, or requirements..."
                  className="w-full bg-surface-alt border border-surface-variant rounded px-3.5 py-2.5 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition resize-none"
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                />
              </div>

              {error && (
                <div role="alert" className="text-error text-sm bg-error/10 border border-error/30 rounded px-3 py-2">
                  {error}
                </div>
              )}

              <div className="pt-3 flex flex-col-reverse sm:flex-row justify-end gap-3">
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={loading}
                  className="w-full sm:w-auto min-h-11 inline-flex items-center justify-center px-6 py-2 rounded text-sm font-working-title text-text-secondary hover:text-on-surface transition disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full sm:w-auto min-h-11 inline-flex items-center justify-center bg-gold-accent text-background font-bold font-working-title px-6 py-2 rounded shadow-[0_0_15px_rgba(var(--accent-rgb),0.35)] motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-[0.97] transition duration-160 ease-out disabled:opacity-50 disabled:hover:translate-y-0"
                >
                  {loading ? "Saving..." : "Save CRM Lead"}
                </button>
              </div>
            </form>
          ) : (
            <div className="p-6 space-y-5">
              <div className="rounded-lg border border-gold-accent/30 bg-gold-accent/5 p-4 space-y-2">
                <p className="font-working-title text-base text-on-surface flex items-center gap-2">
                  <ShieldCheck size={18} className="text-gold-accent shrink-0" aria-hidden="true" />
                  Verified Connect Requests
                </p>
                <p className="font-body text-sm leading-relaxed text-text-secondary">
                  Platform deal rooms start directly from a verified listing or advisor profile so identity disclosure, routing, and two-sided handshakes stay protected.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Link
                  href="/property"
                  onClick={onClose}
                  className="min-h-11 flex items-center justify-between gap-2 rounded-lg border border-gold-accent/40 bg-gold-accent/10 px-4 py-3 font-label-caps text-label-caps uppercase text-gold-accent hover:border-gold-accent hover:bg-gold-accent/20 transition"
                >
                  <span className="flex items-center gap-2">
                    <Compass size={16} aria-hidden="true" /> Browse Spaces
                  </span>
                  <ArrowUpRight size={15} aria-hidden="true" />
                </Link>
                <Link
                  href="/brokers"
                  onClick={onClose}
                  className="min-h-11 flex items-center justify-between gap-2 rounded-lg border border-surface-variant bg-surface-alt px-4 py-3 font-label-caps text-label-caps uppercase text-on-surface hover:border-gold-accent/50 transition"
                >
                  <span className="flex items-center gap-2">
                    <UserCircle2 size={16} className="text-gold-accent" aria-hidden="true" /> Find Property Advisors
                  </span>
                  <ArrowUpRight size={15} aria-hidden="true" />
                </Link>
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  onClick={handleClose}
                  className="min-h-11 inline-flex items-center justify-center px-6 py-2 rounded text-sm font-working-title text-text-secondary hover:text-on-surface transition"
                >
                  Close
                </button>
              </div>
            </div>
          )}
        </div>
      </div>,
    document.body,
  );
}
