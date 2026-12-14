"use client";

import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import CommercialFlow from "../property/CommercialFlow";
import ResidentialFlow from "../property/ResidentialFlow";
import { sanitizeObject } from "../../lib/sanitize";
import { supabase } from "../../lib/supabaseClient";
import { DEEP_INTEL_SCHEMA } from "../../lib/deepIntelSchema";
import PhotoUploader from "./PhotoUploader";
import { sanitizeError } from "@/lib/sanitizeError";
import { useDashboard } from "@/context/DashboardContext";
import { useOwnerEditorDraft } from "@/lib/useOwnerEditorDraft";
import { useOwnerPdfImport } from "@/lib/useOwnerPdfImport";
import { buildOwnerEditorForm, ownerEditorMediaLink } from "@/lib/ownerEditorDraft";
import { CATEGORIES, CATEGORY_FIELDS } from "../../lib/propertyEditorSchema";
import { buildPreviewCat } from "../../lib/propertyEditorSchema";
import { reverseMapCategoryFields } from "../../lib/propertyFieldMapping";
import { useOwnerEditorViewport, useOwnerEditorPane, fitOwnerEditorPane } from "@/lib/useOwnerEditorViewport";

export default function DeepIntelligenceStudio({ onPublish, onClose, isEditing, initialData }) {
  const { currentUser } = useDashboard();
  const editorViewport = useOwnerEditorViewport();
  // State initialization
  const [step, setStep] = useState(1);
  const [formData, setFormData] = useState(() => buildOwnerEditorForm(initialData));

  const { lastSaved, isSubmitting, draftNotice, legacyDraftPresent, clearSavedDraft, submit } = useOwnerEditorDraft({
    ownerId: currentUser?.id, isEditing, formData, setFormData, onPublish, onClose,
  });
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractionError, setExtractionError] = useState(null);
  const pdfImport = useOwnerPdfImport({ ownerId: currentUser?.id, formData, setFormData, isSubmitting });
  const [confirmingClearDraft, setConfirmingClearDraft] = useState(false);

  // Resizer state
  const [leftWidth, setLeftWidth] = useOwnerEditorPane(50);
  const [isResizing, setIsResizing] = useState(false);
  const [mobileTab, setMobileTab] = useState('editor'); // 'editor' | 'preview'

  const touchStartX = useRef(0);
  const touchStartY = useRef(0);
  const isGestureLocked = useRef(false);

  const handleTouchStart = useCallback((e) => {
    if (e.touches && e.touches.length === 1) {
      touchStartX.current = e.touches[0].clientX;
      touchStartY.current = e.touches[0].clientY;
      const target = e.target;
      if (
        target &&
        target.closest &&
        target.closest("input, textarea, select, button, [data-swipe-lock], .overflow-x-auto, [role='slider']")
      ) {
        isGestureLocked.current = true;
      } else {
        isGestureLocked.current = false;
      }
    }
  }, []);

  const handleTouchEnd = useCallback((e) => {
    if (isGestureLocked.current) {
      isGestureLocked.current = false;
      return;
    }
    if (e.changedTouches && e.changedTouches.length === 1) {
      const deltaX = e.changedTouches[0].clientX - touchStartX.current;
      const deltaY = e.changedTouches[0].clientY - touchStartY.current;

      if (Math.abs(deltaX) > Math.abs(deltaY) * 1.5 && Math.abs(deltaX) > 50) {
        if (deltaX < -50 && mobileTab === "editor") {
          setMobileTab("preview");
        } else if (deltaX > 50 && mobileTab === "preview") {
          setMobileTab("editor");
        }
      }
    }
    isGestureLocked.current = false;
  }, [mobileTab]);

  const startResizing = useCallback((e) => {
    e.preventDefault();
    setIsResizing(true);
  }, []);

  const stopResizing = useCallback(() => {
    setIsResizing(false);
  }, []);

  const resize = useCallback((e) => {
    if (isResizing) {
      setLeftWidth(fitOwnerEditorPane(e.clientX / window.innerWidth * 100, window.innerWidth));
    }
  }, [isResizing, setLeftWidth]);

  useEffect(() => {
    if (isResizing) {
      window.addEventListener("mousemove", resize);
      window.addEventListener("mouseup", stopResizing);
    }
    return () => {
      window.removeEventListener("mousemove", resize);
      window.removeEventListener("mouseup", stopResizing);
    };
  }, [isResizing, resize, stopResizing]);

  const clearDraft = () => {
    if (pdfImport.busy || !clearSavedDraft()) return;
    pdfImport.resetNotice();
    setFormData({
      title: "", category: "", location: "", price: "", mediaLink: "", image: "", photos: ["", "", "", "", ""], description: "", verified: false, details: {},
    });
    setConfirmingClearDraft(false);
    setStep(1);
  };

  const handleDragOver = (e) => { 
    e.preventDefault(); 
    if (e.dataTransfer.items) {
      for (let i = 0; i < e.dataTransfer.items.length; i++) {
        if (e.dataTransfer.items[i].type.startsWith('image/')) {
          return;
        }
      }
    }
  };
  const handleDragLeave = (e) => { e.preventDefault(); };
  const handleDrop = async (e) => {
    e.preventDefault();
    
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      if (e.dataTransfer.files[0].type.startsWith('image/')) return;
      await processPdfFile(e.dataTransfer.files[0]);
    }
  };

  const processPdfFile = async (file) => {
    if (isSubmitting || pdfImport.busy) return;
    if (!isEditing) return pdfImport.importPdf(file);
    if (initialData?.lifecycleState !== "live" && initialData?.pipelineStatus !== "approved") {
      setExtractionError("Start a new PDF draft to keep the source available for review.");
      return;
    }
    if (file.type !== "application/pdf") {
      setExtractionError("Please upload a PDF file.");
      return;
    }
    setExtractionError(null);
    setIsExtracting(true);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      
      const form = new FormData();
      form.append("file", file);

      // 1. Extract Text
      const readRes = await fetch("/api/ai/read-pdf", {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      });

      if (!readRes.ok) {
        const errorData = await readRes.json().catch(() => ({}));
        throw new Error(errorData.error || "Failed to read PDF");
      }
      const { text } = await readRes.json().catch(() => ({}));

      // 2. Assimilate
      const assimilateRes = await fetch("/api/ai/assimilate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ payload: [{ source: file.name, text }] }),
      });

      if (!assimilateRes.ok) throw new Error("Assimilation failed");
      
      const { drafts } = await assimilateRes.json().catch(() => ({}));
      if (drafts && drafts.length > 0) {
        const draft = drafts[0];
        setFormData(prev => ({
          ...prev,
          title: draft.title || prev.title,
          location: draft.location || prev.location,
          category: draft.space_category || prev.category,
          price: draft.price || prev.price,
          description: draft.description || prev.description,
          creationSource: "pdf_assisted",
          details: { ...prev.details, ...draft.details }
        }));
      }
    } catch (err) {
      console.error(err);
      setExtractionError(sanitizeError(err, "Extraction failed. Please try again."));
    } finally {
      setIsExtracting(false);
    }
  };

  const mustHaves = useMemo(() => ({
    title: !!formData.title.trim(),
    category: !!formData.category,
    location: !!formData.location.trim(),
    price: !!String(formData.price).trim(),
    media: formData.photos ? formData.photos.filter(p => p.trim()).length >= 5 : false
  }), [formData.title, formData.category, formData.location, formData.price, formData.photos]);
  const isPublishable = Object.values(mustHaves).every(Boolean);

  const setField = (field, value) => setFormData((prev) => ({ ...prev, [field]: value }));
  const setDetail = (key, value) => setFormData((prev) => ({
    ...prev,
    details: { ...prev.details, [key]: value },
  }));

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const categoryFields = CATEGORY_FIELDS[formData.category] || [];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const deepIntelFields = DEEP_INTEL_SCHEMA[formData.category || "commercial"] || {};

  const completionStats = useMemo(() => {
    let total = categoryFields.length;
    let filled = 0;

    categoryFields.forEach(f => {
      const val = formData.details[f.key];
      if (val !== undefined && val !== null && String(val).trim() !== "") filled++;
    });

    Object.values(deepIntelFields).forEach(stepFields => {
      stepFields.forEach(f => {
        total++;
        const val = formData.details[f.key];
        if (val !== undefined && val !== null && String(val).trim() !== "") filled++;
      });
    });

    // Add mustHaves
    total += 4; // title, location, price, media
    if (formData.title.trim()) filled++;
    if (formData.location.trim()) filled++;
    if (String(formData.price).trim()) filled++;
    if (formData.photos && formData.photos.filter(p => p.trim()).length >= 5) filled++;

    return { total, filled, percentage: total === 0 ? 100 : Math.round((filled / total) * 100) };
  }, [formData, categoryFields, deepIntelFields]);

  const jumpToEmptyField = () => {
    const scrollOpts = { behavior: 'smooth', block: 'center' };
    
    // 1. Basic fields (Step 1)
    if (!formData.title.trim()) { if (step !== 1) setStep(1); setTimeout(() => document.getElementById('field-title')?.scrollIntoView(scrollOpts), 100); return; }
    if (!formData.location.trim()) { if (step !== 1) setStep(1); setTimeout(() => document.getElementById('field-location')?.scrollIntoView(scrollOpts), 100); return; }
    if (!String(formData.price).trim()) { if (step !== 1) setStep(1); setTimeout(() => document.getElementById('field-price')?.scrollIntoView(scrollOpts), 100); return; }
    if (!formData.photos || formData.photos.filter(p => p.trim()).length < 5) { if (step !== 1) setStep(1); setTimeout(() => document.getElementById('field-photos')?.scrollIntoView(scrollOpts), 100); return; }

    // 2. Category fields (Step 1)
    for (const f of categoryFields) {
      const val = formData.details[f.key];
      if (val === undefined || val === null || String(val).trim() === "") {
        if (step !== 1) setStep(1);
        setTimeout(() => document.getElementById(`field-${f.key}`)?.scrollIntoView(scrollOpts), 100);
        return;
      }
    }

    // 3. Deep Intel fields (Steps 2-6)
    for (let s = 2; s <= 6; s++) {
      const fields = deepIntelFields[s] || [];
      for (const f of fields) {
        const val = formData.details[f.key];
        if (val === undefined || val === null || String(val).trim() === "") {
          if (step !== s) setStep(s);
          setTimeout(() => document.getElementById(`field-${f.key}`)?.scrollIntoView(scrollOpts), 100);
          return;
        }
      }
    }
  };

  const pdfBusy = pdfImport.busy || isExtracting;
  const pdfPending = Boolean(formData.pdfImportId);
  const awaitingPdfReview = !isEditing && formData.creationSource === "pdf_assisted";

  const handlePublish = () => {
    if (isPublishable && !pdfBusy && !pdfPending && !awaitingPdfReview) {
      const payload = {
        ...sanitizeObject(formData),
        type: formData.category,
        mediaLink: ownerEditorMediaLink(formData),
        completenessScore: completionStats.percentage,
        creationSource: formData.creationSource || "manual",
        verified: false,
      };
      void submit(payload, true);
    }
  };

  const handleSaveDraft = () => {
    if (mustHaves.title && !pdfBusy && !pdfPending) {
      const payload = {
        ...sanitizeObject(formData),
        type: formData.category,
        mediaLink: ownerEditorMediaLink(formData),
        completenessScore: completionStats.percentage,
        creationSource: formData.creationSource || "manual",
        verified: false,
      };
      void submit(payload, false);
    }
  };

  const draftData = useMemo(() => {
    const rawDetails = formData.details || {};
    const airtableMapped = reverseMapCategoryFields(rawDetails, formData.category);
    const mergedFields = { ...rawDetails, ...airtableMapped };
    const cat = buildPreviewCat(mergedFields);
    return {
      title: formData.title || "Untitled Property",
      location: formData.location || "Location TBD",
      price: formData.price || 0,
      description: formData.description,
      spaceCategory: formData.category,
      category: formData.category,
      photos: formData.photos && formData.photos.some(p => p.trim()) ? formData.photos.filter(p => p.trim()) : (formData.image ? [formData.image] : []),
      
      // Map basic space specs to root so the Preview (Flows) can read them
      beds: mergedFields.Beds ?? (rawDetails.Beds || rawDetails.Bedrooms || 0),
      baths: mergedFields.Baths ?? (rawDetails.Baths || rawDetails.Bathrooms || 0),
      floor_sqm: mergedFields.FloorSqm ?? (rawDetails.Floor_Area_Sqm || rawDetails.Indoor_Sqm || rawDetails.floor_sqm || 0),
      lot_sqm: mergedFields.LotSqm ?? (rawDetails.Lot_Area_Sqm || rawDetails.Alfresco_Sqm || 0),
      parking: mergedFields.Parking ?? (rawDetails.Parking_Slots || 0),
      guest_capacity: rawDetails.Guest_Capacity || 0,
      cleaning_time: rawDetails.Cleaning_Time || 0,
      accommodations: rawDetails.Accommodations || "",
      event_capacity: rawDetails.Event_Capacity || rawDetails.Seating_Capacity || 0,
      rooms: mergedFields.HOSP_Room_Count ?? (rawDetails.Rooms || 0),
      ceiling_height_text: rawDetails.Ceiling_Height || "",
      turnoverDate: rawDetails.Turnover_Date || "",
      cat,
      details: rawDetails
    };
  }, [formData]);

  const [debouncedDraftData, setDebouncedDraftData] = useState(draftData);

  useEffect(() => {
    const isDesktop = typeof window !== "undefined" && window.innerWidth >= 768;
    // On mobile, if preview tab is not active, skip background debounced updates to eliminate typing lag
    if (!isDesktop && mobileTab !== "preview") {
      return;
    }
    const handler = setTimeout(() => {
      setDebouncedDraftData(draftData);
    }, 300);
    return () => clearTimeout(handler);
  }, [draftData, mobileTab]);

  // When switching to preview on mobile, immediately sync draft data
  useEffect(() => {
    if (mobileTab === "preview") {
      setDebouncedDraftData(draftData);
    }
  }, [mobileTab, draftData]);

  // Keyboard accessibility: dismiss deep intelligence studio via Escape key
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        onClose?.();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <div 
      className={`fixed inset-0 z-[1000] bg-background flex flex-col lg:grid lg:grid-rows-[minmax(0,1fr)] overflow-hidden motion-safe:animate-[fadeIn_0.3s_ease-out] ${isResizing ? 'select-none pointer-events-none' : ''}`}
      style={{...editorViewport, gridTemplateColumns: `calc(${leftWidth}% - 4px) 8px minmax(0,1fr)` }}
      onDragOver={handleDragOver}
      onDragEnter={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Mobile Tab Bar */}
      <div className="lg:hidden flex bg-surface/95 backdrop-blur-md border-b border-surface-variant z-50 px-2 py-1.5 touch-manipulation">
        <button
          type="button"
          onClick={() => setMobileTab('editor')}
          className={`flex-1 min-h-[44px] py-2 text-xs font-label-caps tracking-widest uppercase active:scale-95 transition touch-manipulation ${mobileTab === 'editor' ? 'text-gold-accent font-bold border-b-2 border-gold-accent' : 'text-text-secondary hover:text-on-surface'}`}
        >
          Editor
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('preview')}
          className={`flex-1 min-h-[44px] py-2 text-xs font-label-caps tracking-widest uppercase active:scale-95 transition touch-manipulation ${mobileTab === 'preview' ? 'text-gold-accent font-bold border-b-2 border-gold-accent' : 'text-text-secondary hover:text-on-surface'}`}
        >
          Live Preview
        </button>
      </div>

      {/* Editor Pane (Left on Desktop) */}
      <div className={`${mobileTab === 'editor' ? 'flex' : 'hidden'} lg:flex lg:col-start-1 lg:row-start-1 min-h-0 min-w-0 flex-1 flex-col overflow-hidden relative pointer-events-auto`}>

      {/* Header */}
      <div className="p-4 border-b border-surface-variant bg-background flex justify-between items-center z-20">
        <button type="button" className="min-h-11 inline-flex items-center text-text-secondary hover:text-on-surface font-working-title text-sm" onClick={onClose}>
          ← {isEditing ? "Cancel" : "Exit"}
        </button>
        
        <div className="flex items-center gap-4">
          {!isEditing && lastSaved && (
            confirmingClearDraft ? (
              <div className="inline-flex items-center gap-2">
                <button
                  type="button"
                  onClick={clearDraft}
                  disabled={isSubmitting}
                  className="min-h-11 inline-flex items-center px-2.5 rounded border border-error/40 bg-error/15 text-error text-[12px] uppercase font-label-caps tracking-wider transition hover:bg-error/25"
                >
                  Confirm Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingClearDraft(false)}
                  className="min-h-11 inline-flex items-center px-2 text-text-secondary hover:text-on-surface text-[12px] uppercase font-label-caps tracking-wider transition"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingClearDraft(true)}
                className="min-h-11 inline-flex items-center text-error/80 hover:text-error text-[12px] uppercase font-label-caps tracking-wider transition"
              >
                Clear device copy
              </button>
            )
          )}
          <span className="font-label-caps text-[12px] tracking-widest text-gold-accent uppercase">
            {isEditing ? "Edit Deep Intel" : "New Deep Intel Dossier"}
          </span>
        </div>
      </div>

      <button type="button" 
        className="block text-left w-full bg-surface-variant h-3 cursor-pointer relative group flex overflow-hidden"
        onClick={jumpToEmptyField}
        title="Click to jump to next empty field"
      >
        <div className="bg-gold-accent/40 h-3 transition duration-300 absolute top-0 left-0" style={{ width: `${(step / 6) * 100}%` }}></div>
        <div className="bg-success h-3 transition duration-300 relative z-10" style={{ width: `${completionStats.percentage}%` }}></div>
        <div className="absolute inset-0 bg-on-surface/0 hover:bg-on-surface/10 transition z-20 flex items-center justify-center opacity-0 group-hover:opacity-100">
          <span className="text-[12px] font-mono text-on-surface bg-surface/90 px-2 rounded backdrop-blur border border-surface-variant">JUMP TO NEXT EMPTY FIELD</span>
        </div>
      </button>
      
      <div className="w-full bg-surface text-center py-1 border-b border-surface-variant">
        <span className="text-[12px] font-mono text-text-secondary">
          VAULT COMPLETION: <span className={completionStats.percentage >= 100 ? "text-success" : "text-gold-accent"}>{completionStats.percentage}%</span>
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-6 md:p-12 custom-scrollbar bg-surface flex flex-col items-center">
        <div className="w-full max-w-3xl">
          {isSubmitting && <p role="status" className="mb-4 text-sm text-text-secondary">Saving your listing. Keep this editor open.</p>}
          {draftNotice && <p role="alert" className="mb-4 rounded border border-accent-muted bg-surface-alt p-3 text-sm text-text-primary">{draftNotice}</p>}
          {legacyDraftPresent && <p className="mb-4 text-xs text-text-secondary">An older device draft has no account label. It remains untouched and has not been opened.</p>}
          {confirmingClearDraft && <p className="mb-4 text-xs text-text-secondary">This clears this device copy. Any listing already saved to your inventory remains there.</p>}
          {pdfBusy && <p role="status" className="mb-4 text-sm text-text-secondary">Reading your PDF…</p>}
          {pdfImport.notice && <p role="status" className="mb-4 text-sm text-text-secondary">{pdfImport.notice}</p>}
          {pdfPending && !pdfBusy && <button type="button" className="mb-4 min-h-11 font-mono text-xs uppercase text-accent" onClick={() => void pdfImport.importPdf()}>Retry PDF processing</button>}
          {awaitingPdfReview && !pdfImport.notice && <p className="mb-4 text-sm text-text-secondary">Save this draft. Staff must review the source before first publication.</p>}
          {extractionError && (
            <div className="bg-error/10 border border-error/30 text-error p-3 rounded text-sm mb-6">
              <strong>Document Intake Notice:</strong> {extractionError}
            </div>
          )}

          {/* STEP 1: The Space */}
          {step === 1 && (
            <section className="flex flex-col gap-6 motion-safe:animate-[fadeIn_0.3s_ease]">
              <h3 className="font-headline-editorial text-3xl text-gold-accent border-b border-surface-variant pb-2">Step 1: The Space</h3>
              <p className="text-sm text-text-secondary">Let&apos;s start with the absolute must-haves and core spatial financials.</p>
              
              <div className="flex min-w-0 flex-col gap-2">
                <label className="text-xs font-label-caps tracking-widest text-text-secondary uppercase">Asset Category <span className="text-error">*</span></label>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,140px),1fr))] gap-3">
                  {CATEGORIES.map(c => (
                    <button
                      type="button"
                      key={c.id}
                      className={`flex min-w-0 flex-col items-center justify-center gap-2 break-words px-3 py-6 rounded border text-sm transition ${formData.category === c.id ? 'bg-surface-container-low border-gold-accent text-gold-accent shadow-[0_0_15px_rgba(var(--accent-rgb),0.15)]' : 'bg-surface-alt border-surface-variant text-on-surface hover:border-gold-accent/50'}`}
                      onClick={() => setField("category", c.id)}
                    >
                      <span className="text-2xl">{c.icon}</span> {c.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex min-w-0 flex-col gap-2">
                <label className="text-xs font-label-caps tracking-widest text-text-secondary uppercase">Property Title <span className="text-error">*</span></label>
                <input 
                  id="field-title"
                  className="min-w-0 w-full bg-surface-alt border border-surface-variant rounded px-3 py-2.5 text-on-surface focus:outline-none focus:border-gold-accent transition"
                  type="text" 
                  value={formData.title} 
                  onChange={e => setField("title", e.target.value)} 
                  placeholder="e.g. Premium High-Rise Office in BGC Core" 
                />
              </div>

              <div className="flex min-w-0 flex-col gap-2">
                <label className="text-xs font-label-caps tracking-widest text-text-secondary uppercase">Location / Address <span className="text-error">*</span></label>
                <input 
                  id="field-location"
                  className="min-w-0 w-full bg-surface-alt border border-surface-variant rounded px-3 py-2.5 text-on-surface focus:outline-none focus:border-gold-accent transition"
                  type="text" 
                  value={formData.location} 
                  onChange={e => setField("location", e.target.value)} 
                  placeholder="e.g. BGC Core" 
                />
              </div>

              <div className="flex min-w-0 flex-col gap-2">
                <label className="text-xs font-label-caps tracking-widest text-text-secondary uppercase">Listed Price (₱) <span className="text-error">*</span></label>
                <input 
                  id="field-price"
                  className="min-w-0 w-full bg-surface-alt border border-surface-variant rounded px-3 py-2.5 text-on-surface focus:outline-none focus:border-gold-accent transition"
                  type="number" 
                  value={formData.price} 
                  onChange={e => setField("price", e.target.value)} 
                  placeholder="e.g. 50000" 
                />
              </div>

              <div className="flex flex-col gap-3">
                <label className="text-xs font-label-caps tracking-widest text-text-secondary uppercase">Property Photos (Min. 5 required) <span className="text-error">*</span></label>
                <PhotoUploader 
                  photos={formData.photos} 
                  onChange={(newPhotos) => setField("photos", newPhotos)}
                  onSetImage={(url) => setFormData((previous) => ({ ...previous, image: url, mediaLink: url }))}
                />
              </div>

              <div className="flex flex-col gap-3 mt-4">
                <label className="text-xs font-label-caps tracking-widest text-text-secondary uppercase">Space Specs <span className="text-error">*</span></label>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-4 mt-2 mb-6 border-b border-surface-variant pb-6">
                  {categoryFields.map(field => (
                    <div key={field.key} className="flex min-w-0 flex-col gap-2">
                      <label htmlFor={`field-${field.key}`} className="text-xs font-label-caps tracking-widest text-text-secondary uppercase">{field.label}</label>
                      {field.type === "select" ? (
                        <select
                          id={`field-${field.key}`}
                          className="min-w-0 w-full bg-surface-alt border border-surface-variant rounded px-3 py-2 text-on-surface text-sm focus:outline-none focus:border-gold-accent transition min-h-[44px]"
                          value={formData.details[field.key] || ''}
                          onChange={e => setDetail(field.key, e.target.value)}
                        >
                          <option value="">Select...</option>
                          {(field.options || []).map(opt => (
                            <option key={opt} value={opt}>{opt}</option>
                          ))}
                        </select>
                      ) : field.type === "checkbox" ? (
                        <label className="inline-flex items-center gap-2.5 min-h-[44px] cursor-pointer">
                          <input
                            id={`field-${field.key}`}
                            type="checkbox"
                            checked={Boolean(formData.details[field.key])}
                            onChange={e => setDetail(field.key, e.target.checked)}
                            className="w-4 h-4 accent-[var(--accent-bright)] rounded border-surface-variant"
                          />
                          <span className="text-sm text-on-surface">{formData.details[field.key] ? "Yes" : "No"}</span>
                        </label>
                      ) : (
                        <input
                          id={`field-${field.key}`}
                          className="min-w-0 w-full bg-surface-alt border border-surface-variant rounded px-3 py-2 text-on-surface text-sm focus:outline-none focus:border-gold-accent transition"
                          type={field.type || "text"}
                          value={formData.details[field.key] || ''}
                          onChange={e => setDetail(field.key, e.target.value)}
                          placeholder={field.type === "number" ? "0" : ""}
                        />
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
                {(DEEP_INTEL_SCHEMA[formData.category || "commercial"]?.[1] || []).map((field) => (
                  <div key={field.key} className="flex min-w-0 flex-col gap-2">
                    <label className="text-xs font-label-caps tracking-widest text-text-secondary uppercase">{field.label}</label>
                    <input 
                      id={`field-${field.key}`}
                      className="min-w-0 w-full bg-surface-alt border border-surface-variant rounded px-3 py-2.5 text-on-surface text-sm focus:outline-none focus:border-gold-accent transition"
                      type="text" 
                      value={formData.details[field.key] || ''} 
                      onChange={e => setDetail(field.key, e.target.value)} 
                      placeholder={field.placeholder} 
                    />
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* DYNAMIC STEPS 2-6 */}
          {[2, 3, 4, 5, 6].map(s => (
            step === s && (
              <section key={s} className="flex flex-col gap-6 motion-safe:animate-[fadeIn_0.3s_ease]">
                <h3 className="font-headline-editorial text-3xl text-gold-accent border-b border-surface-variant pb-2">
                  {s === 2 ? "Step 2: Location" : s === 3 ? "Step 3: Life Here" : s === 4 ? "Step 4: Where To?" : s === 5 ? "Step 5: Build Plans" : "Step 6: Units & Universe"}
                </h3>
                <p className="text-sm text-text-secondary">
                  {s === 2 ? "Site specifics, zoning, and orientation details." : 
                   s === 3 ? "Environmental and spatial comfort details for occupants." : 
                   s === 4 ? "Connectivity, mobility, and local neighborhood reach." : 
                   s === 5 ? "Engineering specifications, MEP constraints, and structural details." : 
                   "Availability, ownership lineage, and macro market conditions."}
                </p>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(DEEP_INTEL_SCHEMA[formData.category || "commercial"]?.[s] || []).map((field) => (
                    <div key={field.key} className="flex flex-col gap-2 md:col-span-1">
                      <label htmlFor={`field-${field.key}`} className="text-xs font-label-caps tracking-widest text-text-secondary uppercase">{field.label}</label>
                      {field.key === "DI_Hist_Tx" || field.type === "textarea" ? (
                        <textarea
                          id={`field-${field.key}`}
                          rows={3}
                          className="min-w-0 w-full bg-surface-alt border border-surface-variant rounded px-3 py-2.5 text-on-surface text-sm focus:outline-none focus:border-gold-accent transition resize-y"
                          value={formData.details[field.key] || ''}
                          onChange={e => setDetail(field.key, e.target.value)}
                          placeholder={field.placeholder}
                        />
                      ) : (
                        <input
                          id={`field-${field.key}`}
                          className="min-w-0 w-full bg-surface-alt border border-surface-variant rounded px-3 py-2.5 text-on-surface text-sm focus:outline-none focus:border-gold-accent transition"
                          type="text"
                          value={formData.details[field.key] || ''}
                          onChange={e => setDetail(field.key, e.target.value)}
                          placeholder={field.placeholder}
                        />
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )
          ))}

          {/* Navigation Buttons */}
          <div className="flex flex-wrap justify-between gap-3 mt-12 pt-6 border-t border-surface-variant">
            {step > 1 ? (
              <button
                type="button"
                onClick={() => setStep(step - 1)}
                className="min-h-11 px-6 py-2 rounded border border-surface-variant text-text-secondary text-sm font-label-caps tracking-widest uppercase hover:text-on-surface hover:border-text-secondary transition"
              >
                ← Previous step
              </button>
            ) : <div></div>}

            <div className="flex flex-wrap gap-4">
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={!mustHaves.title || isSubmitting || pdfBusy || pdfPending}
                className="min-h-11 px-6 py-2 rounded text-gold-accent text-sm font-label-caps tracking-widest uppercase hover:bg-gold-accent/10 disabled:opacity-50 transition"
              >
                Save Draft
              </button>
              
              {step < 6 ? (
                <button
                  type="button"
                  onClick={() => setStep(step + 1)}
                  disabled={step === 1 && !formData.category} // Must select category to proceed
                  className="min-h-11 px-6 py-2 rounded bg-gold-accent text-background text-sm font-label-caps tracking-widest uppercase hover:bg-gold-bright disabled:opacity-50 transition shadow-[0_0_15px_rgba(var(--accent-rgb),0.2)]"
                >
                  Next Step →
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handlePublish}
                  disabled={!isPublishable || isSubmitting || pdfBusy || pdfPending || awaitingPdfReview}
                  className="min-h-11 px-6 py-2 rounded bg-gold-accent text-background text-sm font-label-caps tracking-widest uppercase hover:bg-gold-bright disabled:opacity-50 transition shadow-[0_0_15px_rgba(var(--accent-rgb),0.3)]"
                >
                  Publish listing
                </button>
              )}
            </div>
          </div>

        </div>
      </div>
      </div>
      
      {/* Resizer */}
      <div 
        className="hidden lg:flex lg:col-start-2 lg:row-start-1 cursor-col-resize items-center justify-center bg-surface-variant z-50 hover:bg-gold-accent transition pointer-events-auto"
        role="separator"
        aria-label="Resize editor and preview"
        aria-orientation="vertical"
        aria-valuenow={Math.round(leftWidth)}
        tabIndex={0}
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          setLeftWidth(current => fitOwnerEditorPane(event.key === "Home" ? 0 : event.key === "End" ? 100 : current + (event.key === "ArrowLeft" ? -2 : 2), window.innerWidth));
        }}
        onMouseDown={startResizing}
      >
        <div className="w-1 h-8 bg-on-surface/20 rounded-full"></div>
      </div>
      
      {/* Preview Pane (Right on Desktop) */}
      <div 
        className={`${mobileTab === 'preview' ? 'block motion-safe:animate-[fadeIn_0.25s_cubic-bezier(0.16,1,0.3,1)]' : 'hidden'} lg:block lg:col-start-3 lg:row-start-1 min-h-0 min-w-0 relative bg-surface-alt lg:border-l border-surface-variant overflow-y-auto custom-scrollbar pointer-events-auto flex-1`}
        style={{ touchAction: "pan-y" }}
      >
        <div className="sticky top-0 left-0 w-full z-50 bg-gold-accent text-background py-1.5 font-label-caps text-[12px] tracking-[0.12em] font-bold shadow-md flex items-center justify-between px-3">
          <button
            type="button"
            onClick={() => setMobileTab('editor')}
            className="lg:hidden min-h-[44px] px-2 text-xs font-mono uppercase underline hover:opacity-80 flex items-center active:scale-95 transition touch-manipulation"
          >
            ← Back to Editor
          </button>
          <span className="flex-1 text-center font-bold">LIVE PREVIEW / DRAFT MODE</span>
          <span className="lg:hidden text-xs font-mono opacity-80">{completionStats.percentage}%</span>
        </div>
        <div className="mt-4 md:mt-10 opacity-90 md:scale-[0.98] origin-top transition pointer-events-auto">
          {['commercial', 'restaurants', 'venues', 'str', 'hospitality'].includes(formData.category) ? (
            <CommercialFlow slug={null} draftData={debouncedDraftData} isDraftMode={true} externalActiveTab={['space', 'location', 'life', 'whereto', 'buildplans', 'units'][step - 1]} />
          ) : (
            <ResidentialFlow slug={null} draftData={debouncedDraftData} isDraftMode={true} externalActiveTab={['space', 'location', 'life', 'whereto', 'buildplans', 'units'][step - 1]} />
          )}
        </div>
      </div>

    </div>
  );
}
