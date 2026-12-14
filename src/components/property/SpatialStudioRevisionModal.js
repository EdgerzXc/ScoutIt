"use client";

import { useState, useRef, useEffect, useCallback, useId } from "react";
import { createPortal } from "react-dom";
import { getSession } from "@/lib/authClient";
import { useModalDialog } from "@/components/ui/useModalDialog";
import { parseRetryAfterSeconds } from "@/lib/cms/publicCatalog";
import PrivacyNotice from "@/components/ui/PrivacyNotice";
import { Wrench, Clock, Check, AlertCircle, X } from "lucide-react";

const REVISION_ELEMENTS = [
  { id: "flooring", label: "Flooring & Baseboards" },
  { id: "partitions", label: "Partitions & Walls" },
  { id: "lighting", label: "Ceiling & Recessed Lighting" },
  { id: "furniture", label: "Fixed Millwork & Furniture Layout" },
  { id: "fenestration", label: "Glazing & Window Views" },
];

export default function SpatialStudioRevisionModal({
  isOpen,
  onClose,
  property,
  onSuccess,
}) {
  const modalRef = useRef(null);
  const notesId = useId();

  const [mounted, setMounted] = useState(false);
  const [selectedElements, setSelectedElements] = useState(["flooring"]);
  const [revisionNotes, setRevisionNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);

  const handleClose = useCallback(() => {
    if (isSubmitting) return;
    onClose?.();
  }, [isSubmitting, onClose]);

  useModalDialog(modalRef, { active: isOpen, onClose: handleClose });

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (isOpen) {
      setErrorMsg(null);
    }
  }, [isOpen]);

  if (!isOpen || !mounted) return null;

  const toggleElement = (id) => {
    setSelectedElements((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!revisionNotes || revisionNotes.trim().length < 5) {
      setErrorMsg("Please provide detailed instructions (at least 5 characters).");
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const { data: { session } = {} } = await getSession();
      const headers = { "Content-Type": "application/json" };
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }

      const res = await fetch("/api/spatial/revision", {
        method: "POST",
        headers,
        body: JSON.stringify({
          propertyId: property?.id || property?.slug,
          revisionNotes: revisionNotes.trim(),
          targetElements: selectedElements,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) {
          throw new Error("Please sign in again to continue.");
        }
        if (res.status === 429) {
          const wait = parseRetryAfterSeconds(res.headers?.get?.("retry-after"));
          throw new Error(wait ? `Too many requests right now. Wait ${wait}s and try again.` : "Too many requests right now. Wait a moment and try again.");
        }
        throw new Error(data?.error || "Failed to submit revision request");
      }

      onSuccess?.(data);
      onClose();
    } catch (err) {
      setErrorMsg(err.message || "Failed to submit revision");
    } finally {
      setIsSubmitting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[1100] flex items-center justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-md animate-[fadeIn_0.2s_ease]"
      style={{ backgroundColor: "var(--modal-scrim)" }}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="spatial-revision-title"
        className="w-full max-w-xl bg-surface border border-border rounded-2xl shadow-2xl p-6 sm:p-8 flex flex-col gap-6 max-h-[90dvh] overflow-y-auto text-text-primary"
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-border-subtle pb-4">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-[12px] uppercase tracking-widest text-[var(--accent)] font-bold flex items-center gap-1.5">
                <Wrench size={14} className="text-[var(--accent)]" />
                ScoutIt Spatial Studio
              </span>
              <span className="text-[12px] font-mono uppercase tracking-wider text-success font-semibold flex items-center gap-1">
                <Clock size={12} />
                Priority Queue Request
              </span>
            </div>
            <h2 id="spatial-revision-title" className="text-xl sm:text-2xl font-bold font-editorial text-text-primary">
              Request Studio Scene Tweak
            </h2>
            <p className="text-xs text-text-secondary leading-relaxed">
              Bypasses the general backlog for <span className="text-[var(--accent-bright)] font-semibold">{property?.title || property?.name || "Selected Property"}</span> since base 3D scene geometry is already built.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            className="min-h-11 min-w-11 flex items-center justify-center p-2 text-text-muted hover:text-text-primary transition rounded-lg hover:bg-surface-alt disabled:opacity-40"
            aria-label="Close modal"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          {/* Targeted Elements */}
          <div className="flex flex-col gap-2">
            <span className="font-mono text-[12px] uppercase tracking-wider text-text-secondary font-semibold">
              Target Fit-Out Elements
            </span>
            <div className="flex flex-wrap gap-2">
              {REVISION_ELEMENTS.map((elem) => {
                const isSelected = selectedElements.includes(elem.id);
                return (
                  <button
                    key={elem.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => toggleElement(elem.id)}
                    className={`min-h-11 px-3 py-1.5 rounded-lg font-mono text-[12px] uppercase tracking-wider transition flex items-center gap-1.5 ${
                      isSelected
                        ? "bg-[var(--accent-fill)] text-[var(--on-accent)] font-bold shadow-sm"
                        : "bg-surface-alt text-text-secondary hover:text-text-primary border border-border"
                    }`}
                  >
                    {isSelected && <Check size={12} strokeWidth={3} />}
                    <span>{elem.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Revision Notes */}
          <div className="flex flex-col gap-2">
            <label htmlFor={notesId} className="font-mono text-[12px] uppercase tracking-wider text-text-secondary font-semibold">
              Detailed Revision Instructions
            </label>
            <textarea
              id={notesId}
              rows={4}
              required
              value={revisionNotes}
              onChange={(e) => setRevisionNotes(e.target.value)}
              placeholder="e.g. Please replace the bedroom oak flooring with herringbone walnut, and adjust the living room partition to frameless fluted glass."
              className="w-full rounded-xl bg-surface-alt border border-border px-3.5 py-2.5 text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:border-[var(--accent)] transition resize-none"
            />
          </div>

          {/* Scheduling Notice */}
          <div className="p-3.5 rounded-xl bg-surface-alt border border-border flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock size={16} className="text-[var(--accent)] shrink-0" />
              <span className="font-mono text-[12px] uppercase tracking-wider text-text-secondary">
                Queued for studio scene update <strong className="text-[var(--accent-bright)]">(pilot timeline varies)</strong>
              </span>
            </div>
            <span className="px-2 py-0.5 rounded font-mono text-[12px] uppercase tracking-wider bg-success/10 text-success font-bold border border-success/30 shrink-0">
              Included
            </span>
          </div>

          {errorMsg && (
            <div role="alert" className="p-3 rounded-lg bg-error/10 border border-error/30 text-error text-xs flex items-center gap-2">
              <AlertCircle size={14} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={handleClose}
              disabled={isSubmitting}
              className="min-h-11 px-5 py-2.5 rounded-xl border border-border text-text-secondary hover:text-text-primary font-mono text-xs uppercase tracking-wider transition disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || revisionNotes.trim().length < 5}
              className="min-h-11 px-6 py-2.5 rounded-xl bg-[var(--accent-fill)] text-[var(--on-accent)] hover:bg-[var(--accent-fill-hover)] disabled:opacity-40 disabled:cursor-not-allowed font-mono text-xs uppercase tracking-wider font-bold transition shadow-lg active:scale-95"
            >
              {isSubmitting ? "Queueing..." : "Submit Express Revision"}
            </button>
          </div>
          <PrivacyNotice />
        </form>
      </div>
    </div>,
    document.body
  );
}
