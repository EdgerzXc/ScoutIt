"use client";

import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import { useDashboard } from "../../context/DashboardContext";
import { CardGridSkeleton, RowListSkeleton } from "./DashboardSkeleton";
import Link from "next/link";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { Lock, Briefcase, Contact, Compass, FolderOpen, ShieldCheck, FileEdit, Printer, Radio, X } from "lucide-react";
import { getSession } from "../../lib/authClient";
import SignalDossierCard from "@/components/stratosphere/SignalDossierCard";
import { getLocalSavedSignals } from "@/lib/savedSignalsClient";
import { staleCardNotice } from "../../lib/deals/delegationRevoke";
import { isOutgoingBrokerPitch } from "@/lib/deals/dealStatus";
import ScoutInsightPanel from './panels/ScoutInsightPanel';
import MeshHero from '../ui/MeshHero';
import { useModalDialog } from "../ui/useModalDialog";
import TaskRail from "./crm/TaskRail";
import DealTimeline from "./crm/DealTimeline";
import ViaTelemetryHUD from "./crm/ViaTelemetryHUD";
import { computeListingStrength } from "../../lib/listingStrength";
import BrokerFieldBriefing from "./BrokerFieldBriefing";
import LeadExportButton from './crm/LeadExportButton';

import maplibregl from '@/lib/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import MapCreditControl from '@/components/maps/MapCreditControl';
import { isWebglSupported } from '@/lib/webglCheck';
import MapFallback2D from '@/components/ui/MapFallback2D';
import circle from '@turf/circle';
import { sanitizeError } from "@/lib/sanitizeError";
import { ownerTenureLabel, selectBrokerFeedTargets } from "@/lib/dashboardListings";
import { looksLikeUuid } from "@/lib/propertyLookup";
import { dealThreadHref } from "@/lib/deals/dealThreadLink";
import InfoTip from "@/components/ui/InfoTip";
import { generateQrMatrix } from "@/lib/qrCodeGenerator";
import { siteUrl } from "@/lib/siteUrl";

const CommunityConnectModal = dynamic(() => import("@/components/stratosphere/CommunityConnectModal"), { ssr: false });

export default function BrokerMode({ subRole = "broker" }) {
  const router = useRouter();
  const { connects, listings, pitches, sendPitch, updatePitchStatus, currentUser, addToast, searchByRadius, DEFAULT_MAP_CENTER, isLoading } = useDashboard();
  const isSalespersonLens = subRole === "salesperson" || currentUser?.role === "salesperson";

  const [pitchingListing, setPitchingListing] = useState(null);
  const [pitchMessage, setPitchMessage] = useState("");
  const [pitchError, setPitchError] = useState("");
  const [pitchTarget, setPitchTarget] = useState(null);
  const [isSendingPitch, setIsSendingPitch] = useState(false);
  const [noInquiriesModalOpen, setNoInquiriesModalOpen] = useState(false);
  const [connectModalSignal, setConnectModalSignal] = useState(null);
  const draftPitchRef = useRef(null);
  const noInquiriesRef = useRef(null);
  const closeDraftPitch = useCallback(() => {
    if (!isSendingPitch) setPitchingListing(null);
  }, [isSendingPitch]);
  const closeNoInquiries = useCallback(() => setNoInquiriesModalOpen(false), []);
  useModalDialog(draftPitchRef, { active: Boolean(pitchingListing), onClose: closeDraftPitch });
  useModalDialog(noInquiriesRef, { active: noInquiriesModalOpen, onClose: closeNoInquiries });

  // License State
  const [prcInput, setPrcInput] = useState("");
  const [dhsudInput, setDhsudInput] = useState("");
  const [prcExpiryInput, setPrcExpiryInput] = useState("");
  const [prcVerified, setPrcVerified] = useState(false);
  const [savingCredentials, setSavingCredentials] = useState(false);
  const [credentialFeedback, setCredentialFeedback] = useState(null);
  const [brokerSection, setBrokerSection] = useState("mandates");

  useEffect(() => {
    if (currentUser) {
      setPrcInput(currentUser.prcLicense || currentUser.prc_license || "");
      setDhsudInput(currentUser.dhsudNumber || currentUser.dhsud_number || "");
      setPrcExpiryInput(currentUser.prcExpiry || currentUser.prc_expiry || "");
      setPrcVerified(!!(currentUser.prcVerified ?? currentUser.prc_verified));
      setCredentialFeedback(null);
    }
  }, [currentUser]);

  const qrMatrix = useMemo(() => {
    if (!currentUser?.id || (!prcVerified && !currentUser?.is_profile_public)) return null;
    const targetPath = prcVerified
      ? `/brokers/${encodeURIComponent(currentUser.id)}`
      : `/profile/${encodeURIComponent(currentUser.id)}`;
    return generateQrMatrix(siteUrl(targetPath));
  }, [currentUser?.id, prcVerified, currentUser?.is_profile_public]);

  const [savedSignals, setSavedSignals] = useState([]);
  const [loadingSignals, setLoadingSignals] = useState(true);
  const [showAllSignals, setShowAllSignals] = useState(false);

  useEffect(() => {
    let alive = true;
    const loadSignals = async () => {
      try {
        const localList = getLocalSavedSignals();
        const { data: { session } } = await getSession().catch(() => ({ data: {} }));
        const token = session?.access_token;
        if (!token) {
          if (alive) {
            setSavedSignals(localList);
            setLoadingSignals(false);
          }
          return;
        }
        const res = await fetch("/api/community/signals?saved=1", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = await res.json();
          if (alive && data?.ok && Array.isArray(data.signals)) {
            const serverSignals = data.signals;
            const serverIds = new Set(serverSignals.map((s) => s.id));
            const merged = [...serverSignals];
            for (const loc of localList) {
              if (!serverIds.has(loc.id)) {
                merged.push({ ...loc, isSaved: true });
              }
            }
            setSavedSignals(merged);
          }
        } else if (alive && localList.length > 0) {
          setSavedSignals(localList);
        }
      } catch {
        if (alive) {
          const localList = getLocalSavedSignals();
          if (localList.length > 0) setSavedSignals(localList);
        }
      } finally {
        if (alive) setLoadingSignals(false);
      }
    };
    loadSignals();

    const handleSavedChanged = (e) => {
      if (e.detail && typeof e.detail.isSaved === "boolean") {
        if (!e.detail.isSaved) {
          setSavedSignals((prev) => prev.filter((s) => s.id !== e.detail.signalId));
        } else if (e.detail.signal) {
          setSavedSignals((prev) => {
            if (prev.some((s) => s.id === e.detail.signalId)) return prev;
            return [{ ...e.detail.signal, isSaved: true }, ...prev];
          });
        }
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("scoutit:signal-saved-changed", handleSavedChanged);
    }

    return () => {
      alive = false;
      if (typeof window !== "undefined") {
        window.removeEventListener("scoutit:signal-saved-changed", handleSavedChanged);
      }
    };
  }, [currentUser?.id]);

  // U-025: this used to write `user_profiles` directly. U-022 made all five
  // credential columns server-only by grant, so the direct write has failed
  // with 42501 on every save since 2026-09-04 — the toast said "Failed to
  // update license" and nobody could get past it. The write now goes through
  // /api/broker/credential, which owns the "a changed credential is an
  // unverified one" rule so the client cannot skip it.
  const handleSaveCredentials = async () => {
    if (!currentUser || savingCredentials) return;
    setSavingCredentials(true);
    setCredentialFeedback(null);
    try {
      const { data: { session } } = await getSession();
      if (!session) {
        const msg = "Session expired. Sign in again to save your credentials.";
        setCredentialFeedback({ ok: false, message: msg });
        if (addToast) addToast(msg, "error");
        return;
      }

      const res = await fetch("/api/broker/credential", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          prcLicense: prcInput || null,
          dhsudNumber: dhsudInput || null,
          prcExpiry: prcExpiryInput || null,
        }),
      });
      const data = await res.json().catch(() => ({}));

      // A rejected save must never render as a saved one (A-092's rule). The
      // badge state follows the value the server read back, not an assumption.
      if (!res.ok) {
        const msg = data.error || "Failed to save credentials.";
        setCredentialFeedback({ ok: false, message: msg });
        if (addToast) addToast(msg, "error");
        return;
      }

      if (data?.credential) {
        setPrcInput(data.credential.prcLicense ?? "");
        setDhsudInput(data.credential.dhsudNumber ?? "");
        setPrcExpiryInput(data.credential.prcExpiry ?? "");
        setPrcVerified(data.credential.prcVerified === true);
      }
      const okMsg = data.message || "Credentials saved. Pending staff review.";
      setCredentialFeedback({ ok: true, message: okMsg });
      if (addToast) addToast(okMsg, "success");
    } catch (err) {
      console.error("Failed to save credentials:", err);
      const msg = "Failed to save credentials.";
      setCredentialFeedback({ ok: false, message: msg });
      if (addToast) addToast(msg, "error");
    } finally {
      setSavingCredentials(false);
    }
  };

  // Notification and ID Card State. The "new feature" banner dismissal is
  // persisted — a banner that resurrects on every visit stops being news.
  const [showNotification, setShowNotification] = useState(false);
  const [showIdCard, setShowIdCard] = useState(false);
  const idCardRef = useRef(null);
  const closeIdCard = useCallback(() => setShowIdCard(false), []);
  useModalDialog(idCardRef, { active: showIdCard, onClose: closeIdCard });
  // The listing whose field briefing is open, or null. Full-screen overlay,
  // so one slot is enough — a broker prints one sheet at a time.
  const [briefingListing, setBriefingListing] = useState(null);
  useEffect(() => {
    try {
      setShowNotification(localStorage.getItem("scoutit_idcard_banner_seen") !== "1");
    } catch { /* localStorage unavailable */ }
  }, []);
  const dismissIdCardBanner = () => {
    setShowNotification(false);
    try { localStorage.setItem("scoutit_idcard_banner_seen", "1"); } catch { /* ignore */ }
  };

  // New Deal File Workspace State
  const [activeDealId, setActiveDealId] = useState(null);
  const [busyDealId, setBusyDealId] = useState(null);
  const busyDealRef = useRef(null);

  // For the scratchpad notes in the deal file -- persisted to deals.private_notes
  // (debounced so we're not firing a PATCH on every keystroke).
  const [dealNotes, setDealNotes] = useState({});
  const noteSaveTimers = useRef({});

  // Open/overdue counts reported up by TaskRail so Scout Insight can surface
  // them without a second fetch.
  const [taskSummary, setTaskSummary] = useState(null);
  const handleTaskSummary = useCallback((summary) => setTaskSummary(summary), []);

  // Map State & Refs
  const [showMap, setShowMap] = useState(false);
  const [radius, setRadius] = useState("5");
  const [radarCenter, setRadarCenter] = useState(null);
  const [mapError, setMapError] = useState(null);
  const [mapLoaded, setMapLoaded] = useState(false);

  useEffect(() => {
    setRadarCenter(DEFAULT_MAP_CENTER);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const mapContainerRef = useRef(null);
  const mapInstance = useRef(null);
  const markersRef = useRef([]);



  const handleRadiusChange = (e) => {
    const val = e.target.value;
    setRadius(val);
    if (val !== 'any') {
      if (addToast) addToast(`Radar set to ${val}km`, "●");
    } else {
      if (addToast) addToast(`Radar removed. Showing all areas.`, "○");
    }
  };

  // A-112: `accepted` is pitches this broker made that an owner accepted. It is
  // NOT a closed deal and NOT a verified closure — the snapshot chain
  // (serverBrokerMetrics → buildScoutItRecord) owns `verified_closures`, and the
  // public dossier renders that. Surfaces here used to say "Deals Won" and
  // "Verified Advisory Portfolio" over this count, which claimed a two-sided
  // handshake from a one-sided acceptance. The labels now say what this is.
  // Pinned by `brokerLabelSource.test.js`.
  // ⚡ Bolt Optimization: Memoize derived pipelines
  const { myPitches, accepted, activePitches, stale, feed } = useMemo(() => {
    const _myPitches = pitches.filter(p => p.isCurrentUserBroker);
    const _pending = [];
    const _accepted = [];
    const _activePitches = [];
    // A-131. A `closed` pitch matched NO bucket, while its listingId still
    // suppressed the property from the feed — so an ended representation made
    // the property vanish from this dashboard entirely, with no trace and no
    // explanation. The owner's decision was the opposite: "on broker's lens the
    // property listing should still be there, but like stale property cards —
    // we need to state there that they are no longer connected."
    //
    // This deliberately does NOT try to say WHY it closed. `deals` has no
    // close-reason column (adding one is owner-gated, O-004), and the stale
    // card states a fact that is true either way: the broker is not connected
    // to this listing any more. The reason lives in the activity log.
    const _stale = [];

    _myPitches.forEach(p => {
      if (p.status === 'pending') _pending.push(p);
      if (p.status === 'accepted') _accepted.push(p);
      if (p.status === 'closed') _stale.push(p);
      if (p.status !== 'accepted' && p.status !== 'closed') _activePitches.push(p);
    });

    const _feed = selectBrokerFeedTargets(listings, _myPitches, currentUser?.id);

    return {
      myPitches: _myPitches,
      pending: _pending,
      accepted: _accepted,
      activePitches: _activePitches,
      stale: _stale,
      feed: _feed
    };
  }, [pitches, listings, currentUser?.id]);

  // 1. Initialize Mapbox
  useEffect(() => {
    if (showMap && mapContainerRef.current) {
      if (!isWebglSupported()) {
        setMapError("Hardware 3D WebGL acceleration is unavailable on this device.");
        return;
      }
      try {
        setMapError(null);
        const map = new maplibregl.Map({
          // CVE-2026-85061 sink: MapCreditControl draws the credit instead.
          attributionControl: false,
          container: mapContainerRef.current,
          style: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
          center: DEFAULT_MAP_CENTER || [121.0215, 14.5547],
          zoom: 12,
          pitch: 45
        });

        map.on('error', (e) => {
          if (e && e.error) setMapError(sanitizeError(e.error, 'Map failed to load.'));
        });

        map.addControl(new maplibregl.NavigationControl(), 'top-right');
        map.addControl(new MapCreditControl(), 'bottom-right');
        mapInstance.current = map;

        map.on('load', () => {
          map.resize();

          // Add radar source and layers
          if (!map.getSource('radar-source')) {
            map.addSource('radar-source', {
              type: 'geojson',
              data: { type: 'FeatureCollection', features: [] }
            });
            map.addLayer({
              id: 'radar-fill',
              type: 'fill',
              source: 'radar-source',
              paint: {
                'fill-color': '#E8AE3C',
                'fill-opacity': 0.1
              }
            });
            map.addLayer({
              id: 'radar-stroke',
              type: 'line',
              source: 'radar-source',
              paint: {
                'line-color': '#E8AE3C',
                'line-width': 2,
                'line-opacity': 0.8,
                'line-dasharray': [2, 2]
              }
            });
          }
          setMapLoaded(true);

          // Add draggable radar center pin
          const radarMarkerEl = document.createElement('div');
          radarMarkerEl.className = 'w-6 h-6 rounded-full border-2 border-gold-accent bg-gold-accent/20 cursor-move flex items-center justify-center backdrop-blur-sm shadow-[0_0_15px_rgba(var(--accent-rgb),0.5)]';
          const innerDot = document.createElement('div');
          innerDot.className = 'w-2 h-2 rounded-full bg-gold-accent';
          radarMarkerEl.appendChild(innerDot);

          const radarMarker = new maplibregl.Marker({ element: radarMarkerEl, draggable: true })
            .setLngLat(DEFAULT_MAP_CENTER)
            .addTo(map);

          radarMarker.on('dragend', () => {
            const lngLat = radarMarker.getLngLat();
            setRadarCenter([lngLat.lng, lngLat.lat]);
          });
        });

        setTimeout(() => { if (mapInstance.current) mapInstance.current.resize(); }, 500);

        return () => {
          map.remove();
          mapInstance.current = null;
        };
      } catch (err) {
        setMapError(sanitizeError(err, 'Map failed to load.'));
      }
    }
  }, [showMap, DEFAULT_MAP_CENTER]);

  // 2. Sync Markers with Feed
  useEffect(() => {
    if (!mapInstance.current || !showMap) return;

    markersRef.current.forEach(m => m.remove());
    markersRef.current = [];

    feed.forEach(listing => {
      let coords = null;
      if (listing.coordinates) {
        const match = listing.coordinates.match(/POINT\(([^ ]+) ([^)]+)\)/);
        if (match) {
          coords = [parseFloat(match[1]), parseFloat(match[2])];
        }
      } else if (listing.lng && listing.lat) {
        coords = [listing.lng, listing.lat];
      }

      if (coords) {
        const el = document.createElement('div');
        el.className = 'w-8 h-8 rounded-full bg-gold-accent flex items-center justify-center text-sm shadow-[0_0_15px_rgba(var(--accent-rgb),0.6)] cursor-pointer hover:scale-110 transition-transform text-background font-bold border-2 border-surface z-10';
        el.innerHTML = listing.hasMedia
          ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>'
          : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="16" height="20" x="4" y="2" rx="2" ry="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M12 6h.01"/><path d="M12 10h.01"/><path d="M12 14h.01"/><path d="M16 10h.01"/><path d="M16 14h.01"/><path d="M8 10h.01"/><path d="M8 14h.01"/></svg>';

        const popupContent = document.createElement('div');
        popupContent.className = 'bg-surface border border-gold-accent/20 p-4 rounded-lg shadow-xl w-60';
        
        const typeEl = document.createElement('div');
        typeEl.className = 'text-[12px] text-gold-accent font-label-caps uppercase tracking-widest mb-1';
        typeEl.textContent = listing.type || listing.spaceCategory || 'Property';
        
        const titleEl = document.createElement('div');
        titleEl.className = 'text-sm font-working-title text-white truncate mb-1';
        titleEl.textContent = listing.title;
        
        const locEl = document.createElement('div');
        locEl.className = 'text-xs text-text-secondary truncate mb-3';
        locEl.textContent = listing.loc || listing.location;
        
        const linkEl = document.createElement('a');
        linkEl.href = `/property/${listing.slug || listing.id}`;
        linkEl.className = 'block text-center w-full text-[12px] font-label-caps tracking-widest uppercase bg-gold-accent/10 hover:bg-gold-accent/20 text-gold-accent py-2 rounded transition';
        linkEl.textContent = 'View Property';
        
        popupContent.appendChild(typeEl);
        popupContent.appendChild(titleEl);
        popupContent.appendChild(locEl);
        popupContent.appendChild(linkEl);

        const popup = new maplibregl.Popup({ offset: 25, closeButton: false })
          .setDOMContent(popupContent);

        const marker = new maplibregl.Marker({ element: el })
          .setLngLat(coords)
          .setPopup(popup)
          .addTo(mapInstance.current);

        markersRef.current.push(marker);
      }
    });
  }, [showMap, feed]);

  // 3. Sync Radar Overlay
  useEffect(() => {
    if (!mapInstance.current || !mapLoaded || !showMap || !radarCenter) return;
    const map = mapInstance.current;
    if (!map.getSource('radar-source')) return;

    if (radius === 'any') {
      map.getSource('radar-source').setData({ type: 'FeatureCollection', features: [] });
    } else {
      const radiusKm = parseFloat(radius);
      if (!isNaN(radiusKm)) {
        try {
          const radarCircle = circle(radarCenter, radiusKm, { steps: 64, units: 'kilometers' });
          map.getSource('radar-source').setData(radarCircle);
        } catch (err) {
          console.error("Error drawing radar circle:", err);
        }
      }
    }
  }, [mapLoaded, radius, radarCenter, showMap]);

  // Update search list when radarCenter changes
  useEffect(() => {
    if (!showMap || !radarCenter) return;
    searchByRadius(radius, radarCenter[0], radarCenter[1]);
    return () => searchByRadius("any");
  }, [showMap, radarCenter, radius, searchByRadius]);

  // Some deals (e.g. owner-initiated handshakes) carry no title — never show a raw UUID.
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const dealTitle = (deal) => {
    if (deal.title && !UUID_RE.test(deal.title)) return deal.title;
    const prop = listings.find(l => l.id === deal.listingId) || deal.targetListing;
    return prop?.title || 'Unknown Property';
  };

  const handleOpenPitchModal = (listing) => {
    setPitchingListing(listing);
    setPitchError("");
    setPitchTarget(null);
    setPitchMessage("Hi, I have a client looking for this exact profile. I'd love to arrange an exclusive viewing.");
  };

  const pitchSlug = pitchingListing?.slug;
  useEffect(() => {
    if (!pitchSlug) return;
    const controller = new AbortController();
    async function resolvePitchTarget() {
      try {
        const response = await fetch(`/api/property/${encodeURIComponent(pitchSlug)}/brokers`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Property roster failed to load");
        const data = await response.json();
        if (controller.signal.aborted) return;
        const { property, contactable, rosterStatus } = data;
        const available = (rosterStatus === "unrepresented" || rosterStatus === "represented") &&
          contactable === true && property?.slug === pitchSlug && looksLikeUuid(property?.id);
        setPitchTarget({ slug: pitchSlug, id: available ? property.id : null });
      } catch {
        if (!controller.signal.aborted) {
          setPitchTarget({ slug: pitchSlug, id: null });
          setPitchError("Could not check pitch availability. Close this draft and try again.");
        }
      }
    }
    resolvePitchTarget();
    return () => controller.abort();
  }, [pitchSlug]);
  const resolvedPitchTarget = pitchTarget?.slug === pitchSlug ? pitchTarget : null;

  // Mobile floating primary action (⚡ Pitch) triggers pitch flow or targets the feed
  useEffect(() => {
    const onPrimary = (e) => {
      if (!e?.detail?.mode || e.detail?.mode === "broker" || e.detail?.mode === "salesperson") {
        if (feed && feed.length > 0) {
          handleOpenPitchModal(feed[0]);
        } else {
          setNoInquiriesModalOpen(true);
        }
      }
    };
    window.addEventListener("scoutit:primary-action", onPrimary);
    return () => window.removeEventListener("scoutit:primary-action", onPrimary);
  }, [feed]);

  const handleSendPitch = async () => {
    if (!pitchingListing || !resolvedPitchTarget?.id || isSendingPitch) return;
    // sendPitch is async and does a real server round-trip (deals has an RLS
    // policy blocking direct client inserts, so this must go through
    // /api/deals/pitch) — this call was previously never awaited, so the
    // modal closed as "sent" immediately regardless of whether the pitch
    // actually succeeded, and a real failure was never shown to the broker.
    setIsSendingPitch(true);
    setPitchError("");
    try {
      const success = await sendPitch(resolvedPitchTarget.id, pitchMessage, pitchingListing);
      if (success) {
        setPitchingListing(null);
      } else {
        setPitchError("Couldn't send this pitch. See the notification for details.");
      }
    } finally {
      setIsSendingPitch(false);
    }
  };

  const handleSaveNote = (dealId, note) => {
    setDealNotes(prev => ({ ...prev, [dealId]: note }));

    // Debounce the actual persist so typing doesn't fire a request per keystroke.
    clearTimeout(noteSaveTimers.current[dealId]);
    noteSaveTimers.current[dealId] = setTimeout(async () => {
      try {
        const { data: { session } } = await getSession();
        const token = session?.access_token;
        const mockOwnerId = !token && currentUser?.id ? currentUser.id : undefined;
        const res = await fetch(`/api/deals/${dealId}/notes`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ note, mockOwnerId }),
        });
        if (!res.ok) {
          throw new Error("Failed to save private note");
        }
      } catch (err) {
        console.error('Failed to save deal notes', err);
        if (addToast) addToast("Failed to save private note. Check your connection.", "❌");
      }
    }, 800);
  };

  useEffect(() => {
    if (activeDealId && !myPitches.some((p) => p.id === activeDealId)) {
      setActiveDealId(null);
    }
  }, [activeDealId, myPitches]);

  // --- VIEW: LAYER 2 - DEAL FILE WORKSPACE ---
  if (activeDealId) {
    const deal = myPitches.find(p => p.id === activeDealId);
    if (!deal) {
      return null;
    }
    const property = listings.find(l => l.id === deal.listingId) || deal.targetListing;
    // dealNotes[deal.id] wins once the user has typed this session (avoids
    // losing keystrokes to a stale prop while the debounced save is in
    // flight); deal.privateNotes is the persisted value from a prior session.
    const notes = dealNotes[deal.id] !== undefined ? dealNotes[deal.id] : (deal.privateNotes || "");

    return (
      <div className="max-w-[1200px] mx-auto py-4 motion-safe:animate-[fadeIn_0.3s_ease]">
        {/* Workspace Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between border-b border-surface-variant pb-6 mb-8 gap-4">
          <div>
            <button 
              className="text-text-secondary hover:text-gold-accent text-sm font-working-title inline-flex items-center gap-2 mb-4 min-h-11 transition"
              onClick={() => setActiveDealId(null)}
            >
              ← Back to Opportunity Files
            </button>
            <span className="font-label-caps text-[12px] tracking-widest text-gold-accent uppercase mb-1 block">Opportunity File</span>
            <h1 className="font-display-md text-3xl md:text-5xl text-on-surface break-words">Deal: {property?.title || 'Unknown Property'}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <div className={`px-3 py-1 rounded text-xs font-bold font-working-title tracking-wider uppercase border
              ${deal.status === 'accepted' ? 'bg-success/10 text-success border-success/30' : 
                deal.status === 'declined' ? 'bg-error/10 text-error border-error/30' : 
                deal.status === 'invited' ? 'bg-gold-accent/10 text-gold-accent border-gold-accent/30' :
                'bg-gold-accent/10 text-gold-accent border-gold-accent/30'}`}
            >
              Status: {deal.status === 'invited' ? 'Incoming Handshake' : deal.status}
            </div>
            {isOutgoingBrokerPitch(deal) && (
              <button 
                type="button"
                disabled={busyDealId === deal.id}
                className="border border-surface-variant text-text-secondary hover:text-error hover:border-error font-working-title font-bold px-4 py-2 min-h-11 rounded transition text-sm disabled:opacity-50"
                onClick={async () => {
                  if (busyDealRef.current === deal.id) return;
                  busyDealRef.current = deal.id;
                  setBusyDealId(deal.id);
                  try {
                    const ok = await updatePitchStatus(deal.id, 'withdrawn');
                    if (ok === true) setActiveDealId(null);
                  } finally {
                    if (busyDealRef.current === deal.id) busyDealRef.current = null;
                    setBusyDealId(null);
                  }
                }}
              >
                {busyDealId === deal.id ? "Withdrawing..." : "Withdraw Pitch"}
              </button>
            )}
            {deal.status === 'invited' && (
              <div className="flex gap-2">
                <button 
                  type="button"
                  disabled={busyDealId === deal.id}
                  className="border border-surface-variant text-text-secondary hover:text-error hover:border-error font-working-title font-bold px-4 py-2 min-h-11 rounded transition text-sm disabled:opacity-50"
                  onClick={async () => {
                    if (busyDealRef.current === deal.id) return;
                    busyDealRef.current = deal.id;
                    setBusyDealId(deal.id);
                    try {
                      const ok = await updatePitchStatus(deal.id, 'declined');
                      if (ok === true) setActiveDealId(null);
                    } finally {
                      if (busyDealRef.current === deal.id) busyDealRef.current = null;
                      setBusyDealId(null);
                    }
                  }}
                >
                  Decline
                </button>
                <button 
                  type="button"
                  disabled={busyDealId === deal.id}
                  className="bg-gold-accent text-background hover:opacity-90 font-working-title font-bold px-4 py-2 min-h-11 rounded transition text-sm disabled:opacity-50"
                  onClick={async () => {
                    if (busyDealRef.current === deal.id) return;
                    busyDealRef.current = deal.id;
                    setBusyDealId(deal.id);
                    try {
                      await updatePitchStatus(deal.id, 'accepted');
                    } finally {
                      if (busyDealRef.current === deal.id) busyDealRef.current = null;
                      setBusyDealId(null);
                    }
                  }}
                >
                  {busyDealId === deal.id ? "Updating..." : "Accept"}
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
          {/* Left Col: Connected Listing & Owner Profile */}
          <div className="md:col-span-4 flex flex-col gap-6">
            {/* Connected Listing */}
            <div className="card-atmosphere rounded-lg p-6">
              <h3 className="font-label-caps text-xs tracking-widest text-text-secondary mb-4 uppercase border-b border-surface-variant pb-2">Connected Asset</h3>
              <div className="flex flex-col gap-2">
                <span className="text-gold-accent font-label-caps text-[12px] tracking-widest uppercase">{property?.type || 'Property'}</span>
                <Link href={`/property/${property?.slug || deal.propertySlug || deal.listingId}`} className="font-working-title text-xl text-on-surface hover:text-gold-accent hover:underline transition break-words">
                  {property?.title || 'View Listing'}
                </Link>
                <span className="text-sm text-text-secondary break-words">{property?.loc || property?.location || 'Location details restricted'}</span>
              </div>
              <div className="mt-6 pt-4 border-t border-surface-variant">
                <Link href={`/property/${property?.slug || deal.propertySlug || deal.listingId}`} className="text-sm font-working-title text-gold-accent flex items-center gap-2 hover:underline">
                  Open Property Dossier <span>→</span>
                </Link>
              </div>
            </div>

            {/* Owner Intelligence */}
            <div className="card-atmosphere rounded-lg p-6">
              <h3 className="font-label-caps text-xs tracking-widest text-text-secondary mb-4 uppercase border-b border-surface-variant pb-2">Owner Intelligence</h3>
              
              {deal.status === 'accepted' ? (
                <div className="flex flex-col gap-4">
                  {/* Honest blanks only — a placeholder phone number here is a
                      number a broker would actually dial. */}
                  <div className="p-3 bg-success/5 border border-success/20 rounded">
                    <span className="block text-[12px] tracking-widest text-success uppercase mb-2 font-label-caps">Unlocked Contact Info</span>
                    <div className="mb-2">
                      <span className="text-xs text-text-secondary block">Phone</span>
                      <span className={`font-working-title ${deal.ownerContact?.phone ? 'text-on-surface' : 'text-text-muted'}`}>{deal.ownerContact?.phone || "Not provided (message them in your Inbox)"}</span>
                    </div>
                    <div>
                      <span className="text-xs text-text-secondary block">Email</span>
                      <span className={`font-working-title ${deal.ownerContact?.email ? 'text-on-surface' : 'text-text-muted'}`}>{deal.ownerContact?.email || "Not provided (message them in your Inbox)"}</span>
                    </div>
                  </div>
                  {/* Lead export (NEW_IDEAS.md §8). Inside the unlocked branch
                      on purpose — never a side door around the contact gate. */}
                  <LeadExportButton
                    lead={{
                      id: deal.id,
                      name: deal.ownerName || property?.ownerName,
                      email: deal.ownerContact?.email,
                      phone: deal.ownerContact?.phone,
                      propertyTitle: property?.title,
                      propertySlug: property?.slug,
                      status: deal.status,
                      pitch_message: deal.pitchMessage || deal.pitch_message,
                      created_at: deal.createdAt || deal.created_at,
                    }}
                    label="Take this to your CRM"
                  />

                  <Link href={dealThreadHref(deal.id)} className="text-sm font-working-title text-gold-accent flex items-center gap-2 hover:underline">
                    Open conversation <span>→</span>
                  </Link>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-6 text-center">
                  <span className="text-3xl mb-3 opacity-50"><Lock strokeWidth={1.5} size="1em" /></span>
                  <p className="text-sm text-text-secondary">Owner contact details are locked. They will be revealed immediately if the owner accepts your pitch.</p>
                </div>
              )}
            </div>

            {/* Field Briefing — the A4 sheet a broker carries into a
                walkthrough (NEW_IDEAS.md §5). Sits above Listing Strength
                because it's an action, not a metric. */}
            {property && (
              <div className="card-atmosphere rounded-lg p-6">
                <h3 className="font-label-caps text-xs tracking-widest text-text-secondary mb-3 uppercase border-b border-surface-variant pb-2">
                  <span>Field Briefing <InfoTip tipId="fieldBriefing" label="About field briefings" /></span>
                </h3>
                <p className="text-xs text-text-secondary leading-relaxed mb-4">
                  Printable one-page sheet with specs, closing costs, and client notes.
                </p>
                <button
                  onClick={() => setBriefingListing(property)}
                  className="w-full min-h-[44px] rounded bg-gold-accent text-black font-mono text-[12px] font-bold uppercase tracking-widest hover:bg-gold-accent/90 transition"
                >
                  Generate Briefing
                </button>
              </div>
            )}

            {/* Listing Strength — rule-based field completeness, no AI */}
            {property && (() => {
              const strength = computeListingStrength(property);
              return (
                <div className="card-atmosphere rounded-lg p-6">
                  <h3 className="font-label-caps text-xs tracking-widest text-text-secondary mb-4 uppercase border-b border-surface-variant pb-2">
                    <span>Listing Strength <InfoTip tipId="listingStrength" label="About listing strength" /></span>
                  </h3>
                  <div className="flex items-center gap-4 mb-4">
                    <div className="relative w-14 h-14 shrink-0">
                      <svg className="w-full h-full transform -rotate-90" viewBox="0 0 36 36">
                        <path className="text-surface-variant" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" fill="none" stroke="currentColor" strokeWidth="4"></path>
                        <path className="text-gold-accent" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" fill="none" stroke="currentColor" strokeDasharray={`${strength.score}, 100`} strokeWidth="4"></path>
                      </svg>
                      <div className="absolute inset-0 flex items-center justify-center">
                        <span className="font-data-tabular font-bold text-xs text-text-primary">{strength.score}%</span>
                      </div>
                    </div>
                    <p className="text-xs text-text-secondary leading-relaxed">
                      {strength.passed} of {strength.total} key fields complete on this listing.
                    </p>
                  </div>
                  {strength.missing.length > 0 ? (
                    <ul className="flex flex-col gap-1.5">
                      {strength.missing.map(item => (
                        <li key={item} className="text-xs text-text-secondary flex items-center gap-2">
                          <span className="w-1.5 h-1.5 rounded-full bg-gold-accent/60 shrink-0"></span> Missing: {item}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-success">All key fields are complete.</p>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Right Col: Thread & Intelligence Notes */}
          <div className="md:col-span-8 flex flex-col gap-6">
            
            {/* The Pitch Record */}
            <div className="card-atmosphere rounded-lg overflow-hidden flex flex-col">
              <div className="bg-surface-alt border-b border-surface-variant p-4 flex justify-between items-center">
                <h3 className="font-label-caps text-xs tracking-widest text-text-secondary uppercase">
                  {deal.status === 'invited' ? 'Message from Owner' : 'Initial Pitch Sent'}
                </h3>
                <span className="font-data-tabular text-xs text-text-muted">{deal.timeRemaining || 'Just now'}</span>
              </div>
              <div className="p-6">
                <p className="font-body-md text-base text-on-surface leading-relaxed">
                  {deal.message}
                </p>
                {deal.status === 'invited' && (
                   <p className="text-sm text-gold-accent mt-4 italic font-working-title">
                     The owner has requested your representation. Accepting this handshake will unlock their contact information immediately.
                   </p>
                )}
              </div>
            </div>

            {/* Private Intelligence Scratchpad */}
            <div className="card-atmosphere-gold rounded-lg overflow-hidden flex flex-col shadow-lg">
              <div className="bg-gold-accent/5 border-b border-gold-accent/20 p-4 flex justify-between items-center">
                <h3 className="font-label-caps text-xs tracking-widest text-gold-accent uppercase flex items-center gap-2">
                  <FileEdit size={15} className="text-gold-accent" /> Private Deal Notes
                </h3>
                <span className="font-label-caps text-[12px] text-text-muted uppercase">Only visible to you</span>
              </div>
              <div className="p-1">
                <textarea 
                  className="w-full bg-transparent p-5 text-on-surface min-h-[200px] focus:outline-none placeholder:text-surface-variant font-body-md leading-relaxed resize-y"
                  placeholder="Capture client requirements, internal tracking IDs, or next action steps here..."
                  maxLength={4000}
                  value={dealNotes[deal.id] !== undefined ? dealNotes[deal.id] : notes}
                  onChange={(e) => handleSaveNote(deal.id, e.target.value)}
                />
              </div>
            </div>

            {/* Deal Timeline — every inquiry, status change, note, and viewing on this deal */}
            <div className="card-atmosphere rounded-lg p-6">
              <h3 className="font-label-caps text-xs tracking-widest text-text-secondary mb-4 uppercase border-b border-surface-variant pb-2">Deal Timeline</h3>
              <DealTimeline dealId={deal.id} mockUserId={currentUser?.id} />
            </div>

          </div>
        </div>

        {briefingListing && (
          <BrokerFieldBriefing
            listing={briefingListing}
            brokerName={currentUser?.name || currentUser?.display_name}
            onClose={() => setBriefingListing(null)}
          />
        )}
      </div>
    );
  }

  // --- VIEW: LAYER 1 - COMMAND CENTER (Opportunity Grid & Feed) ---
  return (
    <div data-scoutit-guide="broker-lead-roster-view" className="flex-1 flex flex-col w-full max-w-[1200px] mx-auto motion-safe:animate-[fadeIn_0.4s_ease] relative">
      
      {/* Notification Banner */}
      {showNotification && !activeDealId && !showIdCard && (
        <div className="bg-gold-accent/10 border border-gold-accent/30 rounded-lg p-3 mb-4 grid grid-cols-[1fr_auto] sm:grid-cols-[1fr_auto_auto] items-center gap-2 motion-safe:animate-[slideDown_0.4s_ease]">
          <p className="font-working-title text-on-surface text-sm font-bold">{prcVerified ? "ScoutIt Verified Broker ID card" : "Your broker ID card"}</p>
          <button
            onClick={() => { setShowIdCard(true); dismissIdCardBanner(); }}
            className="col-span-2 sm:col-span-1 min-h-11 font-mono uppercase tracking-wide text-xs font-bold text-background bg-gold-accent px-4 py-2 rounded hover:opacity-90 transition-opacity"
          >
            Generate ID
          </button>
          <button onClick={dismissIdCardBanner} aria-label="Dismiss ID card notice" className="row-start-1 col-start-2 sm:col-start-3 min-h-11 min-w-11 flex items-center justify-center text-text-muted hover:text-on-surface">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* ID Card Generation Overlay */}
      {showIdCard && createPortal(
        <div className="fixed inset-0 z-[100002] flex items-start justify-center bg-background/95 backdrop-blur-md px-3 overflow-y-auto overscroll-contain py-4 md:py-10">
          <div ref={idCardRef} role="dialog" aria-modal="true" aria-labelledby="broker-id-title" className="my-auto w-full max-w-2xl bg-background border border-surface-variant rounded-xl shadow-[0_0_50px_rgba(var(--accent-rgb),0.1)] flex flex-col relative motion-safe:animate-[scaleUp_0.4s_ease-out]">
            <button 
              onClick={closeIdCard}
              aria-label="Close ID card"
              className="absolute top-4 right-4 min-h-11 min-w-11 flex items-center justify-center text-text-muted hover:text-on-surface text-xl z-20"
            >
              ✕
            </button>
            
            <div className="py-5 pl-4 pr-16 sm:px-16 sm:text-center">
              <h2 id="broker-id-title" className="font-headline-editorial text-2xl text-on-surface">Broker ID card</h2>
            </div>

            {/* The Actual ID Card Design */}
            <div className="mx-auto w-full max-w-[440px] mb-8 bg-surface rounded-2xl border border-[rgba(var(--accent-rgb),0.4)] relative overflow-hidden shadow-[0_20px_40px_rgba(var(--bg-rgb),0.8)]">
              {/* Glass Glare */}
              <div className="absolute top-0 left-0 right-0 h-1/2 bg-gradient-to-b from-white/5 to-transparent z-10 pointer-events-none"></div>
              
              {/* Header */}
              <div className="bg-gold-accent p-4 flex justify-between items-center relative z-20">
                <span className="font-display-md text-background text-xl font-bold tracking-tighter">S<span className="font-normal">cout</span>IT</span>
                <span className="font-mono text-[12px] text-background/80 tracking-widest font-bold">
                  {prcVerified ? "VERIFIED ADVISOR" : "ADVISOR IDENTITY"}
                </span>
              </div>
              
              {/* Body — always the signed-in broker's own data, never a sample
                  persona. Scout Rating is earned by closures only, so until a
                  real rating exists the card says so instead of inventing one. */}
              <div className="p-4 sm:p-6 relative z-20">
                <div className="flex gap-3 sm:gap-6 items-center mb-6">
                  <div className="w-20 h-20 rounded-full border-2 border-gold-accent bg-surface-alt overflow-hidden flex items-center justify-center relative shrink-0">
                    <span className="font-headline-editorial text-3xl text-gold-accent">
                      {(currentUser?.name || "?").split(" ").map(w => w.charAt(0)).slice(0, 2).join("").toUpperCase()}
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="font-headline-editorial text-xl sm:text-2xl text-on-surface mb-1 break-words">{currentUser?.name || "Unnamed Broker"}</h3>
                    <p className="font-working-title text-text-secondary text-xs tracking-wider uppercase truncate">
                      {(currentUser?.subscription_tier || currentUser?.tier) ? `${(currentUser.subscription_tier || currentUser.tier)} Partner` : "ScoutIt Broker"}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 mb-4">
                  <div className="bg-surface-alt p-3 rounded border border-surface-variant flex flex-col justify-center">
                    <span className="block text-[12px] text-text-muted font-mono uppercase tracking-widest mb-1">Scout Rating</span>
                    <span className="text-text-muted font-mono font-bold text-sm" title="Earned through verified closures only">Earned by closures</span>
                  </div>
                  <div className="bg-surface-alt p-3 rounded border border-surface-variant flex flex-col justify-center">
                    <label htmlFor="broker-prc-input" className="block text-[12px] text-text-muted font-mono uppercase tracking-widest mb-1.5">PRC License</label>
                    <input
                      id="broker-prc-input"
                      type="text"
                      className="bg-surface/80 border border-surface-variant rounded-lg px-3 py-2 text-base md:text-sm min-h-11 text-on-surface font-mono font-bold focus:border-gold-accent focus:outline-none w-full"
                      placeholder="Enter PRC No."
                      value={prcInput}
                      onChange={(e) => setPrcInput(e.target.value)}
                    />
                  </div>
                  <div className="bg-surface-alt p-3 rounded border border-surface-variant flex flex-col justify-center">
                    <label htmlFor="broker-dhsud-input" className="block text-[12px] text-text-muted font-mono uppercase tracking-widest mb-1.5">DHSUD No.</label>
                    <input
                      id="broker-dhsud-input"
                      type="text"
                      className="bg-surface/80 border border-surface-variant rounded-lg px-3 py-2 text-base md:text-sm min-h-11 text-on-surface font-mono font-bold focus:border-gold-accent focus:outline-none w-full"
                      placeholder="Enter DHSUD No."
                      value={dhsudInput}
                      onChange={(e) => setDhsudInput(e.target.value)}
                    />
                  </div>
                </div>

                <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                  <div className="flex-1 min-w-[180px]">
                    <label htmlFor="broker-prc-expiry-input" className="block text-[12px] text-text-muted font-mono uppercase tracking-widest mb-1.5">License Valid Until</label>
                    <input
                      id="broker-prc-expiry-input"
                      type="date"
                      className="bg-surface/80 border border-surface-variant rounded-lg px-3 py-2 text-base md:text-sm min-h-11 text-on-surface font-mono focus:border-gold-accent focus:outline-none w-full [color-scheme:dark]"
                      value={prcExpiryInput}
                      onChange={(e) => setPrcExpiryInput(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    disabled={savingCredentials || !currentUser}
                    onClick={handleSaveCredentials}
                    className="min-h-11 px-4 py-2 rounded-lg bg-gold-accent text-background font-mono text-xs font-bold uppercase tracking-wider hover:opacity-90 transition-opacity disabled:opacity-50"
                  >
                    {savingCredentials ? "Saving..." : "Save Credentials"}
                  </button>
                </div>

                {credentialFeedback && (
                  <p
                    role={credentialFeedback.ok ? "status" : "alert"}
                    className={`mb-4 rounded-lg border px-3 py-2 text-xs ${
                      credentialFeedback.ok
                        ? "border-gold-accent/40 bg-gold-accent/10 text-gold-bright"
                        : "border-error/40 bg-error/10 text-error"
                    }`}
                  >
                    {credentialFeedback.message}
                  </p>
                )}

                <div className="border-t border-surface-variant pt-4 flex flex-wrap justify-between items-end gap-4">
                  <div className="flex flex-wrap items-end gap-6 min-w-0">
                    <div>
                      <span className="block text-[12px] text-text-muted font-mono uppercase tracking-widest mb-1">Verification</span>
                      {prcVerified ? (
                        <span className="text-[var(--green)] font-mono text-xs font-bold">PRC VERIFIED</span>
                      ) : prcInput ? (
                        <span className="text-gold-accent font-mono text-xs" title="ScoutIt staff checks your number against the PRC registry">Pending review</span>
                      ) : (
                        <span className="text-text-muted font-mono text-xs">Not submitted</span>
                      )}
                    </div>
                  </div>
                  {qrMatrix ? (
                    <div className="bg-white p-1.5 rounded shrink-0">
                      <svg
                        role="img"
                        aria-label="Broker verification QR code"
                        viewBox={`0 0 ${qrMatrix.size} ${qrMatrix.size}`}
                        className="w-16 h-16 block"
                        shapeRendering="crispEdges"
                      >
                        <rect width={qrMatrix.size} height={qrMatrix.size} fill="white" />
                        {qrMatrix.modules.map((row, r) =>
                          row.map((dark, c) =>
                            dark ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="black" /> : null
                          )
                        )}
                      </svg>
                    </div>
                  ) : (
                    <div className="text-right max-w-[200px]">
                      <p className="text-xs text-text-secondary leading-snug">
                        Public QR activates once your profile is public in Settings
                      </p>
                      <Link
                        href="/settings#privacy"
                        className="inline-flex min-h-11 items-center font-mono text-xs uppercase tracking-wider text-gold-accent hover:underline"
                      >
                        Privacy Settings
                      </Link>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="p-3 sm:p-6 border-t border-surface-variant bg-surface-alt flex flex-wrap justify-center rounded-b-xl gap-2 sm:gap-4">
              <button 
                onClick={closeIdCard}
                className="px-6 py-3 border border-surface-variant rounded text-text-secondary font-working-title text-sm hover:text-on-surface transition"
              >
                Close
              </button>
              <button 
                onClick={() => window.print()}
                className="px-6 py-3 bg-gold-accent text-background rounded font-working-title text-sm font-bold hover:opacity-90 transition-opacity flex items-center gap-2"
              >
                <Printer size={16} /> Print / Save to PDF
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Draft Pitch Modal Overlay */}
      {pitchingListing && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-background/90 backdrop-blur-md px-4"
          onClick={(e) => { if (e.target === e.currentTarget) closeDraftPitch(); }}
        >
          <div
            ref={draftPitchRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="broker-draft-pitch-title"
            className="w-full max-w-lg card-atmosphere rounded-lg shadow-2xl p-6 motion-safe:animate-[slideUp_0.4s_ease-out]"
          >
            <h2 id="broker-draft-pitch-title" className="font-headline-editorial text-2xl text-on-surface mb-2">Draft Pitch</h2>
            <p className="text-sm text-text-secondary mb-6">Pitching <span className="font-bold text-gold-accent">{pitchingListing.title}</span></p>
            
            <textarea 
              aria-label="Pitch message"
              className="w-full bg-surface-alt border border-surface-variant rounded p-4 text-on-surface min-h-[160px] focus:outline-none focus:border-gold-accent transition"
              maxLength={1000}
              value={pitchMessage}
              onChange={(e) => setPitchMessage(e.target.value)}
            />
            
            {pitchError && (
              <div className="mt-3 text-error text-sm bg-error/10 border border-error/30 rounded px-3 py-2">{pitchError}</div>
            )}
            {!pitchError && !resolvedPitchTarget?.id && (
              <p role="status" className="mt-3 text-sm text-text-secondary">
                {resolvedPitchTarget ? "Pitches are unavailable for this property." : "Checking pitch availability…"}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3 mt-6">
              <div className="text-gold-accent font-data-tabular text-sm flex items-center gap-2 min-w-0 break-words">
                <span className="shrink-0">◈</span> Cost: 1 Connect · You have {connects}
              </div>
              <div className="flex gap-3">
                <button 
                  className="min-h-11 px-4 py-2 border border-surface-variant text-text-secondary rounded hover:text-on-surface hover:bg-surface-container transition"
                  onClick={() => setPitchingListing(null)}
                  disabled={isSendingPitch}
                >
                  Cancel
                </button>
                <button
                  className="min-h-11 bg-gold-accent text-background font-working-title px-6 py-2 rounded font-bold hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
                  onClick={handleSendPitch}
                  disabled={!resolvedPitchTarget?.id || isSendingPitch}
                >
                  {isSendingPitch ? "Sending…" : "Send Pitch"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Broker Pitch Pipeline Modal (Triggered when no pending live feed inquiries are active) */}
      {noInquiriesModalOpen && (
        <div
          className="fixed inset-0 z-[1100] flex items-end sm:items-center justify-center bg-background/90 backdrop-blur-md p-0 sm:p-4 motion-safe:animate-[fadeIn_0.2s_ease-out]"
          onClick={(e) => { if (e.target === e.currentTarget) closeNoInquiries(); }}
        >
          <div
            ref={noInquiriesRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="broker-no-inquiries-title"
            className="w-full sm:max-w-md bg-surface border border-surface-variant rounded-t-2xl sm:rounded-2xl p-6 shadow-2xl relative motion-safe:animate-[slideUp_0.25s_ease-out] flex flex-col gap-4"
          >
            <div className="flex items-center justify-between pb-3 border-b border-surface-variant">
              <div>
                <span className="font-mono text-xs uppercase tracking-widest text-gold-accent font-semibold block mb-0.5">
                  Broker Intelligence
                </span>
                <h2 id="broker-no-inquiries-title" className="font-headline-editorial text-xl text-on-surface">
                  Pitch &amp; Mandate Opportunities
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setNoInquiriesModalOpen(false)}
                className="w-10 h-10 min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center text-text-secondary hover:text-on-surface hover:bg-surface-alt transition active:scale-95 touch-manipulation"
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-text-secondary leading-relaxed">
              No matching client buyer briefs are currently pending in your immediate feed. Explore available opportunities:
            </p>

            <div className="flex flex-col gap-2.5 pt-1">
              <Link
                href="/property"
                onClick={() => setNoInquiriesModalOpen(false)}
                className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-gold-accent/40 bg-gold-accent/10 hover:bg-gold-accent/20 transition-all text-left group min-h-[56px] active:scale-[0.99] touch-manipulation"
              >
                <div>
                  <div className="font-working-title text-sm text-gold-bright font-semibold group-hover:underline">
                    Browse Space Directory
                  </div>
                  <div className="text-xs text-text-secondary truncate">
                    Find prime properties and contact landlords directly
                  </div>
                </div>
                <span className="text-gold-accent text-sm font-bold">↗</span>
              </Link>

              <Link
                href="/dashboard/crm"
                onClick={() => setNoInquiriesModalOpen(false)}
                className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-surface-variant/80 bg-surface-alt/40 hover:border-gold-accent/40 hover:bg-surface-alt transition-all text-left group min-h-[56px] active:scale-[0.99] touch-manipulation"
              >
                <div>
                  <div className="font-working-title text-sm text-on-surface font-semibold group-hover:text-gold-accent transition-colors">
                    Deal Pipeline (CRM)
                  </div>
                  <div className="text-xs text-text-secondary truncate">
                    Manage your ongoing pitches, viewings &amp; commissions
                  </div>
                </div>
                <span className="text-text-muted text-sm font-bold">→</span>
              </Link>

              <Link
                href="/dashboard/inbox"
                onClick={() => setNoInquiriesModalOpen(false)}
                className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-surface-variant/80 bg-surface-alt/40 hover:border-gold-accent/40 hover:bg-surface-alt transition-all text-left group min-h-[56px] active:scale-[0.99] touch-manipulation"
              >
                <div>
                  <div className="font-working-title text-sm text-on-surface font-semibold group-hover:text-gold-accent transition-colors">
                    Deal Room Messages
                  </div>
                  <div className="text-xs text-text-secondary truncate">
                    Check active negotiations and chat history
                  </div>
                </div>
                <span className="text-text-muted text-sm font-bold">→</span>
              </Link>
            </div>
          </div>
        </div>
      )}

      <header className="lg:hidden p-4 mb-4 border-b border-surface-variant flex flex-col sm:flex-row sm:items-end justify-between gap-2 mesh-bg-hero rounded-xl shadow-lg">
        <div>
          <span className="font-label-caps text-gold-accent tracking-widest uppercase text-[12px] mb-1 block">
            {isSalespersonLens ? "Command Center · Accredited Salesperson" : "Command Center"}
          </span>
          {/* A-096: h1 (mobile twin of the desktop h1 below — the responsive-
              variant pattern: one reaches the tree at a time). */}
          {isSalespersonLens ? (
            <h1 className="font-headline-editorial text-3xl text-gradient-gold">Salesperson Intelligence</h1>
          ) : (
            <h1 className="font-headline-editorial text-3xl text-gradient-gold">Broker Intelligence</h1>
          )}
        </div>
        <div className="flex items-center gap-2 sm:block sm:text-right shrink-0">
          <span className="block text-[12px] font-label-caps uppercase tracking-widest text-text-secondary">Accepted Mandates</span>
          <span className="text-on-surface font-data-tabular text-lg font-bold">{accepted.length}</span>
        </div>
      </header>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:hidden gap-2 mb-6 [&>*]:justify-center">
        <Link
          href="/brokers/portal"
          className="min-h-11 px-3 py-2 rounded-lg border border-surface-variant bg-surface-variant/50 text-text-secondary hover:text-gold-accent font-working-title text-xs inline-flex items-center gap-1.5"
        >
          <Briefcase size={14} className="text-gold-accent" />
          <span>Edit Dossier</span>
        </Link>
        <button
          type="button"
          onClick={() => setShowIdCard(true)}
          className="min-h-11 px-3 py-2 rounded-lg border border-surface-variant bg-surface-variant/50 text-text-secondary hover:text-gold-accent font-working-title text-xs inline-flex items-center gap-1.5"
        >
          <Contact size={14} className="text-gold-accent" />
          <span>ID Card</span>
        </button>
        <Link
          href="/stratosphere?view=radar&role=broker"
          className="min-h-11 px-3 py-2 rounded-lg border border-gold-accent/60 bg-gold-accent/10 text-gold-accent font-working-title text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <Compass size={14} className="text-gold-accent" />
          <span>Deal Radar</span>
        </Link>
        <button
          type="button"
          onClick={() => setShowMap((prev) => !prev)}
          className="min-h-11 px-3 py-2 rounded-lg border border-surface-variant bg-surface-variant/40 text-text-secondary hover:text-gold-accent font-working-title text-xs inline-flex items-center"
        >
          {showMap ? "Hide Quick Map" : "Quick Map"}
        </button>
      </div>

      {/* Action Bar */}
      <MeshHero className="py-6 lg:py-10 px-8 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 sticky top-0 lg:top-auto z-10 border-b border-surface-variant mb-8 hidden lg:flex rounded-2xl shadow-xl border border-white/5">
        <div>
          <span className="font-label-caps text-gold-accent tracking-widest uppercase mb-2 block">
            {isSalespersonLens ? "Command Center · Accredited Salesperson" : "Command Center"}
          </span>
          {/* A-096: h1 (desktop twin — see mobile header above). */}
          {isSalespersonLens ? (
            <h1 className="font-headline-editorial text-gradient-gold text-4xl lg:text-5xl drop-shadow-md">Salesperson Intelligence</h1>
          ) : (
            <h1 className="font-headline-editorial text-gradient-gold text-4xl lg:text-5xl drop-shadow-md">Broker Intelligence</h1>
          )}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-6">
          <div className="text-right">
            <span className="block text-[12px] font-label-caps uppercase tracking-widest text-text-secondary">Pipeline Health</span>
            <span className="text-on-surface font-working-title text-sm">{accepted.length === 1 ? "1 Accepted Mandate" : <>{accepted.length} Accepted Mandates</>}</span>
          </div>
          {/* Permanent entry point — the dismissible "new feature" banner must
              not be the only way to reach the ID card */}
          <Link
            href="/brokers/portal"
            className="border border-surface-variant text-text-secondary font-working-title px-4 py-3 rounded text-sm hover:text-gold-accent hover:border-gold-accent/40 transition active:scale-[0.98] bg-surface-variant/50 flex items-center gap-2"
            title="Edit your private broker dossier and coverage areas"
          >
            <Briefcase size={14} className="text-gold-accent" /> Edit Dossier
          </Link>
          <button
            className="border border-surface-variant text-text-secondary font-working-title px-4 py-3 rounded text-sm hover:text-gold-accent hover:border-gold-accent/40 transition active:scale-[0.98] bg-surface-variant/50 min-h-[44px] flex items-center gap-2"
            onClick={() => setShowIdCard(true)}
            title="Open your broker ID card"
          >
            <Contact size={14} className="text-gold-accent" /> ID Card
          </button>
          <Link
            href="/stratosphere?view=radar&role=broker"
            className="border border-gold-accent text-gold-accent font-working-title px-5 py-3 rounded text-sm font-bold hover:bg-gold-accent hover:text-background transition shadow-[0_0_15px_rgba(var(--accent-rgb),0.15)] active:scale-[0.98] bg-gold-accent/5 inline-flex items-center gap-2 min-h-[44px]"
            title="Explore seeker demands and off-market opportunities on Stratosphere Radar"
          >
            <Compass size={14} className="text-gold-accent" />
            <span>Open Deal Radar</span>
          </Link>
          <button
            className="border border-surface-variant text-text-secondary font-working-title px-5 py-3 rounded text-sm hover:text-gold-accent hover:border-gold-accent transition active:scale-[0.98] bg-surface-variant/40 min-h-[44px]"
            onClick={() => {
              setShowMap(prev => !prev);
              if (!showMap) {
                setTimeout(() => document.getElementById('broker-map-section')?.scrollIntoView({ behavior: 'smooth' }), 100);
              }
            }}
          >
            {showMap ? 'Hide Quick Map' : 'Quick Map'}
          </button>
        </div>
      </MeshHero>

      <ViaTelemetryHUD />

      <ScoutInsightPanel pitches={pitches} listings={listings} taskSummary={taskSummary} />

      {/* Embedded Radar Map */}
      {showMap && (
        <div id="broker-map-section" className="w-full h-[600px] bg-surface border border-surface-variant rounded-lg overflow-hidden relative shadow-[0_0_30px_rgba(var(--accent-rgb),0.05)] mb-8 scroll-mt-24">
          
          {mapError ? (
            <MapFallback2D
              lat={14.5547}
              lng={121.0215}
              title="Broker Deal Radar"
              style={{ width: '100%', height: '100%', position: 'absolute', top: 0, left: 0 }}
            />
          ) : (
            <div ref={mapContainerRef} style={{ width: '100%', height: '100%', position: 'absolute', top: 0, left: 0 }} />
          )}
          
          <div className="absolute bottom-6 left-6 z-10 flex flex-col gap-2 max-w-[calc(100%-6rem)]">
            <div className="bg-background/40 backdrop-blur-2xl border border-white/[0.04] p-5 rounded-2xl shadow-[0_8px_32px_rgba(var(--bg-rgb),0.4)] break-words">
              <div className="text-[12px] font-label-caps tracking-widest text-gold-accent mb-1 uppercase">
                Spatial Intelligence
              </div>
              <div className="font-working-title text-on-surface text-lg">{feed.filter(l => l.coordinates || (l.lng && l.lat)).length} targets in radar</div>
              {radius !== 'any' && <div className="text-xs text-text-secondary mt-1">{radius}km radius from Makati CBD</div>}
              <Link
                href="/stratosphere?view=radar&role=broker"
                className="mt-3 inline-flex items-center gap-1.5 text-xs font-mono tracking-wider text-gold-accent hover:underline uppercase"
              >
                Open Full-Screen in Stratosphere →
              </Link>
            </div>
            
            <select
              aria-label="Search radius"
              className="bg-background/40 backdrop-blur-2xl border border-white/[0.04] text-on-surface text-sm rounded-xl px-4 py-3 w-full focus:outline-none focus:border-gold-accent/50 transition-all duration-300 cursor-pointer shadow-[0_8px_32px_rgba(var(--bg-rgb),0.4)]"
              value={radius}
              onChange={handleRadiusChange}
            >
              <option value="any">Search: Metro Manila Wide</option>
              <option value="3">Within 3km (Makati/BGC Core)</option>
              <option value="5">Within 5km</option>
              <option value="10">Within 10km</option>
            </select>
          </div>
            
          <button 
            className="absolute bottom-6 right-6 pointer-events-auto bg-surface-container border border-surface-variant hover:border-gold-accent text-on-surface rounded-full w-12 h-12 flex items-center justify-center shadow-lg transition"
            onClick={() => setShowMap(false)} aria-label="Close Map"
          >
            ✕
          </button>
        </div>
      )}

      {/* High-Density Layout */}
      <div className="flex-1 flex flex-col lg:flex-row gap-12 items-start">
        
        {/* Left Column: Active Opportunities & Workspace Sections */}
        <div className="w-full lg:w-2/3 flex flex-col gap-6 min-w-0">
          <div
            role="group"
            aria-label="Broker workspace sections"
            className="flex flex-wrap items-center gap-2 border-b border-surface-variant pb-3"
          >
            <button
              type="button"
              aria-pressed={brokerSection === "mandates"}
              onClick={() => setBrokerSection("mandates")}
              className={`min-h-11 inline-flex items-center gap-2 rounded-full border px-4 py-2 font-mono text-xs uppercase tracking-wider transition ${
                brokerSection === "mandates"
                  ? "border-gold-accent/60 bg-gold-accent/20 text-gold-bright font-bold"
                  : "border-surface-variant bg-surface/60 text-text-secondary hover:text-on-surface"
              }`}
            >
              <span>Mandates &amp; Deals</span>
              <span className="font-data-tabular text-text-muted">({myPitches.length})</span>
            </button>
            <button
              type="button"
              aria-pressed={brokerSection === "demands"}
              onClick={() => setBrokerSection("demands")}
              className={`min-h-11 inline-flex items-center gap-2 rounded-full border px-4 py-2 font-mono text-xs uppercase tracking-wider transition ${
                brokerSection === "demands"
                  ? "border-gold-accent/60 bg-gold-accent/20 text-gold-bright font-bold"
                  : "border-surface-variant bg-surface/60 text-text-secondary hover:text-on-surface"
              }`}
            >
              <span>Saved Demands</span>
              {savedSignals.length > 0 && (
                <span className="font-data-tabular text-text-muted">({savedSignals.length})</span>
              )}
            </button>
            <button
              type="button"
              aria-pressed={brokerSection === "tasks"}
              onClick={() => setBrokerSection("tasks")}
              className={`min-h-11 inline-flex items-center gap-2 rounded-full border px-4 py-2 font-mono text-xs uppercase tracking-wider transition ${
                brokerSection === "tasks"
                  ? "border-gold-accent/60 bg-gold-accent/20 text-gold-bright font-bold"
                  : "border-surface-variant bg-surface/60 text-text-secondary hover:text-on-surface"
              }`}
            >
              <span>Tasks</span>
              {taskSummary && (taskSummary.overdue > 0 || taskSummary.open > 0) && (
                <span
                  className={`rounded-full px-2 py-0.5 font-data-tabular text-xs ${
                    taskSummary.overdue > 0
                      ? "bg-error/15 text-error border border-error/30"
                      : "bg-gold-accent/15 text-gold-bright border border-gold-accent/30"
                  }`}
                >
                  {taskSummary.overdue > 0 ? `${taskSummary.overdue} overdue` : `${taskSummary.open} open`}
                </span>
              )}
            </button>
          </div>

          {brokerSection === "mandates" && (
            <>
              <div className="flex justify-between items-end border-b border-surface-variant pb-3">
                <h2 className="font-working-title text-2xl text-on-surface">Active Deal Files</h2>
                <span className="text-text-secondary font-label-caps text-[12px] tracking-widest uppercase bg-surface-alt px-2 py-1 rounded-md">{myPitches.length} Total tracked</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* 🔴 B2 (2026-08-08): every empty state below is gated on
                    `isLoading`. Ungated, a broker opening the dashboard saw a
                    pipeline that said "No active deal files" while the fetch was
                    still running — an empty pipeline that was not empty, shown at
                    the exact moment first impressions are formed. */}
                {isLoading && activePitches.length === 0 && (
                  <div className="col-span-full"><RowListSkeleton count={3} label="Loading your deal files" /></div>
                )}
                {!isLoading && activePitches.length === 0 && (
                  <div className="col-span-full py-8 sm:py-16 px-4 text-center bg-surface/40 backdrop-blur-xl border border-white/[0.04] shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] rounded-2xl flex flex-col items-center relative overflow-hidden transition-all duration-300 break-words">
                    <div className="absolute top-0 left-1/2 -translate-x-1/2 w-64 h-32 bg-gold-accent/5 rounded-full blur-[60px]" />
                    <FolderOpen size={40} className="text-gold-accent/70 mb-4 relative z-10" />
                    <p className="text-on-surface font-working-title text-xl mb-2 relative z-10 tracking-tight">No active deal files</p>
                    <p className="text-sm text-text-secondary relative z-10 max-w-sm mb-4 leading-relaxed">Pitch to properties on the map or discover unrepresented assets to start building your pipeline.</p>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMap(true);
                        setTimeout(() => document.getElementById('broker-map-section')?.scrollIntoView({ behavior: 'smooth' }), 100);
                      }}
                      className="relative z-10 min-h-11 inline-flex items-center justify-center font-label-caps text-[12px] tracking-widest uppercase text-background bg-gold-accent hover:opacity-90 px-5 py-2.5 rounded transition active:scale-95 shadow-[0_0_12px_rgba(var(--accent-rgb),0.2)] font-bold"
                    >
                      Explore Opportunities on Map →
                    </button>
                  </div>
                )}

                {activePitches.map((deal) => {
                  const pStatus = deal.status;
                  const isDeclined = pStatus === 'declined';
                  return (
                    <button type="button"
                      key={deal.id}
                      className={`text-left block w-full rounded-2xl p-6 flex flex-col cursor-pointer transition-all duration-300 group relative overflow-hidden h-52 backdrop-blur-xl shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] ${isDeclined ? 'opacity-60 grayscale border border-white/[0.04] bg-surface/20' : 'hov-glow border border-white/[0.04] bg-surface/40 hover:-translate-y-1 hover:shadow-[0_8px_32px_rgba(var(--bg-rgb),0.4)]'}`}
                      onClick={() => setActiveDealId(deal.id)}
                    >

                      <div className="flex justify-between items-start mb-2">
                        <span className={`font-label-caps text-[12px] tracking-widest uppercase px-1.5 py-0.5 rounded ${isDeclined ? 'bg-error/10 text-error' : pStatus === 'invited' ? 'bg-gold-accent/10 text-gold-accent' : 'bg-surface-alt text-text-secondary'}`}>
                          {pStatus === 'invited' ? 'Incoming Handshake' : pStatus}
                        </span>
                        <span className="text-[12px] text-text-muted font-data-tabular">{deal.timeRemaining || 'Just now'}</span>
                      </div>

                      <div className="mt-2 mb-auto pr-2">
                        <h3 className="font-working-title text-base text-on-surface group-hover:underline truncate">{dealTitle(deal)}</h3>
                        <p className="text-xs text-text-secondary mt-1 line-clamp-2 break-words">{deal.loc || 'Location details hidden'}</p>
                      </div>

                      <div className="border-t border-surface-variant pt-3 mt-4 flex justify-between items-center text-xs">
                        <span className="text-gold-accent flex items-center gap-1 group-hover:gap-2 transition font-working-title">
                          Open Workspace <span>→</span>
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex justify-between items-end border-b border-surface-variant pb-2 mt-8">
                <h2 className="font-working-title text-xl text-on-surface flex items-center gap-2">
                  <span>Accepted Advisory Mandates</span>
                </h2>
                <span className="text-text-secondary font-label-caps text-[12px] tracking-widest uppercase">{accepted.length} Properties</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {isLoading && accepted.length === 0 && (
                  <div className="col-span-full"><RowListSkeleton count={2} label="Loading accepted mandates" /></div>
                )}
                {!isLoading && accepted.length === 0 && (
                  <div className="col-span-full py-8 sm:py-12 px-4 text-center bg-surface/40 backdrop-blur-xl border border-white/[0.04] shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] rounded-2xl flex flex-col items-center relative overflow-hidden transition-all duration-300 break-words">
                    <div className="absolute top-0 left-1/2 -translate-x-1/2 w-64 h-32 bg-success/5 rounded-full blur-[60px]" />
                    <ShieldCheck size={40} className="text-gold-accent/70 mb-4 relative z-10" />
                    <p className="text-on-surface font-working-title text-xl mb-2 relative z-10 tracking-tight">No Accepted Advisory Mandates</p>
                    <p className="text-sm text-text-secondary relative z-10 max-w-sm mb-4 leading-relaxed">When property owners accept your representation handshake, your authorized advisory files will appear here.</p>
                    <Link
                      href="/property"
                      className="relative z-10 min-h-11 inline-flex items-center justify-center font-label-caps text-[12px] tracking-widest uppercase text-gold-accent border border-gold-accent/40 bg-gold-accent/10 hover:bg-gold-accent/20 px-5 py-2.5 rounded transition active:scale-95"
                    >
                      Browse Available Spaces →
                    </Link>
                  </div>
                )}

                {accepted.map((deal) => {
                  return (
                    <button type="button"
                      key={deal.id}
                      className="text-left block w-full rounded-2xl p-6 flex flex-col cursor-pointer transition-all duration-300 group relative overflow-hidden h-52 border border-success/20 bg-success/5 hover:border-success/40 hover:bg-success/10 hover:-translate-y-1 shadow-[0_4px_20px_color-mix(in_srgb,var(--green)_5%,transparent),inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] hover:shadow-[0_12px_40px_rgba(var(--bg-rgb),0.5),0_0_50px_color-mix(in_srgb,var(--green)_15%,transparent)] backdrop-blur-xl"
                      onClick={() => setActiveDealId(deal.id)}
                    >

                      <div className="flex justify-between items-start mb-2">
                        <span className="font-label-caps text-[12px] tracking-widest uppercase px-1.5 py-0.5 rounded bg-success/10 text-success flex items-center gap-1.5">
                          <ShieldCheck size={14} className="text-success" /> Verified Advisor
                        </span>
                        <span className="text-[12px] text-text-muted font-data-tabular">Active</span>
                      </div>

                      <div className="mt-2 mb-auto pr-2">
                        <h3 className="font-working-title text-base text-on-surface group-hover:underline truncate">{dealTitle(deal)}</h3>
                        <p className="text-xs text-text-secondary mt-1 line-clamp-2 break-words">{deal.loc || 'Location details hidden'}</p>
                      </div>

                      <div className="border-t border-surface-variant pt-3 mt-4 flex justify-between items-center text-xs">
                        <span className="text-gold-accent flex items-center gap-1 group-hover:gap-2 transition font-working-title">
                          Manage Portfolio <span>→</span>
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* A-131 — stale representations. Rendered only when there are any:
                  a permanent empty state here would invite brokers to read an
                  absence as a loss. Deliberately muted rather than alarming — this
                  is a record of work done, not a warning. */}
              {stale.length > 0 && (
                <>
                  <div className="flex justify-between items-end border-b border-surface-variant pb-2 mt-8">
                    <h2 className="font-working-title text-xl text-text-secondary flex items-center gap-2">
                      <span className="text-text-muted">◦</span> Past Representations
                    </h2>
                    <span className="text-text-secondary font-label-caps text-[12px] tracking-widest uppercase">
                      {stale.length} {stale.length === 1 ? "Property" : "Properties"}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {stale.map((deal) => (
                      <div
                        key={deal.id}
                        className="rounded-2xl p-6 flex flex-col h-52 border border-white/[0.06] bg-surface/30 backdrop-blur-xl opacity-70 relative overflow-hidden"
                      >
                        <div className="flex justify-between items-start mb-2">
                          <span className="font-label-caps text-[12px] tracking-widest uppercase px-1.5 py-0.5 rounded bg-white/[0.04] text-text-muted">
                            Ended
                          </span>
                        </div>

                        <div className="mt-2 mb-auto pr-2">
                          <h3 className="font-working-title text-base text-text-secondary truncate">
                            {dealTitle(deal)}
                          </h3>
                          <p className="text-xs text-text-muted mt-1 line-clamp-2 break-words">
                            {deal.loc || "Location details hidden"}
                          </p>
                        </div>

                        <div className="border-t border-surface-variant pt-3 mt-4 text-xs">
                          {/* One wording, one place — `staleCardNotice` owns the
                              sentence so this card and any future surface cannot
                              drift into two different claims. */}
                          <p className="text-text-muted leading-relaxed">
                            {staleCardNotice(dealTitle(deal))}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}

          {brokerSection === "demands" && (
            <div className="flex flex-col gap-4">
              <div className="flex justify-between items-end border-b border-surface-variant pb-2">
                <h2 className="font-working-title text-xl text-on-surface flex items-center gap-2">
                  <Radio size={18} className="text-gold-accent" aria-hidden="true" />
                  <span>Saved Client Demands &amp; Signals</span>
                  {savedSignals.length > 0 && (
                    <span className="font-mono text-xs text-text-muted">
                      ({savedSignals.length})
                    </span>
                  )}
                </h2>
                <div className="flex flex-wrap items-center gap-3 sm:gap-4">
                  <Link
                    href="/wishlist"
                    className="text-[12px] font-label-caps tracking-widest uppercase text-text-secondary hover:text-gold-accent hover:underline py-2.5 px-1 -my-1"
                  >
                    View on Your Board →
                  </Link>
                  <Link
                    href="/stratosphere?view=radar&role=broker"
                    className="text-[12px] font-label-caps tracking-widest uppercase text-gold-accent hover:underline py-2.5 px-1 -my-1"
                  >
                    Explore Demands on Radar →
                  </Link>
                </div>
              </div>
              <p className="text-xs text-text-secondary">
                Corporate inquiries, tenant requests, and landlord inventory you saved from Stratosphere Radar.
              </p>
              {loadingSignals ? (
                <p className="text-xs font-mono text-text-muted py-6 text-center">Loading saved demands…</p>
              ) : savedSignals.length === 0 ? (
                <div className="py-8 px-4 text-center bg-surface/30 backdrop-blur-xl border border-dashed border-white/[0.08] rounded-2xl flex flex-col items-center">
                  <Radio size={36} className="text-gold-accent/60 mb-3" />
                  <p className="text-on-surface font-working-title text-base mb-1">No saved demands yet</p>
                  <p className="text-xs text-text-secondary max-w-sm mb-4 leading-relaxed">
                    Discover verified seeker requirements and off-market opportunities on Stratosphere Radar, then bookmark them to track and pitch.
                  </p>
                  <Link
                    href="/stratosphere?view=radar&role=broker"
                    className="min-h-11 inline-flex items-center justify-center font-label-caps text-[12px] tracking-widest uppercase text-background bg-gold-accent hover:opacity-90 px-5 py-2.5 rounded transition active:scale-95 shadow-[0_0_12px_rgba(var(--accent-rgb),0.2)] font-bold"
                  >
                    Explore Demands on Radar →
                  </Link>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {(showAllSignals ? savedSignals : savedSignals.slice(0, 6)).map((signal) => (
                      <SignalDossierCard
                        key={signal.id}
                        signal={{ ...signal, isSaved: true }}
                        onSelect={(sig) => router.push(`/stratosphere?view=radar&signal=${encodeURIComponent(sig.id)}`)}
                        onConnect={(sig) => setConnectModalSignal(sig)}
                      />
                    ))}
                  </div>
                  {savedSignals.length > 6 && (
                    <div className="flex justify-center mt-3">
                      <button
                        type="button"
                        onClick={() => setShowAllSignals((v) => !v)}
                        className="font-mono text-xs uppercase tracking-widest text-gold-accent hover:underline py-2.5 px-4 border border-gold-accent/30 rounded-lg bg-surface/50 transition active:scale-95"
                      >
                        {showAllSignals
                          ? `Show Less (6 of ${savedSignals.length}) ↑`
                          : `Show All (${savedSignals.length}) Demands ↓`}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          <div className={brokerSection === "tasks" ? "flex flex-col gap-4" : "hidden"}>
            <TaskRail mockUserId={currentUser?.id} onSummary={handleTaskSummary} />
            <div>
              <Link
                href="/dashboard/crm?tab=tasks"
                className="min-h-11 inline-flex items-center justify-center rounded-lg border border-gold-accent/40 bg-gold-accent/10 px-4 py-2 font-mono text-xs uppercase tracking-wider text-gold-accent hover:bg-gold-accent/20 transition"
              >
                Open full CRM Tasks
              </Link>
            </div>
          </div>
        </div>

        {/* Right Column: Market Intelligence Feed */}
        <div id="broker-feed" className="w-full lg:w-1/3 flex flex-col gap-4 mt-8 lg:mt-0 scroll-mt-20 lg:sticky lg:top-8 lg:max-h-[calc(100dvh-5rem)]">
          <div className="flex justify-between items-end border-b border-surface-variant pb-2">
            <h2 className="font-working-title text-xl text-on-surface">Market Intelligence Feed</h2>
            <span className="text-text-secondary font-label-caps text-[12px] tracking-widest uppercase">{feed.length} {feed.length === 1 ? "Target" : "Targets"}</span>
          </div>
          
          <div className="flex-1 min-h-0 overflow-y-auto space-y-4 pr-1 pb-12 md:pb-0 hide-scrollbar">
            {isLoading && feed.length === 0 && (
              <CardGridSkeleton count={3} label="Loading the intelligence feed" />
            )}
            {/* ⚠️ This copy is a CLAIM, not a neutral empty state — "you have
                pitched all available properties" is actively false while the
                feed is still loading. Of the three, this was the worst one to
                show early. */}
            {!isLoading && feed.length === 0 && (
              <div className="text-center p-8 text-text-muted border border-surface-variant rounded">
                No properties are available for a new pitch.
              </div>
            )}
            {feed.map((item, index) => (
              <div key={item.id} className="hov-card p-6 rounded-xl transition group relative stagger-enter" style={{ '--i': index }}>
                <div className="absolute inset-0 bg-gradient-to-br from-white/[0.02] to-transparent pointer-events-none rounded-xl"></div>
                <div className="flex justify-between items-start mb-3 relative z-10">
                  <span className="text-gold-accent font-label-caps text-[12px] tracking-widest uppercase">{item.type || 'Property'}</span>
                  <span className="text-text-secondary text-[12px] font-data-tabular bg-surface-alt px-1.5 py-0.5 rounded">{item.time || 'New'}</span>
                </div>
                
                <h3 className="font-working-title text-on-surface text-lg mb-1 truncate">
                  <Link href={`/property/${item.slug || item.id}`} className="hover:text-gold-accent hover:underline transition block truncate">
                    {item.title}
                  </Link>
                </h3>
                <div className="text-text-secondary text-xs line-clamp-2 leading-relaxed break-words">{item.hook || item.universe_summary || item.description || 'Details restricted.'}</div>
                
                <div className="grid grid-cols-2 gap-2 mt-4 p-3 bg-background rounded border border-surface-variant text-center">
                  <div>
                    <div className="text-[12px] text-text-secondary uppercase tracking-wider mb-1 font-label-caps">Owner Tenure</div>
                    <div className="text-on-surface font-data-tabular text-xs">{ownerTenureLabel(item.signals?.accountAge)}</div>
                  </div>
                  <div>
                    <div className="text-[12px] text-text-secondary uppercase tracking-wider mb-1 font-label-caps">Completeness</div>
                    {/* item.signals.completeness is a hardcoded placeholder
                        (never derived from real fields) everywhere it's set
                        in DashboardContext — computeListingStrength is the
                        only real source, same as the Listing Strength card
                        below once a deal file is opened on this property. */}
                    <div className="text-on-surface font-data-tabular text-xs">{computeListingStrength(item).score}%</div>
                  </div>
                </div>
                
                <button 
                  className="mt-5 w-full border border-gold-accent text-gold-accent font-working-title text-sm py-3 rounded-lg hover:bg-gold-accent hover:text-background transition font-bold shadow-[0_0_15px_rgba(var(--accent-bright-rgb),0.1)] active:scale-[0.98]"
                  onClick={() => handleOpenPitchModal(item)}
                >
                  Open Deal File (1 Connect)
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
      <CommunityConnectModal
        signal={connectModalSignal}
        isOpen={Boolean(connectModalSignal)}
        onClose={() => setConnectModalSignal(null)}
      />
      <style jsx global>{`
        .hide-scrollbar::-webkit-scrollbar {
          display: none;
        }
        .hide-scrollbar {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }
      `}</style>
    </div>
  );
}

