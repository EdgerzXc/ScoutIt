"use client";

import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import {
  Utensils,
  Building2,
  Briefcase,
  Hotel,
  KeyRound,
  CalendarRange,
  CheckCircle2,
  FileText,
  Activity,
  ShieldCheck,
  LayoutDashboard,
  Box,
  UsersRound,
  Users,
  ClipboardList,
  Lock,
} from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import ScoutItWordmark from "@/components/brand/ScoutItWordmark";

const CONSOLE_MODULES = [
  { id: "portfolio", label: "Portfolio & Health", shortLabel: "Portfolio", icon: LayoutDashboard },
  { id: "inventory", label: "Units & Delegation", shortLabel: "Inventory", icon: Box },
  { id: "team", label: "Team & Access", shortLabel: "Team", icon: UsersRound },
  { id: "crm", label: "CRM & Q&A Review", shortLabel: "CRM & Q&A", icon: Users },
  { id: "projects", label: "Projects & Finance", shortLabel: "Projects", icon: ClipboardList },
];

const SAMPLE_ASSETS = [
  {
    id: "asset-bgc",
    title: "Sample Tower BGC",
    category: "Commercial",
    location: "Bonifacio Global City, Taguig",
    status: "Live",
    completeness: 92,
    units: 18,
    note: "Multi-floor office stack with active unit grid and 2 broker delegation handshakes.",
  },
  {
    id: "asset-makati",
    title: "Sample Flagship Dining Makati",
    category: "Restaurant & F&B",
    location: "Legazpi Village, Makati",
    status: "Pending",
    completeness: 78,
    units: 4,
    note: "Includes kitchen MEP specs, grease-trap capacity notes, and private dining buy-out zones.",
  },
  {
    id: "asset-bayfront",
    title: "Sample Bayfront Suites",
    category: "Hospitality",
    location: "Entertainment City, Paranaque",
    status: "Off-Market",
    completeness: 84,
    units: 24,
    note: "Room-class key hierarchy held off-market while seasonal rate bands are finalized.",
  },
];

const SAMPLE_UNITS = [
  { code: "12F-A", floor: "12F", size: "145 sqm", status: "Vacant", rate: "PHP 185,000 / mo" },
  { code: "12F-B", floor: "12F", size: "120 sqm", status: "Occupied", rate: "PHP 152,000 / mo" },
  { code: "13F-A", floor: "13F", size: "210 sqm", status: "Vacant", rate: "PHP 268,000 / mo" },
  { code: "13F-B", floor: "13F", size: "98 sqm", status: "Reserved", rate: "PHP 124,000 / mo" },
  { code: "14F-A", floor: "14F", size: "180 sqm", status: "Occupied", rate: "PHP 230,000 / mo" },
  { code: "14F-B", floor: "14F", size: "160 sqm", status: "Vacant", rate: "PHP 204,000 / mo" },
];

const SAMPLE_SEATS = [
  {
    id: "admin",
    name: "Elena Santos (Sample)",
    role: "Admin",
    scope: "All buildings & billing controls",
    permissions: [
      { label: "Publish Listings", granted: true },
      { label: "Manage Unit Inventory", granted: true },
      { label: "Approve Broker Delegations", granted: true },
      { label: "View Deal Pipeline", granted: true },
      { label: "Export Audit Logs", granted: true },
    ],
  },
  {
    id: "director",
    name: "Marco Reyes (Sample)",
    role: "Leasing Director",
    scope: "BGC & Makati portfolios",
    permissions: [
      { label: "Publish Listings", granted: true },
      { label: "Manage Unit Inventory", granted: true },
      { label: "Approve Broker Delegations", granted: true },
      { label: "View Deal Pipeline", granted: true },
      { label: "Export Audit Logs", granted: false },
    ],
  },
  {
    id: "manager",
    name: "Tessa Lim (Sample)",
    role: "Listing Manager",
    scope: "Assigned building floorplans & Q&A",
    permissions: [
      { label: "Publish Listings", granted: false },
      { label: "Manage Unit Inventory", granted: true },
      { label: "Approve Broker Delegations", granted: false },
      { label: "View Deal Pipeline", granted: false },
      { label: "Export Audit Logs", granted: false },
    ],
  },
  {
    id: "viewer",
    name: "Daniel Cruz (Sample)",
    role: "Viewer",
    scope: "Read-only executive snapshot",
    permissions: [
      { label: "Publish Listings", granted: false },
      { label: "Manage Unit Inventory", granted: false },
      { label: "Approve Broker Delegations", granted: false },
      { label: "View Deal Pipeline", granted: true },
      { label: "Export Audit Logs", granted: false },
    ],
  },
];

const SAMPLE_PRESETS = {
  development: {
    label: "Real Estate Development",
    target: "Sample Tower BGC",
    stages: [
      { name: "Pre-Selling", state: "Complete" },
      { name: "Groundbreaking", state: "Complete" },
      { name: "Structural Topping Off", state: "Active" },
      { name: "Fit-Out Handover", state: "Queued" },
      { name: "Occupancy Permit", state: "Queued" },
    ],
  },
  fnb: {
    label: "F&B Flagship Fit-Out",
    target: "Sample Flagship Dining Makati",
    stages: [
      { name: "MEP & Exhaust Sign-Off", state: "Complete" },
      { name: "Kitchen Rough-In", state: "Complete" },
      { name: "Cold-Chain & Bar Build", state: "Active" },
      { name: "Sanitary & Fire Clearances", state: "Queued" },
      { name: "Soft Opening", state: "Queued" },
    ],
  },
  hotel: {
    label: "Hotel Wing Renovation",
    target: "Sample Bayfront Suites",
    stages: [
      { name: "Suite Inventory Freeze", state: "Complete" },
      { name: "FF&E Procurement", state: "Active" },
      { name: "Key-Card & Systems Test", state: "Queued" },
      { name: "Seasonal Rate Publish", state: "Queued" },
      { name: "Wing Reopening", state: "Queued" },
    ],
  },
};

const VERTICALS = [
  {
    id: "restaurant",
    shortLabel: "Restaurants & F&B",
    title: "Restaurants & F&B Groups",
    code: "VERTICAL 01 // CULINARY & HOSPITALITY FOOTPRINT",
    icon: Utensils,
    summary:
      "Spatial operations for flagship dining rooms, multi-branch commissaries, and high-throughput culinary sites.",
    capabilities: [
      "Floorplan & table/zone mapping across dining, bar, and terrace footprints",
      "Kitchen, exhaust, grease-trap, and MEP utility capacity verification",
      "Zone and seating capacity schedules across dining, bar, and terrace areas",
      "Private dining room and full-buyout intake notes",
    ],
    dossierSpecs: [
      "As-built kitchen MEP & exhaust CFM schematics",
      "Seating capacity matrix by zone & fire-code occupancy",
      "Delivery / cold-chain loading bay access spec",
    ],
    telemetryFocus: "Seating capacity, kitchen MEP specs, loading access",
  },
  {
    id: "developer",
    shortLabel: "Developers",
    title: "Real Estate Developers",
    code: "VERTICAL 02 // MASTER-PLAN & TOWER INVENTORY",
    icon: Building2,
    summary:
      "Portfolio-wide command over multi-tower inventory, construction milestones, and syndicated broker distribution.",
    capabilities: [
      "Multi-tower master-plan inventory with floor-by-floor unit grids",
      "Construction milestone updates from site prep through turnover",
      "Bulk CSV & PDF architectural dossier ingestion at portfolio scale",
      "Broker syndicate delegation with controlled unit handshakes",
    ],
    dossierSpecs: [
      "Tower & floor stacking plan (CSV / architectural PDF)",
      "Phase milestone schedule & HLURB / DHSUD permit references",
      "Delegation rules for external brokerage syndicates",
    ],
    telemetryFocus: "Sell-through velocity, milestone completion, unit allocation",
  },
  {
    id: "brokerage",
    shortLabel: "Brokerages",
    title: "Licensed Brokerages & Advisory",
    code: "VERTICAL 03 // DEAL ROOMS & MANDATE RBAC",
    icon: Briefcase,
    summary:
      "Structured agency operations for PRC-licensed advisory desks managing exclusive mandates and deal pipelines.",
    capabilities: [
      "Team Role Matrix (Pilot Preview) for brokers, leasing directors, and viewers",
      "Delegated mandate claims & owner handshake approvals (DelegationRequests)",
      "Private double-blind deal rooms with sealed identity reveals",
      "Commission, pitch pipeline, and thread tracking per mandate",
    ],
    dossierSpecs: [
      "PRC brokerage license & designated signatory roster",
      "Active authority-to-sell / lease mandate documentation",
      "Team seat role matrix & deal-room routing rules",
    ],
    telemetryFocus: "Pitch status, active deal threads, mandate standing",
  },
  {
    id: "hospitality",
    shortLabel: "Hospitality",
    title: "Hospitality & Hotel Groups",
    code: "VERTICAL 04 // KEY HIERARCHY & VIP GATES",
    icon: Hotel,
    summary:
      "Unified spatial intelligence for boutique hotels, serviced residences, and multi-wing resort estates.",
    capabilities: [
      "Suite & room-key hierarchy across wings, penthouses, and annexes",
      "Amenity, spa, F&B, and concierge spatial discovery layers",
      "Seasonal rate & occupancy matrix across room classes",
      "Direct enterprise inquiry routing for hotel and resort groups",
    ],
    dossierSpecs: [
      "Key count by suite class & connecting-room topology",
      "Amenity operating hours & concierge service directory",
      "Seasonal rack rate & corporate allotment bands",
    ],
    telemetryFocus: "Room-class occupancy, seasonal ADR index, VIP gate inquiries",
  },
  {
    id: "str",
    shortLabel: "STR Operators",
    title: "Short-Term Rental (STR) Operators",
    code: "VERTICAL 05 // MULTI-UNIT SYNC & CHECK-IN",
    icon: KeyRound,
    summary:
      "Operational cadence for distributed urban condo portfolios, serviced villas, and corporate-stay operators.",
    capabilities: [
      "Viewing calendar sync via Google Calendar and unit availability notes",
      "Dynamic nightly, weekly, and monthly corporate pricing tiers",
      "Operator verification badges issued after dossier review",
      "Structured guest check-in protocols & building admin clearances",
    ],
    dossierSpecs: [
      "Google Calendar viewing sync & turnover buffer notes per unit",
      "Nightly / monthly rate tiers & minimum-stay rules",
      "Building HOA short-stay clearance & key-fob protocol",
    ],
    telemetryFocus: "Viewing schedule sync, nightly rates, turnover schedule",
  },
  {
    id: "venue",
    shortLabel: "Event Venues",
    title: "Event Venues & Commercial Spaces",
    code: "VERTICAL 06 // CONFIGURABLE CHARTER SPACES",
    icon: CalendarRange,
    summary:
      "Technical specification and charter readiness for convention halls, rooftops, galleries, and flex commercial venues.",
    capabilities: [
      "Configurable capacity layouts for banquet, theater, and cocktail modes",
      "Operator-supplied AV, ceiling rigging, truss load, and power drop specs",
      "Hourly, half-day, and full-day charter rate schedules",
      "Vendor load-in logistics, freight elevator, and curfew controls",
    ],
    dossierSpecs: [
      "Floorplate CAD / capacity table across seating configurations",
      "Rigging point load limits, 3-phase power & AV inventory",
      "Service bay dimensions, freight lift schedule & noise curfew",
    ],
    telemetryFocus: "Charter utilization, layout changeover time, load-in slots",
  },
];

export default function EnterprisePage() {
  const [previewReady, setPreviewReady] = useState(false);
  useEffect(() => { setPreviewReady(true); }, []);
  const [activeConsoleTab, setActiveConsoleTab] = useState("portfolio");
  const [selectedAssetId, setSelectedAssetId] = useState(SAMPLE_ASSETS[0].id);
  const [unitFilter, setUnitFilter] = useState("All");
  const [selectedSeatId, setSelectedSeatId] = useState(SAMPLE_SEATS[0].id);
  const [qaPreviewAction, setQaPreviewAction] = useState("confirm");
  const [selectedPresetKey, setSelectedPresetKey] = useState("development");
  const [activeId, setActiveId] = useState(VERTICALS[0].id);

  const consoleTabRefs = useRef([]);
  const verticalTabRefs = useRef([]);

  const selectedAsset = SAMPLE_ASSETS.find((a) => a.id === selectedAssetId) || SAMPLE_ASSETS[0];
  const filteredUnits =
    unitFilter === "All"
      ? SAMPLE_UNITS
      : SAMPLE_UNITS.filter((unit) => unit.status === unitFilter);
  const selectedSeat = SAMPLE_SEATS.find((s) => s.id === selectedSeatId) || SAMPLE_SEATS[0];
  const selectedPreset = SAMPLE_PRESETS[selectedPresetKey] || SAMPLE_PRESETS.development;

  const activeIndex = VERTICALS.findIndex((v) => v.id === activeId);
  const activeVertical = VERTICALS[activeIndex] || VERTICALS[0];
  const ActiveIcon = activeVertical.icon;

  const handleConsoleKeyDown = (e, index) => {
    let nextIndex = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIndex = (index + 1) % CONSOLE_MODULES.length;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIndex = (index - 1 + CONSOLE_MODULES.length) % CONSOLE_MODULES.length;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = CONSOLE_MODULES.length - 1;
    }
    if (nextIndex !== null) {
      e.preventDefault();
      setActiveConsoleTab(CONSOLE_MODULES[nextIndex].id);
      consoleTabRefs.current[nextIndex]?.focus();
    }
  };

  const handleVerticalKeyDown = (e, index) => {
    let nextIndex = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIndex = (index + 1) % VERTICALS.length;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIndex = (index - 1 + VERTICALS.length) % VERTICALS.length;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = VERTICALS.length - 1;
    }
    if (nextIndex !== null) {
      e.preventDefault();
      setActiveId(VERTICALS[nextIndex].id);
      verticalTabRefs.current[nextIndex]?.focus();
    }
  };

  const scrollToPreview = () => {
    if (typeof document === "undefined") return;
    document.getElementById("console-preview")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="directory-layout enterprise-page-shell">
      <Header />
      <main className="enterprise-main">
        {/* Section 1: Editorial Hero & Registration Status */}
        <section className="enterprise-hero" aria-labelledby="enterprise-hero-title">
          <div className="enterprise-hero-eyebrow">
            <ScoutItWordmark />
            <span>FOR BUSINESS // INTERACTIVE PREVIEW</span>
          </div>
          <h1 id="enterprise-hero-title" className="enterprise-title">
            Enterprise Console Preview
          </h1>
          <p className="enterprise-subtitle">
            Registration is closed during pilot. Walk through the interactive sample below to see
            what is inside.
          </p>

          <div className="enterprise-status-bar">
            <div className="enterprise-status-text">
              <Lock size={15} className="enterprise-status-icon" aria-hidden="true" />
              <span>Pilot preview · Registration closed</span>
            </div>
            <div className="enterprise-hero-actions">
              <button
                type="button"
                onClick={scrollToPreview}
                className="enterprise-cta-btn min-h-11"
              >
                Walk through the console
              </button>
              <Link href="/property" className="enterprise-cta-secondary min-h-11">
                Browse live spaces
              </Link>
            </div>
          </div>
        </section>

        {/* Section 2: Interactive Console Preview */}
        <section
          id="console-preview"
          aria-label="Interactive Enterprise Console Preview"
          className="enterprise-console-section"
        >
          <div className="enterprise-console-chrome">
            <div className="enterprise-console-title-group">
              <span className="enterprise-mono-label">ScoutIt Enterprise Console</span>
              <span className="enterprise-console-sub">Interactive sample preview</span>
            </div>
            <span className="enterprise-sample-tag">Sample preview · Illustrative data</span>
          </div>

          <div className="enterprise-console-body">
            <nav
              className="enterprise-console-nav"
              aria-label="Enterprise console modules"
            >
              <div
                className="enterprise-console-tablist"
                role="tablist"
                aria-label="Enterprise console modules"
              >
                {CONSOLE_MODULES.map((mod, idx) => {
                  const Icon = mod.icon;
                  const selected = activeConsoleTab === mod.id;
                  return (
                    <button
                      key={mod.id}
                      ref={(el) => {
                        consoleTabRefs.current[idx] = el;
                      }}
                      type="button"
                      role="tab"
                      disabled={!previewReady}
                      id={`preview-tab-${mod.id}`}
                      tabIndex={selected ? 0 : -1}
                      aria-selected={selected}
                      aria-controls={`preview-panel-${mod.id}`}
                      onClick={() => setActiveConsoleTab(mod.id)}
                      onKeyDown={(e) => handleConsoleKeyDown(e, idx)}
                      className={`enterprise-console-tab min-h-11 ${
                        selected ? "enterprise-console-tab--active" : ""
                      }`}
                    >
                      <Icon size={15} aria-hidden="true" className="shrink-0" />
                      <span className="enterprise-tab-full">{mod.label}</span>
                      <span className="enterprise-tab-short">{mod.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </nav>

            <div
              role="tabpanel"
              id={`preview-panel-${activeConsoleTab}`}
              aria-labelledby={`preview-tab-${activeConsoleTab}`}
              className="enterprise-console-stage"
            >
              {activeConsoleTab === "portfolio" && (
                <div className="enterprise-stage-stack">
                  <div className="enterprise-kpi-row">
                    <div className="enterprise-kpi-card">
                      <span className="enterprise-kpi-label">Sample Portfolio</span>
                      <strong className="enterprise-kpi-val">3 Assets</strong>
                      <span className="enterprise-kpi-note">Illustrative multi-branch set</span>
                    </div>
                    <div className="enterprise-kpi-card">
                      <span className="enterprise-kpi-label">Active Listings</span>
                      <strong className="enterprise-kpi-val">1 Live</strong>
                      <span className="enterprise-kpi-note">1 pending · 1 off-market</span>
                    </div>
                    <div className="enterprise-kpi-card">
                      <span className="enterprise-kpi-label">Tracked Units</span>
                      <strong className="enterprise-kpi-val">46 Units</strong>
                      <span className="enterprise-kpi-note">Floor & suite dossiers synced</span>
                    </div>
                  </div>

                  <div className="enterprise-panel-box">
                    <div className="enterprise-box-header">
                      <h2 className="enterprise-box-heading">Portfolio Table (Click a row to inspect)</h2>
                      <span className="enterprise-mono-muted">Sample rows</span>
                    </div>
                    <div className="enterprise-asset-list">
                      {SAMPLE_ASSETS.map((asset) => {
                        const isSelected = asset.id === selectedAsset.id;
                        return (
                          <button
                            key={asset.id}
                            type="button"
                            onClick={() => setSelectedAssetId(asset.id)}
                            className={`enterprise-asset-row min-h-11 ${
                              isSelected ? "enterprise-asset-row--active" : ""
                            }`}
                          >
                            <div className="enterprise-asset-main">
                              <span className="enterprise-asset-name">{asset.title}</span>
                              <span className="enterprise-asset-loc">{asset.location}</span>
                            </div>
                            <div className="enterprise-asset-meta">
                              <span className="enterprise-pill">{asset.category}</span>
                              <span className="enterprise-pill">{asset.status}</span>
                              <span className="enterprise-mono-stat">{asset.completeness}% dossier</span>
                              <span className="enterprise-mono-stat">{asset.units} units</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                    <div className="enterprise-detail-readout" aria-live="polite">
                      <span className="enterprise-mono-label">Selected Asset Note</span>
                      <p className="enterprise-readout-text">
                        <strong>{selectedAsset.title}:</strong> {selectedAsset.note}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {activeConsoleTab === "inventory" && (
                <div className="enterprise-stage-stack">
                  <div className="enterprise-panel-box">
                    <div className="enterprise-box-header">
                      <div>
                        <h2 className="enterprise-box-heading">Tower Stacking Grid (Sample Tower BGC)</h2>
                        <p className="enterprise-box-sub">Filter units by occupancy or reservation state.</p>
                      </div>
                      <div className="enterprise-filter-row" role="group" aria-label="Filter sample units">
                        {["All", "Vacant", "Occupied", "Reserved"].map((status) => (
                          <button
                            key={status}
                            type="button"
                            onClick={() => setUnitFilter(status)}
                            className={`enterprise-chip min-h-11 ${
                              unitFilter === status ? "enterprise-chip--active" : ""
                            }`}
                          >
                            {status}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="enterprise-unit-grid">
                      {filteredUnits.map((unit) => (
                        <div key={unit.code} className="enterprise-unit-cell">
                          <div className="enterprise-unit-top">
                            <strong>{unit.code}</strong>
                            <span className="enterprise-pill">{unit.status}</span>
                          </div>
                          <div className="enterprise-unit-meta">
                            <span>{unit.floor} · {unit.size}</span>
                            <span>{unit.rate}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="enterprise-panel-box">
                    <div className="enterprise-box-header">
                      <h2 className="enterprise-box-heading">Broker Delegation Handshake</h2>
                      <span className="enterprise-pill">Owner Controlled</span>
                    </div>
                    <p className="enterprise-readout-text">
                      Owners assign or revoke child units to external brokers per floorplate. Brokers
                      accept delegations inside an explicit handshake queue without exposing sibling
                      unit records.
                    </p>
                  </div>
                </div>
              )}

              {activeConsoleTab === "team" && (
                <div className="enterprise-stage-stack">
                  <div className="enterprise-team-split">
                    <div className="enterprise-panel-box">
                      <h2 className="enterprise-box-heading">Sample Team Seats</h2>
                      <div className="enterprise-seat-list">
                        {SAMPLE_SEATS.map((seat) => (
                          <button
                            key={seat.id}
                            type="button"
                            onClick={() => setSelectedSeatId(seat.id)}
                            className={`enterprise-seat-btn min-h-11 ${
                              selectedSeat.id === seat.id ? "enterprise-seat-btn--active" : ""
                            }`}
                          >
                            <span className="enterprise-seat-name">{seat.name}</span>
                            <span className="enterprise-seat-role">{seat.role}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="enterprise-panel-box" aria-live="polite">
                      <div className="enterprise-box-header">
                        <div>
                          <h2 className="enterprise-box-heading">{selectedSeat.role} Access Matrix</h2>
                          <p className="enterprise-box-sub">Scope: {selectedSeat.scope}</p>
                        </div>
                        <span className="enterprise-pill">Read-Only Preview</span>
                      </div>

                      <ul className="enterprise-perm-list">
                        {selectedSeat.permissions.map((perm) => (
                          <li key={perm.label} className="enterprise-perm-row">
                            <span>{perm.label}</span>
                            <span
                              className={`enterprise-perm-badge ${
                                perm.granted ? "enterprise-perm-badge--yes" : "enterprise-perm-badge--no"
                              }`}
                            >
                              {perm.granted ? "Allowed" : "Restricted"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="enterprise-callout-note">
                    <ShieldCheck size={16} className="enterprise-status-icon shrink-0" aria-hidden="true" />
                    <p className="enterprise-readout-text">
                      Organization isolation and 3-layer hereditary Super Admin succession are planned
                      before public registration opens so departures or ownership changes never orphan
                      a corporate portfolio.
                    </p>
                  </div>
                </div>
              )}

              {activeConsoleTab === "crm" && (
                <div className="enterprise-stage-stack">
                  <div className="enterprise-team-split">
                    <div className="enterprise-panel-box">
                      <div className="enterprise-box-header">
                        <h2 className="enterprise-box-heading">Double-Blind Deal Rooms</h2>
                        <span className="enterprise-pill">Sealed Until Reveal</span>
                      </div>
                      <ul className="enterprise-crm-list">
                        <li className="enterprise-crm-item">
                          <div>
                            <strong>Lead #OB-214 · Unit 13F-A</strong>
                            <p className="enterprise-box-sub">Qualified seeker inquiry via Connects. Identity sealed until mutual reveal.</p>
                          </div>
                          <span className="enterprise-pill">Active Thread</span>
                        </li>
                        <li className="enterprise-crm-item">
                          <div>
                            <strong>Broker Mandate #BM-088 · Sample Tower BGC</strong>
                            <p className="enterprise-box-sub">Exclusive floor 12 lease routing with isolated participant chatbox.</p>
                          </div>
                          <span className="enterprise-pill">Handshaked</span>
                        </li>
                      </ul>
                    </div>

                    <div className="enterprise-panel-box">
                      <div className="enterprise-box-header">
                        <h2 className="enterprise-box-heading">Property Q&amp;A Review</h2>
                        <span className="enterprise-pill">Owner Override</span>
                      </div>
                      <p className="enterprise-readout-text">
                        Sample question: &quot;Does Sample Flagship Dining Makati support 3-phase power and
                        dedicated exhaust shaft access?&quot;
                      </p>
                      <div className="enterprise-qa-actions" role="group" aria-label="Sample Q&A owner moderation actions">
                        {[
                          { id: "confirm", label: "Confirm public answer" },
                          { id: "override", label: "Replace with owner spec" },
                          { id: "hide", label: "Hide answer" },
                        ].map((act) => (
                          <button
                            key={act.id}
                            type="button"
                            aria-pressed={qaPreviewAction === act.id}
                            onClick={() => setQaPreviewAction(act.id)}
                            className={`enterprise-chip min-h-11 ${
                              qaPreviewAction === act.id ? "enterprise-chip--active" : ""
                            }`}
                          >
                            {act.label}
                          </button>
                        ))}
                      </div>
                      <div className="enterprise-detail-readout" aria-live="polite">
                        <span className="enterprise-mono-label">Action Preview</span>
                        <p className="enterprise-readout-text">
                          {qaPreviewAction === "confirm" &&
                            "Confirmed state: Displays the Confirmed stamp alongside the advisor answer on the public listing wall."}
                          {qaPreviewAction === "override" &&
                            "Owner spec override: Publishes an Owner Verified response above the advisor answer while keeping both visible for full transparency."}
                          {qaPreviewAction === "hide" &&
                            "Hidden state: Removes the answer from public property visitors while keeping it recoverable in the owner review queue."}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeConsoleTab === "projects" && (
                <div className="enterprise-stage-stack">
                  <div className="enterprise-panel-box">
                    <div className="enterprise-box-header">
                      <div>
                        <h2 className="enterprise-box-heading">Project Milestones &amp; Vertical Presets</h2>
                        <p className="enterprise-box-sub">Active asset: {selectedPreset.target}</p>
                      </div>
                      <div className="enterprise-filter-row" role="group" aria-label="Choose milestone preset">
                        {Object.entries(SAMPLE_PRESETS).map(([key, preset]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setSelectedPresetKey(key)}
                            className={`enterprise-chip min-h-11 ${
                              selectedPresetKey === key ? "enterprise-chip--active" : ""
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <ol className="enterprise-milestone-list">
                      {selectedPreset.stages.map((stage, idx) => (
                        <li key={stage.name} className="enterprise-milestone-step">
                          <span className="enterprise-step-num">0{idx + 1}</span>
                          <span className="enterprise-step-name">{stage.name}</span>
                          <span className="enterprise-pill">{stage.state}</span>
                        </li>
                      ))}
                    </ol>
                  </div>

                  <div className="enterprise-kpi-row">
                    <div className="enterprise-kpi-card">
                      <span className="enterprise-kpi-label">Connects Wallet</span>
                      <strong className="enterprise-kpi-val">Sample Meter</strong>
                      <span className="enterprise-kpi-note">Enterprise billing connects at launch</span>
                    </div>
                    <div className="enterprise-kpi-card">
                      <span className="enterprise-kpi-label">Units Ready to Lease</span>
                      <strong className="enterprise-kpi-val">3 Vacant Units</strong>
                      <span className="enterprise-kpi-note">Synced from stacking grid above</span>
                    </div>
                    <div className="enterprise-kpi-card">
                      <span className="enterprise-kpi-label">Transaction Ledger</span>
                      <strong className="enterprise-kpi-val">Preview Mode</strong>
                      <span className="enterprise-kpi-note">No charges recorded during pilot</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="enterprise-console-footer">
            <span>
              Preview only. Interacting with sample data does not change any live account.
            </span>
          </div>
        </section>

        {/* Section 3: Interactive 6-Vertical Dossier Switcher */}
        <section aria-label="Business Verticals" className="enterprise-switcher-section">
          <div className="enterprise-switcher-header">
            <span className="enterprise-mono-label">Six Supported Verticals</span>
            <span className="enterprise-mono-muted">
              Choose a business type
            </span>
          </div>

          <div className="enterprise-vertical-tabs" role="group" aria-label="Enterprise business verticals">
            {VERTICALS.map((vertical, index) => {
              const Icon = vertical.icon;
              const isSelected = vertical.id === activeVertical.id;
              return (
                <button
                  key={vertical.id}
                  ref={(el) => {
                    verticalTabRefs.current[index] = el;
                  }}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setActiveId(vertical.id)}
                  onKeyDown={(e) => handleVerticalKeyDown(e, index)}
                  className={`enterprise-vertical-tab min-h-11 ${
                    isSelected ? "enterprise-vertical-tab--active" : ""
                  }`}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span>{vertical.shortLabel}</span>
                </button>
              );
            })}
          </div>

          <div
            className="enterprise-vertical-panel"
            role="region"
            aria-live="polite"
            aria-label={activeVertical.title}
          >
            <div className="enterprise-vertical-top">
              <div className="enterprise-vertical-badge-row">
                <span className="enterprise-icon-box" aria-hidden="true">
                  <ActiveIcon size={20} />
                </span>
                <div>
                  <span className="enterprise-mono-label">{activeVertical.code}</span>
                  <h2 className="enterprise-vertical-heading">{activeVertical.title}</h2>
                </div>
              </div>
              <p className="enterprise-vertical-summary">{activeVertical.summary}</p>
            </div>

            <div className="enterprise-vertical-columns">
              <div className="enterprise-spec-card">
                <div className="enterprise-spec-title">
                  <ShieldCheck size={16} aria-hidden="true" />
                  <span>Operational Capabilities</span>
                </div>
                <ul className="enterprise-spec-list">
                  {activeVertical.capabilities.map((cap) => (
                    <li key={cap}>
                      <CheckCircle2 size={15} className="enterprise-check-icon" aria-hidden="true" />
                      <span>{cap}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="enterprise-spec-card">
                <div className="enterprise-spec-title">
                  <FileText size={16} aria-hidden="true" />
                  <span>Dossier Structure Inside Console</span>
                </div>
                <ul className="enterprise-spec-list">
                  {activeVertical.dossierSpecs.map((spec) => (
                    <li key={spec}>
                      <CheckCircle2 size={15} className="enterprise-check-icon" aria-hidden="true" />
                      <span>{spec}</span>
                    </li>
                  ))}
                </ul>

                <div className="enterprise-telemetry-box">
                  <div className="enterprise-telemetry-label">
                    <Activity size={14} aria-hidden="true" />
                    <span>Telemetry Focus</span>
                  </div>
                  <p className="enterprise-telemetry-value">{activeVertical.telemetryFocus}</p>
                </div>
              </div>
            </div>

            <div className="enterprise-vertical-footer">
              <span className="enterprise-vertical-closed-note">
                Enterprise registration for {activeVertical.shortLabel} opens after pilot readiness.
              </span>
              <button
                type="button"
                onClick={scrollToPreview}
                className="enterprise-cta-secondary min-h-11"
              >
                Inspect console preview
              </button>
            </div>
          </div>
        </section>

        {/* Section 4: Asymmetric Readiness Band (Inside Today vs Finishing Before Registration Opens) */}
        <section aria-label="Enterprise Launch Readiness" className="enterprise-readiness-band">
          <div className="enterprise-readiness-col enterprise-readiness-col--lead">
            <span className="enterprise-mono-label">Built for Preview</span>
            <h2>Inside the Console Today</h2>
            <p>
              Real estate owners, developers, and operators can explore the 5-tab interactive preview
              above across desktop and mobile: portfolio scoring, floor-by-floor unit grids, team
              permissions, CRM and Q&amp;A moderation, and project milestone templates. Inside{" "}
              <code>/dashboard</code>, the full 11-module Enterprise Console also includes Finance,
              Analytics, AI Center, and Administration views backed by your live listings.
            </p>
          </div>
          <div className="enterprise-readiness-col">
            <span className="enterprise-mono-label">Why Registration Is Closed</span>
            <h2>Finishing Before Public Signup</h2>
            <ul className="enterprise-spec-list">
              <li>
                <Lock size={15} className="enterprise-check-icon" aria-hidden="true" />
                <span>Dedicated organization tables and enforced multi-tenant database isolation</span>
              </li>
              <li>
                <Lock size={15} className="enterprise-check-icon" aria-hidden="true" />
                <span>3-layer hereditary Super Admin succession so corporate accounts never orphan</span>
              </li>
              <li>
                <Lock size={15} className="enterprise-check-icon" aria-hidden="true" />
                <span>Per-property team permissions and enterprise catalog graduation off starter quotas</span>
              </li>
            </ul>
          </div>
        </section>
      </main>
      <Footer />

      <style jsx global>{`
        .enterprise-page-shell {
          background: var(--bg);
          color: var(--text-primary);
          min-height: 100dvh;
        }
        .enterprise-main {
          padding: 40px 24px 72px;
          max-width: 1120px;
          margin: 0 auto;
        }
        .enterprise-hero {
          text-align: left;
          margin-bottom: 44px;
        }
        .enterprise-hero-eyebrow {
          display: inline-flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 10px;
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          letter-spacing: 0.1em;
          color: var(--accent);
          text-transform: uppercase;
        }
        .enterprise-title {
          font-family: var(--font-display);
          font-size: clamp(32px, 5vw, 48px);
          line-height: 1.1;
          color: var(--text-primary);
          margin: 14px 0 12px;
        }
        .enterprise-subtitle {
          font-size: 16px;
          line-height: 1.65;
          color: var(--text-secondary);
          max-width: 680px;
          margin: 0 0 24px;
        }
        .enterprise-status-bar {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 16px;
          padding: 16px 20px;
          background: var(--surface);
          border: 1px solid var(--border-solid);
          border-radius: var(--radius-md);
        }
        .enterprise-status-text {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          letter-spacing: 0.04em;
          color: var(--text-secondary);
        }
        .enterprise-status-icon {
          color: var(--accent);
        }
        .enterprise-hero-actions {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 12px;
        }
        .enterprise-console-section {
          margin-bottom: 56px;
          background: var(--surface);
          border: 1px solid var(--accent-muted);
          border-radius: var(--radius-md);
          overflow: hidden;
        }
        .enterprise-console-chrome {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 16px 22px;
          background: var(--surface2);
          border-bottom: 1px solid var(--border);
        }
        .enterprise-console-title-group {
          display: flex;
          flex-direction: column;
          gap: 2px;
        }
        .enterprise-console-sub {
          font-size: 13px;
          color: var(--text-secondary);
        }
        .enterprise-sample-tag {
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          letter-spacing: 0.06em;
          text-transform: uppercase;
          color: var(--accent);
          border: 1px solid var(--accent-muted);
          background: var(--surface);
          padding: 6px 12px;
          border-radius: var(--radius-md);
        }
        .enterprise-console-body {
          display: grid;
          grid-template-columns: 230px minmax(0, 1fr);
          min-height: 420px;
        }
        .enterprise-console-nav {
          padding: 16px;
          border-right: 1px solid var(--border);
          background: var(--bg);
        }
        .enterprise-console-tablist {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .enterprise-console-tab {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          width: 100%;
          text-align: left;
          padding: 10px 12px;
          border-radius: var(--radius-md);
          border: 1px solid transparent;
          background: transparent;
          color: var(--text-secondary);
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          letter-spacing: 0.04em;
          text-transform: uppercase;
          cursor: pointer;
          transition: border-color 0.16s ease, background-color 0.16s ease, color 0.16s ease;
        }
        .enterprise-console-tab:hover {
          background: var(--surface);
          color: var(--text-primary);
        }
        .enterprise-console-tab--active {
          background: var(--accent-dim);
          border-color: var(--accent-muted);
          color: var(--accent-bright);
        }
        .enterprise-console-tab:focus-visible,
        .enterprise-chip:focus-visible,
        .enterprise-asset-row:focus-visible,
        .enterprise-seat-btn:focus-visible {
          outline: 2px solid var(--accent-bright);
          outline-offset: 2px;
        }
        .enterprise-tab-short {
          display: none;
        }
        .enterprise-console-stage {
          padding: 22px;
          min-width: 0;
        }
        .enterprise-stage-stack {
          display: flex;
          flex-direction: column;
          gap: 18px;
        }
        .enterprise-kpi-row {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 14px;
        }
        .enterprise-kpi-card {
          background: var(--surface2);
          border: 1px solid var(--border-solid);
          border-radius: var(--radius-md);
          padding: 16px;
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
        .enterprise-kpi-label {
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          letter-spacing: 0.06em;
          text-transform: uppercase;
          color: var(--text-muted);
        }
        .enterprise-kpi-val {
          font-family: var(--font-display);
          font-size: 24px;
          color: var(--text-primary);
          line-height: 1.2;
        }
        .enterprise-kpi-note {
          font-size: 13px;
          color: var(--text-secondary);
        }
        .enterprise-panel-box {
          background: var(--surface2);
          border: 1px solid var(--border-solid);
          border-radius: var(--radius-md);
          padding: 18px;
          display: flex;
          flex-direction: column;
          gap: 14px;
        }
        .enterprise-box-header {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
        }
        .enterprise-box-heading {
          font-family: var(--font-display);
          font-size: 17px;
          color: var(--text-primary);
          margin: 0;
        }
        .enterprise-box-sub {
          font-size: 13px;
          color: var(--text-secondary);
          margin: 4px 0 0;
        }
        .enterprise-asset-list {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .enterprise-asset-row {
          width: 100%;
          text-align: left;
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius-md);
          padding: 12px 14px;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          cursor: pointer;
          transition: border-color 0.16s ease, background-color 0.16s ease;
        }
        .enterprise-asset-row:hover {
          border-color: var(--accent-muted);
        }
        .enterprise-asset-row--active {
          border-color: var(--accent);
          background: var(--accent-dim);
        }
        .enterprise-asset-main {
          display: flex;
          flex-direction: column;
          gap: 2px;
        }
        .enterprise-asset-name {
          font-size: 14px;
          font-weight: 600;
          color: var(--text-primary);
        }
        .enterprise-asset-loc {
          font-size: 12px;
          color: var(--text-secondary);
        }
        .enterprise-asset-meta {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px;
        }
        .enterprise-pill {
          display: inline-flex;
          align-items: center;
          padding: 4px 10px;
          border-radius: var(--radius-md);
          border: 1px solid var(--border-mid);
          background: var(--surface);
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          color: var(--text-secondary);
          text-transform: uppercase;
          letter-spacing: 0.04em;
        }
        .enterprise-mono-stat {
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          color: var(--accent);
        }
        .enterprise-detail-readout {
          padding-top: 12px;
          border-top: 1px solid var(--border);
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
        .enterprise-readout-text {
          font-size: 14px;
          line-height: 1.55;
          color: var(--text-secondary);
          margin: 0;
        }
        .enterprise-filter-row {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
        }
        .enterprise-chip {
          padding: 8px 14px;
          border-radius: var(--radius-md);
          border: 1px solid var(--border-solid);
          background: var(--surface);
          color: var(--text-secondary);
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          text-transform: uppercase;
          letter-spacing: 0.04em;
          cursor: pointer;
        }
        .enterprise-chip--active {
          border-color: var(--accent);
          background: var(--accent-dim);
          color: var(--accent-bright);
        }
        .enterprise-unit-grid {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 12px;
        }
        .enterprise-unit-cell {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius-md);
          padding: 12px;
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .enterprise-unit-top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          color: var(--text-primary);
          font-size: 14px;
        }
        .enterprise-unit-meta {
          display: flex;
          flex-direction: column;
          gap: 2px;
          font-size: 12px;
          color: var(--text-secondary);
          font-family: var(--font-mono), monospace;
        }
        .enterprise-team-split {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 16px;
        }
        .enterprise-seat-list {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .enterprise-seat-btn {
          width: 100%;
          text-align: left;
          padding: 10px 12px;
          border-radius: var(--radius-md);
          border: 1px solid var(--border);
          background: var(--surface);
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          cursor: pointer;
        }
        .enterprise-seat-btn--active {
          border-color: var(--accent);
          background: var(--accent-dim);
        }
        .enterprise-seat-name {
          font-size: 14px;
          color: var(--text-primary);
          font-weight: 500;
        }
        .enterprise-seat-role {
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          color: var(--accent);
          text-transform: uppercase;
        }
        .enterprise-perm-list,
        .enterprise-crm-list,
        .enterprise-milestone-list {
          list-style: none;
          margin: 0;
          padding: 0;
          display: flex;
          flex-direction: column;
          gap: 10px;
        }
        .enterprise-perm-row,
        .enterprise-crm-item,
        .enterprise-milestone-step {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 10px 12px;
          border-radius: var(--radius-md);
          background: var(--surface);
          border: 1px solid var(--border);
          font-size: 14px;
          color: var(--text-primary);
        }
        .enterprise-perm-badge {
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          text-transform: uppercase;
          padding: 3px 8px;
          border-radius: var(--radius-md);
        }
        .enterprise-perm-badge--yes {
          color: var(--accent-bright);
          border: 1px solid var(--accent-muted);
          background: var(--accent-dim);
        }
        .enterprise-perm-badge--no {
          color: var(--text-muted);
          border: 1px solid var(--border);
          background: var(--surface2);
        }
        .enterprise-callout-note {
          display: flex;
          align-items: flex-start;
          gap: 10px;
          padding: 14px 16px;
          border-radius: var(--radius-md);
          background: var(--surface2);
          border: 1px solid var(--accent-muted);
        }
        .enterprise-qa-actions {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
        }
        .enterprise-step-num {
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          color: var(--accent);
          flex-shrink: 0;
        }
        .enterprise-step-name {
          flex: 1;
          min-width: 0;
        }
        .enterprise-console-footer {
          padding: 12px 22px;
          border-top: 1px solid var(--border);
          background: var(--surface2);
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          color: var(--text-muted);
        }
        .enterprise-switcher-section {
          margin-bottom: 52px;
        }
        .enterprise-switcher-header {
          display: flex;
          flex-wrap: wrap;
          justify-content: space-between;
          align-items: center;
          gap: 8px;
          margin-bottom: 14px;
        }
        .enterprise-mono-label {
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          color: var(--accent);
          display: block;
        }
        .enterprise-mono-muted {
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          letter-spacing: 0.05em;
          text-transform: uppercase;
          color: var(--text-muted);
        }
        .enterprise-vertical-tabs {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
          gap: 10px;
          margin-bottom: 20px;
        }
        .enterprise-vertical-tab {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          min-height: 44px;
          padding: 10px 14px;
          border-radius: var(--radius-md);
          background: var(--surface);
          border: 1px solid var(--border-solid);
          color: var(--text-secondary);
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          letter-spacing: 0.05em;
          text-transform: uppercase;
          cursor: pointer;
          transition: border-color 0.2s ease, background-color 0.2s ease, color 0.2s ease;
        }
        .enterprise-vertical-tab:hover {
          border-color: var(--accent-muted);
          color: var(--text-primary);
          background: var(--surface2);
        }
        .enterprise-vertical-tab:focus-visible {
          outline: 2px solid var(--accent-bright);
          outline-offset: 2px;
        }
        .enterprise-vertical-tab--active {
          background: var(--accent-dim);
          border-color: var(--accent);
          color: var(--accent-bright);
          box-shadow: var(--shadow-glow-soft);
        }
        .enterprise-vertical-panel {
          background: var(--surface);
          border: 1px solid var(--accent-muted);
          border-radius: var(--radius-md);
          padding: 28px;
        }
        .enterprise-vertical-top {
          border-bottom: 1px solid var(--border);
          padding-bottom: 20px;
          margin-bottom: 24px;
        }
        .enterprise-vertical-badge-row {
          display: flex;
          align-items: center;
          gap: 14px;
          margin-bottom: 12px;
        }
        .enterprise-icon-box {
          width: 44px;
          height: 44px;
          border-radius: var(--radius-md);
          background: var(--accent-dim);
          border: 1px solid var(--accent-muted);
          color: var(--accent);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        .enterprise-vertical-heading {
          font-family: var(--font-display);
          font-size: 24px;
          color: var(--text-primary);
          margin: 4px 0 0;
        }
        .enterprise-vertical-summary {
          font-size: 15px;
          line-height: 1.6;
          color: var(--text-secondary);
          margin: 0;
        }
        .enterprise-vertical-columns {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 20px;
          margin-bottom: 24px;
        }
        .enterprise-spec-card {
          background: var(--surface2);
          border: 1px solid var(--border-solid);
          border-radius: var(--radius-md);
          padding: 20px;
          display: flex;
          flex-direction: column;
          gap: 14px;
        }
        .enterprise-spec-title {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: var(--accent);
        }
        .enterprise-spec-list {
          list-style: none;
          margin: 0;
          padding: 0;
          display: flex;
          flex-direction: column;
          gap: 10px;
        }
        .enterprise-spec-list li {
          display: flex;
          align-items: flex-start;
          gap: 10px;
          font-size: 14px;
          line-height: 1.5;
          color: var(--text-primary);
        }
        .enterprise-check-icon {
          color: var(--accent);
          flex-shrink: 0;
          margin-top: 3px;
        }
        .enterprise-telemetry-box {
          margin-top: auto;
          padding-top: 14px;
          border-top: 1px solid var(--border);
        }
        .enterprise-telemetry-label {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          letter-spacing: 0.06em;
          text-transform: uppercase;
          color: var(--text-muted);
          margin-bottom: 4px;
        }
        .enterprise-telemetry-value {
          font-size: 13px;
          line-height: 1.5;
          color: var(--text-secondary);
          margin: 0;
        }
        .enterprise-vertical-footer {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 14px;
          padding-top: 18px;
          border-top: 1px solid var(--border);
        }
        .enterprise-vertical-closed-note {
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          color: var(--text-secondary);
        }
        .enterprise-cta-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          min-height: 44px;
          background: var(--accent-fill);
          color: var(--on-accent);
          border: 0;
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          font-weight: 700;
          text-transform: uppercase;
          padding: 12px 22px;
          border-radius: 4px;
          letter-spacing: 0.06em;
          text-decoration: none;
          cursor: pointer;
          transition: transform 0.2s ease, box-shadow 0.2s ease, background-color 0.2s ease;
        }
        .enterprise-cta-btn:hover {
          transform: translateY(-1px);
          background: var(--accent-fill-hover);
          box-shadow: var(--shadow-glow);
        }
        .enterprise-cta-btn:focus-visible,
        .enterprise-cta-secondary:focus-visible {
          outline: 2px solid var(--accent-bright);
          outline-offset: 2px;
        }
        .enterprise-cta-secondary {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-height: 44px;
          color: var(--accent);
          background: transparent;
          border: 1px solid var(--accent-muted);
          padding: 12px 20px;
          border-radius: 4px;
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          letter-spacing: 0.06em;
          text-transform: uppercase;
          text-decoration: none;
          cursor: pointer;
          transition: border-color 0.2s ease, background-color 0.2s ease;
        }
        .enterprise-cta-secondary:hover {
          border-color: var(--accent);
          background: var(--accent-dim);
        }
        .enterprise-readiness-band {
          display: grid;
          grid-template-columns: 1.15fr 1fr;
          gap: 24px;
          background: var(--surface);
          border: 1px solid var(--border-solid);
          border-radius: var(--radius-md);
          padding: 28px;
        }
        .enterprise-readiness-col h2 {
          font-family: var(--font-display);
          font-size: 20px;
          color: var(--text-primary);
          margin: 8px 0 12px;
        }
        .enterprise-readiness-col p {
          font-size: 15px;
          line-height: 1.65;
          color: var(--text-secondary);
          margin: 0;
        }
        @media (max-width: 900px) {
          .enterprise-console-body {
            grid-template-columns: 1fr;
          }
          .enterprise-console-nav {
            overflow-x: auto;
            border-right: 0;
            border-bottom: 1px solid var(--border);
            padding: 12px 14px;
          }
          .enterprise-console-tablist {
            flex-direction: row;
          }
          .enterprise-console-tab {
            width: auto;
            flex-shrink: 0;
            white-space: nowrap;
          }
          .enterprise-tab-full {
            display: none;
          }
          .enterprise-tab-short {
            display: inline;
          }
          .enterprise-readiness-band {
            grid-template-columns: 1fr;
          }
        }
        @media (max-width: 768px) {
          .enterprise-main {
            padding: 20px 16px 64px;
          }
          .enterprise-hero {
            margin-bottom: 28px;
          }
          .enterprise-kpi-row,
          .enterprise-unit-grid,
          .enterprise-team-split,
          .enterprise-vertical-columns {
            grid-template-columns: 1fr;
          }
          .enterprise-vertical-panel,
          .enterprise-readiness-band {
            padding: 20px;
          }
          .enterprise-console-stage {
            padding: 16px;
          }
        }
        @media (max-width: 480px) {
          .enterprise-status-bar {
            padding: 14px 16px;
          }
          .enterprise-hero-actions {
            width: 100%;
          }
          .enterprise-hero-actions .enterprise-cta-btn,
          .enterprise-hero-actions .enterprise-cta-secondary {
            flex: 1 1 auto;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .enterprise-vertical-tab,
          .enterprise-cta-btn,
          .enterprise-cta-secondary,
          .enterprise-console-tab,
          .enterprise-asset-row {
            transition: none;
          }
          .enterprise-cta-btn:hover {
            transform: none;
          }
        }
      `}</style>
    </div>
  );
}
