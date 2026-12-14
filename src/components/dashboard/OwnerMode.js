"use client";

import { useState, useEffect, useRef, useMemo, useCallback, memo } from "react";
import LiveEditorWorkspace from "./LiveEditorWorkspace";
import GeoPricingGauge from "./GeoPricingGauge";
import DeepIntelligenceStudio from "./DeepIntelligenceStudio";
import BulkImporterMode from "./BulkImporterMode";
import { useDashboard } from "../../context/DashboardContext";
import { CardGridSkeleton } from "./DashboardSkeleton";
import Link from "next/link";
import { useRouter } from 'next/navigation';
import { Building2, Camera, Search, Palette, ArrowUpRight, FileText, Edit3, FileUp, Bot, Radio, FolderOpen, Sparkles, Clock, Loader2, ChevronDown } from "lucide-react";
import Papa from 'papaparse';
// A-120: `sanitizeObject` was imported here and never called — an orphaned
// import that made the security checklist read as though owner input was
// filtered on write when nothing filtered it. Sanitisation now happens at the
// actual write, in DashboardContext.addListing, on the specific free-text
// fields. Removed rather than wired here, so there is one place to look.
import { canSee, getCurrentTier } from '../../lib/entitlements';
import { supabase } from '../../lib/supabaseClient';
import DealTimeline from './crm/DealTimeline';
import { computeListingStrength } from '../../lib/listingStrength';
import { groupOwnerListingsByLocation, buildOwnerListingSignals } from '../../lib/ownerPortfolioSignals';

import OwnerListingCard from './cards/OwnerListingCard';
import FAQPreflightPanel from './FAQPreflightPanel';
import SeoReadinessPanel from './SeoReadinessPanel';
import MonthlyFreshnessModal from './MonthlyFreshnessModal';
import { sanitizeError } from "@/lib/sanitizeError";
import { dealThreadHref } from "@/lib/deals/dealThreadLink";
import { DELEGATION_ACCEPT_NOTICE } from "@/lib/deals/delegationDisclosure";
import TurnstileGate from "@/components/ui/TurnstileGate";
import SimpleDetail from "@/components/ui/SimpleDetail";
import { useSimpleMode } from "@/hooks/useSimpleMode";
import dynamic from "next/dynamic";
import InfoTip from "@/components/ui/InfoTip";
const SpatialStudioRequestModal = dynamic(() => import("./SpatialStudioRequestModal"), { ssr: false });
const PropertyUpdateHub = dynamic(() => import("./PropertyUpdateHub"), { ssr: false });
import { SPATIAL_STYLE_PRESETS } from "@/lib/spatialStudio";
import { registerMobileBackAction } from "@/lib/mobileBackStack";
import { requestPropertyPdfProcessing, submitPropertyPdfDraft } from "@/lib/propertyPdfQueueClient";
import { uploadPropertyVideo } from "@/lib/storage";
import { ownerEditorInstanceKey, saveOwnerEditorListing } from "@/lib/ownerEditorDraft";

export default function OwnerMode() {
  const { listings, pitches, updatePitchStatus, addListing, addConciergeListing, addToast, updateListing, publishListing, closeListing, permanentlyRemoveListing, currentUser, inviteBroker, connects, isInventoryLoading, inventoryError, refetchInventory, publicationHold, isRecoveringHold, publicationRecoveryMessage, recoverPublicationHold, clearPublicationRecoveryMessage } = useDashboard();
  const isSimple = useSimpleMode();
  const [simpleToolsOpen, setSimpleToolsOpen] = useState(false);
  const firstName = currentUser?.name ? currentUser.name.split(" ")[0] : "";
  const [showWizard, setShowWizard] = useState(false); // false | 'select_mode' | 'live_editor' | 'concierge' | 'edit'
  const closeImporter = useCallback(() => setShowWizard(false), []);
  useEffect(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("scoutit:wizard-state", {
          detail: { active: Boolean(showWizard), mode: showWizard },
        })
      );
    }
  }, [showWizard]);

  useEffect(() => () => {
    window.dispatchEvent(new CustomEvent("scoutit:wizard-state", {detail: {active: false, mode: null}}));
  }, []);

  // Mobile Back button undo integration for Owner mode wizards
  useEffect(() => {
    if (showWizard && showWizard !== "live_editor" && showWizard !== "edit" && showWizard !== "deep_intel_edit") {
      return registerMobileBackAction(() => {
        setShowWizard(false);
      }, { action: "owner_wizard", mode: showWizard });
    }
  }, [showWizard]);
  const [selectedFile, setSelectedFile] = useState(null);
  const [selectedStylePreset, setSelectedStylePreset] = useState("minimalist_organic");
  const [spatialModalOpen, setSpatialModalOpen] = useState(false);
  const [spatialTargetProperty, setSpatialTargetProperty] = useState(null);
  const [isAssimilating, setIsAssimilating] = useState(false);
  const [vaultTab, setVaultTab] = useState("url"); // "url" | "build"
  const [vaultBuildOption, setVaultBuildOption] = useState(null); // null | "self" | "team"
  const [vaultUrl, setVaultUrl] = useState("");
  const [canUseVault, setCanUseVault] = useState(false);
  useEffect(() => { setCanUseVault(canSee("vault", getCurrentTier())); }, []);
  
  // Bulk select for mass-archive on the Active Property Files grid.
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [isArchiving, setIsArchiving] = useState(false);
  const [confirmOffMarketId, setConfirmOffMarketId] = useState(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsMenuRef = useRef(null);
  const [dangerOpen, setDangerOpen] = useState(false);
  const [isInviting, setIsInviting] = useState(false);
  const inviteLockRef = useRef(false);
  const [busyListingId, setBusyListingId] = useState(null);
  const busyListingRef = useRef(null);
  const [busyDealId, setBusyDealId] = useState(null);
  const busyDealRef = useRef(null);

  // Mobile Back button undo integration for Owner mode modals
  useEffect(() => {
    if (spatialModalOpen) {
      return registerMobileBackAction(() => {
        setSpatialModalOpen(false);
      }, { action: "spatial_modal" });
    }
  }, [spatialModalOpen]);

  useEffect(() => {
    if (dangerOpen) {
      return registerMobileBackAction(() => {
        setDangerOpen(false);
      }, { action: "danger_modal" });
    }
  }, [dangerOpen]);
  const [removalTitle, setRemovalTitle] = useState("");
  const [removalPassword, setRemovalPassword] = useState("");
  const [removalCaptchaToken, setRemovalCaptchaToken] = useState("");
  const removalTurnstileRef = useRef(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const [showAdvancedIngest, setShowAdvancedIngest] = useState(false);
  // DashboardContext's `listings` isn't refetched after an archive call, so
  const [justArchivedIds, setJustArchivedIds] = useState([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [portfolioFilter, setPortfolioFilter] = useState("all"); // "all" | "messages" | "updates" | "live" | "off_market"
  const toggleSelected = (id) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  // Check if current user has any listings (match the logged-in owner's id).
  // Archived (mass-deleted) listings are filtered out here rather than never
  // fetched, since the archive is a soft-delete via pipeline_status.
  const myListings = useMemo(
    () => listings.filter(l => currentUser && l.ownerId === currentUser.id && l.pipelineStatus !== 'archived' && !justArchivedIds.includes(l.id)),
    [listings, currentUser, justArchivedIds]
  );
  const listingSignalsById = useMemo(() => {
    const map = new Map();
    for (const listing of myListings) {
      const listPitches = pitches.filter(
        (p) => p.isCurrentUserOwner && p.listingId === listing.id
      );
      map.set(listing.id, buildOwnerListingSignals(listing, listPitches));
    }
    return map;
  }, [myListings, pitches]);
  const hasListing = myListings.length > 0;

  // Private notes on an incoming pitch/deal -- same deals.private_notes
  // column BrokerMode.js's Deal File Workspace uses, debounced-saved here too.
  const [dealNotes, setDealNotes] = useState({});
  const noteSaveTimers = useRef({});
  const handleSaveDealNote = (dealId, note) => {
    setDealNotes(prev => ({ ...prev, [dealId]: note }));
    clearTimeout(noteSaveTimers.current[dealId]);
    noteSaveTimers.current[dealId] = setTimeout(async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const token = session?.access_token;
        const mockOwnerId = !token && currentUser?.id ? currentUser.id : undefined;
        const res = await fetch(`/api/deals/${dealId}/notes`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ note, mockOwnerId }),
        });
        if (!res.ok) {
          throw new Error("Failed to save deal note");
        }
      } catch (err) {
        console.error('Failed to save deal notes', err);
        addToast("Failed to save deal note. Please try again.", "❌");
      }
    }, 800);
  };

  const handleSaveUnits = async (propertyId, updatedUnits) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      const res = await fetch("/api/dashboard/units", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: token ? `Bearer ${token}` : "",
        },
        body: JSON.stringify({
          propertyId,
          units: updatedUnits,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update units");
      if (data.warning) addToast(data.warning, "⚠️");
      return true;
    } catch (e) {
      console.error("Failed to save units", e);
      throw e;
    }
  };

  // A-131 — removing a broker from a property.
  //
  // Confirmed before it runs, because it is not reversible by a second click:
  // the representation ends, every conversation about the property closes
  // (including buyers the broker was mid-conversation with), and no Connects
  // are refunded. The confirm text names all three, since the buyer threads and
  // the non-refund are what an owner would not otherwise expect.
  //
  // The route is given `dealId` only — it resolves the property and the broker
  // server-side, so this component never handles a counterparty's user id.
  const [removingBrokerId, setRemovingBrokerId] = useState(null);
  const [confirmRemovePitchId, setConfirmRemovePitchId] = useState(null);
  const handleRemoveBroker = async (pitch) => {
    const who = pitch.brokerName || "this broker";
    setConfirmRemovePitchId(null);
    setRemovingBrokerId(pitch.id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      const res = await fetch('/api/dashboard/representation/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ dealId: pitch.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // Report what the server said. A generic "something went wrong" here
        // would hide the retryable partial-write case, which is the one an
        // owner most needs to act on.
        addToast(data?.error || "Could not remove this broker.", "⚠️");
        return;
      }
      const closed = Number(data?.buyerThreadsClosed) || 0;
      addToast(
        closed > 0
          ? `${who} removed. ${closed} buyer conversation${closed === 1 ? "" : "s"} closed.`
          : `${who} removed from this property.`,
        "✅"
      );
    } catch (err) {
      console.error('Failed to remove broker', err);
      addToast("Could not remove this broker.", "⚠️");
    } finally {
      setRemovingBrokerId(null);
    }
  };

  // New Dossier State
  const [viewingDossierId, setViewingDossierId] = useState(null);
  const [inviteName, setInviteName] = useState("");

  const myListingsIds = myListings.map(l => l.id).join(',');

  // If they only have 1 listing, jump straight to its dossier
  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const editId = searchParams.get('edit');

    if (editId && myListings.find(l => l.id === editId)) {
      setViewingDossierId(editId);
      setShowWizard('edit');
      
      // Clean up URL so refresh doesn't keep triggering edit
      window.history.replaceState({}, '', '/dashboard');
    } else if (hasListing && myListings.length === 1 && !viewingDossierId) {
      setViewingDossierId(myListings[0].id);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasListing, myListings.length, myListingsIds, viewingDossierId]);

  // Handle cleanup if the active dossier is deleted
  useEffect(() => {
    if (viewingDossierId && !myListings.find(l => l.id === viewingDossierId)) {
      setViewingDossierId(null);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myListings.length, myListingsIds, viewingDossierId]);

  const activeListing = myListings.find(l => l.id === viewingDossierId) || myListings[0];

  useEffect(() => {
    setToolsOpen(false);
  }, [activeListing?.id]);

  useEffect(() => {
    if (!toolsOpen) return;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setToolsOpen(false);
    };
    const onPointerDown = (event) => {
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(event.target)) {
        setToolsOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [toolsOpen]);

  // Buyer-question checklist progress, reported up by FAQPreflightPanel so the
  // Listing Strength card can score it. Undefined until the panel loads, which
  // is what keeps the check out of the denominator for listings that haven't
  // been looked at yet (see appliesWhen in lib/listingStrength.js).
  const [faqProgress, setFaqProgress] = useState(null);
  const listingWithFaqs = activeListing
    ? { ...activeListing, faqAnsweredCount: faqProgress ? faqProgress.answered : undefined }
    : activeListing;

  // Mobile bottom-bar primary action (+ List) opens the wizard
  useEffect(() => {
    const onPrimary = (e) => {
      if (e.detail?.mode === "owner") setShowWizard('select_mode');
    };
    window.addEventListener("scoutit:primary-action", onPrimary);
    return () => window.removeEventListener("scoutit:primary-action", onPrimary);
  }, []);

  // "List Property Now" from onboarding
  useEffect(() => {
    if (localStorage.getItem("scoutit_open_wizard") === "1") {
      localStorage.removeItem("scoutit_open_wizard");
      setShowWizard('select_mode');
    }
  }, []);

  const incomingPitches = activeListing 
    ? pitches.filter(p => p.isCurrentUserOwner && p.listingId === activeListing.id)
    : [];

  const handlePublish = async (listingData, isPublishing, canContinue) => {
    const isEditing = showWizard === 'edit' || showWizard === 'deep_intel_edit';
    const receipt = await saveOwnerEditorListing({
      listingData, isPublishing, isEditing,
      existingId: isEditing ? viewingDossierId : null,
      addListing, updateListing, publishListing, canContinue,
    });
    if (receipt.ok && !isEditing && listingData.creationSource === "pdf_assisted" && canContinue()) refetchInventory();
    return receipt;
  };

  if (showWizard === 'live_editor' || showWizard === 'edit') {
    return <LiveEditorWorkspace 
      key={ownerEditorInstanceKey(currentUser?.id, showWizard, viewingDossierId)}
      onPublish={handlePublish} 
      onClose={() => setShowWizard(false)} 
      isEditing={showWizard === 'edit'} 
      initialData={showWizard === 'edit' ? activeListing : null} 
    />;
  }

  if (showWizard === 'deep_intel' || showWizard === 'deep_intel_edit') {
    return <DeepIntelligenceStudio 
      key={ownerEditorInstanceKey(currentUser?.id, showWizard, viewingDossierId)}
      onPublish={handlePublish} 
      onClose={() => setShowWizard(false)} 
      isEditing={showWizard === 'deep_intel_edit'} 
      initialData={showWizard === 'deep_intel_edit' ? activeListing : null} 
    />;
  }

  if (showWizard === 'bulk') {
    return <BulkImporterMode onClose={closeImporter} />;
  }

  if (showWizard === 'select_mode') {
    return (
      <div className="max-w-[840px] mx-auto py-lg animate-[fadeIn_0.3s_ease]">
        <button onClick={() => setShowWizard(false)} className="min-h-11 inline-flex items-center text-text-secondary hover:text-gold-accent mb-8 font-working-title active:scale-95 transition">← Back to Workspace</button>
        <h1 className="font-display-md text-3xl md:text-4xl text-text-primary mb-5">Add a property</h1>
        
        {/* Primary 2 Choices (Progressive Disclosure) */}
        <div className="grid md:grid-cols-2 gap-6 mb-8">
          {/* Choice A: PDF / Brochure Ingestion */}
          <button 
            type="button"
            className="bg-surface/40 backdrop-blur-xl border border-gold-accent/30 rounded-xl p-8 hover:border-gold-accent hover:bg-surface/70 active:scale-[0.98] transition-[background-color,border-color,box-shadow,transform] duration-200 ease-out cursor-pointer group relative overflow-hidden text-left block w-full shadow-[0_4px_24px_rgba(var(--bg-rgb),0.4)]"
            onClick={() => setShowWizard('concierge')}
          >
             <div className="flex items-center gap-3 mb-4">
               <div className="w-10 h-10 rounded-lg bg-gold-accent/10 border border-gold-accent/30 flex items-center justify-center text-gold-accent shrink-0">
                 <FileText size={22} />
               </div>
             </div>
             <h3 className="font-working-title text-2xl text-on-surface mb-3 group-hover:text-gold-accent transition-colors duration-200">Upload a PDF</h3>
             <p className="text-sm text-text-secondary leading-relaxed">Create a draft for review from your brochure or deck.</p>
          </button>

          {/* Choice B: Step-by-Step Guided Setup */}
          <button 
            type="button"
            className="bg-surface/40 backdrop-blur-xl border border-white/[0.08] rounded-xl p-8 hover:border-gold-accent/50 hover:bg-surface/70 active:scale-[0.98] transition-[background-color,border-color,box-shadow,transform] duration-200 ease-out cursor-pointer group relative overflow-hidden text-left block w-full shadow-[0_4px_24px_rgba(var(--bg-rgb),0.4)]"
            onClick={() => setShowWizard('live_editor')}
          >
             <div className="flex items-center gap-3 mb-4">
               <div className="w-10 h-10 rounded-lg bg-surface border border-white/10 flex items-center justify-center text-gold-accent shrink-0">
                 <Edit3 size={22} />
               </div>
             </div>
             <h3 className="font-working-title text-2xl text-on-surface mb-3 group-hover:text-gold-accent transition-colors duration-200">Enter details</h3>
             <p className="text-sm text-text-secondary leading-relaxed">Add specs, address, pricing, and photos step by step.</p>
          </button>
        </div>

        {/* Secondary Accordion / Drawer: More ways to add */}
        <div className="border border-white/[0.06] rounded-xl bg-surface/20 backdrop-blur-md overflow-hidden transition-colors duration-200">
          <div className="w-full px-6 py-4 flex items-center justify-between text-left hover:bg-white/[0.02] transition">
            <button
              type="button"
              aria-expanded={showAdvancedIngest}
              onClick={() => setShowAdvancedIngest(prev => !prev)}
              className="min-h-11 flex-1 flex items-center justify-between text-left bg-transparent border-0 p-0 cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <span className="font-mono text-xs uppercase tracking-[0.14em] text-text-muted">
                  More options
                </span>
              </div>
              <span className="text-text-muted text-sm transition-transform duration-200" style={{ transform: showAdvancedIngest ? "rotate(180deg)" : "rotate(0deg)" }}>
                ▼
              </span>
            </button>
            <div className="ml-2 flex items-center">
              <InfoTip tipId="bulkIngest" label="About bulk upload options" />
            </div>
          </div>

          {showAdvancedIngest && (
            <div className="p-6 pt-2 grid md:grid-cols-3 gap-4 border-t border-white/[0.04] animate-[fadeIn_0.2s_ease]">
              {/* Option 1: Bulk CSV */}
              <button
                type="button"
                onClick={() => setShowWizard('bulk')}
                className="bg-surface/50 border border-white/[0.06] rounded-lg p-5 text-left hover:border-gold-accent/40 hover:bg-surface-alt transition cursor-pointer group"
              >
                <div className="font-working-title text-lg text-on-surface mb-2 group-hover:text-gold-accent transition-colors">Spreadsheet (CSV)</div>
                <p className="text-xs text-text-secondary leading-relaxed">Create several drafts at once.</p>
              </button>

              {/* Option 2: Advanced Deep Intel Editor */}
              <button
                type="button"
                onClick={() => setShowWizard('deep_intel')}
                className="bg-surface/50 border border-white/[0.06] rounded-lg p-5 text-left hover:border-gold-accent/40 hover:bg-surface-alt transition cursor-pointer group"
              >
                <div className="font-working-title text-lg text-on-surface mb-2 group-hover:text-gold-accent transition-colors">Advanced specs</div>
                <p className="text-xs text-text-secondary leading-relaxed">Add zoning, clearance, load, and financials.</p>
              </button>

              {/* Option 3: Spatial Vault / 3D Capture */}
              <button
                type="button"
                disabled={!canUseVault}
                onClick={() => canUseVault && setShowWizard('vip_vault')}
                className={`bg-surface/50 border rounded-lg p-5 text-left transition ${
                  canUseVault 
                    ? "border-white/[0.06] hover:border-gold-accent/40 hover:bg-surface-alt cursor-pointer group" 
                    : "border-white/[0.02] opacity-50 cursor-not-allowed"
                }`}
              >
                {!canUseVault && <span className="block mb-2 font-mono text-[12px] text-text-muted uppercase tracking-wider">Cluster+</span>}
                <div className="font-working-title text-lg text-on-surface mb-2 group-hover:text-gold-accent transition-colors">3D tours</div>
                <p className="text-xs text-text-secondary leading-relaxed">Add tours and scans to the Spatial Vault.</p>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (showWizard === 'concierge') {
    return (
      <div className="max-w-[600px] mx-auto py-lg animate-[fadeIn_0.3s_ease]">
        <button onClick={() => setShowWizard('select_mode')} className="min-h-11 inline-flex items-center text-text-secondary hover:text-gold-accent mb-8 font-working-title">← Back</button>
        <h1 className="font-display-md text-4xl text-text-primary mb-2">Upload Property Materials</h1>
        <p className="text-text-secondary mb-6 leading-relaxed">
          Upload your brochure, floor plan packet, or pitch deck. ScoutIt parses specifications and creates an editable draft.
        </p>

        {/* Accepted Formats Chips */}
        <div className="flex flex-wrap items-center gap-2 mb-6">
          <span className="font-mono text-[12px] text-gold-accent uppercase tracking-wider font-semibold">Accepted:</span>
          <span className="px-2 py-0.5 rounded bg-surface border border-white/10 font-mono text-[12px] text-text-secondary">PDF Brochures</span>
          <span className="px-2 py-0.5 rounded bg-surface border border-white/10 font-mono text-[12px] text-text-secondary">Pitch Decks</span>
          <span className="px-2 py-0.5 rounded bg-surface border border-white/10 font-mono text-[12px] text-text-secondary">Rent Rolls</span>
          <span className="px-2 py-0.5 rounded bg-surface border border-white/10 font-mono text-[12px] text-text-secondary">Floor Plans</span>
          <span className="font-mono text-[12px] text-text-muted ml-auto">Max 25MB</span>
        </div>
        
        <div className="bg-surface/40 backdrop-blur-xl border border-white/[0.04] shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] rounded-2xl p-6 sm:p-10 text-center flex flex-col items-center relative transition-all duration-300 hover:bg-surface/60 overflow-hidden break-words">
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-64 h-32 bg-white/5 rounded-full blur-[60px]" />
          <FileUp size={42} className="text-gold-accent/80 mb-4 relative z-10" />
          {selectedFile ? (
            <div className="mb-6 w-full relative z-10">
              <div className="bg-surface-alt/50 p-4 rounded-xl border border-white/10 flex items-center justify-between backdrop-blur-md shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)]">
                <div className="flex flex-col text-left truncate mr-2 min-w-0">
                  <span className="text-on-surface font-working-title text-sm truncate">{selectedFile.name}</span>
                  <span className="text-[12px] font-mono text-text-muted">{(selectedFile.size / (1024 * 1024)).toFixed(2)} MB</span>
                </div>
                <button onClick={() => setSelectedFile(null)} className="min-h-11 inline-flex items-center shrink-0 text-xs font-bold text-error hover:text-red-400 uppercase tracking-widest transition-colors duration-200">Remove</button>
              </div>
            </div>
          ) : (
            <div className="mb-6 w-full relative z-10">
              <p className="text-text-secondary mb-6 leading-relaxed">Drag and drop your property document, or click to browse.</p>
              <input type="file" accept=".pdf" className="hidden" id="pdf-upload" onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  if (file.size > 25 * 1024 * 1024) {
                    addToast("File exceeds 25MB limit. Please upload a smaller document.", "⚠️");
                    return;
                  }
                  setSelectedFile(file);
                }
              }} />
              <label htmlFor="pdf-upload" className="cursor-pointer border border-white/10 text-on-surface font-working-title text-sm px-6 py-2.5 min-h-11 inline-flex items-center justify-center rounded-full hover:bg-white/5 hover:border-white/20 transition-all duration-300 ease-out active:scale-[0.98] shadow-sm">
                Choose Document (PDF)
              </label>
            </div>
          )}

          <button
            className="w-full bg-gold-accent text-background font-working-title font-bold px-6 py-3 rounded hover:opacity-90 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 transition mt-4 flex items-center justify-center gap-2"
            disabled={!selectedFile || isAssimilating}
            onClick={async () => {
              if (!selectedFile) return;
              setIsAssimilating(true);
              try {
                const propertyId = await submitPropertyPdfDraft(selectedFile, currentUser?.id);
                const status = await requestPropertyPdfProcessing(propertyId, currentUser?.id);
                if (status === "queued") {
                  addToast("PDF is still queued. Select Create draft again to retry processing.");
                  return;
                }
                if (status === "quarantined") {
                  addToast("ScoutIt could not process this PDF. Choose a readable PDF.");
                  return;
                }
                refetchInventory();
                addToast("Draft created. Staff verification is required before publication.");
                setSelectedFile(null);
                setShowWizard(false);
              } catch (error) {
                addToast(sanitizeError(error, "Could not queue the PDF. Try again."));
              } finally {
                setIsAssimilating(false);
              }
            }}
          >
            {isAssimilating ? <><Loader2 size={14} className="inline-block animate-spin mr-1.5" /> Extracting...</> : "Create draft from PDF"}
          </button>
        </div>
      </div>
    );
  }

  if (showWizard === 'vip_vault') {
    if (!canUseVault) {
      return (
        <div className="max-w-[600px] mx-auto py-lg animate-[fadeIn_0.4s_ease] flex flex-col items-center text-center gap-6">
          <div className="w-20 h-20 bg-surface-alt border border-surface-variant rounded-full flex items-center justify-center">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--accent-muted)" strokeWidth="1.5"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
          </div>
          <div>
            <p className="font-label-caps text-[12px] tracking-widest text-gold-accent/60 uppercase mb-2">Cluster tier required</p>
            <h2 className="font-display-md text-3xl text-on-surface mb-3">The Spatial Vault</h2>
            <p className="text-text-secondary text-sm leading-relaxed max-w-sm">360° tours, 3D spatial maps, and drone heatmaps are a Cluster+ feature. Upgrade your Owner plan to unlock the full Vault experience for your listing.</p>
          </div>
          <div className="flex gap-3">
            <button onClick={() => setShowWizard('select_mode')} className="border border-surface-variant text-text-secondary font-working-title px-6 py-3 rounded hover:border-gold-accent/40 hover:text-on-surface active:scale-95 transition text-sm">← Back</button>
            <Link href="/pricing/owner" className="bg-gold-accent text-background font-working-title font-bold px-6 py-3 rounded hover:bg-gold-bright active:scale-95 transition text-sm tracking-wide">Upgrade to Cluster</Link>
          </div>
        </div>
      );
    }

    const isUrlValid = vaultUrl.trim().startsWith("http");

    const handleSaveUrl = async () => {
      if (!isUrlValid) return;
      if (activeListing) {
        if (!await updateListing(activeListing.id, { matterportTourUrl: vaultUrl.trim() })) return;
        addToast("Vault tour linked to your listing. It's live now.", "success");
      }
      setVaultUrl("");
      setShowWizard(false);
    };

    const handleSubmitVideo = async () => {
      if (!selectedFile || isAssimilating) return;
      setIsAssimilating(true);
      addToast("Uploading your video...", "●");

      try {
        const { data: { session } } = await supabase.auth.getSession();
        const token = session?.access_token;
        const result = await uploadPropertyVideo(selectedFile, {
          ownerId: currentUser?.id || 'unknown',
          propertyId: activeListing?.id || 'pending',
          token,
        });

        if (activeListing?.id) {
          const spatialRes = await fetch('/api/spatial/request', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { 'Authorization': `Bearer ${token}` } : {})
            },
            body: JSON.stringify({
              propertyId: activeListing.id,
              stylePreset: selectedStylePreset,
              fileUrl: result.publicUrl || result.path || selectedFile.name,
              walletConnects: connects,
            })
          });
          const spatialData = await spatialRes.json().catch(() => ({}));
          if (!spatialRes.ok) {
            throw new Error(spatialData.error || "Spatial Twin request failed");
          }
        }

        addToast(result.message || "Video uploaded. Your Spatial Twin will be ready in 24-48 hours.", "●");
      } catch (err) {
        console.error('[Vault upload]', err);
        addToast(`Upload failed: ${sanitizeError(err)}`, "❌");
        setIsAssimilating(false);
        return;
      }

      setIsAssimilating(false);
      setSelectedFile(null);
      setVaultBuildOption(null);
      setShowWizard(false);
    };

    const handleJoinQueue = async () => {
      const queued = await addConciergeListing(`[Vault: ScoutIt Team] ${activeListing?.title || "Property"}`);
      // A-141: addConciergeListing already said what went wrong; do not follow
      // a failed request with "You're in the queue".
      if (!queued) return;
      addToast("You're in the queue. Our team will reach out to schedule your recording.", "success");
      setVaultBuildOption(null);
      setShowWizard(false);
    };

    const backLabel = vaultBuildOption ? "← Choose another option" : "← Back";
    const handleBack = () => {
      if (vaultBuildOption) { setVaultBuildOption(null); return; }
      setShowWizard('select_mode');
    };

    return (
      <div className="max-w-[700px] mx-auto py-lg animate-[fadeIn_0.5s_ease]">
        <SpatialStudioRequestModal
          isOpen={spatialModalOpen}
          onClose={() => setSpatialModalOpen(false)}
          property={spatialTargetProperty || activeListing || myListings[0] || null}
          listings={myListings}
          currentTier={getCurrentTier()}
          currentConnects={connects}
          onSuccess={(data) => {
            if (data?.mode === "floorplan") {
              addToast("3D floor plan saved to your property Vault.", "success");
              refetchInventory?.();
            } else {
              addToast("3D Spatial Twin queued for production (24-48h SLA).", "success");
            }
          }}
        />
        <button onClick={handleBack} className="text-text-secondary hover:text-gold-accent mb-8 font-label-caps uppercase tracking-widest transition">{backLabel}</button>
        <h1 className="font-display-md text-5xl text-gold-accent mb-3 drop-shadow-md">The Spatial Vault</h1>
        <p className="text-text-secondary mb-10 font-working-title text-sm">Give buyers an immersive walk-through with 3D maps, 360° tours, and AR experiences. No site visit wasted.</p>

        {/* ── TOP TAB: I have a URL / Build one for me ── */}
        <div className="flex gap-0 mb-8 rounded-lg overflow-hidden border border-surface-variant">
          <button
            onClick={() => { setVaultTab("url"); setVaultBuildOption(null); }}
            className={`flex-1 py-3 font-label-caps text-[12px] tracking-widest uppercase transition duration-200 ${vaultTab === "url" ? "bg-gold-accent text-background font-bold" : "bg-surface-alt text-text-secondary hover:text-on-surface"}`}
          >
            I already have a tour URL
          </button>
          <button
            onClick={() => { setVaultTab("build"); setVaultBuildOption(null); }}
            className={`flex-1 py-3 font-label-caps text-[12px] tracking-widest uppercase transition duration-200 ${vaultTab === "build" ? "bg-gold-accent text-background font-bold" : "bg-surface-alt text-text-secondary hover:text-on-surface"}`}
          >
            Build one for me
          </button>
        </div>

        {/* ══ PATH A: Already have a URL ══ */}
        {vaultTab === "url" && (
          <div className="bg-gradient-to-br from-surface-alt to-background border border-gold-accent/30 rounded-2xl p-10 flex flex-col gap-6 animate-[fadeIn_0.3s_ease]">
            <div>
              <p className="text-xs font-label-caps tracking-widest text-gold-accent uppercase mb-1">Accepted sources</p>
              <p className="text-sm text-text-secondary leading-relaxed">Matterport · Luma AI · Cupix · Zillow 3D · YouTube 360 · Any embeddable tour link</p>
            </div>
            <div className="flex flex-col gap-2">
              <label className="text-xs font-label-caps tracking-widest text-text-secondary uppercase">Paste your tour URL</label>
              <input
                type="url"
                className="bg-surface-alt border border-surface-variant rounded px-4 py-3 text-on-surface focus:outline-none focus:border-gold-accent transition text-base md:text-sm"
                placeholder="https://my.matterport.com/show/?m=..."
                value={vaultUrl}
                onChange={e => setVaultUrl(e.target.value)}
              />
            </div>
            <div className="bg-surface-alt/50 border border-surface-variant rounded-lg p-4 text-xs text-text-secondary leading-relaxed">
              <strong className="text-on-surface font-working-title block mb-1">Goes live immediately</strong>
              Saved to your listing right away. Cluster+ buyers see the full immersive tour. Everyone else sees a blurred teaser that nudges them to upgrade.
            </div>
            <button
              onClick={handleSaveUrl}
              disabled={!isUrlValid}
              className="w-full bg-gold-accent text-background font-label-caps uppercase tracking-widest font-bold px-6 py-4 rounded hover:bg-gold-bright active:scale-95 disabled:opacity-30 disabled:cursor-not-allowed disabled:active:scale-100 transition duration-300 text-base tracking-wide shadow-[0_0_20px_rgba(var(--accent-rgb),0.2)] hover:shadow-[0_0_30px_rgba(var(--accent-rgb),0.4)]"
            >
              Link to My Listing
            </button>
          </div>
        )}

        {/* ══ PATH B: Build one for me ══ */}
        {vaultTab === "build" && !vaultBuildOption && (
          <div className="flex flex-col gap-4 animate-[fadeIn_0.3s_ease]">
            <p className="text-sm text-text-secondary mb-2">Choose how to generate your 3D space:</p>

            {/* Option 0 — Instant 3D from uploaded Floor Plan */}
            <button
              type="button"
              onClick={() => {
                setSpatialTargetProperty(activeListing || myListings[0] || null);
                setSpatialModalOpen(true);
              }}
              className="bg-gradient-to-br from-surface-alt to-background border border-gold-accent/40 hover:border-gold-accent rounded-xl p-7 cursor-pointer group transition duration-300 hover:shadow-[0_0_20px_rgba(var(--accent-rgb),0.12)] relative overflow-hidden text-left block w-full"
            >
              <div className="absolute top-0 left-0 w-1 h-full bg-gold-accent transition" />
              <div className="flex items-start gap-5">
                <div className="w-12 h-12 rounded-full bg-gold-accent/15 flex items-center justify-center shrink-0 mt-0.5 text-gold-accent">
                  <Sparkles size={22} />
                </div>
                <div>
                  <h3 className="font-working-title text-lg text-on-surface group-hover:text-gold-accent transition mb-1">Generate 3D from Floor Plan</h3>
                  <p className="text-sm text-text-secondary leading-relaxed">Upload your 2D floor plan image or PDF to build an interactive 3D walkthrough in seconds.</p>
                  <span className="inline-block mt-3 text-[12px] font-label-caps tracking-widest text-gold-accent border border-gold-accent/40 bg-gold-accent/10 px-2.5 py-1 rounded-full">INSTANT AI · PLAN OR 3 CONNECTS</span>
                </div>
              </div>
            </button>

            {/* Option 1 — I'll record it myself */}
            <button
              type="button"
              onClick={() => setVaultBuildOption("self")}
              className="bg-gradient-to-br from-surface-alt to-background border border-surface-variant hover:border-gold-accent/60 rounded-xl p-7 cursor-pointer group transition duration-300 hover:shadow-[0_0_20px_rgba(var(--accent-rgb),0.08)] relative overflow-hidden text-left block w-full"
            >
              <div className="absolute top-0 left-0 w-1 h-full bg-surface-variant group-hover:bg-gold-accent/50 transition" />
              <div className="flex items-start gap-5">
                <div className="w-12 h-12 rounded-full bg-gold-accent/10 flex items-center justify-center shrink-0 mt-0.5">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M15 10l4.553-2.277A1 1 0 0 1 21 8.618v6.764a1 1 0 0 1-1.447.894L15 14"/><rect x="3" y="7" width="12" height="10" rx="2"/>
                  </svg>
                </div>
                <div>
                  <h3 className="font-working-title text-lg text-on-surface group-hover:text-gold-accent transition mb-1">I&apos;ll record it myself</h3>
                  <p className="text-sm text-text-secondary leading-relaxed">Walk through your property with your phone and upload the raw video. Our team processes it into a full 3D tour, so you just need to hit record.</p>
                </div>
              </div>
            </button>

            {/* Option 2 — ScoutIt Team records it */}
            <button
              type="button"
              onClick={() => setVaultBuildOption("team")}
              className="bg-gradient-to-br from-surface-alt to-background border border-surface-variant hover:border-gold-accent/60 rounded-xl p-7 cursor-pointer group transition duration-300 hover:shadow-[0_0_20px_rgba(var(--accent-rgb),0.08)] relative overflow-hidden text-left block w-full"
            >
              <div className="absolute top-0 left-0 w-1 h-full bg-surface-variant group-hover:bg-gold-accent/50 transition" />
              <div className="flex items-start gap-5">
                <div className="w-12 h-12 rounded-full bg-surface-variant flex items-center justify-center shrink-0 mt-0.5">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-on-surface">
                    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path>
                  </svg>
                </div>
                <div>
                  <h3 className="font-working-title text-lg text-on-surface group-hover:text-gold-accent transition mb-1">Send a QuestIT Professional</h3>
                  <p className="text-sm text-text-secondary leading-relaxed">Book one of our vetted spatial capture experts. They&apos;ll shoot the property and we&apos;ll build the vault. Available in Metro Manila.</p>
                  <span className="inline-block mt-3 text-[12px] font-label-caps tracking-widest text-gold-accent/70 border border-gold-accent/30 bg-gold-accent/10 px-2.5 py-1 rounded-full">QUEUE: TYPICALLY 3-5 DAYS</span>
                </div>
              </div>
            </button>
          </div>
        )}

        {/* ══ PATH B1: Self-record — video upload ══ */}
        {vaultTab === "build" && vaultBuildOption === "self" && (
          <div className="bg-background border border-gold-accent/20 rounded-2xl p-10 flex flex-col items-center gap-6 animate-[fadeIn_0.3s_ease]">
            <div className="bg-surface-alt/50 border border-gold-accent/20 rounded-lg p-5 w-full">
              <strong className="text-gold-accent font-label-caps uppercase tracking-widest text-sm block mb-1">JUST HIT RECORD</strong>
              <p className="text-sm text-text-secondary leading-relaxed">Walk through every room slowly with your phone camera or submit your CAD blueprint. Upload the raw footage, and we&apos;ll stitch it into an immersive 3D twin and notify you when it&apos;s live, typically within 24-48 hours.</p>
            </div>

            {/* Pre-Flight Style & Palette Selector (A-196 Pillar 1) */}
            <div className="w-full flex flex-col gap-3">
              <span className="text-[12px] font-mono uppercase tracking-widest text-gold-accent font-bold block">
                1. Select Aesthetic Moodboard Preset
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full">
                {Object.values(SPATIAL_STYLE_PRESETS).map((preset) => {
                  const isSelected = selectedStylePreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setSelectedStylePreset(preset.id)}
                      className={`text-left p-3.5 rounded-xl border transition flex flex-col gap-2 ${
                        isSelected
                          ? "bg-surface-alt border-gold-accent shadow-[0_0_15px_rgba(var(--accent-rgb),0.15)]"
                          : "bg-surface-variant/30 border-surface-variant hover:border-gold-accent/40"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-working-title text-sm text-on-surface font-bold">
                          {preset.name}
                        </span>
                        {isSelected && <span className="text-gold-accent text-xs">✓</span>}
                      </div>
                      <span className="text-[12px] text-text-secondary leading-tight">
                        {preset.subtitle}
                      </span>
                      <span className="text-[12px] font-mono text-gold-bright mt-auto">
                        {preset.materials.slice(0, 2).join(" · ")}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {selectedFile ? (
              <div className="w-full bg-surface-alt/80 p-5 rounded-lg border border-gold-accent/40 flex items-center justify-between">
                <div>
                  <p className="text-gold-accent font-working-title text-sm truncate">{selectedFile.name}</p>
                  <p className="text-[12px] text-text-secondary mt-0.5">{(selectedFile.size / (1024 * 1024)).toFixed(1)} MB</p>
                </div>
                <button onClick={() => setSelectedFile(null)} className="text-xs font-bold text-error hover:text-red-400 uppercase tracking-widest transition">Remove</button>
              </div>
            ) : (
              <div className="w-full flex flex-col items-center gap-4">
                <div className="w-16 h-16 bg-gold-accent/10 rounded-full flex items-center justify-center shadow-[0_0_20px_rgba(var(--accent-rgb),0.15)]">
                  <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
                  </svg>
                </div>
                <p className="text-text-secondary font-label-caps text-sm uppercase tracking-widest">Drag and drop your video here</p>
                <input type="file" accept="video/mp4,video/quicktime,video/*" className="hidden" id="video-upload" onChange={e => setSelectedFile(e.target.files[0])} />
                <label htmlFor="video-upload" className="cursor-pointer border-2 border-gold-accent text-gold-accent font-label-caps uppercase tracking-widest font-bold px-8 py-3 rounded hover:bg-gold-accent hover:text-background transition duration-300">
                  Select Video File
                </label>
                <p className="text-[12px] text-text-secondary tracking-widest uppercase">Supported: .mp4, .mov (any file size)</p>
              </div>
            )}

            <button
              onClick={handleSubmitVideo}
              disabled={!selectedFile || isAssimilating}
              className="w-full bg-gold-accent text-background font-label-caps uppercase tracking-widest font-bold px-6 py-4 rounded hover:bg-gold-bright active:scale-95 disabled:opacity-30 disabled:cursor-not-allowed disabled:active:scale-100 transition duration-300 text-base shadow-[0_0_20px_rgba(var(--accent-rgb),0.2)] hover:shadow-[0_0_30px_rgba(var(--accent-rgb),0.4)]"
            >
              {isAssimilating ? "Uploading..." : "Submit for Processing"}
            </button>
          </div>
        )}

        {/* ══ PATH B2: ScoutIt Team queue ══ */}
        {vaultTab === "build" && vaultBuildOption === "team" && (
          <div className="bg-background border border-gold-accent/20 rounded-2xl p-10 flex flex-col gap-6 animate-[fadeIn_0.3s_ease]">
            <div className="bg-surface-alt/50 border border-gold-accent/20 rounded-lg p-5">
              <strong className="text-gold-accent font-label-caps uppercase tracking-widest text-sm block mb-1">WE HANDLE EVERYTHING</strong>
              <p className="text-sm text-text-secondary leading-relaxed">Our team comes to your property, records the full walkthrough with professional equipment, and builds the 3D map and 360° tour. You just need to be available.</p>
            </div>

            <div className="flex flex-col gap-3 text-sm text-text-secondary">
              <div className="flex items-center gap-3">
                <div className="w-5 h-5 rounded-full bg-gold-accent/20 border border-gold-accent/40 flex items-center justify-center shrink-0">
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                </div>
                <span>Professional recording equipment</span>
              </div>
              <div className="flex items-center gap-3">
                <div className="w-5 h-5 rounded-full bg-gold-accent/20 border border-gold-accent/40 flex items-center justify-center shrink-0">
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                </div>
                <span>Full 3D map + 360° tour built by our team</span>
              </div>
              <div className="flex items-center gap-3">
                <div className="w-5 h-5 rounded-full bg-gold-accent/20 border border-gold-accent/40 flex items-center justify-center shrink-0">
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                </div>
                <span>We&apos;ll contact you within 24 hours to schedule</span>
              </div>
              <div className="flex items-center gap-3">
                <div className="w-5 h-5 rounded-full bg-gold-accent/20 border border-gold-accent/40 flex items-center justify-center shrink-0">
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                </div>
                <span>Typical turnaround: 3–5 days from recording date</span>
              </div>
            </div>

            <div className="bg-surface-alt/50 border border-surface-variant rounded-lg p-4 text-xs text-text-secondary">
              <strong className="text-on-surface font-label-caps uppercase tracking-widest block mb-1">Included with your Cluster subscription</strong>
              Team recording is part of your Cluster+ plan. No extra charge: just join the queue.
            </div>

            <button
              onClick={handleJoinQueue}
              className="w-full bg-gold-accent text-background font-label-caps uppercase tracking-widest font-bold px-6 py-4 rounded hover:bg-gold-bright active:scale-95 transition duration-300 text-base shadow-[0_0_20px_rgba(var(--accent-rgb),0.2)] hover:shadow-[0_0_30px_rgba(var(--accent-rgb),0.4)]"
            >
              Join the Queue
            </button>
          </div>
        )}
      </div>
    );
  }

  const publicationHoldNotice = (publicationHold || publicationRecoveryMessage) && (() => {
    const isClaimHold = publicationHold?.kind && publicationHold.kind !== "owner";
    const isActiveSync = Boolean(publicationHold) && !isClaimHold && !publicationHold.canSelfRecover;
    const heading = !publicationHold
      ? "Listing sync ready"
      : isClaimHold
        ? "Ownership review in progress"
        : isActiveSync
          ? "Listing sync in progress"
          : "Listing sync paused";
    const detail = publicationRecoveryMessage
      || (!publicationHold
        ? "Your account sync lock is clear."
        : isClaimHold
          ? "An ownership review is active on this account. Wait for ScoutIt staff to finish reviewing it."
          : isActiveSync
            ? "A listing change is currently syncing. Wait a moment, then check status before editing or publishing again."
            : "An earlier listing change did not finish syncing. Run Retry sync to verify your listing state and unlock editing.");

    return (
      <div
        role="status"
        data-testid="owner-publication-hold-banner"
        className="mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-lg border border-gold-accent/40 bg-surface p-4"
      >
        <div className="min-w-0 space-y-1">
          <p className="font-mono text-xs uppercase tracking-wider text-gold-accent">{heading}</p>
          <p className="text-sm text-text-secondary leading-relaxed">{detail}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {publicationHold && !isClaimHold && (
            <button
              type="button"
              onClick={recoverPublicationHold}
              disabled={isRecoveringHold}
              className="min-h-[45px] inline-flex items-center justify-center rounded bg-gold-accent px-4 py-2.5 font-mono text-xs font-bold uppercase tracking-wider text-background transition hover:bg-gold-bright disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isRecoveringHold ? "Checking sync..." : isActiveSync ? "Check status" : "Retry sync"}
            </button>
          )}
          {!publicationHold && publicationRecoveryMessage && (
            <button
              type="button"
              onClick={clearPublicationRecoveryMessage}
              className="min-h-[45px] inline-flex items-center justify-center rounded border border-surface-variant px-4 py-2.5 font-mono text-xs uppercase tracking-wider text-text-primary transition hover:border-gold-accent"
            >
              Dismiss
            </button>
          )}
          {publicationHold && (
            <Link
              href="/contact?topic=support"
              className="min-h-[45px] inline-flex items-center justify-center rounded border border-surface-variant px-4 py-2.5 font-mono text-xs uppercase tracking-wider text-text-secondary transition hover:border-gold-accent hover:text-text-primary"
            >
              Contact support
            </Link>
          )}
        </div>
      </div>
    );
  })();

  // --- VIEW: ZERO LISTINGS ---
  if (!hasListing) {
    if (isInventoryLoading) {
      return (
        <div className="max-w-[1200px] mx-auto pt-16 md:pt-0 py-lg px-0 animate-[fadeIn_0.4s_ease]">
          <div className="mb-sm">
            <h1 className="font-display-md text-3xl md:text-5xl text-text-primary mb-2 tracking-tight">{firstName ? `Welcome back, ${firstName}` : "Welcome back"}</h1>
          </div>
          <CardGridSkeleton count={2} label="Loading your listings" />
        </div>
      );
    }
    if (inventoryError) {
      return (
        <div data-scoutit-guide="owner-portfolio-table" className="max-w-[1200px] mx-auto pt-16 md:pt-0 py-lg px-0 animate-[fadeIn_0.4s_ease]">
          <div className="mb-sm">
            <h1 className="font-display-md text-3xl md:text-5xl text-text-primary mb-2 tracking-tight">{firstName ? `Welcome back, ${firstName}` : "Welcome back"}</h1>
          </div>
          <div className="bg-surface/40 backdrop-blur-xl border border-gold-muted/30 rounded-3xl px-6 py-12 flex flex-col gap-5 items-center justify-center text-center mt-8">
            <div role="status">
              <h2 className="font-display-md text-xl md:text-2xl text-on-surface tracking-tight">
                Unable to load your portfolio
              </h2>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 mt-2">
              <button
                type="button"
                onClick={() => refetchInventory?.()}
                className="bg-gold-accent text-background font-working-title text-sm active:scale-[0.98] transition-[background-color,box-shadow,transform] duration-200 ease-out px-8 py-3 rounded-full hover:bg-gold-bright shadow-[0_0_20px_rgba(var(--accent-rgb),0.2)] font-bold cursor-pointer"
              >
                Retry Loading Portfolio →
              </button>
              <Link
                href="/property"
                className="border border-white/10 text-text-secondary font-working-title text-sm active:scale-[0.98] transition-[background-color,border-color,color,transform] duration-200 ease-out px-8 py-3 rounded-full hover:bg-white/5 hover:text-on-surface"
              >
                View Public Directory
              </Link>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div data-scoutit-guide="owner-portfolio-table" className="max-w-[1200px] mx-auto py-4 md:py-6 animate-[fadeIn_0.4s_ease]">
        <div className="border-b border-surface-variant pb-6 mb-6">
          <span className="font-label-caps text-xs tracking-widest text-gold-accent uppercase mb-1 block">Command Center</span>
          <h1 className="font-headline-editorial text-3xl md:text-5xl text-gradient-gold">{firstName ? `Welcome back, ${firstName}` : "Welcome back"}</h1>
          <p className="text-text-secondary text-sm mt-1">Your owner and developer workspace is ready.</p>
        </div>
        {publicationHoldNotice}
        <div className="bg-surface/40 backdrop-blur-xl border border-white/[0.04] rounded-3xl px-4 py-16 md:p-lg flex flex-col gap-6 relative overflow-hidden items-center justify-center text-center md:py-32 mt-8 mx-0 shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)]">
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[500px] h-[500px] bg-gold-accent/5 rounded-full blur-[100px] pointer-events-none" />
          <h3 className="font-display-md text-2xl md:text-3xl text-on-surface px-2 relative z-10 tracking-tight">Add your first property</h3>
          <p className="text-text-secondary max-w-md text-sm md:text-base px-2 relative z-10 leading-relaxed">Upload a brochure, flyer, or pitch deck to build a complete property dossier in under 10 minutes.</p>
          <div className="flex flex-col sm:flex-row items-center gap-3 relative z-10 mt-2">
            <button data-scoutit-guide="owner-claim-submit-btn" className="bg-gold-accent text-background font-working-title text-sm active:scale-[0.98] transition-[background-color,box-shadow,transform] duration-200 ease-out px-8 py-3.5 rounded-full hover:bg-gold-bright shadow-[0_0_20px_rgba(var(--accent-rgb),0.2)] font-bold" onClick={() => setShowWizard('select_mode')}>
              Add Property →
            </button>
            <Link href="/property" className="border border-white/10 text-text-secondary font-working-title text-sm active:scale-[0.98] transition-[background-color,border-color,color,transform] duration-200 ease-out px-8 py-3.5 rounded-full hover:bg-white/5 hover:text-on-surface">
              Explore Live Feed
            </Link>
            <div className="inline-flex items-center gap-1.5">
              <Link href="/stratosphere?view=radar&role=owner" className="inline-flex items-center gap-2 border border-gold-accent/40 bg-gold-accent/10 hover:bg-gold-accent/20 text-gold-accent font-mono text-xs uppercase tracking-wider px-5 py-3.5 rounded-full min-h-[44px] transition">
                <Radio size={14} aria-hidden="true" />
                <span>Live Radar</span>
              </Link>
              <InfoTip tipId="signalRadarOwners" label="About Live Radar" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  const inventoryRefreshNotice = inventoryError && (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 text-sm text-text-secondary">
      <p role="status">Refresh failed. Showing your last loaded listings.</p>
      <button type="button" onClick={refetchInventory} className="min-h-11 font-mono text-xs uppercase tracking-wider text-gold-accent underline">
        Retry refresh
      </button>
    </div>
  );

  const freshnessAudit = (
    <MonthlyFreshnessModal
      key={currentUser?.id || "anonymous"}
      expectedOwnerId={currentUser?.id}
      onOpenEditor={(item) => {
        setViewingDossierId(item.id);
        setShowWizard('edit');
      }}
    />
  );

  // --- VIEW: LAYER 1 - ACTIVE PROPERTY FILES (PORTFOLIO VIEW) ---
  const q = searchQuery ? searchQuery.toLowerCase() : "";
  const portfolioCounts = {
    all: myListings.length,
    messages: 0,
    updates: 0,
    live: 0,
    off_market: 0,
  };
  for (const listing of myListings) {
    const sig = listingSignalsById.get(listing.id);
    if (!sig) continue;
    if (sig.hasMessages) portfolioCounts.messages += 1;
    if (sig.needsUpdate || sig.needsVerify) portfolioCounts.updates += 1;
    if (sig.isLive) portfolioCounts.live += 1;
    if (sig.isOffMarket) portfolioCounts.off_market += 1;
  }

  const filteredListings = myListings.filter((l) => {
    if (q && !(l.title?.toLowerCase().includes(q) || l.location?.toLowerCase().includes(q))) {
      return false;
    }
    if (portfolioFilter === "all") return true;
    const sig = listingSignalsById.get(l.id);
    if (!sig) return false;
    if (portfolioFilter === "messages") return sig.hasMessages;
    if (portfolioFilter === "updates") return sig.needsUpdate || sig.needsVerify;
    if (portfolioFilter === "live") return sig.isLive;
    if (portfolioFilter === "off_market") return sig.isOffMarket;
    return true;
  });

  const groupedLocations = groupOwnerListingsByLocation(filteredListings);
  const filterOptions = [
    { id: "all", label: "All", count: portfolioCounts.all, tooltip: "Show every active property" },
    { id: "messages", label: "Messages", count: portfolioCounts.messages, tooltip: "Properties with pending inquiries or pitches" },
    { id: "updates", label: "Needs Update", count: portfolioCounts.updates, tooltip: "Properties under 70% completeness or due for verification" },
    { id: "live", label: "Live", count: portfolioCounts.live, tooltip: "Published on the live public directory" },
    { id: "off_market", label: "Off-Market", count: portfolioCounts.off_market, tooltip: "Stored privately in your off-market cloud" },
  ];

  if (!viewingDossierId && myListings.length > 1) {
    return (
      <div className="max-w-[1200px] mx-auto py-lg animate-slide-up-fade">
        {inventoryRefreshNotice}
        {publicationHoldNotice}
        <SpatialStudioRequestModal
          isOpen={spatialModalOpen}
          onClose={() => setSpatialModalOpen(false)}
          property={spatialTargetProperty || activeListing || myListings[0] || null}
          listings={myListings}
          currentTier={getCurrentTier()}
          currentConnects={connects}
          onSuccess={(data) => {
            if (data?.mode === "floorplan") {
              addToast("3D floor plan saved to your property Vault.", "success");
              refetchInventory?.();
            } else {
              addToast("3D Spatial Twin queued for production (24-48h SLA).", "success");
            }
          }}
        />
        <div className="flex flex-col md:flex-row md:justify-between md:items-end mb-8 border-b border-surface-variant pb-6 gap-4">
          <div>
            <span className="font-label-caps text-xs tracking-widest text-gold-accent uppercase mb-1 block">Command Center</span>
            <h1 className="font-headline-editorial text-3xl md:text-5xl text-gradient-gold">Active Listings</h1>
          </div>
          {/* Hidden on mobile — the contextual "+ List" FAB is the canonical add-listing control there (one control per action) */}
          <div className="flex gap-3 w-full md:w-auto">
            {selectMode && selectedIds.length > 0 && (
              <button
                className="border border-error text-error hover:bg-error hover:text-white font-label-caps uppercase tracking-widest font-bold px-5 py-3 rounded active:scale-95 transition disabled:opacity-50 disabled:active:scale-100"
                disabled={isArchiving}
                onClick={async () => {
                  setIsArchiving(true);
                  try {
                    const { data: { session } } = await supabase.auth.getSession();
                    const token = session?.access_token;
                    const mockOwnerId = !token && currentUser?.id ? currentUser.id : undefined;
                    const res = await fetch('/api/dashboard/archive', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
                      body: JSON.stringify({ propertyIds: selectedIds, mockOwnerId }),
                    });
                    const data = await res.json();
                    const withdrawnIds = Array.isArray(data.withdrawnIds) ? data.withdrawnIds : [];
                    if (withdrawnIds.length) {
                      setJustArchivedIds(prev => [...prev, ...withdrawnIds]);
                      setSelectedIds(prev => prev.filter((id) => !withdrawnIds.includes(id)));
                    }
                    if (!res.ok) {
                      const warning = sanitizeError(data.error, 'Withdrawal could not be confirmed');
                      addToast(withdrawnIds.length ? `${withdrawnIds.length} moved off-market. ${warning}` : warning, '⚠️');
                      return;
                    }
                    addToast(data.reservationPending
                      ? `${data.withdrawnCount} moved off-market; ScoutIt must review the account before another publication.`
                      : data.publicCachePending
                        ? `${data.withdrawnCount} withdrawal${data.withdrawnCount === 1 ? '' : 's'} saved; public removal unconfirmed. Check the listing pages.`
                        : `${data.withdrawnCount} propert${data.withdrawnCount === 1 ? 'y' : 'ies'} moved off-market.`, data.publicCachePending || data.reservationPending ? '⚠️' : '◌');
                    setSelectedIds([]);
                    setSelectMode(false);
                  } catch (err) {
                    addToast(sanitizeError(err, 'Failed to archive listings'), '⚠️');
                  } finally {
                    setIsArchiving(false);
                  }
                }}
              >
                {isArchiving ? 'Archiving…' : `Archive selected listings (${selectedIds.length})`}
              </button>
            )}
            <button
              className="border border-surface-variant text-text-secondary hover:text-on-surface hover:border-text-secondary font-label-caps uppercase tracking-widest font-bold px-5 py-3 rounded transition"
              onClick={() => { setSelectMode(s => !s); setSelectedIds([]); }}
            >
              {selectMode ? 'Cancel' : 'Select'}
            </button>
            <div className="inline-flex items-center gap-1.5">
              <Link
                href="/stratosphere?view=radar&role=owner"
                className="inline-flex items-center gap-2 border border-gold-accent/40 bg-gold-accent/10 hover:bg-gold-accent/20 text-gold-accent font-mono text-xs uppercase tracking-wider px-4 py-3 rounded min-h-[44px] transition"
              >
                <Radio size={14} aria-hidden="true" />
                <span>Live Radar</span>
              </Link>
              <InfoTip tipId="signalRadarOwners" label="About Live Radar" />
            </div>
            <button
              className="hidden md:inline-block border border-gold-accent text-gold-accent hover:bg-gold-accent hover:text-background active:scale-95 font-label-caps uppercase tracking-widest font-bold px-6 py-3 rounded transition w-full md:w-auto"
              onClick={() => setShowWizard('select_mode')}
            >
              + New Property File
            </button>
          </div>
        </div>

        {freshnessAudit}
        <PropertyUpdateHub 
          listings={myListings}
          onUpdateListing={updateListing}
          onSaveUnits={handleSaveUnits}
          addToast={addToast}
          currentUser={currentUser}
        />

        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 mb-6 pr-14 md:pr-0">
          <input
            type="text"
            placeholder="Search properties..."
            className="w-full lg:w-80 bg-surface border border-surface-variant rounded px-4 py-2.5 min-h-11 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <div className="flex items-center gap-2 overflow-x-auto scrollbar-hide pb-0.5">
            {filterOptions.map((opt) => {
              const active = portfolioFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPortfolioFilter(opt.id)}
                  title={opt.tooltip}
                  aria-pressed={active}
                  className={`min-h-11 px-3.5 rounded-full font-mono text-[12px] uppercase tracking-wider whitespace-nowrap shrink-0 border transition ${
                    active
                      ? "bg-gold-accent text-background border-gold-accent font-bold"
                      : "bg-surface-alt/60 text-text-secondary border-surface-variant hover:border-gold-accent/40 hover:text-on-surface"
                  }`}
                >
                  {opt.label} ({opt.count})
                </button>
              );
            })}
          </div>
        </div>

        {filteredListings.length === 0 ? (
          <div className="text-text-secondary py-8 px-4 text-center bg-surface-alt border border-surface-variant rounded-lg flex flex-col items-center gap-3">
            <p className="text-sm">No properties match this view.</p>
            {(searchQuery || portfolioFilter !== "all") && (
              <button
                type="button"
                onClick={() => { setSearchQuery(""); setPortfolioFilter("all"); }}
                className="min-h-11 px-4 rounded border border-gold-accent/40 text-gold-accent hover:bg-gold-accent hover:text-background font-mono text-xs uppercase tracking-wider transition"
              >
                Show All
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-10 pb-4">
            {groupedLocations.map((group) => (
              <div key={group.key}>
                <div className="flex items-center justify-between mb-3 border-b border-surface-variant pb-2">
                  <h2 className="font-label-caps text-xs tracking-widest text-text-secondary uppercase">{group.label}</h2>
                  <span className="font-mono text-[12px] text-text-muted uppercase tracking-wider">{group.items.length}</span>
                </div>
                <div className="flex flex-col gap-3">
                  {group.items.map((listing, index) => {
                    const signals = listingSignalsById.get(listing.id) || buildOwnerListingSignals(listing, []);
                    const isSelected = selectedIds.includes(listing.id);
                    const completeness = signals.strength?.score ?? computeListingStrength(listing).score;
                    return (
                      <OwnerListingCard 
                        key={listing.id}
                        listing={listing}
                        pendingPitchesCount={signals.pendingCount}
                        signals={signals}
                        isSelected={isSelected}
                        completeness={completeness}
                        selectMode={selectMode}
                        toggleSelected={toggleSelected}
                        setViewingDossierId={setViewingDossierId}
                        onQuickEdit={(id) => {
                          setViewingDossierId(id);
                          setShowWizard('edit');
                        }}
                        onOpenSpatial={(prop) => {
                          setSpatialTargetProperty(prop);
                          setSpatialModalOpen(true);
                        }}
                        index={index}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Layer 04 Specialist Discovery Strip (A-224) */}
        <div className="mt-8 p-6 rounded-xl bg-surface/30 border border-white/[0.06] backdrop-blur-md flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-lg bg-gold-accent/10 border border-gold-accent/20 flex items-center justify-center text-gold-accent shrink-0">
              <Building2 size={20} />
            </div>
            <div>
              <h3 className="font-working-title text-base text-on-surface">Explore Spatial Services</h3>
              <p className="text-xs text-text-secondary mt-0.5">Need aerial drone footage, title diligence, or space staging? Browse vetted Layer 04 specialists.</p>
            </div>
          </div>
          <Link
            href="/layer/crust"
            className="px-5 py-2.5 rounded-lg border border-gold-accent/40 text-gold-accent hover:bg-gold-accent/10 transition-colors font-mono text-xs uppercase tracking-wider shrink-0 inline-flex items-center gap-1.5"
          >
            Layer 04 Roster <ArrowUpRight size={13} />
          </Link>
        </div>
      </div>
    );
  }

  // --- VIEW: LAYER 2 - PROPERTY DOSSIER WORKSPACE ---
  return (
    <div data-scoutit-guide="owner-portfolio-table" className="max-w-[1200px] mx-auto py-4 animate-slide-up-fade">
      {inventoryRefreshNotice}
      {publicationHoldNotice}

      {freshnessAudit}

      <SpatialStudioRequestModal
        isOpen={spatialModalOpen}
        onClose={() => setSpatialModalOpen(false)}
        property={spatialTargetProperty || activeListing}
        listings={myListings}
        currentTier={getCurrentTier()}
        currentConnects={connects}
        onSuccess={(data) => {
          if (data?.mode === "floorplan") {
            addToast("3D floor plan saved to your property Vault.", "success");
            refetchInventory?.();
          } else {
            addToast("3D Spatial Twin queued for production (24-48h SLA).", "success");
          }
        }}
      />

      {/* Dossier Header */}
      {(() => {
        const isAiDrafting = activeListing.pipelineStatus === 'ai_drafting';
        const isOffMarket = activeListing.lifecycleState === 'off_market' || activeListing.pipelineStatus === 'off_market';
        const isLive = !isOffMarket && (activeListing.lifecycleState === 'live' || activeListing.pipelineStatus === 'approved');
        const publicHref = isOffMarket
          ? `/off-market?slug=${encodeURIComponent(activeListing.slug || activeListing.id)}`
          : `/property/${activeListing.slug || activeListing.id}`;
        const viewLabel = isOffMarket ? 'View Off-Market' : 'View Listing';
        const secondaryShowsView = !isAiDrafting && (isLive || isOffMarket);
        const secondaryShowsEdit = !isLive && !secondaryShowsView;

        const handlePublishActive = async () => {
          if (busyListingRef.current === activeListing.id) return;
          busyListingRef.current = activeListing.id;
          setBusyListingId(activeListing.id);
          try {
            await publishListing(activeListing.id);
          } finally {
            if (busyListingRef.current === activeListing.id) busyListingRef.current = null;
            setBusyListingId(null);
          }
        };

        return (
          <div className="border-b border-surface-variant pb-6 mb-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                {myListings.length > 1 && (
                  <button
                    type="button"
                    className="text-text-secondary hover:text-gold-accent text-sm font-label-caps uppercase tracking-widest inline-flex items-center gap-2 mb-4 min-h-11 transition"
                    onClick={() => setViewingDossierId(null)}
                  >
                    ← Back to Listings
                  </button>
                )}
                <span className="font-label-caps text-xs tracking-widest text-gold-accent uppercase mb-1 block">Property Dossier</span>
                <h1 className="font-headline-editorial text-3xl md:text-5xl text-gradient-gold break-words [overflow-wrap:anywhere] min-w-0">{activeListing.title || 'Untitled Property'}</h1>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 w-full md:w-auto">
                {/* Primary CTA */}
                {isLive ? (
                  <button
                    type="button"
                    className="inline-flex min-h-11 items-center justify-center rounded bg-gold-accent px-4 py-2 text-center font-label-caps text-xs sm:text-sm font-bold uppercase tracking-wider text-background shadow-[0_0_12px_rgba(var(--accent-rgb),0.2)] transition-opacity hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={isAiDrafting}
                    onClick={() => setShowWizard('edit')}
                  >
                    Edit Details
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busyListingId === activeListing.id || isAiDrafting}
                    className="inline-flex min-h-11 items-center justify-center rounded bg-gold-accent px-4 py-2 text-center font-label-caps text-xs sm:text-sm font-bold uppercase tracking-wider text-background shadow-[0_0_12px_rgba(var(--accent-rgb),0.2)] transition-opacity hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                    onClick={handlePublishActive}
                  >
                    {busyListingId === activeListing.id ? "Publishing..." : "Publish to Live"}
                  </button>
                )}

                {/* Secondary CTA */}
                {secondaryShowsView ? (
                  <Link
                    href={publicHref}
                    className="inline-flex min-h-11 items-center justify-center rounded border border-gold-accent px-4 py-2 text-center font-label-caps text-xs sm:text-sm font-bold uppercase tracking-wider text-gold-accent transition hover:bg-gold-accent/10 active:scale-95"
                  >
                    {viewLabel}
                  </Link>
                ) : (
                  <button
                    type="button"
                    className="inline-flex min-h-11 items-center justify-center rounded border border-gold-accent px-4 py-2 text-center font-label-caps text-xs sm:text-sm font-bold uppercase tracking-wider text-gold-accent transition hover:bg-gold-accent/10 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={isAiDrafting}
                    onClick={() => setShowWizard('edit')}
                  >
                    Edit Details
                  </button>
                )}

                {/* Property Tools Menu */}
                <div ref={toolsMenuRef} className="relative">
                  <button
                    type="button"
                    aria-expanded={toolsOpen}
                    aria-haspopup="menu"
                    onClick={() => setToolsOpen((prev) => !prev)}
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded border border-surface-variant bg-surface/70 px-4 py-2 font-label-caps text-xs sm:text-sm font-bold uppercase tracking-wider text-on-surface transition hover:border-gold-accent/50 hover:text-gold-accent"
                  >
                    <span>Property Tools</span>
                    <ChevronDown size={15} aria-hidden="true" className={`transition-transform ${toolsOpen ? "rotate-180" : ""}`} />
                  </button>

                  {toolsOpen && (
                    <div
                      role="menu"
                      aria-label="Property Tools"
                      className="absolute left-0 sm:left-auto sm:right-0 z-30 mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-surface-variant bg-surface p-1.5 shadow-2xl backdrop-blur-xl"
                    >
                      <Link
                        role="menuitem"
                        href={`/dashboard/inventory/${activeListing.id}`}
                        onClick={() => setToolsOpen(false)}
                        className="flex min-h-11 w-full items-center rounded-lg px-3 py-2 font-label-caps text-xs uppercase tracking-wider text-on-surface transition hover:bg-gold-accent/10 hover:text-gold-accent"
                      >
                        Inventory
                      </Link>

                      {!isLive && !secondaryShowsEdit && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={isAiDrafting}
                          onClick={() => {
                            setToolsOpen(false);
                            setShowWizard('edit');
                          }}
                          className="flex min-h-11 w-full items-center rounded-lg px-3 py-2 text-left font-label-caps text-xs uppercase tracking-wider text-on-surface transition hover:bg-gold-accent/10 hover:text-gold-accent disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Edit Details
                        </button>
                      )}

                      {!isAiDrafting && !secondaryShowsView && (isLive || isOffMarket) && (
                        <Link
                          role="menuitem"
                          href={publicHref}
                          onClick={() => setToolsOpen(false)}
                          className="flex min-h-11 w-full items-center rounded-lg px-3 py-2 font-label-caps text-xs uppercase tracking-wider text-on-surface transition hover:bg-gold-accent/10 hover:text-gold-accent"
                        >
                          {viewLabel}
                        </Link>
                      )}

                      <button
                        type="button"
                        role="menuitem"
                        disabled={isAiDrafting}
                        onClick={() => {
                          setToolsOpen(false);
                          setShowWizard('deep_intel_edit');
                        }}
                        className="flex min-h-11 w-full items-center rounded-lg px-3 py-2 text-left font-label-caps text-xs uppercase tracking-wider text-on-surface transition hover:bg-gold-accent/10 hover:text-gold-accent disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Deep Intel
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        disabled={isAiDrafting}
                        onClick={() => {
                          setToolsOpen(false);
                          setSpatialTargetProperty(activeListing);
                          setSpatialModalOpen(true);
                        }}
                        className="flex min-h-11 w-full items-center rounded-lg px-3 py-2 text-left font-label-caps text-xs uppercase tracking-wider text-gold-bright transition hover:bg-gold-accent/10 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        3D Spatial Studio
                      </button>

                      <div className="flex items-center justify-between gap-1 rounded-lg px-1 hover:bg-gold-accent/10">
                        <Link
                          role="menuitem"
                          href="/stratosphere?view=radar&role=owner"
                          onClick={() => setToolsOpen(false)}
                          className="flex min-h-11 flex-1 items-center gap-2 px-2 py-2 font-mono text-xs uppercase tracking-wider text-gold-accent"
                        >
                          <Radio size={13} aria-hidden="true" />
                          <span>Live Radar</span>
                        </Link>
                        <InfoTip tipId="signalRadarOwners" label="About Live Radar" />
                      </div>

                      {!isOffMarket && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={busyListingId === activeListing.id}
                          onClick={() => {
                            setToolsOpen(false);
                            setConfirmOffMarketId(activeListing.id);
                          }}
                          className="mt-1 flex min-h-11 w-full items-center border-t border-surface-variant px-3 py-2 text-left font-label-caps text-xs uppercase tracking-wider text-text-secondary transition hover:bg-surface-alt hover:text-on-surface disabled:opacity-50"
                        >
                          {isLive ? "Move Off-Market" : "Store Off-Market"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {confirmOffMarketId === activeListing.id && !isOffMarket && (
              <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-surface-variant bg-surface-alt/90 p-3.5">
                <p className="text-xs text-text-secondary">
                  Moves this property into your private vault and frees 1 live slot.
                </p>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyListingId === activeListing.id}
                    onClick={async () => {
                      if (busyListingRef.current === activeListing.id) return;
                      busyListingRef.current = activeListing.id;
                      setBusyListingId(activeListing.id);
                      setConfirmOffMarketId(null);
                      try {
                        await closeListing(activeListing.id);
                      } finally {
                        if (busyListingRef.current === activeListing.id) busyListingRef.current = null;
                        setBusyListingId(null);
                      }
                    }}
                    className="min-h-11 rounded border border-gold-accent/60 bg-gold-accent/15 px-4 py-2 font-label-caps text-xs font-bold uppercase tracking-wider text-gold-bright transition hover:bg-gold-accent hover:text-background disabled:opacity-50"
                  >
                    {busyListingId === activeListing.id ? "Moving..." : "Confirm Off-Market"}
                  </button>
                  <button
                    type="button"
                    disabled={busyListingId === activeListing.id}
                    onClick={() => setConfirmOffMarketId(null)}
                    className="min-h-11 rounded border border-surface-variant px-4 py-2 font-label-caps text-xs uppercase tracking-wider text-text-secondary hover:text-on-surface transition disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      <PropertyUpdateHub 
        listings={myListings}
        onUpdateListing={updateListing}
        onSaveUnits={handleSaveUnits}
        addToast={addToast}
        currentUser={currentUser}
      />

      {/* A-113: the pricing signal was built and wired but mounted only inside
          the live editor, so an owner reading their own dossier saw no pricing
          context at all — the one screen where "is my number sensible" is the
          question being asked. Same component, same props, same /api/geo-pricing
          route; it renders nothing until location, category and price are all
          present, so a draft dossier is unaffected. */}
      <section className="mt-6" aria-labelledby="listing-pricing-heading">
        <h2 id="listing-pricing-heading" className="font-label-caps text-[12px] tracking-[0.12em] text-text-secondary mb-2">MARKET PRICING SIGNAL</h2>
        <GeoPricingGauge
          location={activeListing.location || activeListing.loc}
          category={activeListing.spaceCategory}
          price={activeListing.price}
        />
      </section>

      <section className="mt-6 rounded border border-surface-variant bg-surface-alt/70 p-4 md:p-5" aria-labelledby="listing-lifecycle-heading">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="font-label-caps text-[12px] tracking-[0.12em] text-text-secondary">LIFECYCLE</p>
            <h2 id="listing-lifecycle-heading" className="mt-1 text-sm text-on-surface">
              {activeListing.lifecycleState === "off_market" ? "OFF-MARKET / PRIVATE CLOUD VAULT" : activeListing.lifecycleState === "live" ? "LIVE MARKET ACCESS" : "DRAFT STAGING"}
            </h2>
          </div>
          <span className="rounded border border-surface-variant px-3 py-2 font-label-caps text-[12px] tracking-widest text-text-secondary">
            {activeListing.lifecycleState || activeListing.pipelineStatus || "DRAFT"}
          </span>
        </div>

        {activeListing.lifecycleState === "off_market" && (
          <div className="mt-4 pt-4 border-t border-surface-variant space-y-3">
            <p className="text-xs text-text-secondary leading-relaxed">
              Stored in your private digital cloud at zero quota cost. Excluded from public search, radar, and Google indexing.
            </p>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-text-secondary">
              <input
                type="checkbox"
                className="h-5 w-5 accent-gold-accent"
                checked={activeListing.quietlyOpenToOffers === true || activeListing.quietly_open_to_offers === true}
                onChange={(event) => updateListing(activeListing.id, { quietly_open_to_offers: event.target.checked })}
              />
              <span>
                <strong className="text-on-surface">Quietly open to offers</strong>
                <br />
                Permits verified Universe Seekers (₱2,499/mo) to discover this property in the Metropolis Off-Market Vault.
              </span>
            </label>
          </div>
        )}

        <div className="mt-4 pt-4 border-t border-surface-variant">
          <label className="block font-label-caps text-[12px] tracking-[0.12em] text-text-secondary mb-2" htmlFor="contact-preference-select">
            INQUIRY ROUTING PREFERENCE
          </label>
          <select
            id="contact-preference-select"
            className="w-full sm:w-auto min-h-11 rounded border border-surface-variant bg-surface px-3 py-2 text-base md:text-sm text-on-surface focus:border-gold-accent focus:outline-none"
            value={activeListing.details?.contact_preference || "owner_and_brokers"}
            onChange={(e) => updateListing(activeListing.id, { contact_preference: e.target.value })}
          >
            <option value="owner_and_brokers">Direct &amp; Represented Brokers (Recommended)</option>
            <option value="owner_only">Direct to Owner Only (Bypass Brokers)</option>
            <option value="broker_only">Authorized Brokers Only (No Direct Inquiries)</option>
          </select>
          <p className="mt-1.5 text-xs text-text-secondary leading-relaxed">
            {activeListing.details?.contact_preference === "owner_only"
              ? "All incoming inquiries route directly to your private workspace, bypassing broker representations."
              : activeListing.details?.contact_preference === "broker_only"
              ? "Inquiries must go through an active accredited broker on your roster."
              : "Inquiries route to active accredited brokers first, or directly to you if unassigned."}
          </p>
        </div>
        <div className="mt-5 border-t border-surface-variant pt-4">
          <button type="button" className="min-h-11 w-full text-left font-label-caps text-[12px] tracking-[0.12em] text-error hover:text-on-surface" aria-expanded={dangerOpen} aria-controls="listing-danger-zone" onClick={() => setDangerOpen((open) => { if (open) { setRemovalTitle(""); setRemovalPassword(""); setRemovalCaptchaToken(""); removalTurnstileRef.current?.reset(); } return !open; })}>
            {dangerOpen ? "▾ CLOSE DANGER ZONE" : "▸ OPEN DANGER ZONE"}
          </button>
          {dangerOpen && (
            <div id="listing-danger-zone" className="mt-3 rounded border border-error/40 bg-background/60 p-4">
              <p className="font-label-caps text-[12px] tracking-[0.12em] text-error">PERMANENTLY REMOVE LISTING</p>
              <p className="mt-2 text-sm leading-relaxed text-text-secondary">This ends public and premium market access. ScoutIt retains the historical row, reserved URL, audit history, FAQs, units, and ScoutIt-owned Spatial Vault/3D assets. Open deals, active viewings, delegations, or unresolved disputes block removal.</p>
              <label className="mt-4 block text-xs text-text-secondary" htmlFor="permanent-removal-title">Type the exact property title to continue</label>
              <input id="permanent-removal-title" value={removalTitle} onChange={(event) => setRemovalTitle(event.target.value)} className="mt-2 min-h-11 w-full rounded border border-surface-variant bg-surface px-3 py-2 text-base md:text-sm text-on-surface" autoComplete="off" />
               <label className="mt-4 block text-xs text-text-secondary" htmlFor="permanent-removal-password">Confirm your account password</label>
               <input id="permanent-removal-password" type="password" value={removalPassword} onChange={(event) => setRemovalPassword(event.target.value)} className="mt-2 min-h-11 w-full rounded border border-surface-variant bg-surface px-3 py-2 text-base text-on-surface" autoComplete="current-password" />
              <div className="mt-4 flex justify-center">
                <TurnstileGate
                  ref={removalTurnstileRef}
                  action="permanent-listing-removal"
                  onToken={setRemovalCaptchaToken}
                  onError={(message) => addToast(message, "❌")}
                />
              </div>
              <button type="button" disabled={isRemoving || !removalPassword || !removalCaptchaToken || removalTitle.trim() !== String(activeListing.title || "").trim()} className="mt-4 min-h-11 w-full rounded border border-error px-4 py-3 font-label-caps text-[12px] tracking-widest text-error transition hover:bg-error hover:text-white disabled:cursor-not-allowed disabled:opacity-40" onClick={async () => {
                setIsRemoving(true);
                const removed = await permanentlyRemoveListing(activeListing.id, removalTitle, removalPassword, removalCaptchaToken);
                if (removed) { setRemovalTitle(""); setRemovalPassword(""); setRemovalCaptchaToken(""); setDangerOpen(false); }
                else { setRemovalCaptchaToken(""); removalTurnstileRef.current?.reset(); }
                setIsRemoving(false);
              }}>
                {isRemoving ? "CHECKING DEPENDENCIES…" : "PERMANENTLY REMOVE LISTING"}
              </button>
            </div>
          )}
        </div>
      </section>
      {activeListing.pipelineStatus === 'ai_drafting' && (
        <div className="card-atmosphere-gold rounded-lg p-5 mb-8 flex items-start gap-4">
           <Bot size={24} className="text-gold-accent mt-1 shrink-0" />
           <div>
             <h4 className="font-working-title text-gold-accent text-lg mb-1">With the ScoutIt Team</h4>
             <p className="text-sm text-text-secondary leading-relaxed">
               Your request <strong className="text-on-surface">{activeListing.details?.source_pdf}</strong> is in the ScoutIt team&apos;s queue. The team will reach out to you about the next step.
             </p>
           </div>
        </div>
      )}

      <div className={`grid grid-cols-1 md:grid-cols-12 gap-8 ${activeListing.pipelineStatus === 'ai_drafting' ? 'opacity-50 pointer-events-none' : ''}`}>
        
        {/* Left Col: Workspace Intelligence */}
        <div className="md:col-span-4 flex flex-col gap-6">
          <div className="card-atmosphere rounded-lg p-6">
            <h3 className="font-label-caps text-xs tracking-widest text-text-secondary mb-4 uppercase border-b border-surface-variant pb-2">Listing Health</h3>
            {activeListing.pipelineStatus === 'ai_drafting' ? (
               <div className="flex flex-col items-center justify-center py-4 opacity-75">
                 <Clock className="w-6 h-6 text-gold-accent animate-spin mb-2" />
                 <p className="text-xs text-center font-label-caps uppercase tracking-widest text-text-muted">ANALYZING LISTING DOSSIER</p>
               </div>
            ) : (
               <div className="flex items-center gap-4 mb-6">
                 {(() => {
                   // Same source as the grid ring above and the "Missing:"
                   // checklist below — see that comment for why
                   // signals.completeness is never used here.
                   const healthScore = computeListingStrength(listingWithFaqs).score;
                   return (
                 <div className="relative w-16 h-16 shrink-0">
                   <svg className="w-full h-full transform -rotate-90" viewBox="0 0 36 36">
                     <path className="text-surface-variant" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" fill="none" stroke="currentColor" strokeWidth="4"></path>
                     <path className="text-gold-accent" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" fill="none" stroke="currentColor" strokeDasharray={`${healthScore}, 100`} strokeWidth="4"></path>
                   </svg>
                   <div className="absolute inset-0 flex items-center justify-center">
                     <span className="font-data-tabular font-bold text-sm text-text-primary">{healthScore}%</span>
                   </div>
                 </div>
                   );
                 })()}
                 <p className="text-xs text-text-secondary leading-relaxed">
                   A completeness score of 85%+ guarantees Priority Ranking in Broker feeds.
                 </p>
               </div>
            )}
            {/* Rule-based checklist of what's actually missing (same engine
                as the Broker's Listing Strength card, no AI) */}
            {activeListing.pipelineStatus !== 'ai_drafting' && (() => {
              const strength = computeListingStrength(listingWithFaqs);
              if (strength.missing.length === 0) {
                return <p className="text-xs text-success">All key fields are complete.</p>;
              }
              return (
                <ul className="flex flex-col gap-1.5 border-t border-surface-variant pt-4">
                  {strength.missing.map(item => (
                    <li key={item} className="text-xs text-text-secondary flex items-center gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-gold-accent/60 shrink-0"></span> Missing: {item}
                    </li>
                  ))}
                </ul>
              );
            })()}
          </div>

          {/* A-083 6.4: Engagement Analytics is `detail`. The attestation and
              publish-consequence copy elsewhere on this dashboard is core and
              deliberately unmarked — protected by not being on the allowlist,
              so nobody has to remember to protect it. */}
          <SimpleDetail label="Engagement Analytics">
          <div className="card-atmosphere rounded-lg p-6">
            <h3 className="font-label-caps text-xs tracking-widest text-text-secondary mb-4 uppercase border-b border-surface-variant pb-2">Engagement Analytics</h3>
            {activeListing.pipelineStatus === 'ai_drafting' ? (
               <div className="flex flex-col items-center justify-center py-4 opacity-50">
                 <p className="text-xs text-center text-text-secondary">Metrics will activate once the property is published.</p>
               </div>
            ) : (
               <>
                 <div className="flex flex-col gap-4">
                   <div className="flex justify-between items-center">
                     <span className="font-body-md text-text-primary">Profile Views</span>
                     <span className="font-data-tabular text-sm text-text-muted">Not yet tracked</span>
                   </div>
                   <div className="flex justify-between items-center">
                     <span className="font-body-md text-text-primary">Saved to Archives</span>
                     <span className="font-data-tabular text-sm text-text-muted">Not yet tracked</span>
                   </div>
                   <div className="flex justify-between items-center">
                     <span className="font-body-md text-text-primary">Total Inquiries</span>
                     <span className="font-data-tabular text-lg font-bold text-gold-accent">{incomingPitches.length}</span>
                   </div>
                 </div>
                 <p className="text-[12px] text-text-muted mt-4 text-center">View tracking arrives once page instrumentation ships: no invented numbers until then.</p>
               </>
            )}
          </div>
          </SimpleDetail>

          {/* Search readiness (SEO-01 · W11) & secondary diagnostics — folded in Simple Mode */}
          {activeListing.pipelineStatus !== 'ai_drafting' && isSimple && !simpleToolsOpen ? (
            <button
              type="button"
              onClick={() => setSimpleToolsOpen(true)}
              aria-expanded="false"
              className="w-full min-h-11 px-4 py-3 rounded-lg border border-surface-variant bg-surface/60 text-left font-label-caps text-xs tracking-widest text-text-secondary hover:text-on-surface hover:border-gold-accent/40 transition flex items-center justify-between"
            >
              <span>More Owner Tools (Search Readiness, Timeline, FAQs)</span>
              <span aria-hidden="true">▸</span>
            </button>
          ) : (
            <>
              {isSimple && (
                <button
                  type="button"
                  onClick={() => setSimpleToolsOpen(false)}
                  aria-expanded="true"
                  className="w-full min-h-11 px-4 py-3 rounded-lg border border-gold-accent/30 bg-surface/60 text-left font-label-caps text-xs tracking-widest text-gold-accent hover:text-on-surface transition flex items-center justify-between"
                >
                  <span>More Owner Tools (Search Readiness, Timeline, FAQs)</span>
                  <span aria-hidden="true">▾</span>
                </button>
              )}
              {activeListing.pipelineStatus !== 'ai_drafting' && (
                <SeoReadinessPanel propertyId={activeListing.id} />
              )}

              {/* Property Timeline — inquiries, deal changes, notes, viewings on
                  this property, straight from crm_activity_log */}
              <div className="card-atmosphere rounded-lg p-6">
                <h3 className="font-label-caps text-xs tracking-widest text-text-secondary mb-4 uppercase border-b border-surface-variant pb-2">Property Timeline</h3>
                <DealTimeline propertyId={activeListing.id} mockUserId={currentUser?.id} />
              </div>

              {/* Buyer-question pre-flight. Needs a slug, so it only appears once
                  the listing has been published at least once (Airtable owns the
                  slug — see AGENTS.md §2). Optional: never blocks publishing. */}
              {activeListing.slug && activeListing.pipelineStatus !== 'ai_drafting' && (
                <FAQPreflightPanel
                  propertySlug={activeListing.slug}
                  onProgressChange={setFaqProgress}
                />
              )}
            </>
          )}
        </div>

        {/* Right Col: Active Inquiries (Pitches) */}
        <div className="md:col-span-8 flex flex-col">
          {/* Invite an advisor — owner-initiated handshake, spends 1 Connect */}
          <div className="card-atmosphere rounded-lg p-5 mb-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-working-title text-base text-on-surface">Invite an advisor</h3>
              <span className="font-label-caps text-[12px] tracking-widest text-gold-accent">◈ 1 CONNECT · {connects} LEFT</span>
            </div>
            <p className="text-xs text-text-secondary mb-3">You control who represents this property. Sending a handshake spends 1 Connect, whether or not they accept.</p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                className="flex-1 hov-card border border-surface-variant rounded px-4 py-3 text-on-surface text-base md:text-sm focus:outline-none focus:border-gold-accent transition"
                type="text"
                placeholder="Broker name or PRC #"
                value={inviteName}
                onChange={e => setInviteName(e.target.value)}
              />
              <button
                type="button"
                className="bg-gold-accent text-background active:scale-95 font-label-caps uppercase tracking-widest font-bold px-5 py-3 rounded hover:opacity-90 transition-opacity disabled:opacity-50 text-sm"
                disabled={isInviting || !inviteName.trim() || connects < 1}
                onClick={async () => {
                  if (inviteLockRef.current || !inviteName.trim() || connects < 1) return;
                  inviteLockRef.current = true;
                  setIsInviting(true);
                  try {
                    const ok = await inviteBroker(activeListing.id, inviteName.trim());
                    if (ok) setInviteName("");
                  } catch (err) {
                    addToast(sanitizeError(err, "Failed to send handshake"), "❌");
                  } finally {
                    inviteLockRef.current = false;
                    setIsInviting(false);
                  }
                }}
              >
                {isInviting ? "Sending..." : "Send Handshake"}
              </button>
            </div>
          </div>

          {/* Layer 04 Specialist Ecosystem Rail (A-224 / Design Unification) */}
          <div className="card-atmosphere rounded-lg p-5 mb-6 border border-white/[0.06]">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[12px] uppercase tracking-widest text-gold-accent bg-gold-accent/10 px-2 py-0.5 rounded border border-gold-accent/30 font-bold">
                  Layer 04 · The Crust
                </span>
                <h3 className="font-working-title text-base text-on-surface">Specialist Services</h3>
              </div>
              <Link
                href="/layer/crust"
                className="text-xs font-mono uppercase tracking-wider text-gold-accent hover:text-gold-bright transition-colors inline-flex items-center gap-1"
              >
                All Services <ArrowUpRight size={13} />
              </Link>
            </div>
            <p className="text-xs text-text-secondary mb-4 leading-relaxed">
              Commission verified spatial professionals to capture, verify, and market this property. Context carries directly into each directory.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Link
                href={`/brokers?for=${encodeURIComponent(activeListing.slug || activeListing.id)}&title=${encodeURIComponent(activeListing.title || '')}`}
                className="p-3 rounded-lg bg-surface/50 border border-surface-variant hover:border-gold-accent/40 transition-colors flex items-start gap-3 group"
              >
                <div className="w-8 h-8 rounded bg-gold-accent/10 text-gold-accent flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                  <Building2 size={16} />
                </div>
                <div>
                  <h4 className="font-working-title text-sm text-on-surface group-hover:text-gold-accent transition-colors">Property Advisors</h4>
                  <p className="text-[12px] text-text-muted mt-0.5">Licensed PRC brokers & commercial advisors</p>
                </div>
              </Link>

              <Link
                href={`/photographers?for=${encodeURIComponent(activeListing.slug || activeListing.id)}&title=${encodeURIComponent(activeListing.title || '')}`}
                className="p-3 rounded-lg bg-surface/50 border border-surface-variant hover:border-gold-accent/40 transition-colors flex items-start gap-3 group"
              >
                <div className="w-8 h-8 rounded bg-gold-accent/10 text-gold-accent flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                  <Camera size={16} />
                </div>
                <div>
                  <h4 className="font-working-title text-sm text-on-surface group-hover:text-gold-accent transition-colors">Space Photography</h4>
                  <p className="text-[12px] text-text-muted mt-0.5">Architectural stills, aerial drone & 3D captures</p>
                </div>
              </Link>

              <Link
                href={`/researchers?for=${encodeURIComponent(activeListing.slug || activeListing.id)}&title=${encodeURIComponent(activeListing.title || '')}`}
                className="p-3 rounded-lg bg-surface/50 border border-surface-variant hover:border-gold-accent/40 transition-colors flex items-start gap-3 group"
              >
                <div className="w-8 h-8 rounded bg-gold-accent/10 text-gold-accent flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                  <Search size={16} />
                </div>
                <div>
                  <h4 className="font-working-title text-sm text-on-surface group-hover:text-gold-accent transition-colors">Site Research</h4>
                  <p className="text-[12px] text-text-muted mt-0.5">Title verification, PEZA status & zoning audits</p>
                </div>
              </Link>

              <Link
                href={`/event-planners?for=${encodeURIComponent(activeListing.slug || activeListing.id)}&title=${encodeURIComponent(activeListing.title || '')}`}
                className="p-3 rounded-lg bg-surface/50 border border-surface-variant hover:border-gold-accent/40 transition-colors flex items-start gap-3 group"
              >
                <div className="w-8 h-8 rounded bg-gold-accent/10 text-gold-accent flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                  <Palette size={16} />
                </div>
                <div>
                  <h4 className="font-working-title text-sm text-on-surface group-hover:text-gold-accent transition-colors">Space & Concept Design</h4>
                  <p className="text-[12px] text-text-muted mt-0.5">Interior staging, fit-outs & spatial concepts</p>
                </div>
              </Link>
            </div>
          </div>

          <div className="flex justify-between items-center mb-4">
            <h2 className="font-working-title text-xl text-on-surface flex items-center gap-2">
              Active Inquiries
            </h2>
            {incomingPitches.filter(p => p.status === 'pending').length > 0 && (
              <span className="bg-gold-accent/10 text-gold-accent font-label-caps text-[12px] px-2 py-1 rounded-sm tracking-wider">
                {incomingPitches.filter(p => p.status === 'pending').length} PENDING
              </span>
            )}
          </div>

          {incomingPitches.length === 0 ? (
             <div className="bg-surface/40 backdrop-blur-xl border border-white/[0.04] rounded-2xl p-8 md:p-12 text-center flex flex-col items-center shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] relative overflow-hidden break-words">
               <div className="absolute top-0 left-1/2 -translate-x-1/2 w-64 h-32 bg-gold-accent/10 rounded-full blur-[60px]" />
               <Radio size={40} className="text-gold-accent/70 mb-4 relative z-10" />
               <p className="font-working-title text-xl text-on-surface mb-3 relative z-10 tracking-tight">No inquiries yet</p>
               <p className="text-sm text-text-secondary max-w-sm leading-relaxed relative z-10">
                 Brokers are reviewing your dossier. Listings with extensive media galleries receive inquiries 4× faster.
               </p>
               {!activeListing?.hasMedia && (
                  <button className="relative z-10 mt-8 border border-white/10 text-on-surface font-working-title text-sm active:scale-[0.98] transition-all duration-300 ease-out px-6 py-2.5 min-h-11 inline-flex items-center justify-center rounded-full hover:bg-white/5 hover:border-white/20" onClick={() => setShowWizard('edit')}>
                    Add Media Gallery
                  </button>
               )}
             </div>
          ) : (
            <div className="flex flex-col gap-4">
              {incomingPitches.map(pitch => (
                <div key={pitch.id} className="card-atmosphere rounded-lg p-6 shadow-xl relative">
                  {/* Status Indicator Line */}
                  <div className={`absolute left-0 top-0 bottom-0 w-1 rounded-l-lg ${pitch.status === 'accepted' ? 'bg-success' : pitch.status === 'declined' ? 'bg-error' : 'bg-gold-accent'}`}></div>
                  
                  <div className="flex justify-between items-start gap-3 mb-4">
                    <div className="flex items-center gap-4 min-w-0 flex-1">
                      <div className="w-12 h-12 rounded-full bg-surface-alt border border-surface-variant flex items-center justify-center font-bold text-lg text-on-surface shrink-0">
                        {pitch.brokerName.charAt(0)}
                      </div>
                      <div className="min-w-0">
                        <h4 className="font-working-title text-lg text-on-surface flex flex-wrap items-center gap-2 break-words [overflow-wrap:anywhere]">
                          <span className="break-words [overflow-wrap:anywhere]">{pitch.brokerName}</span>
                          {/* An owner's incoming deals are either a broker's
                              pitch or a buyer's direct inquiry — "PRC
                              VERIFIED" (a broker-only credential) was
                              previously shown unconditionally on both. */}
                          {pitch.otherPartyRole === 'Broker' ? (
                            <span className="bg-gold-accent/10 text-gold-accent text-[12px] font-label-caps px-1.5 py-0.5 rounded tracking-widest">PRC VERIFIED</span>
                          ) : (
                            <span className="bg-surface-variant text-text-secondary text-[12px] font-label-caps px-1.5 py-0.5 rounded tracking-widest">PROSPECTIVE BUYER</span>
                          )}
                        </h4>
                        <span className="text-xs text-text-secondary">{pitch.otherPartyRole === 'Broker' ? pitch.brokerFirm : 'Direct inquiry'}</span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="font-label-caps text-[12px] tracking-widest text-text-muted uppercase block whitespace-nowrap">{pitch.timeRemaining}</span>
                      {pitch.status === 'pending' && <span className="text-[12px] text-gold-accent">AWAITING RESPONSE</span>}
                    </div>
                  </div>
                  
                  <div className="bg-background p-4 rounded border border-surface-alt relative mb-4">
                    <p className="font-body-md text-sm text-text-secondary italic leading-relaxed">
                      {pitch.message}
                    </p>
                  </div>

                  {/* Private scratchpad -- only you see this, shared with your
                      own view of this deal across sessions (deals.private_notes) */}
                  <div className="mb-4">
                    <span className="block font-label-caps text-[12px] tracking-widest text-text-muted uppercase mb-1">Private Notes</span>
                    <textarea
                      className="w-full bg-background border border-surface-alt rounded p-3 text-base md:text-xs text-text-secondary focus:outline-none focus:border-gold-accent/50 transition resize-y min-h-[60px]"
                      placeholder="Jot down anything about this inquiry (only visible to you)..."
                      value={dealNotes[pitch.id] !== undefined ? dealNotes[pitch.id] : (pitch.privateNotes || "")}
                      onChange={(e) => handleSaveDealNote(pitch.id, e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                    />
                  </div>

                  {pitch.status === 'pending' && pitch.otherPartyRole === 'Broker' && (
                    /* A-134 — said before the click. Once accepted, how the
                       listing is run is the broker's call, with no veto; this
                       is the only moment the owner learns that. */
                    <p className="mb-3 text-[12px] leading-relaxed text-text-secondary">
                      {DELEGATION_ACCEPT_NOTICE}
                    </p>
                  )}
                  {pitch.status === 'pending' && (
                    <div className="flex gap-3">
                      <button 
                        type="button"
                        disabled={busyDealId === pitch.id}
                        className="flex-1 hov-card border border-surface-variant hover:border-error hover:text-error text-text-primary font-working-title text-sm font-bold py-3 rounded transition disabled:opacity-50" 
                        onClick={async () => {
                          if (busyDealRef.current === pitch.id) return;
                          busyDealRef.current = pitch.id;
                          setBusyDealId(pitch.id);
                          try {
                            await updatePitchStatus(pitch.id, 'declined');
                          } finally {
                            if (busyDealRef.current === pitch.id) busyDealRef.current = null;
                            setBusyDealId(null);
                          }
                        }}
                      >
                        Decline
                      </button>
                      <button 
                        type="button"
                        disabled={busyDealId === pitch.id}
                        className="flex-1 bg-gold-accent text-background active:scale-95 font-working-title text-sm font-bold py-3 rounded hover:opacity-90 transition-opacity shadow-lg disabled:opacity-50" 
                        onClick={async () => {
                          if (busyDealRef.current === pitch.id) return;
                          busyDealRef.current = pitch.id;
                          setBusyDealId(pitch.id);
                          try {
                            await updatePitchStatus(pitch.id, 'accepted');
                          } finally {
                            if (busyDealRef.current === pitch.id) busyDealRef.current = null;
                            setBusyDealId(null);
                          }
                        }}
                      >
                        Accept Inquiry
                      </button>
                    </div>
                  )}
      
                  {/* A-131 — the owner's exit. There is deliberately NO owner
                      veto over how a broker runs a delegated listing ("we don't
                      transact"), and that boundary only holds because leaving
                      is a real, findable action. Before this button the exit
                      existed only as an API route.

                      Shown for an accepted BROKER representation only: a buyer
                      inquiry has no representation to end, and the route
                      rejects one rather than pretending. */}
                  {pitch.status === 'accepted' && pitch.otherPartyRole === 'Broker' && (
                    <div className="mt-4 border-t border-surface-variant pt-3">
                      {confirmRemovePitchId === pitch.id ? (
                        <div className="rounded border border-error/40 bg-error/10 p-3 space-y-2.5">
                          <p className="text-xs font-working-title text-on-surface">
                            Remove {pitch.brokerName || "this broker"} from this property?
                          </p>
                          <ul className="text-xs text-text-secondary space-y-1 list-disc pl-4">
                            <li>They stop receiving enquiries for it</li>
                            <li>Every conversation about it closes, including buyers they were already talking to</li>
                            <li>Connects already spent are not refunded</li>
                          </ul>
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              disabled={removingBrokerId === pitch.id}
                              onClick={() => handleRemoveBroker(pitch)}
                              className="min-h-11 flex-1 rounded border border-error/60 bg-error/20 px-3 text-xs font-label-caps font-bold uppercase tracking-wider text-error hover:bg-error/30 transition disabled:opacity-50"
                            >
                              {removingBrokerId === pitch.id ? "Removing…" : "Confirm Remove"}
                            </button>
                            <button
                              type="button"
                              disabled={removingBrokerId === pitch.id}
                              onClick={() => setConfirmRemovePitchId(null)}
                              className="min-h-11 rounded border border-surface-variant px-3 text-xs font-label-caps uppercase tracking-wider text-text-secondary hover:text-on-surface transition"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={removingBrokerId === pitch.id}
                            onClick={() => setConfirmRemovePitchId(pitch.id)}
                            className="min-h-[44px] w-full rounded border border-surface-variant px-4 text-sm font-working-title text-text-secondary transition hover:border-error hover:text-error disabled:opacity-50"
                          >
                            {removingBrokerId === pitch.id ? "Removing…" : "Remove this broker"}
                          </button>
                          {/* Said before the click, not discovered after it. The
                              buyer threads and the non-refund are the parts an
                              owner would not otherwise expect. */}
                          <p className="mt-2 text-[12px] leading-relaxed text-text-muted">
                            They stop receiving enquiries for this property, and every conversation
                            about it closes, including buyers they were already talking to. Connects
                            already spent are not refunded.
                          </p>
                        </>
                      )}
                    </div>
                  )}

                  {pitch.status === 'declined' && (
                    <div className="mt-2 p-3 bg-surface-alt border border-surface-variant rounded text-center">
                      <span className="text-xs text-text-secondary font-working-title uppercase tracking-wider">Inquiry Declined</span>
                    </div>
                  )}
                  {/* A-111 (owner decision 2026-09-10): this was a contact grid
                      gated on a per-pitch contact object that nothing has ever
                      set -- so the branch was dead and the card had no route to
                      its thread. Contact is revealed by the handshake inside the
                      conversation, not by viewing this page, so the card links
                      through instead of restating details it does not hold. */}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-surface-variant pt-3">
                    <span className="text-xs text-text-secondary">
                      {pitch.status === 'accepted'
                        ? 'Contact details are exchanged inside this conversation.'
                        : 'Messages for this inquiry stay in your inbox.'}
                    </span>
                    <Link
                      href={dealThreadHref(pitch.id)}
                      className="inline-flex min-h-[44px] items-center gap-2 font-working-title text-sm text-gold-accent transition hover:underline"
                    >
                      Open conversation <span aria-hidden="true">&rarr;</span>
                    </Link>
                  </div>

                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
