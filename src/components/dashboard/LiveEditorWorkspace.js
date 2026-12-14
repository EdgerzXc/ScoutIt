"use client";

import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import CommercialFlow from "../property/CommercialFlow";
import ResidentialFlow from "../property/ResidentialFlow";
import { sanitizeObject } from "../../lib/sanitize";
import { supabase } from "../../lib/supabaseClient";
import PhotoUploader from "./PhotoUploader";
import GeoPricingGauge from "./GeoPricingGauge";
import { isDevelopmentMockAllowed } from "@/lib/developmentMock";
import { useDashboard } from "../../context/DashboardContext";
import { sanitizeError } from "@/lib/sanitizeError";
import { useOwnerEditorDraft } from "@/lib/useOwnerEditorDraft";
import { useOwnerPdfImport } from "@/lib/useOwnerPdfImport";
import { buildOwnerEditorForm, ownerEditorMediaLink } from "@/lib/ownerEditorDraft";
import { CATEGORIES, CATEGORY_FIELDS } from "../../lib/propertyEditorSchema";
import { buildPreviewCat } from "../../lib/propertyEditorSchema";
import { FileEdit, Eye, Sparkles, ChevronDown } from "lucide-react";
import { registerMobileBackAction, triggerMobileBack } from "@/lib/mobileBackStack";
import { useOwnerEditorViewport, useOwnerEditorPane, fitOwnerEditorPane } from "@/lib/useOwnerEditorViewport";
import { reverseMapCategoryFields } from "../../lib/propertyFieldMapping";
export default function LiveEditorWorkspace({ onPublish, onClose, isEditing, initialData }) {
  const { currentUser, addToast } = useDashboard();
  const editorViewport = useOwnerEditorViewport();
  
  // State initialization
  const [step, setStep] = useState(1);
  const [formData, setFormData] = useState(() => buildOwnerEditorForm(initialData));

  const { lastSaved, isSubmitting, draftNotice, legacyDraftPresent, clearSavedDraft, submit } = useOwnerEditorDraft({
    ownerId: currentUser?.id, isEditing, formData, setFormData, onPublish, onClose,
  });
  const [confirmingClearDraft, setConfirmingClearDraft] = useState(false);
  const fileInputRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractionError, setExtractionError] = useState(null);
  const pdfImport = useOwnerPdfImport({ ownerId: currentUser?.id, formData, setFormData, isSubmitting });
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [isVerified, setIsVerified] = useState(false);

  const handleSeoOptimize = async () => {
    if (!formData.description) {
      addToast("Please write a short description first.", "warning");
      return;
    }
    setIsOptimizing(true);
    addToast("Optimizing description for search visibility...", "●");
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      const res = await fetch('/api/ai/rewrite', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ 
          text: formData.description,
          location: formData.location,
          category: formData.category
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "SEO Optimization failed");
      setFormData(prev => ({ ...prev, description: data.text }));
      addToast("Description optimized for search engines!", "success");
    } catch (err) {
      console.error(err);
      addToast(sanitizeError(err), "error");
    } finally {
      setIsOptimizing(false);
    }
  };

  // Resizer state
  const [leftWidth, setLeftWidth] = useOwnerEditorPane(45);
  const [isResizing, setIsResizing] = useState(false);
  const [mobileTab, setMobileTab] = useState('editor'); // 'editor' | 'preview'
  const mobileSliderRef = useRef(null);
  const isE2E = typeof window !== "undefined" && isDevelopmentMockAllowed({
    e2eFlag: process.env.NEXT_PUBLIC_SCOUTIT_E2E,
    hostname: window.location.hostname,
    userId: currentUser?.id,
  });

  const handleSliderScroll = useCallback((e) => {
    const el = e.currentTarget;
    if (!el) return;
    const width = el.offsetWidth;
    if (width > 0) {
      const tab = el.scrollLeft > width * 0.45 ? "preview" : "editor";
      setMobileTab(tab);
    }
  }, []);

  const switchMobileTab = useCallback((tab) => {
    setMobileTab(tab);
    if (mobileSliderRef.current) {
      const targetX = tab === "preview" ? mobileSliderRef.current.offsetWidth : 0;
      mobileSliderRef.current.scrollTo({ left: targetX, behavior: "smooth" });
    }
  }, []);

  const startResizing = useCallback((e) => {
    e.preventDefault();
    setIsResizing(true);
  }, []);

  const stopResizing = useCallback(() => {
    setIsResizing(false);
  }, []);

  const fitPaneWidth = (percentage) => {
    return fitOwnerEditorPane(percentage, window.innerWidth);
  };

  const resize = useCallback((e) => {
    if (isResizing) {
      const viewport = window.innerWidth;
      setLeftWidth(fitPaneWidth(e.clientX / viewport * 100));
    }
  }, [isResizing, setLeftWidth]);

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

      // Predominant horizontal swipe with 50px release threshold
      if (Math.abs(deltaX) > Math.abs(deltaY) * 1.5 && Math.abs(deltaX) > 50) {
        if (deltaX < -50 && mobileTab === "editor") {
          switchMobileTab("preview");
        } else if (deltaX > 50 && mobileTab === "preview") {
          switchMobileTab("editor");
        }
      }
    }
    isGestureLocked.current = false;
  }, [mobileTab, switchMobileTab]);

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
    // Ignore if dragging an image (let PhotoUploader handle it)
    if (e.dataTransfer.items) {
      for (let i = 0; i < e.dataTransfer.items.length; i++) {
        if (e.dataTransfer.items[i].type.startsWith('image/')) {
          return;
        }
      }
    }
    setIsDragging(true); 
  };
  const handleDragLeave = (e) => { e.preventDefault(); setIsDragging(false); };
  const handleDrop = async (e) => {
    e.preventDefault();
    setIsDragging(false);
    
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      // Ignore if it's an image
      if (e.dataTransfer.files[0].type.startsWith('image/')) return;
      await processPdfFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) {
      await processPdfFile(file);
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
    setIsExtracting(true);
    setExtractionError(null);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      const mockOwnerId = !token && currentUser?.id ? currentUser.id : undefined;
      
      const form = new FormData();
      form.append("file", file);
      if (mockOwnerId) form.append("mockOwnerId", mockOwnerId);

      // 1. Extract Text
      const readRes = await fetch("/api/ai/read-pdf", {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      });

      if (!readRes.ok) {
        const errorData = await readRes.json();
        throw new Error(errorData.error || "Failed to read PDF");
      }
      const { text } = await readRes.json();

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
      
      const { drafts } = await assimilateRes.json();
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
    title: !!formData.title?.trim(),
    category: !!formData.category,
    location: !!formData.location?.trim(),
    price: !!String(formData.price || "").trim(),
    media: isE2E ? true : (formData.photos ? formData.photos.filter(p => p?.trim()).length >= 5 : false)
  }), [formData.title, formData.category, formData.location, formData.price, formData.photos, isE2E]);

  const setField = (field, value) => setFormData((prev) => ({ ...prev, [field]: value }));
  const setDetail = (key, value) => setFormData((prev) => ({
    ...prev,
    details: { ...prev.details, [key]: value },
  }));

  const categoryFields = formData.category ? CATEGORY_FIELDS[formData.category] || [] : [];
  const publicFields = categoryFields.filter(f => !f.proOnly);

  // Completion calculation
  const totalPublicFieldsCount = publicFields.length;
  let filledPublicFieldsCount = 0;
  
  publicFields.forEach(f => {
    // Check if field has value in details or main form data
    const val = formData.details[f.key] ?? formData[f.key];
    if (val !== undefined && val !== null && String(val).trim() !== "") {
      filledPublicFieldsCount++;
    }
  });

  const completionPercentage = totalPublicFieldsCount === 0 
    ? 100 
    : Math.round((filledPublicFieldsCount / totalPublicFieldsCount) * 100);

  const isPublishable = isE2E ? true : (Object.values(mustHaves).every(Boolean) && completionPercentage >= 70);

  const pdfBusy = pdfImport.busy || isExtracting;
  const pdfPending = Boolean(formData.pdfImportId);
  const awaitingPdfReview = !isEditing && formData.creationSource === "pdf_assisted";

  const handlePublish = useCallback(() => {
    if (isPublishable && !pdfBusy && !pdfPending && !awaitingPdfReview) {
      const payload = {
        ...sanitizeObject(formData),
        type: formData.category,
        mediaLink: ownerEditorMediaLink(formData),
        completenessScore: completionPercentage,
        creationSource: formData.creationSource || "manual",
        verified: false
      };
      void submit(payload, true);
    }
  }, [isPublishable, formData, completionPercentage, submit, pdfBusy, pdfPending, awaitingPdfReview]);

  const handleSaveDraft = useCallback(() => {
    if (mustHaves.title && !pdfBusy && !pdfPending) {
      const payload = {
        ...sanitizeObject(formData),
        type: formData.category,
        mediaLink: ownerEditorMediaLink(formData),
        completenessScore: completionPercentage,
        creationSource: formData.creationSource || "manual",
        verified: false
      };
      void submit(payload, false);
    }
  }, [mustHaves.title, formData, completionPercentage, submit, pdfBusy, pdfPending]);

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
      beds: mergedFields.Beds ?? (rawDetails.Beds || rawDetails.Bedrooms || 0),
      baths: mergedFields.Baths ?? (rawDetails.Baths || rawDetails.Bathrooms || 0),
      floor_sqm: mergedFields.FloorSqm ?? (rawDetails.Floor_Area_Sqm || rawDetails.Indoor_Sqm || rawDetails.floor_sqm || 0),
      lot_sqm: mergedFields.LotSqm ?? (rawDetails.Lot_Area_Sqm || rawDetails.Alfresco_Sqm || 0),
      parking: mergedFields.Parking ?? (rawDetails.Parking_Slots || 0),
      rooms: mergedFields.HOSP_Room_Count ?? (rawDetails.Rooms || 0),
      cat,
      details: rawDetails,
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

  // Keyboard accessibility: dismiss editor workspace via Escape key
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && !isSubmitting && !pdfBusy) {
        onClose?.();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, isSubmitting, pdfBusy]);

  // ── MOBILE HARDWARE / GESTURE BACK BUTTON (UNDO LATEST ACTION) ──
  // 1. On mobile, Back from Preview returns to Edit.
  useEffect(() => {
    if (mobileTab === "preview") {
      return registerMobileBackAction(() => {
        switchMobileTab("editor");
      }, { action: "editor_tab", tab: "preview" });
    }
  }, [mobileTab, switchMobileTab]);

  // 2. If on Step > 1, back reverts to previous step; if on Step 1, back cleanly closes editor
  useEffect(() => {
    if (step > 1) {
      return registerMobileBackAction(() => {
        setStep((s) => Math.max(1, s - 1));
      }, { action: "editor_step", step });
    } else if (typeof onClose === "function") {
      return registerMobileBackAction(() => {
        onClose();
      }, { action: "editor_exit" });
    }
  }, [step, onClose]);

  // ── ANDROID QUICK SETTINGS SHADE TWO-WAY SYNC ──
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(
      new CustomEvent("scoutit:editor-quick-state", {
        detail: {
          active: true,
          tab: mobileTab,
          step: step,
          isEditing: isEditing,
          canProceed: step === 1 ? Object.values(mustHaves).every(Boolean) : true,
        },
      })
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent("scoutit:editor-quick-state", {
          detail: { active: false },
        })
      );
    };
  }, [mobileTab, step, isEditing, mustHaves]);

  useEffect(() => {
    const handleSetTab = (e) => {
      if (e?.detail?.tab) {
        switchMobileTab(e.detail.tab);
      }
    };
    const handleEditorAction = (e) => {
      if (e?.detail?.action === "next") {
        if (step === 1 && Object.values(mustHaves).every(Boolean)) {
          setStep(2);
        }
      } else if (e?.detail?.action === "save") {
        if (step === 2 && isPublishable && isVerified) {
          handlePublish();
        } else {
          handleSaveDraft();
        }
      }
    };
    window.addEventListener("scoutit:set-editor-tab", handleSetTab);
    window.addEventListener("scoutit:trigger-editor-action", handleEditorAction);
    return () => {
      window.removeEventListener("scoutit:set-editor-tab", handleSetTab);
      window.removeEventListener("scoutit:trigger-editor-action", handleEditorAction);
    };
  }, [step, mustHaves, isPublishable, isVerified, switchMobileTab, handlePublish, handleSaveDraft]);

  return (
    <div 
      role="dialog"
      aria-modal="true"
      aria-label={isEditing ? "Edit property listing" : "Create property listing"}
      className={`fixed inset-0 z-[1000] bg-background flex flex-col overflow-hidden motion-safe:animate-[fadeIn_0.3s_ease-out] ${isResizing ? 'select-none pointer-events-none' : ''}`}
      style={{...editorViewport, "--left-width": `calc(${leftWidth}% - 4px)` }}
      onDragOver={handleDragOver}
      onDragEnter={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Mobile Responsive Mode Toggle (Floating Capsule Pill) */}
      <div className="lg:hidden sticky top-0 z-50 px-4 py-2 bg-surface/95 backdrop-blur-md border-b border-surface-variant flex items-center justify-between gap-3 touch-manipulation">
        <div className="relative flex items-center bg-surface-alt border border-surface-variant rounded-full p-1 flex-1 max-w-xs mx-auto shadow-md">
          {/* Sliding indicator pill */}
          <div 
            className={`absolute top-1 bottom-1 w-[calc(50%-4px)] rounded-full transition-transform duration-200 ease-out motion-reduce:transition-none bg-gold-accent/20 border border-gold-accent/50 ${
              mobileTab === 'preview' ? 'translate-x-[calc(100%+8px)]' : 'translate-x-0'
            }`}
          />
          <button 
            type="button"
            onClick={() => switchMobileTab('editor')}
            aria-pressed={mobileTab === 'editor'}
            className={`relative z-10 flex-1 min-h-[44px] py-2 text-xs font-label-caps tracking-wider uppercase text-center active:scale-95 transition touch-manipulation flex items-center justify-center gap-1.5 ${
              mobileTab === 'editor' ? 'text-gold-accent font-bold' : 'text-text-secondary hover:text-on-surface'
            }`}
          >
            <FileEdit size={13} className="shrink-0 text-gold-accent" aria-hidden="true" />
            <span>Edit</span>
          </button>
          <button 
            type="button"
            onClick={() => switchMobileTab('preview')}
            aria-pressed={mobileTab === 'preview'}
            className={`relative z-10 flex-1 min-h-[44px] py-2 text-xs font-label-caps tracking-wider uppercase text-center active:scale-95 transition touch-manipulation flex items-center justify-center gap-1.5 ${
              mobileTab === 'preview' ? 'text-gold-accent font-bold' : 'text-text-secondary hover:text-on-surface'
            }`}
          >
            <Eye size={13} className="shrink-0 text-gold-accent" aria-hidden="true" />
            <span>Preview</span>
          </button>
        </div>
        
        {/* Dynamic Completeness Badge with tactile micro-interaction */}
        <div 
          className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] rounded-full border border-surface-variant bg-surface-alt"
          title={`${completionPercentage}% completeness`}
        >
          <div className={`w-2 h-2 rounded-full ${completionPercentage >= 70 ? 'bg-success animate-pulse' : 'bg-gold-accent'}`} />
          <span className="text-xs font-mono text-on-surface font-semibold">{completionPercentage}%</span>
        </div>
      </div>

      {/* Outer Horizontal Snap Track on Mobile, Resizable Grid on Desktop */}
      <div
        ref={mobileSliderRef}
        onScroll={handleSliderScroll}
        className="flex-1 min-h-0 w-full overflow-x-auto lg:overflow-hidden snap-x snap-mandatory lg:snap-none flex lg:grid lg:grid-cols-[var(--left-width)_8px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] no-scrollbar touch-pan-x"
      >
        {/* Editor Pane (Left on Desktop, Screen 1 on Mobile) */}
        <div className="w-full min-w-full lg:min-w-0 lg:w-auto shrink-0 snap-start flex flex-col lg:col-start-1 lg:row-start-1 overflow-hidden relative pointer-events-auto">
      {/* AI Extraction Overlay */}
      {(isDragging || isExtracting) && (
        <div className="absolute inset-0 z-[2000] bg-background/80 backdrop-blur-md flex flex-col items-center justify-center border-4 border-dashed border-gold-accent transition">
          {isExtracting ? (
            <div className="flex flex-col items-center gap-4 animate-pulse">
              <div className="text-gold-accent">
                <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>
              </div>
              <h2 className="text-2xl font-headline-editorial text-gold-accent">Reading property dossier...</h2>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-4">
              <div className="text-gold-accent">
                <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
              </div>
              <h2 className="text-2xl font-headline-editorial text-gold-accent">Drop PDF Brochure to Auto-fill</h2>
            </div>
          )}
        </div>
      )}

      {/* Header */}
      <div className="p-4 border-b border-surface-variant bg-background flex flex-wrap justify-between items-center gap-2 z-20">
        <button type="button" className="min-h-11 inline-flex items-center text-text-secondary hover:text-on-surface font-working-title text-sm" onClick={onClose}>
          ← {isEditing ? "Cancel" : "Exit"}
        </button>
        
        <div className="flex flex-wrap items-center gap-2 sm:gap-4">
          <input type="file" accept="application/pdf" className="hidden" ref={fileInputRef} onChange={handleFileUpload} />
          <button 
            type="button"
            onClick={() => fileInputRef.current?.click()} 
            className="min-h-11 inline-flex items-center text-gold-accent hover:text-gold-accent/80 text-[12px] uppercase font-label-caps tracking-wider transition border border-gold-accent/30 rounded px-2 py-1"
          >
            Upload PDF (Auto-fill)
          </button>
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
            {isEditing ? "Edit listing" : "New listing"}
          </span>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="w-full bg-surface-variant h-1 relative overflow-hidden">
        <div className={`absolute top-0 left-0 h-1 transition duration-300 ${step === 1 ? 'w-1/2 bg-gold-accent' : 'w-full bg-gold-accent'}`}></div>
      </div>

      <div className="flex-1 overflow-y-auto p-6 pb-32 md:p-12 custom-scrollbar bg-surface flex flex-col items-center" style={{ touchAction: "pan-y" }}>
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

          {/* Step 1: Core Identity */}
          {step === 1 && (
            <section className="flex flex-col gap-6 motion-safe:animate-[fadeIn_0.3s_ease]">
              <h3 className="font-headline-editorial text-3xl text-gold-accent border-b border-surface-variant pb-2 text-balance">Property basics</h3>
              <p className="text-on-surface-muted text-sm max-w-xl">Fill out the bare minimum details to list your property. Don&apos;t worry if you don&apos;t know everything; our Deep Intelligence Vault will securely collect the rest later.</p>
              
              <div className="flex flex-col gap-2">
                <label className="text-xs font-label-caps tracking-widest text-text-secondary uppercase">Asset Category <span className="text-error">*</span></label>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,140px),1fr))] gap-3">
                  {CATEGORIES.map(c => (
                    <button
                      key={c.id}
                      type="button"
                      className={`flex min-w-0 flex-col items-center justify-center gap-2 break-words px-3 py-6 rounded border text-sm active:scale-95 transition touch-manipulation ${formData.category === c.id ? 'bg-surface-container-low border-gold-accent text-gold-accent shadow-[0_0_15px_rgba(var(--accent-rgb),0.15)]' : 'bg-surface-alt border-surface-variant text-on-surface hover:border-gold-accent/50'}`}
                      onClick={() => setField("category", c.id)}
                    >
                      <span className="text-2xl">{c.icon}</span> {c.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <label className="text-xs font-label-caps tracking-widest text-text-secondary uppercase">Property Title <span className="text-error">*</span></label>
                <input 
                  className="bg-surface-alt border border-surface-variant rounded px-3 py-2.5 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition" 
                  type="text" 
                  value={formData.title} 
                  onChange={e => setField("title", e.target.value)} 
                  placeholder="e.g. Premium High-Rise Office in BGC Core" 
                />
              </div>

              <div className="flex flex-col gap-2">
                <label className="text-xs font-label-caps tracking-widest text-text-secondary uppercase">Location / Address <span className="text-error">*</span></label>
                <input 
                  className="bg-surface-alt border border-surface-variant rounded px-3 py-2.5 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition" 
                  type="text" 
                  value={formData.location} 
                  onChange={e => setField("location", e.target.value)} 
                  placeholder="e.g. BGC Core" 
                />
              </div>

              <div className="flex flex-col gap-2">
                <label className="text-xs font-label-caps tracking-widest text-text-secondary uppercase">Listed Price (₱) <span className="text-error">*</span></label>
                <input 
                  className="bg-surface-alt border border-surface-variant rounded px-3 py-2.5 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition" 
                  type="number" 
                  value={formData.price} 
                  onChange={e => setField("price", e.target.value)} 
                  placeholder="e.g. 50000" 
                />
                <GeoPricingGauge 
                  location={formData.location} 
                  category={formData.category} 
                  price={formData.price} 
                />
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex justify-between items-end">
                  <label className="text-xs font-label-caps tracking-widest text-text-secondary uppercase">Property Description</label>
                  <button 
                    type="button"
                    onClick={handleSeoOptimize}
                    disabled={isOptimizing || !formData.description}
                    className="min-h-11 inline-flex items-center gap-1 text-[12px] font-label-caps tracking-widest text-gold-accent uppercase hover:text-gold-bright transition disabled:opacity-50 bg-gold-accent/10 border border-gold-accent/30 px-2 py-1 rounded"
                  >
                    {isOptimizing ? "Optimizing..." : <><Sparkles size={13} aria-hidden="true" /><span>SEO Optimize Description</span></>}
                  </button>
                </div>
                <textarea 
                  className="bg-surface-alt border border-surface-variant rounded px-3 py-2.5 text-on-surface focus:outline-none focus:border-gold-accent transition min-h-[120px] resize-y text-base md:text-sm leading-relaxed" 
                  value={formData.description} 
                  onChange={e => setField("description", e.target.value)} 
                  placeholder="Describe your property. Click 'SEO Optimize Description' to format for high search visibility." 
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
            </section>
          )}

          {/* Step 2: Public Intel */}
          {step === 2 && (
            <section className="flex flex-col gap-6 motion-safe:animate-[fadeIn_0.3s_ease]">
              <div className="border-b border-surface-variant pb-4 mb-2 flex justify-between items-end">
                <div>
                  <h3 className="font-headline-editorial text-3xl text-gold-accent text-balance">Listing details</h3>
                  <p className="text-sm text-text-secondary mt-1">Complete at least 70% to publish.</p>
                </div>
                <div className="flex flex-col items-end">
                  <span className={`text-xl font-headline-editorial ${completionPercentage >= 70 ? 'text-success' : 'text-gold-accent'}`}>{completionPercentage}%</span>
                  <span className="text-[12px] font-label-caps text-text-secondary tracking-widest uppercase">Completeness</span>
                </div>
              </div>

              {publicFields.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
                  {publicFields.map((f) => (
                    <div key={f.key} className="flex flex-col gap-1.5">
                      <label className="text-xs font-label-caps tracking-widest text-text-secondary uppercase">
                        {f.label}
                      </label>
                      {f.type === "select" ? (
                        <div className="relative">
                          <select
                            className="w-full min-h-11 bg-surface-alt border border-surface-variant rounded px-3 pr-9 py-2.5 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition appearance-none"
                            value={formData.details[f.key] ?? formData[f.key] ?? ""}
                            onChange={(e) => setDetail(f.key, e.target.value)}
                          >
                            <option value="" disabled>Select {f.label}</option>
                            {f.options.map((opt) => (
                              <option key={opt} value={opt}>{opt}</option>
                            ))}
                          </select>
                          <ChevronDown size={15} aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary" />
                        </div>
                      ) : f.type === "checkbox" ? (
                        <label className="flex items-center gap-3 bg-surface-alt border border-surface-variant rounded px-3 py-2.5 cursor-pointer hover:border-gold-accent transition">
                          <input
                            type="checkbox"
                            className="accent-gold-accent w-4 h-4"
                            checked={formData.details[f.key] || false}
                            onChange={(e) => setDetail(f.key, e.target.checked)}
                          />
                          <span className="text-sm text-on-surface">{f.label}</span>
                        </label>
                      ) : (
                        <input
                          className="bg-surface-alt border border-surface-variant rounded px-3 py-2.5 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                          type={f.type}
                          placeholder={`Enter ${f.label.toLowerCase()}`}
                          value={formData.details[f.key] ?? formData[f.key] ?? ""}
                          onChange={(e) => setDetail(f.key, e.target.value)}
                        />
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-text-secondary text-sm italic">
                  Please select a property category in Step 1 to load specific fields.
                </div>
              )}
            </section>
          )}

          {/* Navigation Buttons */}
          <div className="flex flex-wrap justify-between items-center gap-3 mt-12 pt-6 border-t border-surface-variant">
            {step > 1 ? (
              <button 
                type="button"
                onClick={() => {
                  if (!triggerMobileBack()) {
                    setStep(step - 1);
                  }
                }}
                className="min-h-11 inline-flex items-center text-text-secondary hover:text-on-surface text-sm font-label-caps tracking-widest uppercase transition"
              >
                ← Back
              </button>
            ) : (
              <div></div>
            )}

            <div className="flex flex-wrap gap-4 items-center">
              <button 
                type="button"
                onClick={handleSaveDraft}
                disabled={!mustHaves.title || isSubmitting || pdfBusy || pdfPending}
                className="min-h-11 px-6 py-2 rounded text-gold-accent text-sm font-label-caps tracking-widest uppercase hover:bg-gold-accent/10 disabled:opacity-50 transition"
              >
                Save Draft
              </button>
              
              {step === 1 ? (
                <button 
                  type="button"
                  onClick={() => setStep(2)}
                  disabled={!Object.values(mustHaves).every(Boolean)}
                  className="min-h-11 px-6 py-2 rounded bg-surface-variant text-on-surface text-sm font-label-caps tracking-widest uppercase hover:bg-gold-accent hover:text-background disabled:opacity-50 transition"
                >
                  Next Step →
                </button>
              ) : (
                <div className="flex flex-col items-end gap-1">
                  <label className="flex items-center gap-2 mb-2 cursor-pointer bg-surface-alt/50 border border-surface-variant p-2 rounded w-full">
                    <input 
                      type="checkbox" 
                      checked={isVerified} 
                      onChange={(e) => setIsVerified(e.target.checked)} 
                      className="accent-gold-accent shrink-0" 
                    />
                    <span className="text-[12px] text-text-secondary leading-tight">
                      I legally assert I am the direct owner or an authorized licensed broker (RA 9646) for this property.
                    </span>
                  </label>
                  <button 
                    type="button"
                    onClick={handlePublish}
                    disabled={!isPublishable || !isVerified || isSubmitting || pdfBusy || pdfPending || awaitingPdfReview}
                    className="min-h-11 px-6 py-2 rounded bg-gold-accent text-background text-sm font-label-caps tracking-widest uppercase hover:bg-gold-bright disabled:opacity-50 transition shadow-[0_0_15px_rgba(var(--accent-rgb),0.3)] disabled:shadow-none w-full"
                  >
                    Publish to Directory
                  </button>
                  {completionPercentage < 70 && (
                    <span className="text-[12px] text-error font-medium">Reach 70% to publish ({completionPercentage}%)</span>
                  )}
                </div>
              )}
            </div>
          </div>

        </div>
      </div>
      </div>
      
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
          setLeftWidth((current) => fitPaneWidth(event.key === "Home" ? 0 : event.key === "End" ? 100 : current + (event.key === "ArrowLeft" ? -2 : 2)));
        }}
        onMouseDown={startResizing}
      >
        <div className="w-1 h-8 bg-on-surface/20 rounded-full"></div>
      </div>
      
      {/* Preview Pane (Right on Desktop, Screen 2 on Mobile) */}
      <div 
        className="w-full min-w-full lg:min-w-0 lg:w-auto shrink-0 snap-start lg:col-start-3 lg:row-start-1 relative bg-surface-alt lg:border-l border-surface-variant overflow-y-auto custom-scrollbar pointer-events-auto flex flex-col"
        style={{ touchAction: "pan-y" }}
      >
        <div className="sticky top-0 left-0 w-full z-50 bg-gold-accent text-background text-center py-1.5 font-label-caps text-[12px] tracking-[0.12em] font-bold shadow-md flex items-center justify-between px-3">
          <button
            type="button"
            onClick={() => {
              if (!triggerMobileBack()) {
                switchMobileTab('editor');
              }
            }}
            className="lg:hidden min-h-[44px] px-2 text-xs font-mono uppercase underline hover:opacity-80 flex items-center active:scale-95 transition touch-manipulation"
          >
            ← Back to Editor
          </button>
          <span className="flex-1 text-center font-bold">Listing preview</span>
          <span className="lg:hidden text-xs font-mono opacity-80">{completionPercentage}%</span>
        </div>
        <div className="mt-4 md:mt-10 opacity-95 md:scale-[0.98] origin-top transition pointer-events-auto">
          {['commercial', 'restaurants', 'venues', 'str', 'hospitality'].includes(formData.category) ? (
            <CommercialFlow slug={null} draftData={debouncedDraftData} isDraftMode={true} externalActiveTab={step === 3 ? 'units' : 'space'} />
          ) : (
            <ResidentialFlow slug={null} draftData={debouncedDraftData} isDraftMode={true} externalActiveTab={step === 3 ? 'units' : 'space'} />
          )}
        </div>
      </div>
      </div>

    </div>
  );
}
