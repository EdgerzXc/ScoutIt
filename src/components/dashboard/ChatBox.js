import { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  Ban, Calendar, CalendarPlus, CheckCircle2, CircleAlert, CircleStop, ContactRound, Download,
  Ellipsis, FileText, Flag, FolderOpen, Headphones, LoaderCircle, Lock, Mic, NotebookText,
  Paperclip, Plus, RefreshCw, Send, ShieldAlert, Sparkles, Trash2, X,
} from "lucide-react";
import ChatActionMenu from "./ChatActionMenu";
import { ANONYMOUS_CONNECT_LABEL, viewerIsRequestSender } from "@/lib/identityDisclosure";
import { DELEGATION_ACCEPT_NOTICE } from "@/lib/deals/delegationDisclosure";
import { bucketOfDeal, isOutgoingBrokerPitch } from "@/lib/deals/dealStatus";
import { useModalDialog } from "../ui/useModalDialog";
import BookingModal from "./BookingModal";
import DealFileSlideOver from "./crm/DealFileSlideOver";
import ViewingWorkspaceCard from "./ViewingWorkspaceCard";
import VoiceNotePlayer from "./VoiceNotePlayer";
import { uploadAttachment, getAttachmentSignedUrl } from "../../lib/storage";
import { getSession, getUser } from "../../lib/authClient";
import { readDevelopmentMockUser } from "../../lib/developmentMock";
import { sanitizeError } from "@/lib/sanitizeError";
import { openGateContactRevealed } from "@/lib/openGate";
import { maskContactDetails } from "@/lib/contactLeakFilter";
import { EXPORT_DISCLAIMER_LINES } from "@/lib/conversationExport";
import {
  CHAT_RETENTION_DAYS,
  DISPUTE_REASONS,
  DISPUTE_REASON_LABELS,
  MAX_DISPUTE_DETAILS,
  describeDisputeWindow,
} from "@/lib/chatRetention";
import { lifecycleNotice } from "@/lib/pendingRequestLifecycle";
import { reportError } from "@/lib/reportError";
import { crmFetch } from "@/lib/crmClient";

// Safe Link Parser to prevent XSS + Rich Interactive Card Renderer
const renderTextWithLinks = (text) => {
  if (!text) return null;

  // 1. Initial Viewing Request
  if (text.startsWith("[SYSTEM] I have requested a live viewing for:")) {
    const timeStr = text.replace("[SYSTEM] I have requested a live viewing for:", "").trim();
    return (
      <div className="my-1 space-y-3 rounded-xl border border-gold-accent/35 bg-surface/85 p-3.5 shadow-[0_12px_28px_rgba(var(--bg-rgb),0.32)] backdrop-blur-xl">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-gold-accent/15 border border-gold-accent/40 flex items-center justify-center text-gold-accent shrink-0">
            <Calendar size={18} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h4 className="text-[12px] font-mono uppercase tracking-widest text-gold-bright font-bold">
                Live Viewing Requested
              </h4>
            </div>
            <p className="text-xs font-semibold text-on-surface mt-0.5">{timeStr}</p>
          </div>
        </div>
      </div>
    );
  }

  // 2. Reschedule Proposal Request
  if (text.startsWith("[SYSTEM] Reschedule requested for:")) {
    const details = text.replace("[SYSTEM] Reschedule requested for:", "").trim();
    return (
      <div className="my-1 space-y-3 rounded-xl border border-gold-accent/35 bg-surface/85 p-3.5 shadow-[0_12px_28px_rgba(var(--bg-rgb),0.32)] backdrop-blur-xl">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-gold-accent/15 border border-gold-accent/35 flex items-center justify-center text-gold-accent shrink-0">
            <RefreshCw size={18} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h4 className="text-[12px] font-mono uppercase tracking-widest text-gold-accent font-bold">
                Reschedule Proposed
              </h4>
            </div>
            <p className="text-xs font-semibold text-on-surface mt-0.5">{details}</p>
          </div>
        </div>
      </div>
    );
  }

  // 3. Viewing Accepted Confirmation
  if (text.startsWith("[SYSTEM] Viewing accepted")) {
    return (
      <div className="p-3.5 bg-success/10 border border-success/35 rounded-xl space-y-2 my-1">
        <div className="flex items-center gap-2.5">
          <CheckCircle2 size={18} className="text-success shrink-0" aria-hidden="true" />
          <div>
            <h4 className="text-[12px] font-mono uppercase tracking-widest text-success font-bold">
              Viewing Confirmed in ScoutIt
            </h4>
            <p className="text-xs text-text-secondary mt-0.5">{text.replace("[SYSTEM] ", "")}</p>
          </div>
        </div>
      </div>
    );
  }

  // 4. Deal Room Concluded
  if (text.startsWith("[SYSTEM] Deal Room concluded")) {
    return (
      <div className="p-3.5 bg-surface border border-surface-variant rounded-xl space-y-2 my-1">
        <div className="flex items-center gap-2.5">
          <Lock size={18} className="text-text-secondary shrink-0" aria-hidden="true" />
          <div>
            <h4 className="text-[12px] font-mono uppercase tracking-widest text-text-secondary font-bold">
              Deal Room Concluded
            </h4>
            <p className="text-xs text-text-muted mt-0.5">{text.replace("[SYSTEM] ", "")}</p>
          </div>
        </div>
      </div>
    );
  }

  // 5. Staff Incident Escalation Notice
  if (text.startsWith("[SYSTEM] 🛡️ Staff Support Incident")) {
    return (
      <div className="p-3.5 bg-surface border border-surface-variant rounded-xl space-y-2 my-1">
        <div className="flex items-center gap-2.5">
          <ShieldAlert size={18} className="text-gold-accent shrink-0" aria-hidden="true" />
          <div>
            <h4 className="text-[12px] font-mono uppercase tracking-widest text-gold-accent font-bold">
              Staff Diagnostic Incident Logged
            </h4>
            <p className="text-xs text-text-secondary mt-0.5">{text.replace("[SYSTEM] ", "")}</p>
          </div>
        </div>
      </div>
    );
  }

  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const parts = text.split(urlRegex);

  return parts.map((part, index) => {
    if (part.match(urlRegex)) {
      let safeUrl = "#";
      try {
        const parsed = new URL(part);
        if (["http:", "https:"].includes(parsed.protocol)) {
          safeUrl = parsed.href;
        }
      } catch {}

      return (
        <a
          key={index}
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-gold-accent underline hover:text-gold-bright break-words [overflow-wrap:anywhere]"
        >
          {part}
        </a>
      );
    }
    return <span key={index}>{part}</span>;
  });
};

// Attachment messages are sent through the same plain-text deal_messages.body
// column as regular text (no separate attachments table/column) -- encoded
// as a small JSON envelope with a recognizable prefix so it round-trips
// through the real API instead of only living in local state.
const ATTACHMENT_PREFIX = "__scoutit_attachment__:";
const encodeAttachment = (att) => `${ATTACHMENT_PREFIX}${JSON.stringify(att)}`;
const decodeAttachment = (body) => {
  if (!body || !body.startsWith(ATTACHMENT_PREFIX)) return null;
  try {
    return JSON.parse(body.slice(ATTACHMENT_PREFIX.length));
  } catch {
    return null;
  }
};

// Resolves { token, mockOwnerId, userId } for API calls -- real Supabase
// session first; the only fallback is the explicit localhost E2E fixture.
async function resolveAuth() {
  const [{ data: { user } }, { data: { session } }] = await Promise.all([getUser(), getSession()]);
  if (user && session?.access_token && session.user?.id === user.id) {
    return { token: session.access_token, mockOwnerId: null, userId: user.id };
  }
  const mockUser = readDevelopmentMockUser(localStorage, {
    nodeEnv: process.env.NODE_ENV,
    hostname: window.location.hostname,
  });
  if (mockUser) return { token: null, mockOwnerId: mockUser.id, userId: mockUser.id };
  return { token: null, mockOwnerId: null, userId: null };
}

function authHeaders(token) {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function normalizeViewingAppointment(row, deal, fallback = {}) {
  if (!row) return null;
  return {
    id: row.id,
    dealId: row.dealId || row.deal_id || deal.id,
    propertyId: row.propertyId || row.property_id || null,
    propertyTitle: row.propertyTitle || deal.property_title || "Property viewing",
    scheduledAt: row.scheduledAt || row.scheduled_at,
    endsAt: row.endsAt || row.ends_at || null,
    durationMinutes: row.durationMinutes || row.duration_minutes || fallback.durationMinutes || null,
    status: row.status || fallback.status || "pending",
    updatedAt: row.updatedAt || row.updated_at,
    isHost: row.isHost ?? fallback.isHost ?? false,
    meetLink: row.meetLink || row.meet_link || fallback.meetLink || null,
  };
}

function selectCurrentViewing(rows, deal) {
  const active = (rows || [])
    .filter((row) => (row.dealId || row.deal_id) === deal.id)
    .filter((row) => ["pending", "confirmed"].includes(row.status))
    .map((row) => normalizeViewingAppointment(row, deal))
    .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));
  if (active.length === 0) return null;
  const now = Date.now();
  return active.find((row) => new Date(row.endsAt || row.scheduledAt).getTime() >= now)
    || active[active.length - 1];
}

export default function ChatBox({
  deal,
  backButton,
  mockUserId = null,
  onMessagesRead,
  onCloseDeal,
  onDealUpdate,
  onOfferHandshake,
  onAcceptHandshake,
  onAcceptRequest,
  onDeclineRequest,
  onWithdrawRequest,
  onUnarchive,
}) {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [sendError, setSendError] = useState(null);
  const [drafting, setDrafting] = useState(false);
  const [myUserId, setMyUserId] = useState(null);
  const [input, setInput] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showConfirmClose, setShowConfirmClose] = useState(false);
  const [closeReason, setCloseReason] = useState("Client selected alternative property");
  const [closeNote, setCloseNote] = useState("");

  const [showConfirmReport, setShowConfirmReport] = useState(false);
  const [blockAlsoInReport, setBlockAlsoInReport] = useState(true);
  const [showConfirmBlock, setShowConfirmBlock] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const [showBookingModal, setShowBookingModal] = useState(false);
  const [bookingMode, setBookingMode] = useState("create");
  const [bookingViewing, setBookingViewing] = useState(null);
  const [activeViewing, setActiveViewing] = useState(null);
  const [viewingBusy, setViewingBusy] = useState(false);
  const [viewingError, setViewingError] = useState(null);
  const viewingLoadGeneration = useRef(0);

  // Staff Support / Glitch reporting state
  const [showStaffModal, setShowStaffModal] = useState(false);
  const [staffCategory, setStaffCategory] = useState("glitch");
  const [staffMessage, setStaffMessage] = useState("");
  const [staffSubmitting, setStaffSubmitting] = useState(false);
  const [staffSuccess, setStaffSuccess] = useState(false);

  // A-043 — downloading your own copy. `downloadState` is one of
  // idle | working | done, so the button can say what it is doing without a
  // second boolean that can disagree with the first.
  const [downloadState, setDownloadState] = useState("idle");
  const [downloadError, setDownloadError] = useState(null);

  // A-045 — reporting a problem, and seeing what happened to the report.
  // `disputeLoad` is the four-state machine for the banner: loading | ready |
  // error. `dispute` is null when there is none, which is the empty state —
  // deliberately distinct from "we have not looked yet", because rendering
  // "no dispute" while still loading tells someone their report vanished.
  const [dispute, setDispute] = useState(null);
  const [disputeLoad, setDisputeLoad] = useState("loading");
  const [disputeNotice, setDisputeNotice] = useState("");
  const [showDisputeModal, setShowDisputeModal] = useState(false);
  const [disputeReason, setDisputeReason] = useState("");
  const [disputeDetails, setDisputeDetails] = useState("");
  const [disputeSubmitting, setDisputeSubmitting] = useState(false);
  const [disputeError, setDisputeError] = useState(null);

  const [showConfirmHandshake, setShowConfirmHandshake] = useState(false);
  const [showDealFile, setShowDealFile] = useState(false);
  const [vaultNotice, setVaultNotice] = useState(false);
  const [isPitchExpanded, setIsPitchExpanded] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const [refreshedAttachmentUrls, setRefreshedAttachmentUrls] = useState({});
  const attemptedAttachmentRefreshRef = useRef(new Set());
  const [handshakeBusy, setHandshakeBusy] = useState(false);
  const [pendingBusy, setPendingBusy] = useState(false);
  const [expandedTrustDealId, setExpandedTrustDealId] = useState(null);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const recordingDurationRef = useRef(0);
  const stopVoiceRecordingRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recordingTimerRef = useRef(null);
  const mediaStreamRef = useRef(null);

  const transcriptRef = useRef(null);
  const composerRef = useRef(null);
  const fileInputRef = useRef(null);
  const overlayDialogRef = useRef(null);
  const [portalMounted, setPortalMounted] = useState(false);

  useEffect(() => {
    setPortalMounted(true);
  }, []);

  const anyChatOverlayOpen =
    showConfirmHandshake ||
    showConfirmClose ||
    showStaffModal ||
    showConfirmReport ||
    showConfirmBlock ||
    showDisputeModal;

  const closeActiveChatOverlay = useCallback(() => {
    if (handshakeBusy || blockBusy || staffSubmitting || disputeSubmitting) return;
    setShowConfirmHandshake(false);
    setShowConfirmClose(false);
    setShowStaffModal(false);
    setShowConfirmReport(false);
    setShowConfirmBlock(false);
    setShowDisputeModal(false);
    setDisputeError(null);
  }, [handshakeBusy, blockBusy, staffSubmitting, disputeSubmitting]);

  useModalDialog(overlayDialogRef, {
    active: anyChatOverlayOpen,
    onClose: closeActiveChatOverlay,
  });

  // Contact details stay masked in the transcript until BOTH sides have signed
  // the two-sided handshake (/api/deals/handshake, ACQ-03). `handshakeState`
  // is set to 'linked' only by a successful server response -- never
  // optimistically, or the shield would lift on a request that failed.
  const contactRevealed = deal.handshakeState === "linked" || deal.contactRevealed === true || openGateContactRevealed(deal);

  const closed = bucketOfDeal(deal) === "closed";
  const composerDisabled = closed || loading || Boolean(loadError) || drafting;
  const hasOpenViewing = activeViewing && ["pending", "confirmed"].includes(activeViewing.status);
  // A-144 §10.10: pending AND invited are both waiting — neither side types
  // before acceptance. (Invited used to render the full composer while the
  // server now refuses the post, so without this the broker got a composer
  // that always fails.) The invite sender is the owner, not the buyer.
  const isWaiting = deal.status === "pending" || deal.status === "invited";
  const sentPitch = isOutgoingBrokerPitch(deal);
  const sentInvitation = deal.status === "invited" && deal.myRole === "owner";
  const isRequestSender = deal.status === "invited"
    ? sentInvitation
    : sentPitch || viewerIsRequestSender(deal.myRole);

  const mapMessage = useCallback((m, currentUserId) => {
    const attachment = decodeAttachment(m.body);
    return {
      id: m.id,
      sender: m.sender_id === currentUserId ? "me" : m.sender_role,
      body: attachment ? "" : m.body,
      timestamp: m.created_at,
      attachments: attachment ? [attachment] : [],
    };
  }, []);

  const loadMessages = useCallback(async (signal) => {
    setLoading(true);
    setLoadError(null);
    try {
      const { token, mockOwnerId, userId } = await resolveAuth();
      if (signal.aborted) return;
      if (!userId) {
        setLoadError("Please log in to view this conversation.");
        return;
      }
      setMyUserId(userId);
      const qs = mockOwnerId ? `?mockOwnerId=${mockOwnerId}` : "";
      const res = await fetch(`/api/deals/${deal.id}/messages${qs}`, { headers: authHeaders(token), signal });
      const data = await res.json();
      if (signal.aborted) return;
      if (!res.ok || !Array.isArray(data?.messages)) {
        setLoadError(typeof data?.error === "string" && data.error.trim() ? data.error : "Couldn't load this conversation.");
        return;
      }
      setMessages(data.messages.map((m) => mapMessage(m, userId)));

      // Mark incoming messages read now that the conversation is open.
      fetch(`/api/deals/${deal.id}/messages${qs}`, {
        method: "PATCH",
        headers: authHeaders(token),
      }).then(async (response) => {
        if (response.ok && (await response.json())?.success === true) onMessagesRead?.(deal.id);
      }).catch(() => {});
    } catch (err) {
      if (signal.aborted) return;
      console.error("Failed to load messages", err);
      setLoadError("Couldn't load this conversation. Check your connection.");
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [deal.id, mapMessage, onMessagesRead]);

  const loadActiveViewing = useCallback(async () => {
    const generation = ++viewingLoadGeneration.current;
    setViewingError(null);
    try {
      const { userId } = await resolveAuth();
      if (!userId) {
        if (generation === viewingLoadGeneration.current) setActiveViewing(null);
        return;
      }
      const data = await crmFetch("/api/viewing-appointments", { mockUserId: userId });
      if (generation !== viewingLoadGeneration.current) return;
      setActiveViewing(selectCurrentViewing(data.appointments, {
        id: deal.id,
        property_title: deal.property_title,
      }));
    } catch (err) {
      if (generation !== viewingLoadGeneration.current) return;
      console.error("Failed to load the deal's viewing", err);
      setViewingError("Couldn't load the latest viewing details.");
    }
  }, [deal.id, deal.property_title]);

  useEffect(() => {
    const controller = new AbortController();
    loadMessages(controller.signal);
    return () => controller.abort();
  }, [loadMessages, loadAttempt]);

  useEffect(() => {
    loadActiveViewing();
  }, [loadActiveViewing]);

  useEffect(() => {
    const transcript = transcriptRef.current;
    if (transcript) transcript.scrollTop = transcript.scrollHeight;
  }, [messages, isUploading]);

  const sendMessageBody = useCallback(async (body) => {
    const { token, mockOwnerId, userId } = await resolveAuth();
    if (!userId) throw new Error("Please log in to send a message.");
    const res = await fetch(`/api/deals/${deal.id}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(token) },
      body: JSON.stringify({ body, role: deal.myRole || "buyer", mockOwnerId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Couldn't send your message.");
    setMessages((prev) => [...prev, mapMessage(data.message, userId)]);
  }, [deal.id, deal.myRole, mapMessage]);

  const handleSend = async (e) => {
    if (e) e.preventDefault();
    // Checked every closed status, not just 'closed' -- a declined or expired
    // thread let the message through to the API and got a 4xx back.
    if (!input.trim() || composerDisabled || isSubmitting) return;

    setIsSubmitting(true);
    setSendError(null);
    try {
      await sendMessageBody(input.trim());
      setInput("");
    } catch (err) {
      setSendError(sanitizeError(err, "Couldn't confirm your message. Check the conversation before retrying."));
    } finally {
      setIsSubmitting(false);
      composerRef.current?.focus({ preventScroll: true });
    }
  };

  const handleFileUpload = async (file) => {
    if (!file || composerDisabled) return;
    setUploadError(null);
    setIsUploading(true);

    try {
      const attachment = await uploadAttachment(deal.id, file);
      await sendMessageBody(encodeAttachment(attachment));
    } catch (err) {
      setUploadError(sanitizeError(err, "Upload failed. Please try again."));
      setTimeout(() => setUploadError(null), 5000);
    } finally {
      setIsUploading(false);
    }
  };

  const onFileChange = (e) => {
    if (e.target.files && e.target.files.length > 0) {
      handleFileUpload(e.target.files[0]);
    }
    // reset input
    e.target.value = null;
  };

  const onDragOver = (e) => {
    e.preventDefault();
    if (!composerDisabled) setIsDragging(true);
  };

  const onDragLeave = (e) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const onDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (!composerDisabled && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFileUpload(e.dataTransfer.files[0]);
    }
  };

  // Cleanup audio tracks and interval on unmount
  useEffect(() => {
    return () => {
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  const cancelVoiceRecording = useCallback(() => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.ondataavailable = null;
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stop();
      } catch {}
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    audioChunksRef.current = [];
    setIsRecording(false);
    setRecordingDuration(0);
    recordingDurationRef.current = 0;
  }, []);

  const stopVoiceRecording = useCallback((shouldSend = true) => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }

    const recorder = mediaRecorderRef.current;
    const finalDuration = recordingDurationRef.current;

    if (!recorder || recorder.state === "inactive") {
      cancelVoiceRecording();
      return;
    }

    recorder.onstop = async () => {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
      }

      if (!shouldSend) {
        audioChunksRef.current = [];
        setIsRecording(false);
        setRecordingDuration(0);
        recordingDurationRef.current = 0;
        return;
      }

      const chunks = audioChunksRef.current;
      if (!chunks || chunks.length === 0) {
        setIsRecording(false);
        setRecordingDuration(0);
        recordingDurationRef.current = 0;
        return;
      }

      const mimeType = recorder.mimeType || "audio/webm";
      const audioBlob = new Blob(chunks, { type: mimeType });
      const ext = mimeType.includes("mp4") ? "mp4" : mimeType.includes("ogg") ? "ogg" : "webm";
      const fileName = `voice-memo-${Date.now()}.${ext}`;
      const audioFile = new File([audioBlob], fileName, { type: mimeType });

      setIsRecording(false);
      setRecordingDuration(0);
      recordingDurationRef.current = 0;
      setIsUploading(true);

      try {
        const attachment = await uploadAttachment(deal.id, audioFile, {
          isVoiceNote: true,
          duration: Math.max(1, finalDuration),
        });
        await sendMessageBody(encodeAttachment(attachment));
      } catch (err) {
        setUploadError(sanitizeError(err, "Failed to upload voice memo."));
        setTimeout(() => setUploadError(null), 5000);
      } finally {
        setIsUploading(false);
      }
    };

    try {
      recorder.stop();
    } catch {
      cancelVoiceRecording();
    }
  }, [cancelVoiceRecording, deal.id, sendMessageBody]);

  useEffect(() => {
    stopVoiceRecordingRef.current = stopVoiceRecording;
  }, [stopVoiceRecording]);

  const startVoiceRecording = async () => {
    if (composerDisabled || isSubmitting || isUploading || isRecording) return;
    setUploadError(null);

    if (typeof window === "undefined" || !navigator?.mediaDevices?.getUserMedia) {
      setUploadError("Voice recording is not supported in this browser environment.");
      setTimeout(() => setUploadError(null), 5000);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      const mimeTypes = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/ogg;codecs=opus",
        "audio/mp4",
        "audio/aac",
      ];
      let selectedMimeType = "";
      for (const mime of mimeTypes) {
        if (typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(mime)) {
          selectedMimeType = mime;
          break;
        }
      }

      const recorderOptions = selectedMimeType
        ? { mimeType: selectedMimeType, audioBitsPerSecond: 24000 }
        : { audioBitsPerSecond: 24000 };

      const recorder = new MediaRecorder(stream, recorderOptions);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      recorder.start(250);
      setIsRecording(true);
      setRecordingDuration(0);
      recordingDurationRef.current = 0;

      const startTime = Date.now();
      recordingTimerRef.current = setInterval(() => {
        const elapsed = Math.floor((Date.now() - startTime) / 1000);
        if (elapsed >= 60) {
          recordingDurationRef.current = 60;
          setRecordingDuration(60);
          stopVoiceRecordingRef.current?.(true);
        } else {
          recordingDurationRef.current = elapsed;
          setRecordingDuration(elapsed);
        }
      }, 500);
    } catch (err) {
      console.warn("Microphone access error:", err);
      setUploadError("Could not access microphone. Please check browser permissions.");
      setTimeout(() => setUploadError(null), 5000);
      setIsRecording(false);
    }
  };

  // Both of these used to fire-and-forget: the response was never inspected,
  // so a rejected close still painted the thread closed in the UI. The user
  // walks away believing they ended a conversation that is still open, and the
  // other party keeps messaging into it.
  const handleEndConversation = async () => {
    try {
      const { token, mockOwnerId } = await resolveAuth();
      const res = await fetch(`/api/deals/${deal.id}/close`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders(token) },
        body: JSON.stringify({ mockOwnerId, reason: closeReason, note: closeNote }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Couldn't close this conversation.");
      }
      try {
        await sendMessageBody(`[SYSTEM] Deal Room concluded. Reason: ${closeReason}${closeNote ? ` (${closeNote})` : ""}`);
      } catch {}
      onCloseDeal(deal.id);
      setShowConfirmClose(false);
    } catch (err) {
      setUploadError(sanitizeError(err, "Couldn't close this conversation."));
      setTimeout(() => setUploadError(null), 5000);
      setShowConfirmClose(false);
    }
  };

  // ── A-043. Download your own copy of this conversation ──
  //
  // A plain <a href> cannot be used: the export route is authenticated by a
  // Bearer token that only this component can attach. So the file is fetched,
  // turned into a blob, and handed to a synthetic anchor. The object URL is
  // revoked immediately after — leaving it alive pins the whole transcript in
  // memory for as long as the tab is open.
  const handleDownloadCopy = async () => {
    setDownloadError(null);
    setDownloadState("working");
    let objectUrl = null;
    try {
      const { token, mockOwnerId, userId } = await resolveAuth();
      if (!userId) throw new Error("Please log in to download this conversation.");
      const qs = mockOwnerId ? `?mockOwnerId=${mockOwnerId}` : "";
      const res = await fetch(`/api/deals/${deal.id}/export${qs}`, {
        headers: authHeaders(token),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Couldn't prepare your copy.");
      }
      // The server names the file; the browser only needs to be told to save
      // it. Parsing the name out of Content-Disposition keeps one namer.
      const disposition = res.headers.get("Content-Disposition") || "";
      const named = /filename="?([^"]+)"?/.exec(disposition);
      const blob = await res.blob();
      objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = named?.[1] || `scoutit-conversation-${deal.id}.txt`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setDownloadState("done");
    } catch (err) {
      setDownloadState("idle");
      setDownloadError(sanitizeError(err, "Couldn't prepare your copy. Please try again."));
      setTimeout(() => setDownloadError(null), 6000);
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  };

  // ── A-045. Report a problem, and see what came of it ──
  //
  // A-041 built the filing route and nothing called it, so in practice nobody
  // could file (Rule 13). These two functions are that missing caller.
  const loadDispute = useCallback(async () => {
    setDisputeLoad("loading");
    try {
      const { token, mockOwnerId, userId } = await resolveAuth();
      if (!userId) {
        setDisputeLoad("error");
        return;
      }
      const qs = mockOwnerId ? `?mockOwnerId=${mockOwnerId}` : "";
      const res = await fetch(`/api/deals/${deal.id}/dispute${qs}`, {
        headers: authHeaders(token),
      });
      if (!res.ok) {
        setDisputeLoad("error");
        return;
      }
      const data = await res.json();
      setDispute(data.dispute || null);
      setDisputeLoad("ready");
    } catch {
      // A failed status read must never look like "no dispute exists".
      setDisputeLoad("error");
    }
  }, [deal.id]);

  useEffect(() => {
    loadDispute();
  }, [loadDispute]);

  const submitDispute = async (e) => {
    if (e) e.preventDefault();
    if (!disputeReason || disputeSubmitting) return;
    setDisputeSubmitting(true);
    setDisputeError(null);
    try {
      const { token, mockOwnerId, userId } = await resolveAuth();
      if (!userId) throw new Error("Please log in to report a problem.");
      const res = await fetch(`/api/deals/${deal.id}/dispute`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders(token) },
        body: JSON.stringify({
          reason: disputeReason,
          details: disputeDetails.trim() || undefined,
          mockOwnerId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't send your report.");
      setDisputeNotice(data.historyPurged ? data.message : "");
      // Re-read rather than trusting the POST's echo: the banner must show what
      // the database actually holds, including the case where a hold already
      // existed and this filing joined it instead of creating one.
      await loadDispute();
      setShowDisputeModal(false);
      setDisputeReason("");
      setDisputeDetails("");
    } catch (err) {
      setDisputeError(sanitizeError(err, "Couldn't send your report. Please try again."));
    } finally {
      setDisputeSubmitting(false);
    }
  };

  // A-103: Report & Unmatch files a dispute hold at report time through the
  // A-041 producer — previously it only stamped `reported`, writing no
  // `deal_disputes` row, so the thread was invisible to the staff queue the
  // dispute-modal path feeds (retained + invisible). Filing places the hold
  // immediately, surfaces the case in Mission Control's disputes queue, and
  // exempts the thread from the purge until review closes. The ground is
  // `other` with its provenance stated: Report & Unmatch offers no ground
  // picker, and inventing a specific ground would be a claim nobody made.
  // Fail-closed: if the hold cannot be placed, the report is NOT marked —
  // a `reported` thread with no hold is the evidence vacuum this closes.
  const handleReportConversation = async () => {
    try {
      const { token, mockOwnerId } = await resolveAuth();
      const filing = await fetch(`/api/deals/${deal.id}/dispute`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders(token) },
        body: JSON.stringify({
          reason: "other",
          details:
            "Filed automatically when the participant chose Report & Unmatch; no specific ground was selected.",
          mockOwnerId,
        }),
      });
      if (!filing.ok) {
        const data = await filing.json().catch(() => ({}));
        throw new Error(data.error || "Couldn't protect this conversation for review.");
      }
      const res = await fetch(`/api/deals/${deal.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders(token) },
        body: JSON.stringify({ status: "reported", mockOwnerId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Couldn't submit this report.");
      }
      if (blockAlsoInReport && deal.otherPartyId) {
        await fetch("/api/user/blocks", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders(token) },
          body: JSON.stringify({ blockedId: deal.otherPartyId }),
        }).catch(() => {});
      }
      await loadDispute();
      onCloseDeal(deal.id, "reported");
      setShowConfirmReport(false);
    } catch (err) {
      setUploadError(sanitizeError(err, "Couldn't submit this report."));
      setTimeout(() => setUploadError(null), 5000);
      setShowConfirmReport(false);
    }
  };

  const handleBlockCounterparty = async () => {
    if (!deal.otherPartyId) {
      setUploadError("Could not determine counterparty account to block.");
      setTimeout(() => setUploadError(null), 5000);
      return;
    }
    setBlockBusy(true);
    try {
      const { token } = await resolveAuth();
      const res = await fetch("/api/user/blocks", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders(token) },
        body: JSON.stringify({ blockedId: deal.otherPartyId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to block account.");
      }
      setShowConfirmBlock(false);
      if (!closed) {
        onCloseDeal(deal.id, "closed");
      }
    } catch (err) {
      setUploadError(sanitizeError(err, "Failed to block counterparty."));
      setTimeout(() => setUploadError(null), 5000);
    } finally {
      setBlockBusy(false);
    }
  };

  // Two-sided handshake -- the ONLY thing that reveals contact details.
  const signHandshake = async () => {
    setHandshakeBusy(true);
    setUploadError(null);
    try {
      const { token, mockOwnerId } = await resolveAuth();
      const res = await fetch("/api/deals/handshake", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders(token) },
        body: JSON.stringify({ dealId: deal.id, action: "sign", mockOwnerId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Couldn't complete the handshake.");
      if (data.status === "accepted" || data.status === "complete" || data.status === "completed") {
        onAcceptHandshake?.(deal.id, data);
      } else {
        onOfferHandshake?.(deal.id, data);
      }
    } catch (err) {
      setUploadError(sanitizeError(err, "Couldn't complete the handshake."));
      setTimeout(() => setUploadError(null), 5000);
    } finally {
      setHandshakeBusy(false);
      setShowConfirmHandshake(false);
    }
  };

  const updateViewingStatus = async (status) => {
    if (!activeViewing?.id || viewingBusy) return;
    setViewingBusy(true);
    setViewingError(null);
    try {
      const { id, updatedAt } = activeViewing;
      const { appointment } = await crmFetch(`/api/viewing-appointments/${id}`, {
        method: "PATCH",
        mockUserId: myUserId,
        body: { status, expectedUpdatedAt: updatedAt },
      });
      viewingLoadGeneration.current += 1;
      setActiveViewing((current) => current?.id === id && current.updatedAt === updatedAt
        ? { ...current, status: appointment.status, updatedAt: appointment.updated_at }
        : current);
      window.dispatchEvent(new Event("calendar:refresh"));

      const notice = status === "confirmed"
        ? "[SYSTEM] Viewing accepted. The appointment is confirmed in ScoutIt Calendar."
        : "[SYSTEM] Viewing cancelled. The appointment was removed from the active schedule.";
      try {
        await sendMessageBody(notice);
      } catch (messageError) {
        console.error("Appointment updated but its conversation notice failed", messageError);
        setViewingError(
          `The viewing is ${status}, but the conversation notice could not be posted. CRM and Calendar are already correct.`,
        );
      }
    } catch (err) {
      if (err.status === 409) {
        await loadActiveViewing();
        setViewingError(err.message);
      } else {
        setViewingError(sanitizeError(err, "Couldn't update this viewing."));
      }
    } finally {
      setViewingBusy(false);
    }
  };

  const acceptViewing = () => updateViewingStatus("confirmed");
  const cancelViewing = () => updateViewingStatus("cancelled");

  const openViewingPicker = (mode = "create") => {
    setBookingMode(mode);
    setBookingViewing(mode === "reschedule" ? activeViewing : null);
    setShowBookingModal(true);
  };

  const rescheduleViewing = () => {
    if (!activeViewing?.id) {
      setViewingError("No active viewing is available to move. Refresh the deal room or request a new viewing.");
      return;
    }
    openViewingPicker("reschedule");
  };

  const handleViewingScheduled = async (appointment) => {
    const wasReschedule = bookingMode === "reschedule";
    const normalized = normalizeViewingAppointment(appointment, deal, {
      isHost: wasReschedule ? bookingViewing?.isHost : false,
      meetLink: bookingViewing?.meetLink,
      durationMinutes: bookingViewing?.durationMinutes,
    });
    viewingLoadGeneration.current += 1;
    setActiveViewing(normalized);
    setShowBookingModal(false);
    setViewingError(null);
    window.dispatchEvent(new Event("calendar:refresh"));

    const when = new Date(normalized.scheduledAt).toLocaleString();
    const notice = wasReschedule
      ? `[SYSTEM] Reschedule requested for: ${when}. This time came from the host's live availability.`
      : `[SYSTEM] I have requested a live viewing for: ${when}`;
    try {
      await sendMessageBody(notice);
    } catch (err) {
      console.error("Viewing saved but its conversation notice failed", err);
      setViewingError(
        "The viewing is saved in CRM and Calendar, but the conversation notice could not be posted.",
      );
    }
  };

  const submitStaffSupport = async (e) => {
    if (e) e.preventDefault();
    if (!staffMessage.trim()) return;
    setStaffSubmitting(true);
    try {
      const ticketId = Math.random().toString(36).substring(2, 8).toUpperCase();
      await reportError({
        kind: `deal_room_${staffCategory}`,
        message: staffMessage.trim(),
        context: {
          dealId: deal.id,
          propertyTitle: deal.property_title,
          otherParty: deal.other_party,
          ticketId,
          role: deal.myRole || "user"
        }
      });
      await sendMessageBody(`[SYSTEM] 🛡️ Staff Support Incident #SR-${ticketId} logged. Mission Control operators have been alerted to review this room.`);
      setStaffSuccess(true);
      setStaffMessage("");
      setTimeout(() => {
        setStaffSuccess(false);
        setShowStaffModal(false);
      }, 2200);
    } catch (err) {
      setUploadError(sanitizeError(err, "Couldn't submit staff support ticket."));
      setTimeout(() => setUploadError(null), 5000);
    } finally {
      setStaffSubmitting(false);
    }
  };

  // Honest blank: no fabricated 14-day default. A deal with no expires_at
  // simply doesn't get a countdown, because we don't know one.
  const msLeft = deal.expires_at ? new Date(deal.expires_at) - new Date() : null;
  const daysLeft = msLeft === null ? null : Math.max(0, Math.ceil(msLeft / (1000 * 60 * 60 * 24)));

  const refreshAttachmentUrl = useCallback(async (att) => {
    if (!att?.path || !deal.id) return;
    if (attemptedAttachmentRefreshRef.current.has(att.path)) return;
    attemptedAttachmentRefreshRef.current.add(att.path);
    try {
      const { token, mockOwnerId } = await resolveAuth();
      const signedUrl = await getAttachmentSignedUrl(deal.id, att.path, { token, mockOwnerId });
      if (signedUrl) {
        setRefreshedAttachmentUrls((prev) =>
          prev[att.path] === signedUrl ? prev : { ...prev, [att.path]: signedUrl }
        );
      }
    } catch {
      // Keep original URL or allow click fallback to surface any error
    }
  }, [deal.id]);

  useEffect(() => {
    attemptedAttachmentRefreshRef.current.clear();
    setRefreshedAttachmentUrls({});
  }, [deal.id]);

  useEffect(() => {
    const staleThresholdMs = 45 * 60 * 1000;
    const now = Date.now();
    for (const msg of messages) {
      const sentAt = msg?.timestamp ? Date.parse(msg.timestamp) : NaN;
      const isAged = !Number.isFinite(sentAt) || now - sentAt > staleThresholdMs;
      if (!isAged || !Array.isArray(msg?.attachments)) continue;
      for (const att of msg.attachments) {
        if (att?.path && !attemptedAttachmentRefreshRef.current.has(att.path)) {
          refreshAttachmentUrl(att);
        }
      }
    }
  }, [messages, refreshAttachmentUrl]);

  const handleOpenAttachment = async (e, att) => {
    if (!att?.path) return;
    e.preventDefault();
    try {
      const { token, mockOwnerId } = await resolveAuth();
      const signedUrl = await getAttachmentSignedUrl(deal.id, att.path, { token, mockOwnerId });
      setRefreshedAttachmentUrls((prev) =>
        prev[att.path] === signedUrl ? prev : { ...prev, [att.path]: signedUrl }
      );
      window.open(signedUrl, "_blank", "noopener,noreferrer");
    } catch (err) {
      if (att.url) {
        window.open(att.url, "_blank", "noopener,noreferrer");
      } else {
        setUploadError(sanitizeError(err, "Couldn't open attachment."));
        setTimeout(() => setUploadError(null), 5000);
      }
    }
  };

  const renderAttachment = (att) => {
    const resolvedUrl = (att.path && refreshedAttachmentUrls[att.path]) || att.url;
    if (att.isVoiceNote || (att.type && att.type.startsWith('audio/'))) {
      return (
        <VoiceNotePlayer
          key={resolvedUrl}
          src={resolvedUrl}
          name={att.name || "Voice Memo"}
          duration={att.duration}
          size={att.size}
          className="mt-2"
        />
      );
    }
    if (att.type && att.type.startsWith('image/')) {
      return (
        <a href={resolvedUrl} onClick={(e) => handleOpenAttachment(e, att)} target="_blank" rel="noopener noreferrer" className="block mt-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={resolvedUrl}
            alt={att.name || "Chat image attachment"}
            width={200}
            height={200}
            loading="lazy"
            decoding="async"
            onError={() => refreshAttachmentUrl(att)}
            className="max-w-[200px] max-h-[200px] rounded object-cover border border-surface-variant hover:opacity-90 transition-opacity"
          />
        </a>
      );
    }
    if (att.type && att.type.startsWith('video/')) {
      return (
        <video
          src={resolvedUrl}
          controls
          onError={() => refreshAttachmentUrl(att)}
          className="max-w-[250px] max-h-[250px] rounded mt-2 border border-white/10"
        />
      );
    }
    if (att.type === 'application/pdf') {
      return (
        <a href={resolvedUrl} onClick={(e) => handleOpenAttachment(e, att)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 mt-2 p-2 bg-surface-alt/60 rounded border border-surface-variant hover:bg-surface-alt transition">
          <FileText size={18} className="text-error shrink-0" aria-hidden="true" />
          <div className="flex flex-col overflow-hidden">
            <span className="text-xs truncate font-working-title">{att.name}</span>
            <span className="text-[12px] text-text-muted">{(att.size / 1024 / 1024).toFixed(1)} MB</span>
          </div>
        </a>
      );
    }
    return null;
  };

  // ── WAITING GATE (NEW_IDEAS.md §38.3, State 1) ────────────────────────
  //
  // A pending Connect request is NOT a conversation yet, and this component
  // used to render one anyway: full transcript, live composer, file upload,
  // AI counter-offer, booking, and the counterparty's real name in the
  // header. That handed the recipient the sender's identity before they had
  // accepted anything -- the precise thing §35 promises buyers it will not do.
  //
  // Recipient sees intent and role only. Sender sees a locked receipt.
  // Nobody types into a thread the other side hasn't opted into.
  const rawMyRole = String(deal.myRole || "").trim().toLowerCase();
  const recipientLensBadge =
    deal.intentBadge ||
    (rawMyRole === "owner"
      ? "For Owner · Property Inquiry"
      : rawMyRole === "broker" || rawMyRole === "salesperson"
        ? "For Broker · Mandate / Inquiry"
        : rawMyRole === "photographer"
          ? "Needs Photographer · Layer 4"
          : rawMyRole === "designer"
            ? "Needs Designer · Layer 4"
            : rawMyRole === "researcher"
              ? "Needs Researcher · Layer 4"
              : rawMyRole === "provider"
                ? "Needs Creator · Layer 4"
                : rawMyRole === "operator"
                  ? "Property · Requires Operator"
                  : rawMyRole === "buyer" || rawMyRole === "seeker"
                    ? "Your Seeker Inquiry"
                    : null);

  if (isWaiting) {
    const sentAt = deal.created_at || deal.createdAt;
    const sentLabel = sentAt ? new Date(sentAt).toLocaleString() : null;

    return (
      <div className="flex flex-col h-full overflow-y-auto bg-gradient-to-b from-background to-surface p-4 sm:p-6">
        {backButton}
        <div className="w-full max-w-md mx-auto my-auto bg-surface border border-gold-accent/30 rounded-xl p-5 sm:p-6">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-block text-[12px] font-mono uppercase tracking-widest text-gold-bright bg-gold-accent/15 border border-gold-accent/40 px-2 py-1 rounded">
              {isRequestSender ? "Waiting for a reply" : "Connect request"}
            </span>
            {recipientLensBadge && (
              <span className="inline-block text-[12px] font-mono uppercase tracking-wider text-gold-accent bg-surface-alt border border-gold-accent/35 px-2 py-1 rounded">
                {sentPitch ? "Your broker pitch" : sentInvitation ? "Your invitation" : recipientLensBadge}
              </span>
            )}
            {deal.open_gate_inbound && (
              <span className="inline-block text-[12px] font-mono uppercase tracking-wider text-gold-bright bg-gold-accent/15 border border-gold-accent/40 px-2 py-1 rounded">
                Open Gate · Free Inbound
              </span>
            )}
          </div>

          <h3 className="font-headline-editorial text-xl sm:text-2xl text-on-surface mt-4 mb-1 break-words">
            {deal.property_title}
          </h3>
          {deal.intentSummary && (
            <p className="text-xs text-gold-accent font-medium mb-1.5 break-words">
              {deal.intentSummary}
            </p>
          )}

          {/* Identity is withheld from the recipient until they accept. The
              sender already knows who they contacted, so they keep the name.
              A-148: an explicitly anonymous send reads "Anonymous" rather than
              the role, while public non-anonymous senders show their profile name. */}
          <p className="text-xs text-text-secondary font-mono uppercase tracking-wider break-words [overflow-wrap:anywhere]">
            {isRequestSender
              ? deal.other_party
              : deal.other_party === ANONYMOUS_CONNECT_LABEL
                ? "Anonymous · name revealed on accept"
                : deal.identityRevealed && deal.other_party && deal.other_party !== deal.otherPartyRole
                  ? `${deal.other_party} · Public profile`
                  : `From a verified ${deal.otherPartyRole || "Seeker"} · name revealed on accept`}
          </p>

          {!isRequestSender && deal.otherPartyTrust && (() => {
            const trust = deal.otherPartyTrust;
            const vectors = trust.vectorAverages;
            const showTrustVectors = expandedTrustDealId === deal.id;
            const txCount = Number(trust.verifiedTransactions || 0);
            const hasVectors =
              !trust.isHonestBlank &&
              vectors &&
              typeof vectors === "object" &&
              (vectors.payment_punctuality !== undefined || vectors.communication_conduct !== undefined);

            return (
              <div className="mt-4 rounded-lg border border-gold-accent/35 bg-gold-accent/10 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                    <span className="font-bold text-gold-bright">
                      {trust.displayBadge || "[First-Time Verified Seeker]"}
                    </span>
                    <span className="text-on-surface tabular-nums">
                      {trust.isHonestBlank || trust.compositeScore === null
                        ? "New Seeker (Neutral)"
                        : `${Number(trust.compositeScore).toFixed(1)} / 100`}
                    </span>
                    <span className="text-text-secondary tabular-nums">
                      · {txCount} Verified {txCount === 1 ? "Closure" : "Closures"}
                    </span>
                    {trust.isPrcVerified && (
                      <span className="rounded border border-gold-accent/40 px-2 py-0.5 text-xs uppercase text-gold-accent">
                        PRC Verified
                      </span>
                    )}
                  </div>
                  {hasVectors && (
                    <button
                      type="button"
                      onClick={() => setExpandedTrustDealId((prev) => (prev === deal.id ? null : deal.id))}
                      className="min-h-11 px-2 font-mono text-xs text-gold-accent underline hover:text-gold-bright transition cursor-pointer"
                    >
                      {showTrustVectors ? "Hide 4 scores" : "Show 4 scores"}
                    </button>
                  )}
                </div>

                {trust.isHonestBlank ? (
                  <p className="text-xs text-text-secondary leading-relaxed">
                    Honest Blank protection: new members are never penalized with a 0/5 score.
                  </p>
                ) : (
                  showTrustVectors &&
                  hasVectors && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-2 border-t border-gold-accent/25 font-mono text-xs text-text-secondary tabular-nums">
                      <span>Payment: <strong className="text-on-surface">{vectors.payment_punctuality ?? "-"} / 5</strong></span>
                      <span>Space Care: <strong className="text-on-surface">{vectors.space_care_maintenance ?? "-"} / 5</strong></span>
                      <span>Conduct: <strong className="text-on-surface">{vectors.communication_conduct ?? "-"} / 5</strong></span>
                      <span>Rules: <strong className="text-on-surface">{vectors.lease_covenant_adherence ?? "-"} / 5</strong></span>
                    </div>
                  )
                )}
              </div>
            );
          })()}

          {deal.pitch_message && (
            <div className="mt-5 border-l-2 border-gold-accent/30 pl-4">
              <p className="text-[12px] font-mono uppercase tracking-widest text-text-muted mb-1">
                Their message
              </p>
              <p className="text-sm text-text-primary whitespace-pre-wrap break-words">
                {/* Masked: a pre-acceptance intro is the obvious place to
                    smuggle a number and skip the handshake entirely. */}
                {maskContactDetails(deal.pitch_message, false)}
              </p>
            </div>
          )}

          {sentLabel && (
            <p className="text-[12px] font-mono uppercase tracking-widest text-text-muted mt-5">
              Sent {sentLabel}
            </p>
          )}

          {/* §40.15 — the owner's instruction was that users be TOLD the rule,
              not discover it when a request moves or disappears. This states
              the next step and the deadline in plain language, and returns
              null (rendering nothing) when the timing isn't known rather than
              printing a fabricated date. */}
          {(() => {
            const notice = lifecycleNotice({
              archivedAt: deal.archived_at,
              resetAt: deal.pending_clock_reset_at,
            });
            if (!notice) return null;
            return (
              <div className={`mt-4 rounded-lg border px-3 py-2.5 ${
                deal.archived_at
                  ? "bg-white/[0.03] border-white/15"
                  : "bg-gold-accent/5 border-gold-accent/20"
              }`}>
                <p className="text-[12px] leading-relaxed text-text-secondary">
                  {deal.archived_at ? "📥 " : "⏳ "}{notice}
                </p>
              </div>
            );
          })()}

          {/* Reopening resets both clocks. Offered to BOTH sides: the
              recipient reopens because they finally have time, the sender to
              keep a lead alive with someone they know is slow. Neither can
              abuse it — reopening buys attention, not money. */}
          {deal.archived_at && (
            <button
              onClick={async () => {
                setPendingBusy(true);
                await onUnarchive?.(deal.id);
                setPendingBusy(false);
              }}
              disabled={pendingBusy || !onUnarchive}
              className="mt-3 w-full min-h-11 py-2.5 rounded-lg border border-gold-accent/50 text-gold-accent font-mono text-[12px] uppercase tracking-widest hover:bg-gold-accent/10 transition disabled:opacity-50"
            >
              {pendingBusy ? "Working…" : "Reopen request"}
            </button>
          )}
          {deal.archived_at && !deal.pending_clock_reset_at && (
            <p className="mt-2 text-xs text-text-secondary">Reopening restarts the 30-day clock.</p>
          )}

          <div className="h-px bg-surface-variant my-5" />

          {sentInvitation ? (
            <p className="text-sm text-text-secondary">
              You invited this broker to represent your property. Chat opens if they accept.
            </p>
          ) : isRequestSender ? (
            <>
              <p className="mb-3 text-sm text-text-secondary">
                Withdrawing closes the request for both of you.
                {!deal.open_gate_inbound && " Your spent Connect is not returned."}
              </p>
              <button
                onClick={async () => {
                  setPendingBusy(true);
                  await onWithdrawRequest?.(deal.id);
                  setPendingBusy(false);
                }}
                disabled={pendingBusy || !onWithdrawRequest}
                className="w-full py-3 rounded-lg border border-white/15 text-text-secondary font-mono text-xs uppercase tracking-widest hover:text-on-surface hover:border-white/30 transition disabled:opacity-50"
              >
                {pendingBusy ? "Working…" : sentPitch ? "Withdraw pitch" : "Withdraw request"}
              </button>
            </>
          ) : (
            <>
              <p className="mb-3 text-sm text-text-secondary">
                Accepting opens the chat. Declining closes the request and notifies the sender.
                {!deal.open_gate_inbound && " Their spent Connect is not returned."}
              </p>
              {/* A-134 — an owner accepting a broker is handing over how the
                  listing is run, with no veto afterwards. Said before the click. */}
              {deal.otherPartyRole === "Broker" && (
                <p className="text-sm text-text-secondary mb-5">{DELEGATION_ACCEPT_NOTICE}</p>
              )}
              {/* Stacked on mobile: two side-by-side buttons at 375px put an
                  irreversible Decline a thumb-slip away from Accept. */}
              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  onClick={async () => {
                    setPendingBusy(true);
                    await onAcceptRequest?.(deal.id);
                    setPendingBusy(false);
                  }}
                  disabled={pendingBusy}
                  className="flex-1 py-3 rounded-lg bg-gold-accent text-background font-mono text-xs uppercase tracking-widest font-bold hover:bg-gold-bright transition disabled:opacity-50"
                >
                  {pendingBusy ? "Working…" : "Accept request"}
                </button>
                <button
                  onClick={async () => {
                    setPendingBusy(true);
                    await onDeclineRequest?.(deal.id);
                    setPendingBusy(false);
                  }}
                  disabled={pendingBusy}
                  className="flex-1 py-3 rounded-lg border border-error/50 text-error font-mono text-xs uppercase tracking-widest hover:bg-error/10 transition disabled:opacity-50"
                >
                  Decline
                </button>
              </div>
            </>
          )}

          {uploadError && (
            <p className="mt-4 text-xs text-error">{uploadError}</p>
          )}
        </div>
      </div>
    );
  }

  const threadDetails = [
    recipientLensBadge,
    deal.open_gate_inbound && "Open Gate · Free inbound",
    Number.isFinite(deal.connects_spent) && `${deal.connects_spent} ${deal.connects_spent === 1 ? "Connect" : "Connects"} spent`,
  ].filter(Boolean).join(" · ");
  const conversationActions = [
    !closed && {
      label: contactRevealed ? "Contacts exchanged" : deal.handshakeState === "offered" ? "Accept contact reveal" : "Exchange contacts",
      icon: ContactRound,
      disabled: handshakeBusy || contactRevealed,
      onSelect: deal.handshakeState === "offered" ? signHandshake : () => setShowConfirmHandshake(true),
    },
    !closed && { label: "Lead file", icon: NotebookText, onSelect: () => setShowDealFile(true) },
    {
      label: downloadState === "working" ? "Preparing copy…" : "Download copy",
      icon: Download, onSelect: handleDownloadCopy, disabled: downloadState === "working",
    },
    deal.status === "accepted" && { label: "Vault availability", icon: FolderOpen, onSelect: () => setVaultNotice(true) },
    !closed && { label: "Staff support", icon: Headphones, divider: true, onSelect: () => setShowStaffModal(true) },
    !dispute && { label: "Report a problem", icon: CircleAlert, onSelect: () => setShowDisputeModal(true) },
    !closed && { label: "End conversation", icon: CircleStop, danger: true, divider: true, onSelect: () => setShowConfirmClose(true) },
    !closed && { label: "Block account", icon: Ban, danger: true, onSelect: () => setShowConfirmBlock(true) },
    !closed && { label: "Report and unmatch", icon: Flag, danger: true, onSelect: () => setShowConfirmReport(true) },
  ];

  const draftCounterOffer = async () => {
    setDrafting(true);
    setSendError(null);
    try {
      const { token, mockOwnerId } = await resolveAuth();
      const res = await fetch("/api/ai/counter-offer", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders(token) },
        body: JSON.stringify({
          propertyTitle: deal.property_title || "Property",
          askingPrice: deal.propertyPrice ? `₱ ${deal.propertyPrice.toLocaleString()}` : "asking price",
          offerType: "lease",
          mockOwnerId,
        }),
      });
      const data = await res.json();
      if (!res.ok || typeof data?.suggestion !== "string" || !data.suggestion.trim()) {
        throw new Error("No suggestion");
      }
      setInput((draft) => draft.trim() ? `${draft.trimEnd()} ${data.suggestion}` : data.suggestion);
    } catch {
      setSendError("Couldn’t draft a counter-offer. Try again or write your message.");
    } finally {
      setDrafting(false);
      requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
    }
  };

  return (
    <div
      className="flex flex-col flex-1 min-h-0 relative overflow-y-auto"
      data-scoutit-guide="deal-room-negotiation-panel"
      onDragOver={onDragOver}
      onDragEnter={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >

      {/* Drag overlay */}
      {isDragging && (
        <div className="absolute inset-0 z-50 bg-background/80 backdrop-blur-sm border-2 border-dashed border-gold-accent flex items-center justify-center pointer-events-none">
          <div className="text-center">
            <div className="text-gold-accent text-4xl mb-2">☁️</div>
            <h3 className="font-headline-editorial text-xl text-gold-accent">Drop file to attach</h3>
            <p className="text-xs text-text-secondary">PDFs, Images, or Videos up to 50MB</p>
          </div>
        </div>
      )}

      {/* Handshake confirmation -- a dismissible banner, not a full-screen
          takeover. The overlay had no close affordance and covered the
          transcript, so on mobile the only escape was leaving the thread.
          Copy corrected too: the chat does NOT close on handshake. */}
      {contactRevealed && (
        <div className="bg-success/10 border-b border-success/30 px-4 py-3 flex items-center gap-3">
          <span className="text-xl shrink-0">🛡️</span>
          <p className="text-xs text-success">
            <strong>{openGateContactRevealed(deal) ? "Open Gate accepted." : "Contacts exchanged."}</strong> {openGateContactRevealed(deal) ? "Contact details you share in this conversation are visible to both of you." : "Phone and email are now visible to both of you."}
            This conversation stays open.
          </p>
        </div>
      )}

      {/* Handshake Confirmation Modal */}
      {showConfirmHandshake && portalMounted && createPortal(
        <div
          className="fixed inset-0 z-[1100] backdrop-blur-sm flex overflow-y-auto justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
          style={{ backgroundColor: "var(--modal-scrim)" }}
          onClick={(e) => { if (e.target === e.currentTarget && !handshakeBusy) setShowConfirmHandshake(false); }}
        >
          <div
            ref={overlayDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-handshake-title"
            className="my-auto bg-surface-alt border border-gold-accent/50 p-6 rounded-lg max-w-sm w-full text-center shadow-[0_0_30px_rgba(var(--accent-rgb),0.15)]"
          >
            <h3 id="chat-handshake-title" className="text-xl font-headline-editorial text-gold-accent mb-2">Exchange Contact Info?</h3>
            <p className="text-sm text-text-secondary mb-6">
              This reveals your phone number and email to {deal.other_party}, and theirs to you.
              It takes both sides: nothing is revealed until they agree too. The conversation
              stays open either way.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <button
                type="button"
                disabled={handshakeBusy}
                onClick={() => setShowConfirmHandshake(false)}
                className="min-h-11 px-4 py-2.5 border border-surface-variant text-text-secondary rounded hover:text-on-surface"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={signHandshake}
                disabled={handshakeBusy}
                data-scoutit-guide="deal-handshake-two-sided-signature"
                className="min-h-11 px-4 py-2.5 bg-gold-accent text-background font-bold rounded hover:bg-gold-bright disabled:opacity-50"
              >
                {handshakeBusy ? "Sending…" : "Offer Handshake"}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      <div className="flex shrink-0 items-center border-b border-surface-variant bg-surface/90 px-1 py-2 backdrop-blur-xl md:flex-col md:items-stretch md:gap-3 md:p-4">
        {backButton}
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span aria-hidden="true" className="hidden size-10 shrink-0 items-center justify-center rounded-full border border-gold-accent/25 bg-gold-accent/10 font-mono text-sm uppercase tracking-wider text-gold-accent min-[360px]:flex md:hidden">
            {deal.other_party.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("")}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 truncate text-base font-semibold text-on-surface md:font-headline-editorial md:text-xl" title={deal.other_party}>
                {deal.other_party}
              </h2>
              {threadDetails && (
                <span className="hidden max-w-full rounded border border-gold-accent/30 bg-gold-accent/5 px-2 py-1 font-mono text-xs uppercase tracking-wider text-gold-accent md:inline">
                  {threadDetails}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-text-secondary" title={deal.intentSummary || deal.property_title}>
              {deal.intentSummary || deal.property_title}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center md:gap-2">
          {!closed && !hasOpenViewing && (
            <button
              type="button"
              onClick={() => openViewingPicker("create")}
              aria-label="Request live viewing"
              title="Request live viewing"
              className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-gold-accent transition hover:bg-gold-accent/10 md:rounded-md md:bg-gold-accent md:px-4 md:font-mono md:text-xs md:font-bold md:uppercase md:tracking-wider md:text-background md:hover:bg-gold-bright"
            >
              <CalendarPlus className="md:hidden" size={21} aria-hidden="true" />
              <span className="hidden md:inline">Request live viewing</span>
            </button>
          )}
          <ChatActionMenu label="More actions" icon={Ellipsis} subtitle={threadDetails} actions={conversationActions} />
        </div>
      </div>
      <div className="max-h-[36%] overflow-y-auto custom-scrollbar">
        {vaultNotice && (
          <div role="status" className="flex items-center justify-between gap-3 bg-surface px-4 text-sm text-text-secondary">
            Spatial Vault is unavailable in this conversation.
            <button type="button" className="grid size-11 shrink-0 place-items-center" aria-label="Dismiss vault notice" onClick={() => setVaultNotice(false)}>
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        )}

      <ViewingWorkspaceCard
        appointment={activeViewing}
        busy={viewingBusy}
        onConfirm={acceptViewing}
        onReschedule={rescheduleViewing}
        onCancel={cancelViewing}
      />

      {viewingError && (
        <div role="status" className="border-b border-gold-accent/20 bg-gold-accent/5 px-4 py-2 text-[12px] text-text-secondary">
          {viewingError}{" "}
          <button
            type="button"
            onClick={loadActiveViewing}
            className="font-mono uppercase tracking-wider text-gold-accent underline underline-offset-2"
          >
            Refresh
          </button>
        </div>
      )}

      {/* A-043 download failure. Its own line rather than the shared upload
          banner: a failed download and a failed upload need different words,
          and reusing one banner is how "Upload failed" ends up shown to
          someone who was trying to save a copy. */}
      {downloadError && (
        <div className="bg-error/15 border-b border-error/30 px-4 py-2 text-xs text-error">
          {downloadError}
        </div>
      )}

      {/* A-045 — the state of a report, which is the half A-041 could not
          deliver. All four states are here on purpose:
            loading  — a skeleton line, never "no report" before we have looked
            empty    — no banner at all; the header control is the affordance
            error    — says the status is unknown rather than implying none
            success  — the banner below, in the words the reader needs */}
      {disputeLoad === "loading" && (
        <div className="border-b border-surface-variant px-4 py-2">
          <div className="h-3 w-48 rounded bg-white/5 motion-safe:animate-pulse" />
        </div>
      )}

      {disputeLoad === "error" && (
        <div className="bg-surface-variant/30 border-b border-surface-variant px-4 py-2 text-[12px] text-text-muted">
          Couldn&apos;t check whether this conversation is under review.{" "}
          <button
            type="button"
            onClick={loadDispute}
            className="underline underline-offset-2 text-on-surface hover:text-gold-accent transition-colors duration-150 ease-out"
          >
            Try again
          </button>
        </div>
      )}

      {disputeLoad === "ready" && dispute && (
        <div className="bg-surface-variant/40 border-b border-surface-variant px-4 py-3">
          <p className="text-[12px] font-mono uppercase tracking-widest text-text-secondary">
            {dispute.onHold ? "Under review" : "Review closed"}
          </p>
          <p className="mt-1 text-[12px] text-text-secondary leading-relaxed">
            {dispute.onHold ? (
              <>
                ScoutIt is reviewing this conversation. Any remaining messages are protected until the review finishes.
              </>
            ) : (
              <>
                The review of this conversation has finished. Normal retention applies
                again: ScoutIt keeps these messages for {CHAT_RETENTION_DAYS} days after
                the conversation closes.
              </>
            )}
          </p>
          {disputeNotice && <p role="status" className="mt-1 text-[12px] text-text-secondary">{disputeNotice}</p>}
          {/* Only the person who filed sees what was filed. The other party is
              told the thread is held — never the ground, which is the
              reporter's account of THEM. That filtering is done by the API;
              this branch would render nothing even if it were not. */}
          {dispute.isMine && dispute.reason && (
            <p className="mt-1.5 text-[12px] text-text-muted">
              You reported this on{" "}
              {dispute.filedAt ? new Date(dispute.filedAt).toLocaleDateString() : "an earlier date"}:{" "}
              <span className="text-text-secondary">
                {DISPUTE_REASON_LABELS[dispute.reason] || "Something else"}
              </span>
            </p>
          )}
        </div>
      )}

      {/* Pitch Drawer */}
      {deal.pitch_message && (
        <div className="bg-surface-alt border-b border-surface-variant flex flex-col z-0">
          <button
            type="button"
            aria-expanded={isPitchExpanded}
            className="w-full min-h-11 flex justify-between items-center px-4 py-2 text-xs font-mono tracking-widest uppercase text-text-secondary hover:text-on-surface hover:bg-white/5 transition"
            onClick={() => setIsPitchExpanded(!isPitchExpanded)}
          >
            <span className="flex items-center gap-2">
              <NotebookText size={14} className="text-gold-accent shrink-0" aria-hidden="true" /> Original Pitch Terms
            </span>
            <span aria-hidden="true">{isPitchExpanded ? '▲' : '▼'}</span>
          </button>
          {isPitchExpanded && (
            <div className="px-6 py-4 border-t border-white/5 text-sm text-text-muted bg-surface animate-[fadeIn_0.2s_ease]">
              <p className="whitespace-pre-wrap font-serif italic border-l-2 border-gold-accent/30 pl-4">
                {maskContactDetails(deal.pitch_message, contactRevealed)}
              </p>
            </div>
          )}
        </div>
      )}

      <p className="hidden border-b border-surface-variant bg-surface-variant/30 px-4 py-2 text-center text-xs text-text-secondary md:block">
        ScoutIt is not a party to any agreement made here.
      </p>
      {/* Warnings & Banners */}
      {deal.status === 'accepted' ? (
        <div className={`border-b border-surface-variant bg-surface px-4 py-2 text-sm text-text-secondary break-words ${!deal.other_party_contact?.phone && !deal.other_party_contact?.email ? (contactRevealed ? "hidden" : "hidden md:block") : ""}`}>
          {deal.other_party_contact?.email && <p>{deal.other_party_contact.email}</p>}
          {deal.other_party_contact?.phone && (
            <a href={`https://wa.me/${deal.other_party_contact.phone.replace(/[^0-9]/g, '')}`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-gold-accent hover:text-gold-bright">
              WhatsApp · {deal.other_party_contact.phone}
            </a>
          )}
          {!contactRevealed && !deal.other_party_contact?.email && !deal.other_party_contact?.phone && (
            <p>Contact details stay private until you both agree to share them.</p>
          )}
        </div>
      ) : deal.status === 'reported' ? (
        <div className="bg-error/20 text-error p-4 text-center text-sm font-working-title border-b border-error/30">
          <Flag size={14} className="inline-block mr-2 -mt-0.5" aria-hidden="true" /> This conversation was reported and permanently closed. Our Trust &amp; Safety team is reviewing the interaction.
        </div>
      ) : closed ? (
        // A-043. This used to read "The history stays here for your records",
        // which is the opposite of what happens: bodies are replaced
        // CHAT_RETENTION_DAYS after close. Telling someone their record is
        // safe while it counts down is the version of this screen that costs
        // them the evidence.
        <div className="bg-error/10 text-error px-3 py-2.5 text-center border-b border-error/20">
          <p className="text-xs font-mono tracking-widest uppercase">This conversation is closed.</p>
          <p className="mt-1 text-[12px] normal-case tracking-normal font-sans text-text-secondary">
            ScoutIt keeps these messages for {CHAT_RETENTION_DAYS} days after closing, then replaces
            their contents.{" "}
            <button
              type="button"
              onClick={handleDownloadCopy}
              disabled={downloadState === "working"}
              className="underline underline-offset-2 text-on-surface hover:text-gold-accent transition-colors duration-150 ease-out disabled:opacity-50"
            >
              {downloadState === "done" ? "Copy saved" : "Download your copy"}
            </button>
            .
          </p>
        </div>
      ) : daysLeft !== null ? (
        <div className="bg-surface-container-low p-2 text-center text-[12px] uppercase font-mono tracking-widest text-text-secondary border-b border-surface-variant">
          {daysLeft === 0 ? "Closes today" : `Closes in ${daysLeft} ${daysLeft === 1 ? "day" : "days"}`}
        </div>
      ) : null}

      </div>

      {/* Upload/Send Error Banner */}
      {uploadError && (
        <div className="bg-error/20 border-l-4 border-error p-3 text-xs text-error animate-[fadeIn_0.3s_ease]">
          <strong>Error:</strong> {uploadError}
        </div>
      )}

      {/* Messages Area */}
      <div ref={transcriptRef} role="region" aria-label="Messages" tabIndex={0} className="flex-1 min-h-24 overflow-y-auto p-3 sm:p-5 space-y-4 custom-scrollbar bg-gradient-to-b from-background to-surface">
        <p className="mx-auto max-w-xs text-center text-xs leading-relaxed text-text-muted md:hidden">
          ScoutIt is not a party to any agreement made here.
        </p>
        {loading && (
          <p role="status" className="text-center text-xs text-text-secondary font-mono uppercase tracking-widest">Loading conversation…</p>
        )}
        {loadError && (
          <div className="text-center">
            <p role="alert" className="text-sm text-on-surface">{loadError}</p>
            <button
              type="button"
              className="min-h-11 px-3 text-xs font-mono uppercase tracking-wider text-gold-accent hover:text-gold-bright"
              onClick={() => {
                transcriptRef.current?.focus();
                setLoadAttempt((attempt) => attempt + 1);
              }}
            >
              Retry conversation
            </button>
          </div>
        )}
        {!loading && !loadError && !messages.length && (
          <p role="status" className="text-center text-sm text-text-secondary">No messages to display.</p>
        )}
        {!loading && !loadError && messages.map((msg) => {
          const isMe = msg.sender === 'me';
          return (
            <div 
              key={msg.id} 
              className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[85%] min-w-0 break-words [overflow-wrap:anywhere] p-3.5 rounded-xl text-sm shadow-sm ${
                  isMe
                    ? 'bg-gold-accent/90 text-background rounded-tr-sm'
                    : 'bg-surface-variant/80 backdrop-blur-md text-on-surface rounded-tl-sm border border-white/5'
                }`}
              >
                {/* Masked until the handshake is signed. The message is stored
                    and sent intact -- this is a display lens, so the text
                    becomes readable the instant both sides agree, with no
                    backfill or re-fetch. */}
                {renderTextWithLinks(maskContactDetails(msg.body, contactRevealed))}

                {/* Render Attachments */}
                {msg.attachments && msg.attachments.length > 0 && (
                  <div className="mt-2 flex flex-col gap-2">
                    {msg.attachments.map((att, i) => <div key={i}>{renderAttachment(att)}</div>)}
                  </div>
                )}
              </div>
              <span className="text-[12px] text-text-muted mt-1 px-1 font-mono uppercase">
                {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>
          );
        })}

        {isUploading && (
          <div className="flex flex-col items-end animate-[fadeIn_0.3s_ease]">
            <div className="max-w-[75%] p-3.5 rounded-xl text-sm bg-surface-variant/50 text-text-secondary rounded-tr-sm border border-white/5 flex items-center gap-2">
              <span className="animate-pulse">Uploading attachment or audio memo...</span>
            </div>
          </div>
        )}

      </div>

      <div className="shrink-0 border-t border-surface-variant bg-surface/90 px-2 py-3 backdrop-blur-md sm:p-4">
        {sendError && <p role="alert" className="mb-2 px-2 text-sm text-on-surface">{sendError}</p>}
        {drafting && <p role="status" className="mb-2 px-2 text-sm text-text-secondary">Drafting counter-offer…</p>}
        <form onSubmit={handleSend} className="flex min-w-0 items-center gap-1 sm:gap-2">
          <input
            type="file"
            ref={fileInputRef}
            onChange={onFileChange}
            hidden
            accept="image/jpeg,image/png,image/webp,application/pdf,video/mp4,audio/*"
          />
          {isRecording ? (
            <div className="flex w-full items-center gap-2 rounded-full border border-gold-accent/40 bg-background px-1 py-1">
              <button
                type="button"
                aria-label="Discard recording"
                onClick={cancelVoiceRecording}
                className="grid size-11 place-items-center rounded-full text-error hover:bg-error/10"
              >
                <Trash2 size={18} aria-hidden="true" />
              </button>
              <span className="size-2 rounded-full bg-error motion-safe:animate-pulse" />
              <span className="flex-1 font-mono text-xs text-on-surface">
                {Math.floor(recordingDuration / 60).toString().padStart(2, "0")}:
                {(recordingDuration % 60).toString().padStart(2, "0")} / 01:00
              </span>
              <button
                type="button"
                aria-label="Send voice memo"
                onClick={() => stopVoiceRecording(true)}
                className="grid size-11 place-items-center rounded-full bg-gold-accent text-background hover:bg-gold-bright"
              >
                <Send size={18} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <>
              <ChatActionMenu
                label="Add to message"
                icon={Plus}
                above
                disabled={composerDisabled || isUploading || isSubmitting}
                actions={[
                  { label: "Attach file", icon: Paperclip, onSelect: () => fileInputRef.current?.click() },
                  { label: "Draft counter-offer", icon: Sparkles, onSelect: draftCounterOffer },
                ]}
              />
              <div className="flex min-w-0 flex-1 items-center rounded-full border border-surface-variant bg-background pl-4 focus-within:border-gold-accent focus-within:ring-1 focus-within:ring-gold-accent/30">
                <input
                  type="text"
                  ref={composerRef}
                  aria-label="Message"
                  className="min-h-11 min-w-0 flex-1 !border-0 !bg-transparent !px-0 !py-1 text-base text-on-surface !shadow-none focus:!ring-0 focus:!outline-none disabled:opacity-60 md:text-sm"
                  placeholder={closed ? "Chat closed" : "Message"}
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    setSendError(null);
                  }}
                  readOnly={isSubmitting}
                  disabled={composerDisabled}
                />
                <button
                  type="button"
                  onClick={startVoiceRecording}
                  disabled={composerDisabled || isUploading || isSubmitting}
                  className="grid size-11 shrink-0 place-items-center rounded-full text-text-secondary hover:text-gold-accent disabled:opacity-50"
                  title="Record voice memo (60 seconds max)"
                  aria-label="Record voice memo"
                >
                  <Mic size={19} aria-hidden="true" />
                </button>
              </div>
              <button
                type="submit"
                aria-label="Send"
                aria-busy={isSubmitting}
                disabled={composerDisabled || isSubmitting || !input.trim()}
                className="grid size-11 shrink-0 place-items-center rounded-full bg-gold-accent text-background transition-colors enabled:hover:bg-gold-bright disabled:bg-surface-variant disabled:text-text-muted"
              >
                {isSubmitting ? <LoaderCircle size={19} className="motion-safe:animate-spin" aria-hidden="true" /> : <Send size={19} aria-hidden="true" />}
              </button>
            </>
          )}
        </form>
      </div>

      {/* ── Structured Conclude / Cancel Deal Room Modal ── */}
      {showConfirmClose && portalMounted && createPortal(
        <div
          className="fixed inset-0 backdrop-blur-md z-[1100] flex items-center justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6 animate-[fadeIn_0.2s_ease]"
          style={{ backgroundColor: "var(--modal-scrim)" }}
          onClick={(e) => { if (e.target === e.currentTarget) setShowConfirmClose(false); }}
        >
          <div
            ref={overlayDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-close-deal-title"
            className="bg-surface border border-gold-accent/30 rounded-xl p-5 sm:p-6 max-w-md w-full max-h-[90dvh] overflow-y-auto shadow-2xl space-y-4"
          >
            <div className="flex items-center gap-3">
              <div>
                <h3 id="chat-close-deal-title" className="font-working-title text-lg text-on-surface">Conclude &amp; Close Deal Room</h3>
                <p className="text-xs text-text-secondary">Gracefully close this active transaction channel.</p>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-[12px] font-mono uppercase tracking-widest text-gold-accent font-bold">
                Reason for Closing
              </label>
              <select
                value={closeReason}
                onChange={(e) => setCloseReason(e.target.value)}
                className="w-full bg-surface border border-surface-variant rounded-lg p-2.5 text-base sm:text-xs text-on-surface focus:border-gold-accent outline-none"
              >
                <option value="Client selected alternative property">Client selected alternative property</option>
                <option value="Price or commercial terms divergence">Price or commercial terms divergence</option>
                <option value="Listing withdrawn / sold off-platform">Listing withdrawn / sold off-platform</option>
                <option value="Did not proceed after viewing (No-show / Passed)">Did not proceed after viewing (No-show / Passed)</option>
                <option value="Mutual agreement to conclude">Mutual agreement to conclude</option>
                <option value="Other">Other reason</option>
              </select>
            </div>

            <div className="space-y-2">
              <label className="block text-[12px] font-mono uppercase tracking-widest text-text-muted">
                Optional Concluding Note
              </label>
              <input
                type="text"
                value={closeNote}
                onChange={(e) => setCloseNote(e.target.value)}
                placeholder="e.g. Will follow up next quarter..."
                className="w-full bg-surface border border-surface-variant rounded-lg p-2.5 text-base sm:text-xs text-on-surface focus:border-gold-accent outline-none"
              />
            </div>

            {/* A-043. This paragraph used to say history "remains accessible
                in read-only audit mode for both parties" — which is not what
                the platform does. Bodies are replaced CHAT_RETENTION_DAYS
                after close (lib/chatRetention.js). The old copy told people
                their record was safe at the exact moment it started expiring.
                The day count comes from the shared constant so this sentence
                cannot drift away from the job that enforces it. */}
            <div className="space-y-2.5 rounded-lg border border-surface-variant bg-surface/60 p-3">
              <p className="text-[12px] text-text-muted leading-relaxed">
                Closing locks the composer. ScoutIt then keeps these messages for{" "}
                <strong className="text-on-surface">{CHAT_RETENTION_DAYS} days</strong> and replaces
                their contents after that. Save your own copy now, while the conversation is
                complete — it stays yours afterwards.
              </p>
              <button
                type="button"
                onClick={handleDownloadCopy}
                disabled={downloadState === "working"}
                className="w-full min-h-[44px] rounded-lg border border-white/15 bg-white/5 px-3 text-xs font-mono uppercase tracking-wider text-on-surface hover:bg-white/10 active:bg-white/15 transition-colors duration-150 ease-out disabled:opacity-50"
              >
                {downloadState === "working"
                  ? "Preparing…"
                  : downloadState === "done"
                    ? "✓ Copy saved"
                    : "⤓ Download my copy first"}
              </button>
              <p className="text-[12px] text-text-muted leading-relaxed">
                {EXPORT_DISCLAIMER_LINES[1]}
              </p>
            </div>

            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowConfirmClose(false)}
                className="flex-1 min-h-[44px] py-2.5 rounded-lg border border-surface-variant text-xs text-text-secondary hover:text-on-surface transition font-mono uppercase tracking-wider"
              >
                Keep Open
              </button>
              <button
                type="button"
                onClick={handleEndConversation}
                className="flex-1 min-h-[44px] py-2.5 rounded-lg bg-error/20 text-error border border-error/50 text-xs font-mono uppercase tracking-wider hover:bg-error/30 transition font-bold"
              >
                Conclude Room
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── In-Chat Staff Support & Glitch Incident Modal ── */}
      {showStaffModal && portalMounted && createPortal(
        <div
          className="fixed inset-0 backdrop-blur-md z-[1100] flex items-center justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6 animate-[fadeIn_0.2s_ease]"
          style={{ backgroundColor: "var(--modal-scrim)" }}
          onClick={(e) => { if (e.target === e.currentTarget && !staffSubmitting) setShowStaffModal(false); }}
        >
          <div
            ref={overlayDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-staff-modal-title"
            className="bg-surface border border-gold-accent/25 rounded-xl p-5 sm:p-6 max-w-md w-full max-h-[90dvh] overflow-y-auto shadow-2xl space-y-4"
          >
            <div className="flex items-center gap-3">
              <div>
                <h3 id="chat-staff-modal-title" className="font-working-title text-lg text-on-surface">Staff Support &amp; Incident Dispatch</h3>
                <p className="text-xs text-text-secondary">Request assistance from ScoutIt Mission Control operators.</p>
              </div>
            </div>

            {staffSuccess ? (
              <div className="text-center py-6 space-y-2">
                <div className="flex justify-center">
                  <CheckCircle2 size={28} className="text-success" aria-hidden="true" />
                </div>
                <h4 className="font-semibold text-on-surface">Incident Dispatched to Staff</h4>
                <p className="text-xs text-text-secondary">
                  A Mission Control operator has received your telemetry and will inspect this deal room.
                </p>
              </div>
            ) : (
              <form onSubmit={submitStaffSupport} className="space-y-3.5">
                <div>
                  <label className="block text-[12px] font-mono uppercase tracking-widest text-gold-accent font-bold mb-1">
                    Assistance Type
                  </label>
                  <select
                    value={staffCategory}
                    onChange={(e) => setStaffCategory(e.target.value)}
                    className="w-full bg-surface border border-surface-variant rounded-lg p-2 text-base sm:text-xs text-on-surface focus:border-gold-accent outline-none"
                  >
                    <option value="glitch">Technical Glitch / Upload Error</option>
                    <option value="no_show">Client / Broker Viewing No-Show</option>
                    <option value="dispute">Transaction Dispute / Mediation</option>
                    <option value="connects">Connects Wallet Question</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[12px] font-mono uppercase tracking-widest text-text-muted mb-1">
                    Describe the Issue
                  </label>
                  <textarea
                    value={staffMessage}
                    onChange={(e) => setStaffMessage(e.target.value)}
                    placeholder="Provide details so staff can review and fix things..."
                    rows={3}
                    required
                    className="w-full bg-surface border border-surface-variant rounded-lg p-2 text-base sm:text-xs text-on-surface focus:border-gold-accent outline-none"
                  />
                </div>

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowStaffModal(false)}
                    className="flex-1 min-h-[44px] py-2.5 rounded-lg border border-surface-variant text-xs text-text-secondary hover:text-on-surface transition font-mono uppercase tracking-wider"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={staffSubmitting || !staffMessage.trim()}
                    className="flex-1 min-h-[44px] py-2.5 rounded-lg bg-gold-accent/15 text-gold-accent border border-gold-accent/40 text-xs font-mono uppercase tracking-wider hover:bg-gold-accent/25 transition-all duration-300 ease-out font-bold disabled:opacity-40"
                  >
                    {staffSubmitting ? "Dispatching..." : "Dispatch to Staff"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>,
        document.body
      )}

      {/* Report Modal */}
      {showConfirmReport && portalMounted && createPortal(
        <div
          className="fixed inset-0 backdrop-blur-sm z-[1100] flex items-center justify-center p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] animate-[fadeIn_0.2s_ease]"
          style={{ backgroundColor: "var(--modal-scrim)" }}
          onClick={(e) => { if (e.target === e.currentTarget) setShowConfirmReport(false); }}
        >
          <div
            ref={overlayDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-report-modal-title"
            className="bg-surface border border-error/50 rounded-lg p-6 max-w-sm w-full max-h-[90dvh] overflow-y-auto shadow-2xl"
          >
            <h3 id="chat-report-modal-title" className="font-working-title text-lg text-error mb-2 flex items-center gap-2">
              <Flag size={18} aria-hidden="true" /> Report &amp; Unmatch
            </h3>
            <p className="text-sm text-text-secondary mb-3">
              This will permanently close the chat and flag the user. Connects will be reviewed by our Trust &amp; Safety team. Are you sure?
            </p>
            {/* A-045. This is the control people reach for when something is
                wrong, and it ENDS the conversation. If what they actually want
                is ScoutIt to look at what was said, that is a different button
                and it keeps the record instead of closing it. Saying so here is
                cheaper than discovering the difference afterwards. Behaviour of
                this control is unchanged. */}
            <p className="text-[12px] text-text-muted mb-6 leading-relaxed">
              Want us to review what was said instead? Close this and choose{" "}
              <button
                type="button"
                onClick={() => {
                  setShowConfirmReport(false);
                  setShowDisputeModal(true);
                }}
                className="underline underline-offset-2 text-on-surface hover:text-gold-accent transition-colors duration-150 ease-out"
              >
                Report a problem
              </button>{" "}
              — it keeps this conversation instead of ending it.
            </p>
            <label className="flex items-center gap-2 mb-4 cursor-pointer text-xs text-text-secondary select-none">
              <input
                type="checkbox"
                checked={blockAlsoInReport}
                onChange={(e) => setBlockAlsoInReport(e.target.checked)}
                className="rounded border-surface-variant bg-surface text-gold-accent focus:ring-0"
              />
              <span>Also block this account from sending future requests</span>
            </label>
            <div className="flex gap-3 justify-end">
              <button
                onClick={() => setShowConfirmReport(false)}
                className="px-4 py-2 rounded border border-surface-variant text-sm text-text-secondary hover:text-on-surface transition min-h-[44px]"
              >
                Cancel
              </button>
              <button
                onClick={handleReportConversation}
                className="px-4 py-2 rounded bg-error text-white text-sm font-working-title hover:bg-error/80 transition min-h-[44px]"
              >
                Report User
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Block Modal */}
      {showConfirmBlock && portalMounted && createPortal(
        <div
          className="fixed inset-0 backdrop-blur-sm z-[1100] flex items-center justify-center p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] animate-[fadeIn_0.2s_ease]"
          style={{ backgroundColor: "var(--modal-scrim)" }}
          onClick={(e) => { if (e.target === e.currentTarget && !blockBusy) setShowConfirmBlock(false); }}
        >
          <div
            ref={overlayDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-block-modal-title"
            className="bg-surface border border-error/50 rounded-lg p-6 max-w-sm w-full max-h-[90dvh] overflow-y-auto shadow-2xl"
          >
            <h3 id="chat-block-modal-title" className="font-working-title text-lg text-error mb-2 flex items-center gap-2">
              <Ban size={18} aria-hidden="true" /> Block Account
            </h3>
            <p className="text-sm text-text-secondary mb-4 leading-relaxed">
              Blocking this account prevents them from sending future Connect requests, inquiries, or pitches to you. Your listings and profile will be hidden from them.
            </p>
            <div className="flex gap-3 justify-end">
              <button
                type="button"
                disabled={blockBusy}
                onClick={() => setShowConfirmBlock(false)}
                className="px-4 py-2 rounded border border-surface-variant text-sm text-text-secondary hover:text-on-surface transition min-h-[44px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={blockBusy}
                onClick={handleBlockCounterparty}
                className="px-4 py-2 rounded bg-error text-white text-sm font-working-title hover:bg-error/80 transition min-h-[44px] flex items-center gap-2"
              >
                {blockBusy ? "Blocking…" : "Block Account"}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── A-045 · Report a problem ──
          The one screen that calls A-041's filing route. Mobile-first: the
          panel scrolls inside itself rather than pushing the actions off a
          390px viewport, and every control clears 44px. */}
      {showDisputeModal && portalMounted && createPortal(
        <div
          className="fixed inset-0 backdrop-blur-md z-[1100] flex items-end sm:items-center justify-center p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-6 motion-safe:animate-[fadeIn_0.2s_ease]"
          style={{ backgroundColor: "var(--modal-scrim)" }}
          onClick={(e) => { if (e.target === e.currentTarget && !disputeSubmitting) { setShowDisputeModal(false); setDisputeError(null); } }}
        >
          <div
            ref={overlayDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-dispute-modal-title"
            className="bg-surface border border-surface-variant rounded-xl w-full max-w-md max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-2xl"
          >
            <div>
              <h3 id="chat-dispute-modal-title" className="font-working-title text-lg text-on-surface">
                Report a problem with this conversation
              </h3>
              <p className="mt-1 text-xs text-text-secondary leading-relaxed">
                This goes to ScoutIt, not to the other person. They are not told what you
                said here.
              </p>
            </div>

            {/* What filing actually does. A-045: this is the reassurance that
                makes filing feel worth doing, so it is stated before the form
                rather than in fine print underneath it. */}
            <div className="rounded-lg border border-surface-variant bg-surface/60 p-3 space-y-2">
              <p className="text-[12px] text-text-secondary leading-relaxed">
                Filing protects any remaining messages until the review finishes.
              </p>
              {/* The window, computed for THIS deal rather than one line of
                  copy that is true in one case and misleading in the others. */}
              <p className="text-[12px] text-text-muted leading-relaxed">
                {describeDisputeWindow({ status: deal.status, closedAt: deal.closed_at }).message}
              </p>
            </div>

            <form onSubmit={submitDispute} className="space-y-4">
              <fieldset className="space-y-2">
                <legend className="text-[12px] font-mono uppercase tracking-widest text-text-muted mb-1">
                  What happened?
                </legend>
                {DISPUTE_REASONS.map((key) => (
                  <label
                    key={key}
                    className={`flex items-start gap-3 rounded-lg border p-3 min-h-[44px] cursor-pointer transition-colors duration-150 ease-out ${
                      disputeReason === key
                        ? "border-gold-accent/60 bg-gold-accent/10"
                        : "border-surface-variant hover:bg-white/5"
                    }`}
                  >
                    <input
                      type="radio"
                      name="dispute-reason"
                      value={key}
                      checked={disputeReason === key}
                      onChange={() => setDisputeReason(key)}
                      className="mt-0.5 shrink-0"
                    />
                    {/* The label, never the stored key — DISPUTE_REASON_LABELS
                        lives beside DISPUTE_REASONS so the two cannot drift. */}
                    <span className="text-[13px] text-on-surface leading-snug">
                      {DISPUTE_REASON_LABELS[key]}
                    </span>
                  </label>
                ))}
              </fieldset>

              <div className="space-y-1.5">
                <label
                  htmlFor="dispute-details"
                  className="block text-[12px] font-mono uppercase tracking-widest text-text-muted"
                >
                  Anything you want to add (optional)
                </label>
                <textarea
                  id="dispute-details"
                  value={disputeDetails}
                  onChange={(e) => setDisputeDetails(e.target.value.slice(0, MAX_DISPUTE_DETAILS))}
                  rows={4}
                  placeholder="What you tell us here helps staff understand the conversation."
                  className="w-full bg-surface border border-surface-variant rounded-lg p-2.5 text-sm text-on-surface focus:border-gold-accent outline-none resize-y"
                />
                <p className="text-[12px] text-text-muted text-right">
                  {disputeDetails.length} / {MAX_DISPUTE_DETAILS}
                </p>
              </div>

              {disputeError && (
                <p role="alert" className="text-[12px] text-error leading-relaxed">
                  {disputeError}
                </p>
              )}

              <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowDisputeModal(false);
                    setDisputeError(null);
                  }}
                  className="flex-1 min-h-[44px] rounded-lg border border-surface-variant text-xs font-mono uppercase tracking-wider text-text-secondary hover:text-on-surface transition-colors duration-150 ease-out"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!disputeReason || disputeSubmitting}
                  className="flex-1 min-h-[44px] rounded-lg bg-gold-accent text-background text-xs font-mono uppercase tracking-wider font-bold hover:bg-gold-bright active:scale-[0.98] transition disabled:opacity-40 disabled:active:scale-100"
                >
                  {disputeSubmitting ? "Sending…" : "Send report"}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Booking Modal */}
      <BookingModal
        isOpen={showBookingModal}
        onClose={() => setShowBookingModal(false)}
        brokerName={deal.other_party}
        dealId={deal.id}
        mode={bookingMode}
        appointmentId={bookingViewing?.id || null}
        expectedUpdatedAt={bookingViewing?.updatedAt}
        durationMinutes={bookingViewing?.durationMinutes || null}
        onViewingChanged={loadActiveViewing}
        onSchedule={handleViewingScheduled}
      />

      {/* Private Notes & CRM Timeline SlideOver */}
      <DealFileSlideOver
        isOpen={showDealFile}
        onClose={() => setShowDealFile(false)}
        deal={deal}
        viewingAs={deal.myRole || "owner"}
        mockUserId={mockUserId || myUserId || undefined}
        onDealUpdate={(dealId, updates) => {
          onDealUpdate?.(dealId, updates);
        }}
      />

    </div>
  );
}
