"use client";

import { useState } from "react";
import { Search, AlertTriangle, Calendar } from "lucide-react";
import { PIPELINE_COLUMNS as COLUMNS, columnIdForDeal } from "@/lib/deals/dealStages";

export { columnIdForDeal, COLUMNS };

function resolveCardLensBadge(myRole) {
  const r = String(myRole || "owner").trim().toLowerCase();
  if (r === "photographer") return "PHOTOGRAPHER LENS";
  if (r === "designer") return "DESIGNER LENS";
  if (r === "researcher") return "RESEARCHER LENS";
  if (r === "provider") return "CREATOR LENS";
  if (r === "broker" || r === "salesperson") return "BROKER LENS";
  if (r === "buyer" || r === "seeker") return "SEEKER LENS";
  return "OWNER LENS";
}

function matchesLens(deal, viewingAs) {
  if (!viewingAs || viewingAs === "all") return true;
  if (deal.isImportedContact && (viewingAs === "owner" || viewingAs === "broker")) return true;
  const r = String(deal.myRole || "owner").trim().toLowerCase();
  if (viewingAs === "owner") return r === "owner";
  if (viewingAs === "broker") return r === "broker" || r === "salesperson";
  if (viewingAs === "buyer") return r === "buyer" || r === "seeker";
  if (viewingAs === "provider") return ["photographer", "designer", "researcher", "provider"].includes(r);
  return r === viewingAs;
}

export default function KanbanBoard({ deals = [], viewingAs = "owner", onStatusChange, onDealClick, appointments = [], incomplete = false }) {
  const [search, setSearch] = useState("");
  const [draggingId, setDraggingId] = useState(null);

  const viewingStatusByDealId = new Map();
  for (const a of appointments) {
    const did = a.dealId || a.deal_id;
    if (!did || (a.status !== "pending" && a.status !== "confirmed")) continue;
    const prev = viewingStatusByDealId.get(did);
    if (a.status === "confirmed" || !prev) {
      viewingStatusByDealId.set(did, a.status);
    }
  }

  const enhancedDeals = deals.map((d) => {
    const viewingStatus = viewingStatusByDealId.get(d.id) || d.viewingStatus || null;
    return {
      ...d,
      viewingStatus,
      hasViewingScheduled: Boolean(d.hasViewingScheduled || viewingStatus),
    };
  });

  const filteredDeals = enhancedDeals.filter((deal) => {
    if (!matchesLens(deal, viewingAs)) return false;
    if (!search) return true;
    const q = search.toLowerCase();
    return (
      (deal.propertyTitle && deal.propertyTitle.toLowerCase().includes(q)) ||
      (deal.otherParty && deal.otherParty.toLowerCase().includes(q)) ||
      (deal.otherPartyEmail && deal.otherPartyEmail.toLowerCase().includes(q))
    );
  });

  // Super-User Depth (A-200 §3.2): Unit Collision Detection
  // Counts active inquiries referencing the same unitId to prevent double-leasing.
  const activeDealsWithUnit = filteredDeals.filter(
    (d) => d.unitId && !["declined", "withdrawn", "expired", "reported"].includes(d.status)
  );
  const unitInquiryCounts = activeDealsWithUnit.reduce((acc, d) => {
    acc[d.unitId] = (acc[d.unitId] || 0) + 1;
    return acc;
  }, {});

  const getStatusColor = (status, hasViewingScheduled) => {
    if (
      status === "viewing_scheduled" ||
      (hasViewingScheduled && !["accepted", "active", "closed", "declined", "withdrawn", "expired", "reported"].includes(status))
    ) {
      return "bg-gold-accent/10 border-gold-accent/40";
    }
    if (status === "accepted" || status === "active" || status === "closed") return "bg-success/5 border-success/20";
    if (status === "declined" || status === "withdrawn" || status === "expired" || status === "reported") return "bg-error/5 border-error/20";
    if (status === "connected" || status === "pending" || status === "pitching" || status === "invited" || status === "inbound") return "bg-gold-accent/5 border-gold-accent/20";
    return "bg-surface-alt border-surface-variant";
  };

  const handleDragStart = (e, id) => {
    e.dataTransfer.setData("text/plain", id);
    setDraggingId(id);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
  };

  const handleDrop = (e, columnId) => {
    e.preventDefault();
    const dealId = e.dataTransfer.getData("text/plain");
    setDraggingId(null);
    if (dealId && onStatusChange) {
      onStatusChange(dealId, columnId);
    }
  };

  return (
    <div className="flex h-full flex-col font-body">
      <div className="mb-6 flex flex-wrap justify-between items-center gap-3">
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted" size={16} />
          <input
            type="search"
            aria-label="Search deals"
            placeholder="Search deals..."
            className="min-h-11 w-full !rounded-full border border-surface-variant !bg-surface-alt !py-2 !pl-11 !pr-4 font-body text-base text-on-surface transition-colors duration-200 ease-out placeholder:text-text-muted focus:border-gold-accent focus:outline-none"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      <div className="flex-1 flex gap-4 overflow-x-auto pb-4 snap-x">
        {COLUMNS.map((col) => {
          const colDeals = filteredDeals.filter((d) => columnIdForDeal(d) === col.id);

          return (
            <div
              key={col.id}
              className="flex-shrink-0 w-80 max-w-[85vw] bg-surface/50 border border-surface-variant rounded-lg p-3 flex flex-col snap-start"
              onDragOver={handleDragOver}
              onDrop={(e) => handleDrop(e, col.id)}
            >
              <div className="flex justify-between items-center mb-4 px-1">
                <h2 className="font-label-caps text-label-caps uppercase text-text-secondary">
                  {viewingAs === "owner"
                    ? col.ownerLabel
                    : viewingAs === "broker"
                      ? col.brokerLabel
                      : col.ownerLabel === col.brokerLabel
                        ? col.ownerLabel
                        : `${col.ownerLabel} / ${col.brokerLabel}`}
                </h2>
                {!incomplete && (
                  <span className="rounded-full bg-surface-alt px-2 py-0.5 font-body text-sm font-medium text-text-muted tabular-nums">
                    {colDeals.length}
                  </span>
                )}
              </div>

              <div className="flex-1 overflow-y-auto space-y-3">
                {colDeals.map((deal) => {
                  const collisionCount = deal.unitId ? unitInquiryCounts[deal.unitId] : 0;
                  const isImported = Boolean(deal.isImportedContact);
                  const stageLabelForCol = (c) =>
                    viewingAs === "owner"
                      ? c.ownerLabel
                      : viewingAs === "broker"
                        ? c.brokerLabel
                        : c.ownerLabel === c.brokerLabel
                          ? c.ownerLabel
                          : `${c.ownerLabel} / ${c.brokerLabel}`;

                  return (
                    <div
                      key={deal.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`Open deal ${deal.propertyTitle || "Untitled"} with ${deal.otherParty || "counterparty"}`}
                      draggable
                      onDragStart={(e) => handleDragStart(e, deal.id)}
                      onDragEnd={() => setDraggingId(null)}
                      onClick={() => onDealClick?.(deal)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.nativeEvent?.isComposing || e.isComposing) return;
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onDealClick?.(deal);
                        }
                      }}
                      className={`p-4 rounded-lg border transition duration-200 ease-out cursor-grab active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-accent
                        ${getStatusColor(deal.status, deal.hasViewingScheduled)}
                        ${draggingId === deal.id
                          ? "opacity-40 scale-[0.98] border-gold-accent shadow-none"
                          : "hover:-translate-y-[2px] active:scale-[0.98] hover:shadow-[0_8px_24px_rgba(var(--bg-rgb),0.5),0_0_15px_rgba(var(--accent-rgb),0.12)] hover:border-gold-accent/40"}
                        bg-surface/80 backdrop-blur-sm
                      `}
                    >
                      <div className="mb-1 flex items-start justify-between gap-2">
                        <div className="font-body text-base font-semibold text-on-surface break-words truncate">
                          {deal.propertyTitle}
                        </div>
                        {isImported ? (
                          <span className="shrink-0 px-2 py-0.5 rounded border border-surface-variant bg-surface-alt text-text-secondary text-xs font-mono font-bold uppercase tracking-wider">
                            {deal.source === "manual_entry" ? "Manual" : "Imported"}
                          </span>
                        ) : deal.open_gate_inbound && (
                          <span className="shrink-0 px-2 py-0.5 rounded border border-gold-accent/40 bg-gold-accent/10 text-gold-accent text-xs font-mono font-bold uppercase tracking-wider">
                            GATE
                          </span>
                        )}
                      </div>

                      <div className="mb-1.5 flex items-center justify-between gap-3 font-body text-sm text-text-secondary">
                        <span className="min-w-0 truncate">{deal.otherParty}</span>
                        <span className="shrink-0 whitespace-nowrap rounded border border-gold-accent/35 bg-gold-accent/10 px-2 py-0.5 font-label-caps text-label-caps uppercase text-gold-accent">
                          {deal.intentBadge || resolveCardLensBadge(deal.myRole)}
                        </span>
                      </div>

                      {deal.intentSummary && !isImported && (
                        <div className="mb-2 text-xs text-text-secondary break-words">
                          {deal.intentSummary}
                        </div>
                      )}

                      {isImported && (deal.otherPartyEmail || deal.otherPartyPhone) && (
                        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-text-muted">
                          {deal.otherPartyEmail && (
                            <span className="min-w-0 truncate">{deal.otherPartyEmail}</span>
                          )}
                          {deal.otherPartyPhone && <span>{deal.otherPartyPhone}</span>}
                        </div>
                      )}

                      {/* Viewing Scheduled Indicator */}
                      {deal.hasViewingScheduled && (
                        <div className="mb-2 flex items-center gap-1.5 px-2 py-1 rounded bg-gold-accent/10 border border-gold-accent/30 text-xs font-mono text-gold-accent">
                          <Calendar size={12} className="shrink-0 text-gold-accent" aria-hidden="true" />
                          <span>{deal.viewingStatus === "confirmed" ? "Viewing Confirmed" : "Viewing Requested"}</span>
                        </div>
                      )}

                      {/* Super-User Depth: Unit Collision Alert */}
                      {collisionCount > 1 && (
                        <div className="mb-2 flex items-center gap-1.5 px-2 py-1 rounded bg-gold-accent/10 border border-gold-accent/40 text-xs font-mono text-gold-accent">
                          <AlertTriangle size={12} className="shrink-0 text-gold-accent" aria-hidden="true" />
                          <span>{collisionCount} active inquiries on this unit</span>
                        </div>
                      )}

                      {deal.lastMessage && (
                        <div className="mt-2 truncate border-t border-surface-variant/40 pt-2 font-body text-sm italic text-text-muted">
                          &quot;{deal.lastMessage}&quot;
                        </div>
                      )}

                      {onStatusChange && (
                        <div
                          className="mt-3 border-t border-surface-variant/40 pt-2.5"
                          onClick={(e) => e.stopPropagation()}
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          <select
                            aria-label={`Move stage for ${deal.propertyTitle}`}
                            value={columnIdForDeal(deal)}
                            onChange={(e) => onStatusChange(deal.id, e.target.value)}
                            onClick={(e) => e.stopPropagation()}
                            onPointerDown={(e) => e.stopPropagation()}
                            className="min-h-11 w-full min-w-0 rounded border border-surface-variant bg-surface-alt px-3 py-2 font-mono text-base md:text-sm text-on-surface focus:border-gold-accent focus:outline-none"
                          >
                            {COLUMNS.map((c) => (
                              <option key={c.id} value={c.id} className="bg-surface text-on-surface">
                                {stageLabelForCol(c)}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  );
                })}

                {colDeals.length === 0 && (
                  <div className="flex h-24 items-center justify-center rounded-lg border border-dashed border-surface-variant/60 bg-surface/20 font-label-caps text-label-caps uppercase text-text-muted transition-colors duration-200 ease-out hover:border-gold-accent/40">
                    Drop deals here
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
