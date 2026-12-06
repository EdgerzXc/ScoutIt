"use client";

import React, {
  useState, useRef, useMemo, useCallback, useEffect, useLayoutEffect
} from "react";
import { useRouter } from "next/navigation";
import {
  Search, ZoomIn, ZoomOut, Crosshair, Eye, ArrowRight,
  ExternalLink, ChevronRight, ChevronLeft, X, Zap,
  AlertCircle, RotateCcw, CheckCircle2,
  Download, BookOpen, Layers, ShieldCheck, Compass, Sparkles,
  MapPin, Database, Sparkle, Link2, Shield, Lock, Activity, FileCode, Check,
  Radio, Flame, ShieldAlert, FileText, Terminal
} from "lucide-react";
import {
  getRoleSubgraph,
  getWorkflowSubgraph,
  getLinearGuide,
  getRAGKnowledgeExport,
  getAtomicRAGChunks,
  exportSubgraphJSON,
  WORKFLOW_DEFINITIONS,
  LINEAR_GUIDE_DEFINITIONS
} from "@/lib/flow/subgraphLogic";
import {
  calculateBlastRadius,
  getNodeHealthStatus,
  getIncidentDossier
} from "@/lib/flow/incidentSimulator";
import NodeLogicDiagram from "./NodeLogicDiagram";
import IncidentSignalBanner from "./IncidentSignalBanner";
import {
  initIncidentSignalHub,
  parseUrlIncidentParams,
  recordSignal,
  createSignal
} from "@/lib/flow/incidentSignalHub";

// Enhanced card dimensions for maximum text readability and breathing room
const NODE_W = 320;
const NODE_H = 185;
const CULL_PAD = 340;
const FLOW_POSITIONS_STORAGE_KEY = "scoutit_flow_node_positions_v1";

// High-contrast, polished category & type tokens (WCAG AAA compliant)
const TYPE_CONFIG = {
  ENTRY:     { color:"#F59E0B", bg:"rgba(245,158,11,0.16)", border:"rgba(245,158,11,0.70)", badgeBg:"rgba(245,158,11,0.25)", label:"Entrance",   icon:"IN" },
  LAYER:     { color:"#F97316", bg:"rgba(249,115,22,0.16)", border:"rgba(249,115,22,0.70)", badgeBg:"rgba(249,115,22,0.25)", label:"Altitude",   icon:"LYR" },
  PAGE:      { color:"#38BDF8", bg:"rgba(56,189,248,0.16)", border:"rgba(56,189,248,0.70)", badgeBg:"rgba(56,189,248,0.25)", label:"Page",       icon:"PG" },
  SECTION:   { color:"#818CF8", bg:"rgba(129,140,248,0.16)",border:"rgba(129,140,248,0.70)",badgeBg:"rgba(129,140,248,0.25)",label:"Section",    icon:"SEC" },
  ACTION:    { color:"#10B981", bg:"rgba(16,185,129,0.16)", border:"rgba(16,185,129,0.70)", badgeBg:"rgba(16,185,129,0.25)", label:"Action",     icon:"ACT" },
  DECISION:  { color:"#C084FC", bg:"rgba(192,132,252,0.16)",border:"rgba(192,132,252,0.70)",badgeBg:"rgba(192,132,252,0.25)",label:"Decision",   icon:"DEC" },
  GATE:      { color:"#EC4899", bg:"rgba(236,72,153,0.16)", border:"rgba(236,72,153,0.70)", badgeBg:"rgba(236,72,153,0.25)", label:"Gate",       icon:"GTE" },
  SYSTEM:    { color:"#60A5FA", bg:"rgba(96,165,250,0.16)", border:"rgba(96,165,250,0.70)", badgeBg:"rgba(96,165,250,0.25)", label:"System",     icon:"SYS" },
  EXCEPTION: { color:"#FB923C", bg:"rgba(251,146,60,0.20)", border:"rgba(251,146,60,0.80)", badgeBg:"rgba(251,146,60,0.30)", label:"Exception",  icon:"EXC" },
  RECOVERY:  { color:"#06B6D4", bg:"rgba(6,182,212,0.16)",  border:"rgba(6,182,212,0.70)",  badgeBg:"rgba(6,182,212,0.25)",  label:"Recovery",   icon:"REC" },
  OUTCOME:   { color:"#F43F5E", bg:"rgba(244,63,94,0.16)",  border:"rgba(244,63,94,0.70)",  badgeBg:"rgba(244,63,94,0.25)",  label:"Outcome",    icon:"OUT" },
  TERMINAL:  { color:"#E11D48", bg:"rgba(225,29,72,0.20)",  border:"rgba(225,29,72,0.80)",  badgeBg:"rgba(225,29,72,0.30)",  label:"Terminal",   icon:"END" }
};

// Implementation Status token styling
const STATUS_CONFIG = {
  VERIFIED:     { color: "#10B981", bg: "rgba(16,185,129,0.18)", border: "rgba(16,185,129,0.60)", label: "Verified", icon: "OK" },
  PARTIAL:      { color: "#F59E0B", bg: "rgba(245,158,11,0.18)", border: "rgba(245,158,11,0.60)", label: "Partial", icon: "~" },
  // Every planned node - the AI council among them - is NOT_STARTED. Without
  // this entry the lookup below fell back to VERIFIED and drew them as built.
  NOT_STARTED:  { color: "#94A3B8", bg: "rgba(148,163,184,0.10)", border: "rgba(148,163,184,0.55)", label: "Not built", icon: "o" },
  UNKNOWN:      { color: "#EF4444", bg: "rgba(239,68,68,0.12)", border: "rgba(239,68,68,0.60)", label: "Unknown status", icon: "?" },
  PLANNED:      { color: "#A855F7", bg: "rgba(168,85,247,0.18)", border: "rgba(168,85,247,0.60)", label: "Planned", icon: "T" },
  PROPOSED:     { color: "#818CF8", bg: "rgba(129,140,248,0.18)", border: "rgba(129,140,248,0.60)", label: "Proposed", icon: "+" },
  CONTRADICTED: { color: "#EF4444", bg: "rgba(239,68,68,0.20)", border: "rgba(239,68,68,0.80)", label: "Conflict", icon: "!" },
  DEPRECATED:   { color: "#64748B", bg: "rgba(100,116,139,0.20)", border: "rgba(100,116,139,0.60)", label: "Deprecated", icon: "-" }
};

// High-contrast canvas edge colour tokens
const EC_DEFAULT   = "rgba(255,255,255,0.22)";
const EC_EXCEPTION = "rgba(251,146,60,0.65)";
const EC_HOVER     = "#818CF8";
const EC_SELECTED  = "#38BDF8";
const EC_TRACE     = "#F59E0B";

// ── Memoized Node Card (Readable, High-Contrast Typography & Left Accent Border) ─
const MemoizedNodeCard = React.memo(function MemoizedNodeCard({
  node, pos, isSelected, isDimmed, isTraceActive, isFocusedBranch,
  healthStatus,
  onDragStart, onClick, onMouseEnter, onMouseLeave, onToggleFocus
}) {
  const tc = TYPE_CONFIG[node.nodeType || node.type] || TYPE_CONFIG.PAGE;
  const sc = STATUS_CONFIG[node.implementationStatus] || STATUS_CONFIG.UNKNOWN;
  const isArch = node.category === "architecture";
  const isFaulted = healthStatus === "FAULTED";
  const isBlast   = healthStatus === "BLAST_RADIUS";

  return (
    <div
      id={`node-${node.id}`}
      onPointerDown={(e) => onDragStart(e, node.id)}
      onClick={(e) => { e.stopPropagation(); onClick(node.id); }}
      onMouseEnter={() => onMouseEnter(node.id)}
      onMouseLeave={() => onMouseLeave(null)}
      className={`node-card absolute z-10 rounded-2xl p-4 flex flex-col justify-between cursor-pointer transition-[transform,opacity,border-color,box-shadow] duration-150 select-none border-l-[5px] ${
        isFaulted
          ? "ring-2 ring-red-500 shadow-[0_0_40px_rgba(239,68,68,0.75)] z-30 bg-[#250d14] border-t border-r border-b border-red-500 animate-pulse"
          : isBlast
          ? "ring-1 ring-amber-500/80 shadow-[0_0_25px_rgba(245,158,11,0.4)] z-20 bg-[#1c160c] border-t border-r border-b border-amber-500/70"
          : isSelected
          ? "ring-2 ring-[var(--accent)] shadow-[0_0_35px_rgba(var(--accent-rgb),0.5)] z-20 bg-surface border-t border-r border-b border-[var(--accent)]"
          : isTraceActive
          ? "ring-2 ring-amber-400 shadow-[0_0_24px_rgba(245,158,11,0.45)] bg-surface border-t border-r border-b border-amber-400/80"
          : isDimmed
          ? "opacity-15 bg-background border-t border-r border-b border-white/5"
          : node.type === "EXCEPTION"
          ? "bg-[#1c131a] border-t border-r border-b border-orange-500/50 hover:border-orange-400 shadow-xl hover:shadow-orange-950/50"
          : "bg-surface border-t border-r border-b border-white/20 hover:border-white/60 shadow-xl hover:shadow-black/80 hover:-translate-y-0.5"
      }`}
      style={{
        borderLeftColor: isFaulted ? "#EF4444" : isBlast ? "#F59E0B" : tc.color,
        transform: `translate3d(${pos.x}px,${pos.y}px,0)`,
        width: NODE_W,
        height: NODE_H,
        contain: "strict",
        willChange: "opacity, transform",
        boxShadow: isFaulted
          ? "0 0 40px rgba(239,68,68,0.7), inset 0 1px 0 rgba(255,255,255,0.2)"
          : isBlast
          ? "0 0 25px rgba(245,158,11,0.4), inset 0 1px 0 rgba(255,255,255,0.15)"
          : isSelected
          ? "0 0 35px rgba(var(--accent-rgb),0.45), inset 0 1px 0 rgba(255,255,255,0.2)"
          : "0 10px 30px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.12)"
      }}
    >
      {/* Incoming Connection Port */}
      {node.parents?.length > 0 && (
        <div
          className="absolute -left-3.5 top-1/2 -translate-y-1/2 flex items-center justify-center w-6 h-6 rounded-full bg-[#181832] border-2 border-white/50 text-[12px] font-mono font-bold text-white shadow-md"
          title={`${node.parents.length} incoming connections`}
        >
          {node.parents.length > 1 ? node.parents.length : "•"}
        </div>
      )}

      {/* Outgoing Connection Port */}
      {node.children?.length > 0 && (
        <div
          className="absolute -right-3.5 top-1/2 -translate-y-1/2 flex items-center justify-center w-6 h-6 rounded-full bg-[#181832] border-2 border-white/50 text-[12px] font-mono font-bold text-white shadow-md"
          title={`${node.children.length} outgoing paths`}
        >
          {node.children.length > 1 ? node.children.length : "•"}
        </div>
      )}

      {/* Header: Type Pill & Status Badge */}
      <div className="flex items-center justify-between gap-1.5 pb-1 border-b border-white/10">
        <span
          className="text-[12px] font-mono font-bold uppercase px-2 py-0.5 rounded-md border flex items-center gap-1.5 shadow-sm"
          style={{ color: tc.color, borderColor: tc.border, background: tc.badgeBg }}
        >
          <span>{tc.icon}</span>
          <span>{tc.label}</span>
        </span>
        <div className="flex items-center gap-1">
          {isFaulted && (
            <span
              className="text-[12px] font-mono uppercase px-1.5 py-0.5 rounded border border-red-500/90 bg-red-500/30 text-red-200 font-bold flex items-center gap-1 shadow-sm animate-pulse"
              title="Operational Signal Fault Detected"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-red-400" />
              <span>FAULT</span>
            </span>
          )}
          {isBlast && (
            <span
              className="text-[12px] font-mono uppercase px-1.5 py-0.5 rounded border border-amber-500/80 bg-amber-500/25 text-amber-200 font-bold flex items-center gap-1 shadow-sm"
              title="Downstream Journey Severed / In Blast Radius"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              <span>BLAST</span>
            </span>
          )}
          {!isFaulted && !isBlast && (
            <span
              className="text-[12px] font-mono uppercase px-1.5 py-0.5 rounded border flex items-center gap-1 font-semibold"
              style={{ color: sc.color, borderColor: sc.border, background: sc.bg }}
              title={`Implementation Status: ${sc.label}`}
            >
              <span>{sc.icon}</span>
              <span>{sc.label}</span>
            </span>
          )}
          <span className="text-[12px] font-mono uppercase px-1.5 py-0.5 rounded bg-white/10 border border-white/15 text-white/80 font-semibold">
            {node.domain || (isArch ? "Arch" : "Flow")}
          </span>
        </div>
      </div>

      {/* Content: High-Legibility Title, Canonical ID & Description */}
      <div className="my-1 space-y-0.5 flex-1">
        <div className="flex items-center justify-between">
          <h4 className="text-[13px] font-bold text-white leading-snug line-clamp-1 tracking-tight">
            {node.name}
          </h4>
        </div>
        <span className="text-[12px] font-mono text-[var(--accent)]/90 block truncate">
          {node.canonicalId || node.id}
        </span>
        <p className="text-[12px] text-white/85 leading-relaxed line-clamp-2 font-normal pt-0.5">
          {node.purpose || node.description}
        </p>
      </div>

      {/* Footer: Route indicator, Focus Button & In/Out Stats */}
      <div className="flex items-center justify-between pt-1.5 border-t border-white/10 text-[12px] font-mono">
        <button type="button"
          onClick={(e) => { e.stopPropagation(); onToggleFocus(node.id); }}
          className={`px-2 py-0.5 rounded-md transition-colors font-semibold text-[12px] ${
            isFocusedBranch
              ? "text-[var(--accent)] font-bold bg-[var(--accent)]/25 border border-[var(--accent)]/60"
              : "text-white/70 hover:text-white hover:bg-white/15 border border-transparent"
          }`}
        >
          {isFocusedBranch ? "Focused" : "Focus Path"}
        </button>

        <div className="flex items-center gap-1.5 text-white/75 font-semibold">
          <span className="text-sky-300">{node.parents?.length || 0} in</span>
          <span>→</span>
          <span className="text-emerald-300">{node.children?.length || 0} out</span>
        </div>
      </div>
    </div>
  );
});

// ── Canvas Edge Drawing Hook ──────────────────────────────────────────────────
function useCanvasEdges({
  canvasEdgeRef, visibleEdges, nodeMap, positionsRef,
  hoveredNodeId, selectedNodeId, focusedNodeSet, tracePathSet,
  severedEdgeSet, isHealthMode
}) {
  const rafRef = useRef(null);

  const draw = useCallback(() => {
    const canvas = canvasEdgeRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let maxX = 5400, maxY = 5400;
    const pos = positionsRef.current;
    if (pos) {
      Object.values(pos).forEach(p => {
        if (p.x + NODE_W + 350 > maxX) maxX = p.x + NODE_W + 350;
        if (p.y + NODE_H + 350 > maxY) maxY = p.y + NODE_H + 350;
      });
    }

    if (canvas.width !== maxX || canvas.height !== maxY) {
      canvas.width  = maxX;
      canvas.height = maxY;
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    const hId  = hoveredNodeId;
    const sId  = selectedNodeId;
    const fSet = focusedNodeSet;
    const focusStroke = getComputedStyle(canvas).getPropertyValue("--accent").trim() || EC_SELECTED;
    const tSet = tracePathSet;

    const normal = [], highlight = [];
    for (let i = 0; i < visibleEdges.length; i++) {
      const e = visibleEdges[i];
      const isTrace   = tSet && tSet.has(`${e.source}→${e.target}`);
      const isFocus   = fSet && fSet.has(e.source) && fSet.has(e.target);
      const isSel     = (sId === e.source || sId === e.target);
      const isHov     = (hId === e.source || hId === e.target);
      const isSevered = isHealthMode && severedEdgeSet && severedEdgeSet.has(`${e.source}→${e.target}`);
      if (isTrace || isFocus || isSel || isHov || isSevered) highlight.push(e);
      else normal.push(e);
    }

    const drawEdge = (e, isHl) => {
      const sp = pos?.[e.source];
      const tp = pos?.[e.target];
      if (!sp || !tp) return;

      const sx = sp.x + NODE_W;
      const sy = sp.y + NODE_H / 2;
      const tx = tp.x;
      const ty = tp.y + NODE_H / 2;
      const dx = Math.abs(tx - sx) * 0.5;

      const isTrace   = tSet && tSet.has(`${e.source}→${e.target}`);
      const isFocus   = fSet && fSet.has(e.source) && fSet.has(e.target);
      const isSel     = (sId === e.source || sId === e.target);
      const isHov     = (hId === e.source || hId === e.target);
      const isSevered = isHealthMode && severedEdgeSet && severedEdgeSet.has(`${e.source}→${e.target}`);

      let stroke = EC_DEFAULT, lw = 1.4, dash = false;
      if (isSevered)    { stroke = "#EF4444";    lw = 2.4; dash = true; }
      else if (isTrace) { stroke = EC_TRACE;     lw = 3.4; }
      else if (isFocus) { stroke = focusStroke;     lw = 2.8; }
      else if (isSel)   { stroke = EC_SELECTED;  lw = 2.4; }
      else if (isHov)   { stroke = EC_HOVER;     lw = 2.2; }
      else {
        // Semantic Edge Styling based on Edge Type
        if (e.type === "FAILURE" || e.type === "EXCEPTION") { stroke = EC_EXCEPTION; dash = true; lw = 1.6; }
        else if (e.type === "SUCCESS") { stroke = "#10B981"; lw = 1.8; }
        else if (e.type === "RECOVERY" || e.type === "RETRY") { stroke = "#06B6D4"; dash = true; lw = 1.8; }
        else if (e.type === "AUTH_GATE" || e.type === "PERMISSION_GATE") { stroke = "#F59E0B"; dash = true; lw = 1.8; }
        else if (e.type === "ACTION") { stroke = "#818CF8"; lw = 1.6; }
        else {
          const tn = nodeMap.get(e.target);
          if (tn?.type === "EXCEPTION") { stroke = EC_EXCEPTION; dash = true; lw = 1.6; }
        }
      }

      ctx.save();
      ctx.beginPath();
      ctx.strokeStyle = stroke;
      ctx.lineWidth   = lw;
      if (dash) ctx.setLineDash([5, 4]);
      ctx.moveTo(sx, sy);
      ctx.bezierCurveTo(sx + dx, sy, tx - dx, ty, tx, ty);
      ctx.stroke();

      if (isHl || isTrace || isFocus || isSevered) {
        ctx.fillStyle = isSevered ? "#EF4444" : stroke;
        ctx.beginPath();
        ctx.arc(tx - 4, ty, (isTrace || isSevered) ? 5.5 : 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    for (let i = 0; i < normal.length;    i++) drawEdge(normal[i], false);
    for (let i = 0; i < highlight.length; i++) drawEdge(highlight[i], true);
  }, [canvasEdgeRef, visibleEdges, nodeMap, positionsRef, hoveredNodeId, selectedNodeId, focusedNodeSet, tracePathSet, severedEdgeSet, isHealthMode]);

  useEffect(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(draw);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [draw]);
}

// ── Main Master Flow Component ────────────────────────────────────────────────
export default function MasterFlowGraph({ onNavigate, nodes: MASTER_FLOW_NODES, edges: MASTER_FLOW_EDGES, scenarios: INCIDENT_SCENARIOS }) {
  const router = useRouter();
  const containerRef   = useRef(null);
  const canvasLayerRef = useRef(null);
  const canvasEdgeRef  = useRef(null);

  // Position state with clean initial memory
  const initialPositions = useMemo(() => {
    const m = {};
    MASTER_FLOW_NODES.forEach(n => { m[n.id] = { x: n.x, y: n.y }; });
    return m;
  }, [MASTER_FLOW_NODES]);
  const positionsRef = useRef(initialPositions);
  const [positions, setPositions] = useState(initialPositions);

  // Restore any session-persisted custom node positions on client mount
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(FLOW_POSITIONS_STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== "object") return;
      const merged = { ...initialPositions };
      let hasChanges = false;
      for (const [id, coords] of Object.entries(saved)) {
        if (
          merged[id] &&
          coords &&
          typeof coords.x === "number" &&
          typeof coords.y === "number"
        ) {
          merged[id] = { x: coords.x, y: coords.y };
          hasChanges = true;
        }
      }
      if (hasChanges) {
        positionsRef.current = merged;
        setPositions(merged);
      }
    } catch {
      // Ignore storage errors in private browsing or SSR
    }
  }, [initialPositions]);

  // Viewport transformation
  const tRef = useRef({ x: 40, y: 40, scale: 0.65 });
  const [displayScale, setDisplayScale] = useState(0.65);
  const [viewportBounds, setViewportBounds] = useState({ left: -9999, top: -9999, right: 9999, bottom: 9999 });

  // Interaction refs
  const panningRef  = useRef(false);
  const panOrigin   = useRef({ x: 0, y: 0 });
  const dragNodeRef = useRef(null);
  const dragOff     = useRef({ x: 0, y: 0 });
  const rafPan      = useRef(null);
  const rafDrag     = useRef(null);

  // ── Slicing & Multi-Mode State ──────────────────────────────────────────────
  const [graphMode, setGraphMode] = useState("master"); // "master" | "role" | "workflow" | "guide" | "health"
  const [activeRole, setActiveRole] = useState("seeker");
  const [activeWorkflow, setActiveWorkflow] = useState("deal_room_lifecycle");
  const [activeGuideId, setActiveGuideId] = useState("buyer_guide");
  const [currentGuideStepIdx, setCurrentGuideStepIdx] = useState(0);

  // System Health & Incident Signals State
  const [activeScenarioId, setActiveScenarioId] = useState("CMS_BRIDGE_OUTAGE");
  const [customFaultedNodeIds, setCustomFaultedNodeIds] = useState([]);
  const [healthFilter, setHealthFilter] = useState("all"); // "all" | "affected" | "faulted" | "exceptions" | "recovery"

  // Filter State
  const [selectedNodeId,  setSelectedNodeId]  = useState("hero");
  const [hoveredNodeId,   setHoveredNodeId]   = useState(null);
  const [focusBranchId,   setFocusBranchId]   = useState(null);
  const [isInspectorOpen, setIsInspectorOpen] = useState(true);
  const [categoryFilter,  setCategoryFilter]  = useState("all");
  const [statusFilter,    setStatusFilter]    = useState("all");
  const [domainFilter,    setDomainFilter]    = useState("all");
  const [searchQuery,     setSearchQuery]     = useState("");
  const [selectedRole,    setSelectedRole]    = useState("all");
  const [selectedType,    setSelectedType]    = useState("all");
  const [traceSourceId,   setTraceSourceId]   = useState("hero");
  const [traceTargetId,   setTraceTargetId]   = useState("terminal_handshake_success");
  const [activeTracePath, setActiveTracePath] = useState(null);
  const [exportNotice,    setExportNotice]    = useState(null);

  const nodeMap = useMemo(() => {
    const m = new Map();
    MASTER_FLOW_NODES.forEach(n => m.set(n.id, n));
    return m;
  }, [MASTER_FLOW_NODES]);
  const selectedNode = nodeMap.get(selectedNodeId) || MASTER_FLOW_NODES[0];

  // Incident Scenarios & Topological Blast Radius Computation
  const currentScenario = useMemo(() => {
    return INCIDENT_SCENARIOS[activeScenarioId] || INCIDENT_SCENARIOS.CMS_BRIDGE_OUTAGE;
  }, [activeScenarioId, INCIDENT_SCENARIOS]);

  const activeFaultedNodeIds = useMemo(() => {
    if (activeScenarioId === "CUSTOM") return customFaultedNodeIds;
    return currentScenario.faultedNodeIds || [];
  }, [activeScenarioId, currentScenario, customFaultedNodeIds]);

  const blastRadius = useMemo(() => {
    return calculateBlastRadius(activeFaultedNodeIds, nodeMap);
  }, [activeFaultedNodeIds, nodeMap]);

  const selectedDossier = useMemo(() => {
    if (!selectedNode) return null;
    return getIncidentDossier(selectedNode, nodeMap, blastRadius);
  }, [selectedNode, nodeMap, blastRadius]);

  // Memoize dropdown options
  const nodeOptions = useMemo(() =>
    MASTER_FLOW_NODES.map(n => <option key={n.id} value={n.id}>{n.name}</option>)
  , [MASTER_FLOW_NODES]);

  // Compute Active Subgraph based on graphMode
  const activeSlice = useMemo(() => {
    if (graphMode === "role") {
      return getRoleSubgraph(activeRole, MASTER_FLOW_NODES, MASTER_FLOW_EDGES);
    }
    if (graphMode === "workflow") {
      return getWorkflowSubgraph(activeWorkflow, MASTER_FLOW_NODES, MASTER_FLOW_EDGES);
    }
    if (graphMode === "guide") {
      const g = getLinearGuide(activeGuideId);
      const guideNodeIds = new Set(g.steps.map(s => s.nodeId));
      const gNodes = MASTER_FLOW_NODES.filter(n => guideNodeIds.has(n.id));
      const gEdges = MASTER_FLOW_EDGES.filter(e => guideNodeIds.has(e.source) && guideNodeIds.has(e.target));
      return { nodes: gNodes, edges: gEdges, guide: g };
    }
    return { nodes: MASTER_FLOW_NODES, edges: MASTER_FLOW_EDGES };
  }, [graphMode, activeRole, activeWorkflow, activeGuideId, MASTER_FLOW_NODES, MASTER_FLOW_EDGES]);

  // Focus branch set
  const focusedNodeSet = useMemo(() => {
    if (!focusBranchId) return null;
    const s = new Set([focusBranchId]);
    const walk = (id, dir) => {
      const nd = nodeMap.get(id);
      if (!nd) return;
      (dir === "up" ? nd.parents : nd.children || []).forEach(pid => {
        if (!s.has(pid)) { s.add(pid); walk(pid, dir); }
      });
    };
    walk(focusBranchId, "up");
    walk(focusBranchId, "down");
    return s;
  }, [focusBranchId, nodeMap]);

  // Trace path set
  const tracePathSet = useMemo(() => {
    if (!activeTracePath || activeTracePath.length < 2) return null;
    const s = new Set();
    for (let i = 0; i < activeTracePath.length - 1; i++) {
      s.add(`${activeTracePath[i]}→${activeTracePath[i + 1]}`);
    }
    return s;
  }, [activeTracePath]);

  // BFS path tracer
  const runPathTracer = useCallback(() => {
    if (!traceSourceId || !traceTargetId || traceSourceId === traceTargetId) {
      setActiveTracePath(traceSourceId === traceTargetId ? [traceSourceId] : null);
      return;
    }
    const q = [[traceSourceId]], vis = new Set([traceSourceId]);
    while (q.length) {
      const path = q.shift();
      const cur  = path[path.length - 1];
      if (cur === traceTargetId) { setActiveTracePath(path); return; }
      (nodeMap.get(cur)?.children || []).forEach(cid => {
        if (!vis.has(cid)) { vis.add(cid); q.push([...path, cid]); }
      });
    }
    setActiveTracePath(null);
  }, [traceSourceId, traceTargetId, nodeMap]);

  // DOM-direct transform
  const applyDOM = useCallback(() => {
    const el = canvasLayerRef.current;
    if (!el) return;
    const { x, y, scale } = tRef.current;
    el.style.transform = `translate3d(${x}px,${y}px,0) scale(${scale})`;
  }, []);

  // Update viewport culling bounds
  const updateCull = useCallback(() => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const { x, y, scale } = tRef.current;
    setViewportBounds({
      left:   (-x - CULL_PAD) / scale,
      top:    (-y - CULL_PAD) / scale,
      right:  (-x + rect.width  + CULL_PAD) / scale,
      bottom: (-y + rect.height + CULL_PAD) / scale
    });
  }, []);

  useLayoutEffect(() => { applyDOM(); updateCull(); }, [applyDOM, updateCull]);

  // Pointer handlers
  const onPointerDown = useCallback((e) => {
    if (e.target.closest(".node-card,.graph-control-btn,select,input,button")) return;
    panningRef.current = true;
    panOrigin.current = { x: e.clientX - tRef.current.x, y: e.clientY - tRef.current.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  }, []);

  const onPointerMove = useCallback((e) => {
    if (panningRef.current) {
      tRef.current = { ...tRef.current, x: e.clientX - panOrigin.current.x, y: e.clientY - panOrigin.current.y };
      if (!rafPan.current) {
        rafPan.current = requestAnimationFrame(() => { applyDOM(); rafPan.current = null; });
      }
    } else if (dragNodeRef.current) {
      const id = dragNodeRef.current, t = tRef.current;
      const nx = Math.round((e.clientX - t.x) / t.scale - dragOff.current.x);
      const ny = Math.round((e.clientY - t.y) / t.scale - dragOff.current.y);
      positionsRef.current = { ...positionsRef.current, [id]: { x: nx, y: ny } };
      if (!rafDrag.current) {
        rafDrag.current = requestAnimationFrame(() => {
          const card = document.getElementById(`node-${dragNodeRef.current}`);
          if (card) {
            const p = positionsRef.current[dragNodeRef.current];
            card.style.transform = `translate3d(${p.x}px,${p.y}px,0)`;
          }
          rafDrag.current = null;
        });
      }
    }
  }, [applyDOM]);

  const onPointerUp = useCallback((e) => {
    if (panningRef.current) {
      panningRef.current = false;
      setDisplayScale(tRef.current.scale);
      updateCull();
    }
    if (dragNodeRef.current) {
      dragNodeRef.current = null;
      const latest = positionsRef.current;
      setPositions(latest);
      try {
        const overrides = {};
        for (const [id, pos] of Object.entries(latest)) {
          const orig = initialPositions[id];
          if (!orig || orig.x !== pos.x || orig.y !== pos.y) {
            overrides[id] = pos;
          }
        }
        sessionStorage.setItem(FLOW_POSITIONS_STORAGE_KEY, JSON.stringify(overrides));
      } catch {
        // Ignore storage errors in private browsing
      }
    }
  }, [initialPositions, updateCull]);

  // Wheel zoom
  const onWheel = useCallback((e) => {
    e.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.08 : 0.92;
    const newScale = Math.min(2.5, Math.max(0.15, tRef.current.scale * factor));
    const ratio = newScale / tRef.current.scale;
    tRef.current = {
      scale: newScale,
      x: mouseX - (mouseX - tRef.current.x) * ratio,
      y: mouseY - (mouseY - tRef.current.y) * ratio
    };
    applyDOM();
    setDisplayScale(newScale);
    updateCull();
  }, [applyDOM, updateCull]);

  const doZoom = useCallback((delta) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const cx = rect.width / 2, cy = rect.height / 2;
    const newScale = Math.min(2.5, Math.max(0.15, tRef.current.scale + delta));
    const ratio = newScale / tRef.current.scale;
    tRef.current = {
      scale: newScale,
      x: cx - (cx - tRef.current.x) * ratio,
      y: cy - (cy - tRef.current.y) * ratio
    };
    applyDOM();
    setDisplayScale(newScale);
    updateCull();
  }, [applyDOM, updateCull]);

  const resetView = useCallback(() => {
    tRef.current = { x: 40, y: 40, scale: 0.65 };
    applyDOM();
    setDisplayScale(0.65);
    updateCull();
  }, [applyDOM, updateCull]);

  const fitScreen = useCallback(() => {
    const nodes = activeSlice.nodes;
    if (!nodes.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    nodes.forEach(n => {
      const p = positionsRef.current[n.id] || { x: n.x, y: n.y };
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x + NODE_W > maxX) maxX = p.x + NODE_W;
      if (p.y + NODE_H > maxY) maxY = p.y + NODE_H;
    });
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const gw = maxX - minX + 160, gh = maxY - minY + 160;
    const s = Math.min(rect.width / gw, rect.height / gh, 1.2);
    tRef.current = { scale: s, x: (rect.width - gw * s) / 2 - minX * s + 80 * s, y: (rect.height - gh * s) / 2 - minY * s + 80 * s };
    applyDOM();
    setDisplayScale(s);
    updateCull();
  }, [activeSlice.nodes, applyDOM, updateCull]);

  const resetEntireLayout = useCallback(() => {
    const m = {};
    MASTER_FLOW_NODES.forEach(n => { m[n.id] = { x: n.x, y: n.y }; });
    positionsRef.current = m;
    setPositions(m);
    try {
      sessionStorage.removeItem(FLOW_POSITIONS_STORAGE_KEY);
    } catch {
      // Ignore storage errors in private browsing
    }

    tRef.current = { x: 40, y: 40, scale: 0.65 };
    applyDOM();
    setDisplayScale(0.65);
    updateCull();

    setFocusBranchId(null);
    setActiveTracePath(null);
    setSearchQuery("");
    setSelectedRole("all");
    setSelectedType("all");
    setCategoryFilter("all");
    setStatusFilter("all");
    setDomainFilter("all");
    setSelectedNodeId("hero");

    setExportNotice("All nodes and canvas reset to original placement");
    setTimeout(() => setExportNotice(null), 3000);
  }, [applyDOM, updateCull, MASTER_FLOW_NODES]);

  const centerOnNode = useCallback((nodeId) => {
    const p = positionsRef.current[nodeId];
    if (!p || !containerRef.current) return;
    const r = containerRef.current.getBoundingClientRect();
    const s = tRef.current.scale;
    tRef.current = { ...tRef.current, x: r.width / 2 - (p.x + NODE_W / 2) * s, y: r.height / 2 - (p.y + NODE_H / 2) * s };
    applyDOM(); setDisplayScale(s); updateCull(); setSelectedNodeId(nodeId);
  }, [applyDOM, updateCull]);

  // A-187: On-call incident deep-link intake & signal hub initialization
  useEffect(() => {
    initIncidentSignalHub();
    if (typeof window === "undefined") return;
    try {
      const parsed = parseUrlIncidentParams(window.location.search);
      if (parsed.hasParams) {
        if (parsed.isIncidentMode) {
          setGraphMode("health");
        }
        if (parsed.scenarioId && INCIDENT_SCENARIOS[parsed.scenarioId]) {
          setActiveScenarioId(parsed.scenarioId);
        }
        if (parsed.nodeId && nodeMap.has(parsed.nodeId)) {
          setSelectedNodeId(parsed.nodeId);
          setIsInspectorOpen(true);
          if (parsed.isIncidentMode) {
            setCustomFaultedNodeIds(prev => prev.includes(parsed.nodeId) ? prev : [...prev, parsed.nodeId]);
            setActiveScenarioId("CUSTOM");
          }
          const timer = setTimeout(() => {
            centerOnNode(parsed.nodeId);
          }, 150);
          return () => clearTimeout(timer);
        }
      }
    } catch {
      // Safe no-op on invalid query strings
    }
  }, [nodeMap, centerOnNode, INCIDENT_SCENARIOS]);

  const handleNodeDragStart = useCallback((e, nodeId) => {
    e.stopPropagation(); setSelectedNodeId(nodeId); dragNodeRef.current = nodeId;
    const p = positionsRef.current[nodeId]; if (!p) return;
    const t = tRef.current;
    dragOff.current = { x: (e.clientX - t.x) / t.scale - p.x, y: (e.clientY - t.y) / t.scale - p.y };
  }, []);

  const handleNodeClick   = useCallback(id => setSelectedNodeId(id), []);
  const handleToggleFocus = useCallback(id => setFocusBranchId(p => p === id ? null : id), []);
  const handleNavigate    = route => onNavigate ? onNavigate(route) : router.push(route);

  // Filter matching
  const isNodeMatch = useCallback((node) => {
    if (graphMode === "master") {
      if (categoryFilter !== "all" && node.category !== categoryFilter) return false;
      if (statusFilter   !== "all" && node.implementationStatus !== statusFilter && node.productStatus !== statusFilter) return false;
      if (domainFilter   !== "all" && node.domain !== domainFilter) return false;
      if (selectedRole   !== "all" && !node.roles.includes(selectedRole)) return false;
      if (selectedType   !== "all" && (node.nodeType || node.type) !== selectedType) return false;
    }
    if (graphMode === "health") {
      if (healthFilter === "affected" && !blastRadius.blastRadiusSet.has(node.id)) return false;
      if (healthFilter === "faulted" && !blastRadius.faultedNodeIds.includes(node.id)) return false;
      if (healthFilter === "exceptions" && node.nodeType !== "EXCEPTION" && node.type !== "EXCEPTION") return false;
      if (healthFilter === "recovery" && node.nodeType !== "RECOVERY" && node.type !== "RECOVERY") return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      if (![node.name, node.canonicalId, node.route, node.description, node.purpose, node.id]
        .some(f => (f || "").toLowerCase().includes(q))) return false;
    }
    return true;
  }, [graphMode, categoryFilter, statusFilter, domainFilter, selectedRole, selectedType, healthFilter, blastRadius, searchQuery]);

  const visibleNodes     = useMemo(() => activeSlice.nodes.filter(isNodeMatch), [activeSlice.nodes, isNodeMatch]);
  const visibleNodeIdSet = useMemo(() => new Set(visibleNodes.map(n => n.id)), [visibleNodes]);
  const visibleEdges     = useMemo(() =>
    activeSlice.edges.filter(e => visibleNodeIdSet.has(e.source) && visibleNodeIdSet.has(e.target))
  , [activeSlice.edges, visibleNodeIdSet]);

  // Viewport culling
  const culledNodes = useMemo(() => visibleNodes.filter(node => {
    const p = positions[node.id];
    if (!p) return true;
    return (
      p.x + NODE_W >= viewportBounds.left && p.x <= viewportBounds.right &&
      p.y + NODE_H >= viewportBounds.top  && p.y <= viewportBounds.bottom
    );
  }), [visibleNodes, positions, viewportBounds]);

  // Canvas edge drawing
  useCanvasEdges({
    canvasEdgeRef, visibleEdges, nodeMap, positionsRef,
    hoveredNodeId, selectedNodeId, focusedNodeSet, tracePathSet,
    severedEdgeSet: blastRadius.severedEdgeSet,
    isHealthMode: graphMode === "health"
  });

  // Linear Guide Walkthrough step handler
  const currentGuide = useMemo(() => {
    if (graphMode !== "guide") return null;
    return getLinearGuide(activeGuideId);
  }, [graphMode, activeGuideId]);

  const activeGuideStep = useMemo(() => {
    if (!currentGuide) return null;
    return currentGuide.steps[currentGuideStepIdx] || currentGuide.steps[0];
  }, [currentGuide, currentGuideStepIdx]);

  const jumpToGuideStep = useCallback((stepIdx) => {
    if (!currentGuide) return;
    const targetIdx = Math.max(0, Math.min(stepIdx, currentGuide.steps.length - 1));
    setCurrentGuideStepIdx(targetIdx);
    const targetStep = currentGuide.steps[targetIdx];
    if (targetStep) centerOnNode(targetStep.nodeId);
  }, [currentGuide, centerOnNode]);

  // Export handlers
  const handleExportJSON = useCallback(() => {
    const data = exportSubgraphJSON(activeSlice);
    const blob = new Blob([data], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `scoutit_${graphMode}_subgraph.json`;
    a.click();
    URL.revokeObjectURL(url);
    setExportNotice("Subgraph JSON downloaded successfully");
    setTimeout(() => setExportNotice(null), 3000);
  }, [activeSlice, graphMode]);

  const handleExportRAG = useCallback(async () => {
    // 639-chunk generation is synchronous and blocks the main thread for a
    // noticeable beat. Announce it and yield so the notice paints first.
    setExportNotice("Building knowledge base...");
    await new Promise((r) => setTimeout(r, 30));
    try {
      const data = JSON.stringify(getAtomicRAGChunks(MASTER_FLOW_NODES, MASTER_FLOW_EDGES, { role: "admin", includePlanned: true }), null, 2);
      const blob = new Blob([data], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `scoutit_rag_knowledge_base_v2.json`;
      a.click();
      URL.revokeObjectURL(url);
      setExportNotice("Atomic RAG Knowledge Base downloaded");
    } catch {
      setExportNotice("Export failed: please try again.");
    }
    setTimeout(() => setExportNotice(null), 3000);
  }, [MASTER_FLOW_NODES, MASTER_FLOW_EDGES]);

  return (
    <div ref={containerRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      className="relative w-full h-dvh bg-[#07070e] select-none flex flex-col font-sans overflow-hidden">

      {/* ── TOP CONTROL TOOLBAR (High-Contrast & Distinct Navigation) ── */}
      <div className="absolute top-3 left-3 right-3 z-30 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        
        {/* Left: Mode Switcher & Slicing Tabs */}
        <div className="flex flex-wrap items-center gap-2 bg-[#0e0e1a]/95 backdrop-blur-xl px-3.5 py-2 rounded-2xl border border-white/25 shadow-2xl pointer-events-auto">
          
          {/* Main Mode Tabs */}
          <div className="flex items-center gap-1 bg-white/10 p-1 rounded-xl border border-white/20 text-xs font-mono">
            <button type="button"
              onClick={() => { setGraphMode("master"); resetView(); }}
              className={`flex items-center gap-1.5 min-h-11 px-3 py-2 rounded-lg transition-colors font-bold text-xs ${
                graphMode === "master"
                  ? "bg-[var(--accent)] text-black shadow-md"
                  : "text-white/80 hover:text-white"
              }`}
            >
              <Layers size={14} />
              <span>Master Graph ({MASTER_FLOW_NODES.length})</span>
            </button>
            <button type="button"
              onClick={() => { setGraphMode("role"); resetView(); }}
              className={`flex items-center gap-1.5 min-h-11 px-3 py-2 rounded-lg transition-colors font-bold text-xs ${
                graphMode === "role"
                  ? "bg-[var(--accent)] text-black shadow-md"
                  : "text-white/80 hover:text-white"
              }`}
            >
              <Compass size={14} />
              <span>Role Journeys</span>
            </button>
            <button type="button"
              onClick={() => { setGraphMode("workflow"); resetView(); }}
              className={`flex items-center gap-1.5 min-h-11 px-3 py-2 rounded-lg transition-colors font-bold text-xs ${
                graphMode === "workflow"
                  ? "bg-[var(--accent)] text-black shadow-md"
                  : "text-white/80 hover:text-white"
              }`}
            >
              <Zap size={14} />
              <span>Workflows</span>
            </button>
            <button type="button"
              onClick={() => { setGraphMode("guide"); resetView(); }}
              className={`flex items-center gap-1.5 min-h-11 px-3 py-2 rounded-lg transition-colors font-bold text-xs ${
                graphMode === "guide"
                  ? "bg-[var(--accent)] text-black shadow-md"
                  : "text-white/80 hover:text-white"
              }`}
            >
              <BookOpen size={14} />
              <span>User Guides</span>
            </button>
            <button type="button"
              onClick={() => { setGraphMode("health"); resetView(); }}
              className={`flex items-center gap-1.5 min-h-11 px-3 py-2 rounded-lg transition-colors font-bold text-xs ${
                graphMode === "health"
                  ? "bg-red-500 text-white shadow-md shadow-red-950"
                  : "text-white/80 hover:text-white"
              }`}
            >
              <Activity size={14} />
              <span>Incident Signals ({blastRadius.totalAffectedCount > 0 ? `${blastRadius.totalAffectedCount} Impacted` : "Nominal"})</span>
            </button>
          </div>

          {/* Role selector in Role Mode */}
          {graphMode === "role" && (
            <div className="flex flex-wrap items-center gap-1 bg-black/80 p-0.5 rounded-lg border border-white/20 text-xs font-mono">
              {[
                ["visitor", "Visitor"],
                ["seeker", "Seeker / Buyer"],
                ["owner", "Owner"],
                ["enterprise", "Enterprise"],
                ["broker", "Broker"],
                ["operator", "Operator"],
                ["provider", "Provider"],
                ["staff", "Staff"],
                ["admin", "Admin"]
              ].map(([r, l]) => (
                <button type="button"
                  key={r}
                  onClick={() => setActiveRole(r)}
                  className={`min-h-11 px-3 py-2 rounded-md transition-colors font-semibold text-xs ${
                    activeRole === r
                      ? "bg-[var(--accent)] text-black font-bold"
                      : "text-white/70 hover:text-white"
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>
          )}

          {/* Workflow selector in Workflow Mode */}
          {graphMode === "workflow" && (
            <select
              aria-label="Filter by workflow"
              value={activeWorkflow}
              onChange={e => setActiveWorkflow(e.target.value)}
              className="min-h-11 bg-black/80 border border-[var(--accent)]/60 rounded-lg px-3 py-2 text-xs text-[var(--accent)] font-mono font-bold focus:outline-none focus:ring-2 focus:ring-[var(--accent)] max-w-[260px] truncate"
            >
              {Object.keys(WORKFLOW_DEFINITIONS).map(k => (
                <option key={k} value={k}>{WORKFLOW_DEFINITIONS[k].name}</option>
              ))}
            </select>
          )}

          {/* Guide selector in Guide Mode */}
          {graphMode === "guide" && (
            <select
              aria-label="Filter by user guide"
              value={activeGuideId}
              onChange={e => { setActiveGuideId(e.target.value); setCurrentGuideStepIdx(0); }}
              className="min-h-11 bg-black/80 border border-[var(--accent)]/60 rounded-lg px-3 py-2 text-xs text-[var(--accent)] font-mono font-bold focus:outline-none focus:ring-2 focus:ring-[var(--accent)] max-w-[260px] truncate"
            >
              {Object.keys(LINEAR_GUIDE_DEFINITIONS).map(k => (
                <option key={k} value={k}>{LINEAR_GUIDE_DEFINITIONS[k].title}</option>
              ))}
            </select>
          )}

          {/* Incident Scenario & Filter controls in Health Mode */}
          {graphMode === "health" && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Select incident scenario"
                value={activeScenarioId}
                onChange={e => {
                  setActiveScenarioId(e.target.value);
                  const scen = INCIDENT_SCENARIOS[e.target.value];
                  if (scen && scen.faultedNodeIds.length > 0) {
                    centerOnNode(scen.faultedNodeIds[0]);
                  }
                }}
                className="min-h-11 bg-black/90 border border-red-500/70 rounded-lg px-3 py-2 text-xs text-red-200 font-mono font-bold focus:outline-none focus:ring-2 focus:ring-red-500 max-w-[280px] truncate"
              >
                {Object.values(INCIDENT_SCENARIOS).map(scen => (
                  <option key={scen.id} value={scen.id}>
                    {scen.id === "NOMINAL" ? "[OK]" : "[ALERT]"} {scen.name}
                  </option>
                ))}
              </select>

              {activeScenarioId === "CUSTOM" && (
                <button type="button"
                  onClick={() => {
                    setCustomFaultedNodeIds(prev =>
                      prev.includes(selectedNodeId)
                        ? prev.filter(id => id !== selectedNodeId)
                        : [...prev, selectedNodeId]
                    );
                  }}
                  className={`min-h-11 px-3 py-2 rounded-lg text-xs font-mono font-bold transition-colors border ${
                    customFaultedNodeIds.includes(selectedNodeId)
                      ? "bg-red-500 text-white border-red-400"
                      : "bg-white/10 text-white/90 border-white/20 hover:bg-white/20"
                  }`}
                >
                  {customFaultedNodeIds.includes(selectedNodeId) ? "Clear Injected Fault" : "+ Fault Selected"}
                </button>
              )}

              <select
                aria-label="Filter incident nodes"
                value={healthFilter}
                onChange={e => setHealthFilter(e.target.value)}
                className="min-h-11 bg-black/80 border border-white/25 rounded-lg px-2.5 py-2 text-xs text-white font-mono font-semibold focus:outline-none focus:border-red-400"
              >
                <option value="all">View: All Nodes</option>
                <option value="affected">Faulted & Blast Radius</option>
                <option value="faulted">Faulted Only</option>
                <option value="exceptions">Exceptions Only</option>
                <option value="recovery">Recovery Only</option>
              </select>

              <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-black/60 border border-white/15 text-xs font-mono">
                <span className="text-red-400 font-bold flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-pulse" />
                  {blastRadius.faultedNodeIds.length} Faulted
                </span>
                <span className="text-white/60">·</span>
                <span className="text-amber-300 font-bold">
                  {blastRadius.impactedNodeIds.length} Severed
                </span>
                <span className="text-white/60">·</span>
                <span className="text-sky-300 font-bold">
                  {blastRadius.severedRoles.length} Roles
                </span>
              </div>
            </div>
          )}

          {/* Quick Search */}
          <div className="relative flex items-center">
            <Search className="absolute left-2.5 text-white/60" size={14} />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search canonical ID, route..."
              className="min-h-11 bg-black/70 border border-white/25 rounded-lg pl-8 pr-10 py-2 text-xs text-white placeholder-white/55 focus:outline-none focus:border-[var(--accent)] w-48 transition-colors font-medium"
            />
            {searchQuery && (
              <button type="button" aria-label="Clear the search" onClick={() => setSearchQuery("")} className="absolute right-0 min-h-11 min-w-11 flex items-center justify-center text-white/60 hover:text-white text-xs font-bold">
                <X size={14} />
              </button>
            )}
          </div>

          {/* Status Filter in Master Mode */}
          {graphMode === "master" && (
            <select
              aria-label="Filter by implementation status"
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="min-h-11 bg-black/80 border border-white/25 rounded-lg px-2.5 py-2 text-xs text-white font-mono font-semibold focus:outline-none focus:border-[var(--accent)]"
            >
              <option value="all">Status: All</option>
              <option value="VERIFIED">Verified Only</option>
              <option value="PARTIAL">Partial</option>
              <option value="NOT_STARTED">Not built</option>
              <option value="PLANNED">Planned</option>
              <option value="PROPOSED">Proposed</option>
            </select>
          )}

          {/* Domain Filter in Master Mode */}
          {graphMode === "master" && (
            <select
              aria-label="Filter by surface group"
              value={domainFilter}
              onChange={e => setDomainFilter(e.target.value)}
              className="min-h-11 bg-black/80 border border-white/25 rounded-lg px-2.5 py-2 text-xs text-white font-mono font-semibold focus:outline-none focus:border-[var(--accent)]"
            >
              <option value="all">Domain: All</option>
              <option value="core">Core</option>
              <option value="property">Property</option>
              <option value="discovery">Discovery</option>
              <option value="seeker">Seeker</option>
              <option value="deal">Deal</option>
              <option value="auth">Auth</option>
              <option value="connects">Connects</option>
              <option value="owner">Owner</option>
              <option value="broker">Broker</option>
              <option value="operator">Operator</option>
              <option value="sentinel">Sentinel</option>
              <option value="freshness">Freshness</option>
              <option value="legal">Legal</option>
              <option value="faq">FAQ</option>
              <option value="layer">Layer</option>
              <option value="crm">CRM</option>
              <option value="gis">GIS</option>
              <option value="admin">Admin</option>
            </select>
          )}

          {focusBranchId && (
            <button type="button"
              onClick={() => setFocusBranchId(null)}
              className="flex items-center gap-1.5 min-h-11 bg-[var(--accent)]/25 border border-[var(--accent)]/60 text-[var(--accent)] px-3 py-2 rounded-lg text-xs hover:bg-[var(--accent)]/35 transition-colors font-mono font-bold"
            >
              <X size={13} /><span>Clear Focus</span>
            </button>
          )}
        </div>

        {/* Center: Path Tracer (Master Mode only) */}
        {graphMode === "master" && (
          <div className="hidden xl:flex items-center gap-2 bg-[#0e0e1a]/95 backdrop-blur-xl px-3.5 py-2 rounded-2xl border border-white/25 shadow-2xl pointer-events-auto">
            <span className="text-[12px] font-mono uppercase text-[var(--accent)] font-bold tracking-wider">Path Tracer</span>
            <select
              aria-label="Select path tracer start node"
              value={traceSourceId}
              onChange={e => setTraceSourceId(e.target.value)}
              className="min-h-11 bg-black/80 border border-white/25 rounded-lg px-2.5 py-2 text-xs text-white max-w-[130px] truncate focus:outline-none"
            >
              {nodeOptions}
            </select>
            <ArrowRight size={13} className="text-white/60" />
            <select
              aria-label="Select path tracer target node"
              value={traceTargetId}
              onChange={e => setTraceTargetId(e.target.value)}
              className="min-h-11 bg-black/80 border border-white/25 rounded-lg px-2.5 py-2 text-xs text-white max-w-[130px] truncate focus:outline-none"
            >
              {nodeOptions}
            </select>
            <button type="button"
              onClick={runPathTracer}
              className="min-h-11 px-3 py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-bright)] text-black font-bold text-xs transition-colors shadow-sm"
            >
              Trace
            </button>
            {activeTracePath && (
              <button type="button" aria-label="Clear the traced path" onClick={() => setActiveTracePath(null)} className="min-h-11 min-w-11 flex items-center justify-center p-2 text-white/60 hover:text-white text-xs">
                <X size={14} />
              </button>
            )}
          </div>
        )}

        {/* Right: Reset Layout, Exports & Zoom Controls */}
        <div className="flex items-center gap-2 bg-[#0e0e1a]/95 backdrop-blur-xl p-2 rounded-2xl border border-white/25 shadow-2xl pointer-events-auto">
          
          {/* Reset Layout */}
          <button type="button"
            onClick={resetEntireLayout}
            title="Reset canvas and restore all dragged nodes back to their original placement"
            className="graph-control-btn flex items-center gap-1.5 min-h-11 px-3 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 text-amber-300 hover:text-amber-100 text-xs font-mono font-bold border border-amber-500/60 transition-colors shadow-md"
          >
            <RotateCcw size={14} className="text-amber-400" />
            <span>Reset Layout</span>
          </button>

          <div className="h-5 w-px bg-white/20" />

          {/* Export JSON & RAG */}
          <button type="button"
            onClick={handleExportJSON}
            title="Export Subgraph JSON"
            className="graph-control-btn flex items-center gap-1 min-h-11 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white/90 hover:text-white text-xs font-mono font-semibold border border-white/20 transition-colors"
          >
            <Download size={14} />
            <span className="hidden md:inline">JSON</span>
          </button>
          <button type="button"
            onClick={handleExportRAG}
            title="Export Atomic RAG Knowledge Base"
            className="graph-control-btn flex items-center gap-1 min-h-11 px-3 py-2 rounded-lg bg-[var(--accent)]/20 hover:bg-[var(--accent)]/35 text-[var(--accent)] text-xs font-mono font-bold border border-[var(--accent)]/50 transition-colors"
          >
            <Sparkles size={14} />
            <span className="hidden md:inline">RAG V2</span>
          </button>

          <div className="h-5 w-px bg-white/20" />

          {/* Zoom controls */}
          <button type="button" aria-label="Zoom in" onClick={() => doZoom(0.12)}  className="graph-control-btn min-h-11 min-w-11 flex items-center justify-center p-2 rounded-lg hover:bg-white/20 text-white/90 hover:text-white transition-colors" title="Zoom In"><ZoomIn size={16} /></button>
          <button type="button" aria-label="Zoom out" onClick={() => doZoom(-0.12)} className="graph-control-btn min-h-11 min-w-11 flex items-center justify-center p-2 rounded-lg hover:bg-white/20 text-white/90 hover:text-white transition-colors" title="Zoom Out"><ZoomOut size={16} /></button>
          <button type="button" aria-label="Fit canvas to screen" onClick={fitScreen}            className="graph-control-btn min-h-11 min-w-11 flex items-center justify-center p-2 rounded-lg hover:bg-white/20 text-white/90 hover:text-white transition-colors" title="Fit to Screen"><Crosshair size={16} /></button>
          <button type="button"
            onClick={resetView}
            title="Reset Zoom to 65%"
            className="graph-control-btn min-h-11 px-3 py-2 rounded-lg hover:bg-white/20 text-white/90 hover:text-white transition-colors text-xs font-mono font-bold"
          >
            {Math.round(displayScale * 100)}%
          </button>
          <div className="h-5 w-px bg-white/20" />
          <button type="button"
            aria-label="Toggle node inspector"
            onClick={() => setIsInspectorOpen(p => !p)}
            title="Toggle Node Inspector"
            className={`graph-control-btn min-h-11 min-w-11 flex items-center justify-center p-2 rounded-lg transition-colors ${
              isInspectorOpen ? "bg-white/25 text-[var(--accent)] border border-[var(--accent)]/50" : "hover:bg-white/20 text-white/80"
            }`}
          >
            <Eye size={16} />
          </button>
        </div>
      </div>

      {/* Toast Notification */}
      {exportNotice && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-50 bg-[var(--accent)] text-black font-bold font-mono text-xs px-5 py-2.5 rounded-full shadow-2xl flex items-center gap-2">
          <CheckCircle2 size={18} />
          <span>{exportNotice}</span>
        </div>
      )}

      {/* Real-Time Operational Incident Signal Banner */}
      <IncidentSignalBanner
        nodeMap={nodeMap}
        edgeCount={MASTER_FLOW_EDGES.length}
        scenarios={INCIDENT_SCENARIOS}
        activeFaultedNodeIds={activeFaultedNodeIds}
        onFocusNode={(nodeId) => {
          centerOnNode(nodeId);
          setSelectedNodeId(nodeId);
          setIsInspectorOpen(true);
        }}
        onTriggerScenario={(scenId) => {
          if (graphMode !== "health") setGraphMode("health");
          setActiveScenarioId(scenId);
        }}
        onInjectCustomFault={(nodeId) => {
          if (graphMode !== "health") setGraphMode("health");
          setActiveScenarioId("CUSTOM");
          setCustomFaultedNodeIds(prev =>
            prev.includes(nodeId) ? prev : [...prev, nodeId]
          );
        }}
      />

      {/* ── CANVAS ── */}
      <div className="flex-1 w-full h-full relative cursor-grab active:cursor-grabbing overflow-hidden">
        {/* Subtle grid background */}
        <svg className="absolute inset-0 w-full h-full pointer-events-none opacity-10" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="g-dot" width="40" height="40" patternUnits="userSpaceOnUse">
              <circle cx="20" cy="20" r="1.2" fill="rgba(255,255,255,.5)" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#g-dot)" />
        </svg>

        {/* Transformable Canvas Layer */}
        <div ref={canvasLayerRef} className="absolute origin-top-left" style={{ willChange: "transform" }}>
          {/* Canvas for curved bezier connection lines */}
          <canvas ref={canvasEdgeRef} className="absolute top-0 left-0 pointer-events-none z-0" />
          
          {/* Viewport-culled memoized node cards */}
          {culledNodes.map(node => {
            const p = positions[node.id] || { x: 0, y: 0 };
            const hStatus = graphMode === "health"
              ? getNodeHealthStatus(node.id, new Set(blastRadius.faultedNodeIds), blastRadius.blastRadiusSet)
              : null;
            return (
              <MemoizedNodeCard
                key={node.id}
                node={node}
                pos={p}
                isSelected={selectedNodeId === node.id}
                isDimmed={!!focusedNodeSet && !focusedNodeSet.has(node.id) && selectedNodeId !== node.id}
                isTraceActive={!!(tracePathSet && activeTracePath?.includes(node.id))}
                isFocusedBranch={focusBranchId === node.id}
                healthStatus={hStatus}
                onDragStart={handleNodeDragStart}
                onClick={handleNodeClick}
                onMouseEnter={setHoveredNodeId}
                onMouseLeave={setHoveredNodeId}
                onToggleFocus={handleToggleFocus}
              />
            );
          })}
        </div>
      </div>

      {/* ── INTERACTIVE GUIDE WALKTHROUGH PLAYER (Guide Mode) ── */}
      {graphMode === "guide" && activeGuideStep && (
        <div className="absolute bottom-12 left-1/2 -translate-x-1/2 z-40 w-[94%] max-w-2xl bg-[#0e0e1a]/95 backdrop-blur-2xl border-2 border-[var(--accent)]/60 rounded-3xl p-5 shadow-[0_0_60px_rgba(0,0,0,0.9)] text-white">
          <div className="flex items-center justify-between pb-3 border-b border-white/20">
            <div className="flex items-center gap-3">
              <span className="px-3 py-1 rounded-full bg-[var(--accent)] text-black font-mono font-bold text-xs shadow-md">
                Step {activeGuideStep.step} of {currentGuide?.steps.length}
              </span>
              <h3 className="font-bold text-[15px] text-white tracking-tight">{activeGuideStep.title}</h3>
            </div>
            <span className="text-[12px] font-mono text-white/70 uppercase font-bold bg-white/10 px-2.5 py-0.5 rounded-md">
              Role: {currentGuide?.role}
            </span>
          </div>

          <div className="py-3.5 space-y-2.5">
            <p className="text-[13px] text-white/95 leading-relaxed">
              <strong className="text-emerald-400 font-bold">What to do:</strong> {activeGuideStep.action}
            </p>
            <p className="text-[12px] text-[var(--accent)] font-mono leading-relaxed bg-[var(--accent)]/15 p-2.5 rounded-xl border border-[var(--accent)]/30">
              <strong>Helpful tip:</strong> {activeGuideStep.tip}
            </p>
          </div>

          <div className="pt-3 border-t border-white/20 flex items-center justify-between">
            <button type="button"
              onClick={() => jumpToGuideStep(currentGuideStepIdx - 1)}
              disabled={currentGuideStepIdx === 0}
              className="flex items-center gap-1 min-h-11 px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 disabled:opacity-30 disabled:pointer-events-none text-xs font-mono font-bold transition-colors"
            >
              <ChevronLeft size={16} /><span>Previous</span>
            </button>
            <div className="flex items-center gap-1.5">
              {currentGuide?.steps.map((s, idx) => (
                <button type="button"
                  key={s.step}
                  aria-label={`Jump to step ${s.step}`}
                  onClick={() => jumpToGuideStep(idx)}
                  className="min-h-11 min-w-11 flex items-center justify-center rounded-full transition-colors"
                  title={`Jump to step ${s.step}`}
                >
                  <span className={`h-2.5 rounded-full transition-[width,background-color] ${
                    idx === currentGuideStepIdx ? "bg-[var(--accent)] w-6" : "w-2.5 bg-white/30 hover:bg-white/60"
                  }`} />
                </button>
              ))}
            </div>
            <button type="button"
              onClick={() => jumpToGuideStep(currentGuideStepIdx + 1)}
              disabled={currentGuideStepIdx === currentGuide.steps.length - 1}
              className="flex items-center gap-1 min-h-11 px-4 py-2 rounded-xl bg-[var(--accent)] text-black hover:bg-[var(--accent-bright)] disabled:opacity-30 disabled:pointer-events-none text-xs font-mono font-bold transition-colors shadow-md"
            >
              <span>Next</span><ChevronRight size={16} />
            </button>
          </div>
        </div>
      )}

      {/* ── AUTHORITATIVE SCHEMA V2 NODE INSPECTOR PANEL ── */}
      {isInspectorOpen && selectedNode && (
        <aside className="absolute right-3 top-16 bottom-3 z-30 w-[390px] bg-[#0c0c18]/95 backdrop-blur-2xl border border-white/25 rounded-3xl p-5 shadow-2xl flex flex-col justify-between overflow-y-auto text-white">
          <div className="space-y-4">
            
            {/* Header: Canonical ID & Badges */}
            <div className="pb-3 border-b border-white/15 space-y-2">
              <div className="flex items-center justify-between">
                <span
                  className="text-[12px] font-mono uppercase px-2.5 py-1 rounded-lg border font-bold flex items-center gap-1.5"
                  style={{
                    color: TYPE_CONFIG[selectedNode.nodeType || selectedNode.type]?.color,
                    borderColor: TYPE_CONFIG[selectedNode.nodeType || selectedNode.type]?.border,
                    background: TYPE_CONFIG[selectedNode.nodeType || selectedNode.type]?.bg
                  }}
                >
                  {TYPE_CONFIG[selectedNode.nodeType || selectedNode.type]?.icon} {TYPE_CONFIG[selectedNode.nodeType || selectedNode.type]?.label || selectedNode.type}
                </span>
                
                <div className="flex items-center gap-1">
                  <span
                    className="text-[12px] font-mono uppercase px-2 py-0.5 rounded border font-semibold flex items-center gap-1"
                    style={{
                      color: STATUS_CONFIG[selectedNode.implementationStatus]?.color,
                      borderColor: STATUS_CONFIG[selectedNode.implementationStatus]?.border,
                      background: STATUS_CONFIG[selectedNode.implementationStatus]?.bg
                    }}
                  >
                    <span>{STATUS_CONFIG[selectedNode.implementationStatus]?.icon}</span>
                    <span>{STATUS_CONFIG[selectedNode.implementationStatus]?.label}</span>
                  </span>
                  <button type="button"
                    aria-label="Center canvas on node"
                    title="Center canvas on node"
                    onClick={() => centerOnNode(selectedNode.id)}
                    className="min-h-11 min-w-11 flex items-center justify-center text-white/60 hover:text-white p-2 rounded-lg"
                  >
                    <Crosshair size={15} />
                  </button>
                  <button type="button" aria-label="Close node inspector" onClick={() => setIsInspectorOpen(false)} className="min-h-11 min-w-11 flex items-center justify-center text-white/60 hover:text-white p-2 rounded-lg">
                    <X size={15} />
                  </button>
                </div>
              </div>

              <div>
                <span className="text-[12px] font-mono text-[var(--accent)] font-bold block truncate">
                  CANONICAL: {selectedNode.canonicalId || selectedNode.id}
                </span>
                <h3 className="text-[15px] font-bold text-white leading-snug tracking-tight mt-0.5">
                  {selectedNode.name}
                </h3>
              </div>

              <p className="text-[12px] text-white/90 leading-relaxed font-normal">
                {selectedNode.description || selectedNode.purpose}
              </p>
              
              <div className="pt-2 flex items-center justify-between gap-2 text-[12px] font-mono">
                <span className="text-[var(--accent)] truncate max-w-[200px] font-semibold">{selectedNode.route}</span>
                {selectedNode.route?.startsWith("/") && !selectedNode.route.startsWith("/api/") && !selectedNode.route.includes("[") && !selectedNode.route.includes(":") ? (
                  <a
                    href={selectedNode.route}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 min-h-11 px-3 py-2 rounded-xl bg-[var(--accent)]/15 border border-[var(--accent)]/50 text-[var(--accent)] hover:bg-[var(--accent)]/25 text-[12px] font-mono font-bold transition-colors shrink-0"
                  >
                    <span>Open Live Surface</span>
                    <ExternalLink size={12} />
                  </a>
                ) : selectedNode.route?.startsWith("/") && !selectedNode.route.startsWith("/api/") ? (
                  <button type="button"
                    onClick={() => handleNavigate(selectedNode.route.replace(/\[[^\]]+\]/g, "sample-space"))}
                    className="min-h-11 px-3 py-2 flex items-center gap-1 text-[var(--accent)] hover:underline font-bold shrink-0"
                  >
                    <span>Visit Page</span>
                    <ExternalLink size={12} />
                  </button>
                ) : null}
              </div>
            </div>

            {/* Interactive Logic Blueprint & Humanized Diagram */}
            <NodeLogicDiagram
              node={selectedNode}
              nodeMap={nodeMap}
              onNavigateToNode={(nodeId) => {
                centerOnNode(nodeId);
                setSelectedNodeId(nodeId);
              }}
              onSimulateFault={(nodeId) => {
                if (graphMode !== "health") setGraphMode("health");
                setActiveScenarioId("CUSTOM");
                setCustomFaultedNodeIds(prev =>
                  prev.includes(nodeId)
                    ? prev.filter(id => id !== nodeId)
                    : [...prev, nodeId]
                );
              }}
              isFaulted={selectedDossier?.healthStatus === "FAULTED"}
              isBlastRadius={selectedDossier?.healthStatus === "BLAST_RADIUS"}
            />

            {/* Operational Incident Dossier & Alert Telemetry */}
            {selectedDossier && (graphMode === "health" || selectedDossier.healthStatus !== "NOMINAL" || selectedNode.type === "EXCEPTION") && (
              <div className={`space-y-2.5 p-3.5 rounded-2xl border transition-colors ${
                selectedDossier.healthStatus === "FAULTED"
                  ? "bg-red-500/20 border-red-500/70 shadow-[0_0_25px_rgba(239,68,68,0.3)]"
                  : selectedDossier.healthStatus === "BLAST_RADIUS"
                  ? "bg-amber-500/20 border-amber-500/70 shadow-[0_0_25px_rgba(245,158,11,0.25)]"
                  : "bg-emerald-500/15 border-emerald-500/40"
              }`}>
                <div className="flex items-center justify-between pb-2 border-b border-white/15">
                  <span className={`text-[12px] font-mono font-bold uppercase flex items-center gap-1.5 ${
                    selectedDossier.healthStatus === "FAULTED" ? "text-red-300" : selectedDossier.healthStatus === "BLAST_RADIUS" ? "text-amber-300" : "text-emerald-300"
                  }`}>
                    {selectedDossier.healthStatus === "FAULTED" && <Flame size={14} className="text-red-400 animate-pulse" />}
                    {selectedDossier.healthStatus === "BLAST_RADIUS" && <Radio size={14} className="text-amber-400" />}
                    {selectedDossier.healthStatus === "NOMINAL" && <ShieldCheck size={14} className="text-emerald-400" />}
                    <span>
                      {selectedDossier.healthStatus === "FAULTED"
                        ? "Primary Fault Origin"
                        : selectedDossier.healthStatus === "BLAST_RADIUS"
                        ? "Severed / In Blast Radius"
                        : "Operational Nominal"}
                    </span>
                  </span>
                  <span className="text-[12px] font-mono uppercase px-2 py-0.5 rounded bg-black/40 border border-white/15 text-white/80 font-bold">
                    {selectedDossier.healthStatus === "BLAST_RADIUS" ? `Depth +${selectedDossier.depthInIncident}` : selectedDossier.domain}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[12px] font-mono">
                  <div className="bg-black/40 p-2 rounded-xl border border-white/10">
                    <span className="text-white/60 block text-[12px]">Downstream Impact:</span>
                    <strong className="text-white text-[13px]">{selectedDossier.downstreamImpactCount} nodes</strong>
                  </div>
                  <div className="bg-black/40 p-2 rounded-xl border border-white/10">
                    <span className="text-white/60 block text-[12px]">Direct Outgoing:</span>
                    <strong className="text-white text-[13px]">{selectedDossier.directChildrenCount} paths</strong>
                  </div>
                </div>

                {/* Primary Triage Source Files */}
                {selectedDossier.triageFiles.length > 0 && (
                  <div className="space-y-1">
                    <span className="text-[12px] font-mono text-white/70 uppercase font-bold flex items-center gap-1">
                      <FileCode size={13} className="text-[var(--accent)]" />
                      <span>Triage Files ({selectedDossier.triageFiles.length})</span>
                    </span>
                    <div className="space-y-1">
                      {selectedDossier.triageFiles.map((f, i) => (
                        <div key={i} className="text-[12px] font-mono text-amber-200/90 truncate bg-black/50 px-2 py-1 rounded-lg border border-white/10" title={f}>
                          {f}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Connected Recovery Playbooks */}
                {selectedDossier.connectedRecoveryNodes.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <span className="text-[12px] font-mono text-cyan-300 uppercase font-bold flex items-center gap-1">
                      <RotateCcw size={13} className="text-cyan-400" />
                      <span>Recovery Actions</span>
                    </span>
                    <div className="space-y-1">
                      {selectedDossier.connectedRecoveryNodes.map(rec => (
                        <button type="button"
                          key={rec.id}
                          onClick={() => centerOnNode(rec.id)}
                          className="w-full text-left p-2 rounded-xl bg-cyan-950/40 border border-cyan-500/40 hover:border-cyan-400 hover:bg-cyan-900/40 transition flex items-center justify-between text-[12px] font-mono text-cyan-200"
                        >
                          <span className="truncate">{rec.name}</span>
                          <ChevronRight size={13} className="text-cyan-400 shrink-0 ml-1" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Simulation Action Button */}
                <div className="pt-1">
                  <button type="button"
                    onClick={() => {
                      if (graphMode !== "health") setGraphMode("health");
                      setActiveScenarioId("CUSTOM");
                      setCustomFaultedNodeIds(prev =>
                        prev.includes(selectedNode.id)
                          ? prev.filter(id => id !== selectedNode.id)
                          : [...prev, selectedNode.id]
                      );
                    }}
                    className={`w-full py-1.5 px-3 rounded-xl text-xs font-mono font-bold transition border flex items-center justify-center gap-1.5 ${
                      activeFaultedNodeIds.includes(selectedNode.id)
                        ? "bg-red-500/30 text-red-200 border-red-500 hover:bg-red-500/40"
                        : "bg-white/10 text-white/90 border-white/20 hover:bg-white/20"
                    }`}
                  >
                    <Activity size={13} />
                    <span>{activeFaultedNodeIds.includes(selectedNode.id) ? "Clear Injected Fault" : "Simulate Outage on This Node"}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Codebase & Grounding Evidence Section */}
            {selectedNode.evidence && selectedNode.evidence.length > 0 && (
              <div className="space-y-2 p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30">
                <span className="font-mono text-[12px] uppercase text-emerald-400 font-bold flex items-center gap-1.5">
                  <ShieldCheck size={14} />
                  <span>Grounding Evidence ({selectedNode.evidence.length})</span>
                </span>
                <div className="space-y-1.5">
                  {selectedNode.evidence.map((ev, i) => (
                    <div key={i} className="text-[12px] font-mono bg-black/40 p-2 rounded-lg border border-white/10 space-y-0.5">
                      <div className="flex items-center justify-between text-emerald-300 font-bold text-[12px]">
                        <span>[{ev.kind}] {ev.symbol ? `· ${ev.symbol}` : ''}</span>
                        <span className="text-[12px] text-white/60">{ev.provenance}</span>
                      </div>
                      {ev.path && (
                        <div className="text-white/80 truncate text-[12px]" title={ev.path}>
                          {ev.path}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 1. Where did we come from? (Upstream steps) */}
            <div className="space-y-2">
              <span className="font-mono text-[12px] uppercase text-white/85 font-bold flex items-center gap-2">
                <MapPin size={14} className="text-sky-400" />
                <span>1. Where did we come from? ({selectedNode.parents?.length || 0})</span>
              </span>
              <div className="space-y-1.5">
                {selectedNode.parents?.length ? selectedNode.parents.map(pid => {
                  const pn = nodeMap.get(pid);
                  return (
                    <button type="button"
                      key={pid}
                      onClick={() => centerOnNode(pid)}
                      className="w-full text-left p-2.5 rounded-xl bg-[#141428] border border-white/20 hover:border-[var(--accent)]/70 hover:bg-[var(--accent)]/15 transition flex items-center justify-between group shadow-sm"
                    >
                      <div className="truncate pr-2">
                        <span className="text-white font-bold text-[12px] group-hover:text-white truncate block">{pn?.name || pid}</span>
                        <span className="text-[12px] font-mono text-white/60 block">{pn?.canonicalId || pn?.type}</span>
                      </div>
                      <ChevronLeft size={15} className="text-white/70 group-hover:text-[var(--accent)] shrink-0" />
                    </button>
                  );
                }) : (
                  <p className="text-[12px] text-white/60 italic p-2.5 bg-black/40 rounded-xl border border-white/10">
                    Root starting point (No upstream steps)
                  </p>
                )}
              </div>
            </div>

            {/* 2. What can you do here? */}
            {selectedNode.actions?.length > 0 && (
              <div className="space-y-2">
                <span className="font-mono text-[12px] uppercase text-emerald-400 font-bold flex items-center gap-2">
                  <Zap size={14} />
                  <span>2. What can you do here?</span>
                </span>
                <ul className="space-y-1.5">
                  {selectedNode.actions.map((a, i) => (
                    <li key={i} className="p-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 text-[12px] flex items-center gap-2 font-medium">
                      <Zap size={13} className="shrink-0 text-emerald-400" />
                      <span>{a}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* 3. Where does this lead next? */}
            <div className="space-y-2">
              <span className="font-mono text-[12px] uppercase text-white/85 font-bold flex items-center gap-2">
                <ChevronRight size={15} className="text-emerald-400" />
                <span>3. Where does this lead next? ({selectedNode.children?.length || 0})</span>
              </span>
              <div className="space-y-1.5">
                {selectedNode.children?.length ? selectedNode.children.map(cid => {
                  const cn = nodeMap.get(cid);
                  return (
                    <button type="button"
                      key={cid}
                      onClick={() => centerOnNode(cid)}
                      className="w-full text-left p-2.5 rounded-xl bg-[#141428] border border-white/20 hover:border-[var(--accent)]/70 hover:bg-[var(--accent)]/15 transition flex items-center justify-between group shadow-sm"
                    >
                      <div className="truncate pr-2">
                        <span className="text-white font-bold text-[12px] group-hover:text-white truncate block">{cn?.name || cid}</span>
                        <span className="text-[12px] font-mono text-white/60 block">{cn?.canonicalId || cn?.type}</span>
                      </div>
                      <ChevronRight size={15} className="text-white/70 group-hover:text-[var(--accent)] shrink-0" />
                    </button>
                  );
                }) : (
                  <p className="text-[12px] text-white/60 italic p-2.5 bg-black/40 rounded-xl border border-white/10">
                    Terminal milestone (Journey completes here)
                  </p>
                )}
              </div>
            </div>

            {/* 4. What if something goes wrong? (Exceptions) */}
            {selectedNode.exceptions?.length > 0 && (
              <div className="space-y-2">
                <span className="font-mono text-[12px] uppercase text-amber-400 font-bold flex items-center gap-2">
                  <AlertCircle size={14} />
                  <span>4. What if something goes wrong?</span>
                </span>
                <ul className="space-y-1.5">
                  {selectedNode.exceptions.map((exc, i) => (
                    <li key={i} className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-100 text-[12px] flex items-start gap-2">
                      <AlertCircle size={14} className="shrink-0 text-amber-400 mt-0.5" />
                      <span className="leading-relaxed">{exc}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* 5. How to fix it (Recovery) */}
            {selectedNode.recovery?.length > 0 && (
              <div className="space-y-2">
                <span className="font-mono text-[12px] uppercase text-sky-400 font-bold flex items-center gap-2">
                  <RotateCcw size={14} />
                  <span>5. How to recover & continue</span>
                </span>
                <ul className="space-y-1.5">
                  {selectedNode.recovery.map((rec, i) => (
                    <li key={i} className="p-2.5 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-100 text-[12px] flex items-start gap-2">
                      <CheckCircle2 size={14} className="shrink-0 text-sky-400 mt-0.5" />
                      <span className="leading-relaxed">{rec}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* 6. Data & System Contract */}
            <div className="space-y-2">
              <span className="font-mono text-[12px] uppercase text-blue-400 font-bold flex items-center gap-2">
                <Database size={14} />
                <span>6. Data & System Contract</span>
              </span>
              <div className="p-3 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-100 text-[12px] space-y-1.5">
                <div><strong className="text-blue-200">Database:</strong> {selectedNode.database || "None"}</div>
                <div><strong className="text-blue-200">Auth Gate:</strong> {selectedNode.auth || "Public access"}</div>
                {selectedNode.telemetry && (
                  <div>
                    <strong className="text-blue-200">Telemetry:</strong>
                    <span className="font-mono text-[12px] text-amber-300 ml-1">
                      {selectedNode.telemetry.eventName}
                    </span>
                  </div>
                )}
                {selectedNode.systems && selectedNode.systems.length > 0 && (
                  <div>
                    <strong className="text-blue-200">Files & APIs:</strong>
                    <div className="mt-1 space-y-0.5">
                      {selectedNode.systems.map((sys, i) => (
                        <div key={i} className="font-mono text-[12px] text-white/90 truncate">• {sys}</div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

          </div>
        </aside>
      )}

      {/* Stats Bar */}
      <div className="absolute bottom-3 left-3 z-30 flex items-center gap-3 bg-[#0e0e1a]/95 backdrop-blur-xl px-3.5 py-1.5 rounded-xl border border-white/20 text-[12px] font-mono text-white/80 pointer-events-none shadow-xl">
        <span>Mode: <strong className="text-[var(--accent)] uppercase font-bold">{graphMode}</strong></span>
        <span>·</span>
        <span>{culledNodes.length}/{visibleNodes.length} nodes visible</span>
        <span>·</span>
        <span>{visibleEdges.length} connections</span>
        <span>·</span>
        <span>{Math.round(displayScale * 100)}% zoom</span>
      </div>
    </div>
  );
}
