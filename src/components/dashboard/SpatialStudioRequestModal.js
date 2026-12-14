"use client";

import { useState, useRef, useEffect, useCallback, useId } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { getSession } from "@/lib/authClient";
import { useModalDialog } from "@/components/ui/useModalDialog";
import { parseRetryAfterSeconds } from "@/lib/cms/publicCatalog";
import { uploadPropertyPhoto, uploadPropertyVideo } from "@/lib/storage";
import {
  SPATIAL_STYLE_PRESETS,
  resolveSpatialEntitlement,
  SPATIAL_SLA_HOURS,
} from "@/lib/spatialStudio";
import { presetToDefaultMaterials } from "@/lib/spatial/floorplanSchema";
import { Sparkles, Upload, Check, AlertCircle, X, Layers, Box, RotateCcw } from "lucide-react";

const Floorplan3DViewer = dynamic(() => import("@/components/property/Floorplan3DViewer"), {
  ssr: false,
  loading: () => (
    <div className="h-[340px] rounded-xl border border-border bg-surface-alt flex items-center justify-center font-mono text-xs uppercase tracking-wider text-gold-accent">
      Loading 3D workspace...
    </div>
  ),
});

export default function SpatialStudioRequestModal({
  isOpen,
  onClose,
  property,
  listings = [],
  currentTier = "starry",
  currentConnects = 0,
  monthlyGenerationsUsed = 0,
  onSuccess,
}) {
  const modalRef = useRef(null);
  const fileInputId = useId();
  const notesInputId = useId();
  const sourceUrlInputId = useId();

  const [studioMode, setStudioMode] = useState("floorplan"); // "floorplan" | "concierge"
  const [selectedPreset, setSelectedPreset] = useState("minimalist_organic");
  const [selectedFile, setSelectedFile] = useState(null);
  const [conciergeSourceUrl, setConciergeSourceUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSavingPlan, setIsSavingPlan] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [generatedPlan, setGeneratedPlan] = useState(null);
  const [providerMeta, setProviderMeta] = useState(null);
  const [previewMaterials, setPreviewMaterials] = useState(() => presetToDefaultMaterials("minimalist_organic"));
  const [targetPropertyId, setTargetPropertyId] = useState(property?.id || property?.slug || "");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const handleClose = useCallback(() => {
    if (isSubmitting || isSavingPlan) return;
    onClose?.();
  }, [isSubmitting, isSavingPlan, onClose]);

  useModalDialog(modalRef, { active: isOpen, onClose: handleClose });

  useEffect(() => {
    setTargetPropertyId(property?.id || property?.slug || listings?.[0]?.id || "");
  }, [property?.id, property?.slug, listings, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setStudioMode("floorplan");
    setSelectedFile(null);
    setConciergeSourceUrl("");
    setNotes("");
    setErrorMsg(null);
    setGeneratedPlan(null);
    setProviderMeta(null);
  }, [isOpen]);

  if (!isOpen || !mounted) return null;

  const entitlement = resolveSpatialEntitlement({
    tier: currentTier,
    monthlyGenerationsUsed,
    currentConnects,
  });

  const resolvedProperty =
    (Array.isArray(listings) ? listings.find((l) => (l.id || l.slug) === targetPropertyId) : null) ||
    property ||
    null;

  const handlePresetSelect = (presetId) => {
    setSelectedPreset(presetId);
    setPreviewMaterials(presetToDefaultMaterials(presetId));
  };

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      setSelectedFile(e.target.files[0]);
      setErrorMsg(null);
    }
  };

  const handleRoomRename = (roomId, nextName) => {
    setGeneratedPlan((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        rooms: prev.rooms.map((r) => (r.id === roomId ? { ...r, name: nextName } : r)),
      };
    });
  };

  const handleGenerateFloorplan = async (e) => {
    e.preventDefault();
    if (!entitlement.canProceed) {
      setErrorMsg(entitlement.reason);
      return;
    }
    if (!selectedFile) {
      setErrorMsg("Upload a PNG, JPG, WebP, or PDF floor plan first.");
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const { data: { session } = {} } = await getSession();
      const headers = {};
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }

      const formData = new FormData();
      formData.append("file", selectedFile);
      formData.append("stylePreset", selectedPreset);
      if (resolvedProperty?.id || resolvedProperty?.slug) {
        formData.append("propertyId", String(resolvedProperty.id || resolvedProperty.slug));
      }
      if (notes.trim()) {
        formData.append("notes", notes.trim());
      }
      formData.append("saveToProperty", "false");

      const res = await fetch("/api/spatial/floorplan-to-3d", {
        method: "POST",
        headers,
        body: formData,
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.plan) {
        if (res.status === 401) {
          throw new Error("Please sign in again to continue.");
        }
        if (res.status === 429) {
          const wait = parseRetryAfterSeconds(res.headers?.get?.("retry-after"));
          throw new Error(wait ? `Too many requests right now. Wait ${wait}s and try again.` : "Too many requests right now. Wait a moment and try again.");
        }
        throw new Error(data?.error || "Could not convert floor plan to 3D.");
      }

      setGeneratedPlan(data.plan);
      setProviderMeta(data.provider || null);
      setPreviewMaterials(data.plan.materialConfig || presetToDefaultMaterials(selectedPreset));
    } catch (err) {
      setErrorMsg(err.message || "Could not convert floor plan right now.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveFloorplanToVault = async () => {
    const savePropId = resolvedProperty?.id || resolvedProperty?.slug || targetPropertyId;
    if (!savePropId || !generatedPlan) {
      setErrorMsg("Create or select a property dossier first to save this 3D floor plan.");
      return;
    }

    setIsSavingPlan(true);
    setErrorMsg(null);

    try {
      const { data: { session } = {} } = await getSession();
      const headers = { "Content-Type": "application/json" };
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }

      const res = await fetch("/api/spatial/floorplan-to-3d", {
        method: "POST",
        headers,
        body: JSON.stringify({
          action: "save",
          propertyId: String(savePropId),
          plan: {
            ...generatedPlan,
            materialConfig: previewMaterials,
          },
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
        throw new Error(data?.error || "Failed to save 3D floor plan to Vault");
      }

      onSuccess?.({ mode: "floorplan", saved: true, plan: data.plan });
      setGeneratedPlan(null);
      setSelectedFile(null);
      onClose();
    } catch (err) {
      setErrorMsg(err.message || "Failed to save 3D floor plan");
    } finally {
      setIsSavingPlan(false);
    }
  };

  const handleSubmitConcierge = async (e) => {
    e.preventDefault();
    if (!entitlement.canProceed) {
      setErrorMsg(entitlement.reason);
      return;
    }

    const trimmedUrl = conciergeSourceUrl.trim();
    const targetPropId = resolvedProperty?.id || resolvedProperty?.slug;
    if (!targetPropId) {
      setErrorMsg("Select a property listing before queueing a 3D build.");
      return;
    }
    if (!selectedFile && !trimmedUrl) {
      setErrorMsg("Upload a walkthrough video/image or paste a hosted link to your CAD/PDF file.");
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

      let resolvedFileUrl = trimmedUrl || null;
      if (selectedFile) {
        const mime = (selectedFile.type || "").toLowerCase();
        if (mime.startsWith("video/")) {
          const uploaded = await uploadPropertyVideo(selectedFile, {
            ownerId: session?.user?.id,
            propertyId: String(targetPropId),
            token: session?.access_token,
          });
          resolvedFileUrl = uploaded?.path || uploaded?.storage_path || null;
        } else if (mime === "image/png" || mime === "image/jpeg" || mime === "image/webp") {
          resolvedFileUrl = await uploadPropertyPhoto(selectedFile);
        } else if (!resolvedFileUrl) {
          throw new Error("For .dwg or .pdf CAD files, paste a hosted link (Google Drive, Dropbox, etc.) below so your file is not lost.");
        }
      }

      const res = await fetch("/api/spatial/request", {
        method: "POST",
        headers,
        body: JSON.stringify({
          propertyId: targetPropId,
          stylePreset: selectedPreset,
          notes,
          fileUrl: resolvedFileUrl,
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
        throw new Error(data?.error || "Failed to submit generation request");
      }

      onSuccess?.({ mode: "concierge", ...data });
      onClose();
    } catch (err) {
      setErrorMsg(err.message || "Failed to submit request");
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
        aria-labelledby="spatial-modal-title"
        className="w-full max-w-2xl bg-surface border border-border rounded-2xl shadow-2xl p-5 sm:p-8 flex flex-col gap-5 max-h-[90dvh] overflow-y-auto text-text-primary"
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-border-subtle pb-4">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-[12px] uppercase tracking-widest text-[var(--accent)] font-bold flex items-center gap-1.5">
                <Sparkles size={14} className="text-[var(--accent)]" />
                ScoutIt Spatial Studio
              </span>
              <span className="text-[12px] font-mono uppercase tracking-wider text-text-muted">
                · {studioMode === "floorplan" ? "Instant AI 3D" : "24–48h SLA"}
              </span>
            </div>
            <h2 id="spatial-modal-title" className="text-xl sm:text-2xl font-bold font-editorial text-text-primary">
              {studioMode === "floorplan" ? "Floor Plan to 3D Vault" : "Generate 3D Spatial Twin"}
            </h2>
            <p className="text-xs sm:text-sm text-text-secondary leading-relaxed">
              Target Property:{" "}
              <span className="text-[var(--accent-bright)] font-semibold">
                {resolvedProperty?.title || resolvedProperty?.name || "Draft Preview (Select listing to save)"}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting || isSavingPlan}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center p-2 text-text-muted hover:text-text-primary transition rounded-lg hover:bg-surface-alt disabled:opacity-40"
            aria-label="Close modal"
          >
            <X size={18} />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-surface-alt border border-border" role="tablist" aria-label="3D Studio Mode">
          <button
            type="button"
            role="tab"
            aria-selected={studioMode === "floorplan"}
            onClick={() => {
              setStudioMode("floorplan");
              setSelectedFile(null);
              setErrorMsg(null);
            }}
            className={`min-h-11 px-3 py-2 rounded-lg font-mono text-[12px] uppercase tracking-wider flex items-center justify-center gap-1.5 transition ${
              studioMode === "floorplan"
                ? "bg-[var(--accent-fill)] text-[var(--on-accent)] font-bold"
                : "text-text-secondary hover:text-text-primary"
            }`}
          >
            <Box size={14} aria-hidden="true" />
            <span>Instant 3D (Floor Plan)</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={studioMode === "concierge"}
            onClick={() => {
              setStudioMode("concierge");
              setSelectedFile(null);
              setErrorMsg(null);
            }}
            className={`min-h-11 px-3 py-2 rounded-lg font-mono text-[12px] uppercase tracking-wider flex items-center justify-center gap-1.5 transition ${
              studioMode === "concierge"
                ? "bg-[var(--accent-fill)] text-[var(--on-accent)] font-bold"
                : "text-text-secondary hover:text-text-primary"
            }`}
          >
            <Layers size={14} aria-hidden="true" />
            <span>Studio Queue (24-48h)</span>
          </button>
        </div>

        {/* Property Picker when multiple listings exist and no single fixed property was passed */}
        {Array.isArray(listings) && listings.length > 0 && !property?.id && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="spatial-target-listing" className="font-mono text-[12px] uppercase tracking-wider text-text-secondary font-semibold">
              Property Listing
            </label>
            <select
              id="spatial-target-listing"
              value={targetPropertyId}
              onChange={(e) => setTargetPropertyId(e.target.value)}
              className="min-h-11 w-full rounded-xl bg-surface-alt border border-border px-3.5 py-2 text-sm text-text-primary focus:outline-none focus:border-[var(--accent)]"
            >
              {listings.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title || "Untitled Property"}
                </option>
              ))}
            </select>
          </div>
        )}

        {studioMode === "floorplan" && generatedPlan ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
              <span>
                Verify your room names and test materials below before saving to the Vault.
              </span>
              {providerMeta?.id && (
                <span className="font-mono text-[12px] uppercase tracking-wider text-[var(--accent)]">
                  Engine: {providerMeta.id === "external_cv_webhook" ? "Dedicated 3D API" : "Free Gemini Vision"}
                </span>
              )}
            </div>

            <Floorplan3DViewer
              plan={generatedPlan}
              materialConfig={previewMaterials}
              onMaterialChange={setPreviewMaterials}
              canRequestRevision={false}
              heightClass="h-[320px] sm:h-[360px]"
            />

            {/* Quick 2D room label check */}
            <div className="flex flex-col gap-2">
              <span className="font-mono text-[12px] uppercase tracking-wider text-text-secondary font-semibold">
                Verify Room Labels
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(generatedPlan.rooms || []).map((room) => (
                  <div key={room.id} className="flex items-center gap-2 rounded-lg bg-surface-alt border border-border px-3 py-1.5">
                    <input
                      type="text"
                      value={room.name}
                      onChange={(e) => handleRoomRename(room.id, e.target.value)}
                      aria-label={`Room label for ${room.id}`}
                      className="flex-1 min-w-0 bg-transparent text-sm text-text-primary focus:outline-none min-h-9"
                    />
                    <span className="font-mono text-[12px] text-text-muted shrink-0">
                      {room.sqm} sqm
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {errorMsg && (
              <div role="alert" className="p-3 rounded-lg bg-error/10 border border-error/30 text-error text-xs flex items-center gap-2">
                <AlertCircle size={14} className="shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={() => setGeneratedPlan(null)}
                className="min-h-11 px-4 py-2 rounded-xl border border-border text-text-secondary hover:text-text-primary font-mono text-xs uppercase tracking-wider inline-flex items-center gap-1.5 transition"
              >
                <RotateCcw size={13} aria-hidden="true" />
                <span>Regenerate</span>
              </button>
              <button
                type="button"
                onClick={handleSaveFloorplanToVault}
                disabled={isSavingPlan}
                className="min-h-11 px-6 py-2.5 rounded-xl bg-[var(--accent-fill)] text-[var(--on-accent)] hover:bg-[var(--accent-fill-hover)] disabled:opacity-40 font-mono text-xs uppercase tracking-wider font-bold transition shadow-lg active:scale-95"
              >
                {isSavingPlan ? "Saving..." : "Save 3D to Vault"}
              </button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={studioMode === "floorplan" ? handleGenerateFloorplan : handleSubmitConcierge}
            className="flex flex-col gap-5"
          >
            {/* Pillar 1: Pre-Flight Style & Palette Selector */}
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <label className="font-mono text-[12px] uppercase tracking-wider text-text-secondary font-semibold">
                  1. Select Aesthetic Moodboard Preset
                </label>
                <span className="text-[12px] font-mono text-[var(--accent)]">
                  Required for 1st-Time Accuracy
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {Object.values(SPATIAL_STYLE_PRESETS).map((preset) => {
                  const isSelected = selectedPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => handlePresetSelect(preset.id)}
                      className={`text-left p-4 rounded-xl border transition flex flex-col justify-between gap-3 relative min-h-11 ${
                        isSelected
                          ? "bg-surface-alt border-[var(--accent)] shadow-[0_0_15px_rgba(var(--accent-rgb),0.15)]"
                          : "bg-surface-variant/40 border-border hover:border-border-subtle"
                      }`}
                    >
                      {isSelected && (
                        <div className="absolute top-3 right-3 w-5 h-5 rounded-full bg-[var(--accent-fill)] text-[var(--on-accent)] flex items-center justify-center">
                          <Check size={12} strokeWidth={3} />
                        </div>
                      )}
                      <div className="flex flex-col gap-1 pr-5">
                        <span className="font-mono text-xs uppercase tracking-wide font-bold text-text-primary">
                          {preset.name}
                        </span>
                        <span className="text-[12px] text-text-muted leading-tight">
                          {preset.subtitle}
                        </span>
                      </div>

                      <div className="flex flex-col gap-1.5 pt-2 border-t border-border-subtle">
                        <span className="text-[12px] font-mono text-[var(--accent-bright)]">
                          {preset.materials.slice(0, 2).join(" · ")}
                        </span>
                        <span className="text-[12px] text-text-muted truncate">
                          {preset.lighting}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step 2: Upload */}
            <div className="flex flex-col gap-2">
              <label htmlFor={fileInputId} className="font-mono text-[12px] uppercase tracking-wider text-text-secondary font-semibold">
                {studioMode === "floorplan"
                  ? "2. Upload 2D Floor Plan (PNG, JPG, WebP, PDF)"
                  : "2. Upload Walkthrough Video / Image (or paste CAD link below)"}
              </label>
              <div className="relative border-2 border-dashed border-border hover:border-[var(--accent)]/50 focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent)]/40 rounded-xl p-6 flex flex-col items-center justify-center gap-2 bg-surface-alt/30 transition text-center cursor-pointer">
                <input
                  id={fileInputId}
                  type="file"
                  accept={studioMode === "floorplan" ? "image/png,image/jpeg,image/webp,.pdf" : "video/mp4,video/quicktime,image/png,image/jpeg,image/webp"}
                  onChange={handleFileChange}
                  className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                />
                <Upload size={24} className="text-[var(--accent)] mb-1" />
                {selectedFile ? (
                  <div className="flex flex-col items-center">
                    <span className="font-mono text-xs text-[var(--accent-bright)] font-bold">
                      {selectedFile.name}
                    </span>
                    <span className="text-[12px] text-text-muted">
                      {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB · Ready to upload
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center">
                    <span className="text-xs text-text-primary font-medium">
                      {studioMode === "floorplan"
                        ? "Tap or drop a 2D floor plan image or PDF (max 8 MB)"
                        : "Drag and drop a walkthrough video or floor plan image"}
                    </span>
                    <span className="text-[12px] text-text-muted mt-0.5">
                      {studioMode === "floorplan"
                        ? "Accepted: .png, .jpg, .webp, .pdf"
                        : "Accepted: .mp4, .mov, .png, .jpg, .webp"}
                    </span>
                  </div>
                )}
              </div>
              {studioMode === "concierge" && (
                <div className="flex flex-col gap-1.5 mt-1">
                  <label htmlFor={sourceUrlInputId} className="font-mono text-[12px] uppercase tracking-wider text-text-secondary font-semibold">
                    Or Hosted CAD / PDF / Drive Link
                  </label>
                  <input
                    id={sourceUrlInputId}
                    type="url"
                    value={conciergeSourceUrl}
                    onChange={(e) => setConciergeSourceUrl(e.target.value)}
                    placeholder="https://drive.google.com/... or https://..."
                    className="min-h-11 w-full rounded-xl bg-surface-alt border border-border px-3.5 py-2 text-sm text-text-primary placeholder:text-text-muted focus:border-[var(--accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                  />
                </div>
              )}
            </div>

            {/* Notes */}
            <div className="flex flex-col gap-2">
              <label htmlFor={notesInputId} className="font-mono text-[12px] uppercase tracking-wider text-text-secondary font-semibold">
                {studioMode === "floorplan" ? "3. Layout Hints (Optional)" : "3. Architectural & Fit-Out Notes (Optional)"}
              </label>
              <textarea
                id={notesInputId}
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={
                  studioMode === "floorplan"
                    ? "e.g. 68 sqm unit, 3.0m ceiling height, balcony faces south..."
                    : "e.g. Focus on kitchen island fluted glass, 3.2m ceiling clearance, retain balcony orientation..."
                }
                className="w-full rounded-xl bg-surface-alt border border-border px-3.5 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:border-[var(--accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] transition resize-none"
              />
            </div>

            {/* Entitlement & Allowance Badge */}
            <div className="p-4 rounded-xl bg-surface-alt border border-border flex items-start justify-between gap-4">
              <div className="flex flex-col gap-1">
                <span className="font-mono text-[12px] uppercase tracking-wider text-text-secondary font-semibold">
                  Subscription Entitlement
                </span>
                <p className="text-xs text-text-muted">
                  {entitlement.reason}
                </p>
              </div>
              <div className="flex flex-col items-end shrink-0">
                {entitlement.coveredByTier ? (
                  <span className="px-2.5 py-1 rounded-full font-mono text-[12px] uppercase tracking-wider bg-success/10 border border-success/30 text-success font-bold">
                    Covered by Plan
                  </span>
                ) : (
                  <span className="px-2.5 py-1 rounded-full font-mono text-[12px] uppercase tracking-wider bg-gold-accent/10 border border-gold-accent/30 text-[var(--accent-bright)] font-bold">
                    3 Connects (~₱60)
                  </span>
                )}
              </div>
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
                disabled={isSubmitting || !entitlement.canProceed || (studioMode === "floorplan" && !selectedFile)}
                className="min-h-11 px-6 py-2.5 rounded-xl bg-[var(--accent-fill)] text-[var(--on-accent)] hover:bg-[var(--accent-fill-hover)] disabled:opacity-40 disabled:cursor-not-allowed font-mono text-xs uppercase tracking-wider font-bold transition shadow-lg active:scale-95"
              >
                {isSubmitting
                  ? studioMode === "floorplan"
                    ? "Generating 3D..."
                    : "Queueing..."
                  : studioMode === "floorplan"
                    ? "Generate 3D Preview"
                    : `Queue for 3D Generation (${SPATIAL_SLA_HOURS.standard}h SLA)`}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}
