"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { getSession } from "../../lib/authClient";
import { useDashboard } from "../../context/DashboardContext";

// Owner-side review surface for operator-initiated delegation handshakes
// (SCOUTIT_MASTER_BUILD_SPEC.md §9.2). Mirrors BrokerMode's incoming-handshake
// accept/decline visual language and OwnerMode's "Invite an advisor" card
// styling — deliberately kept separate from InventoryGridManager.js rather
// than growing that component further.
export default function DelegationRequests({ propertyId, units, onDelegated }) {
  const { addToast } = useDashboard();
  const [requests, setRequests] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [reviewRequired, setReviewRequired] = useState(false);
  const [actionFeedback, setActionFeedback] = useState(null);
  const [activeDealId, setActiveDealId] = useState(null);
  const [selectedUnitIds, setSelectedUnitIds] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const loadSeqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    try {
      setLoadError("");
      const { data: { session } } = await getSession();
      const token = session?.access_token;
      const params = new URLSearchParams({ propertyId });
      const res = await fetch(`/api/dashboard/units/delegate?${params.toString()}`, {
        headers: { Authorization: token ? `Bearer ${token}` : "" },
      });
      const data = await res.json().catch(() => ({}));
      if (seq !== loadSeqRef.current) return;
      if (!res.ok) {
        setLoadError(data?.error || "Could not load delegation requests. Reload to try again.");
        return;
      }
      setRequests(data.requests || []);
      setReviewRequired(Boolean(data.reviewRequired));
    } catch (e) {
      if (seq !== loadSeqRef.current) return;
      console.error("Failed to load delegation requests", e);
      setLoadError("Could not confirm delegation requests. Reload to try again.");
    } finally {
      if (seq === loadSeqRef.current) setLoaded(true);
    }
  }, [propertyId]);

  useEffect(() => {
    setActiveDealId(null);
    setSelectedUnitIds(new Set());
    load();
  }, [load]);

  const availableUnits = (units || []).filter((u) => !u.operatorId);

  const toggleUnit = (id) => {
    setSelectedUnitIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const respond = async (dealId, action, unitIds = []) => {
    setBusy(true);
    setActionFeedback(null);
    try {
      const { data: { session } } = await getSession();
      const token = session?.access_token;
      const res = await fetch("/api/dashboard/units/delegate", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: token ? `Bearer ${token}` : "" },
        body: JSON.stringify({ dealId, unitIds, action }),
      });
      const data = await res.json().catch(() => ({}));
      const held = Boolean(data?.reservationPending || data?.retryable === false || data?.publicCachePending);
      if (held) {
        setReviewRequired(true);
        setActionFeedback({
          held: true,
          message: data.warning || data.error || "This delegation response needs staff review before another change.",
        });
        if (onDelegated) onDelegated();
      }
      if (!res.ok) {
        const msg = data?.error || "Could not resolve the delegation request.";
        if (!held) setActionFeedback({ held: false, message: msg });
        addToast(msg, "×");
        return;
      }
      if (data.warning) addToast(data.warning, "!");
      setActiveDealId(null);
      setSelectedUnitIds(new Set());
      await load();
      if (!held && onDelegated) onDelegated();
    } catch (error) {
      console.error("Delegation response could not be confirmed", error);
      const msg = "Could not confirm the delegation response. Refresh your requests before retrying.";
      setReviewRequired(true);
      setActionFeedback({ held: true, message: msg });
      addToast(msg, "!");
      if (onDelegated) onDelegated();
    } finally {
      setBusy(false);
    }
  };

  if (!loaded) return null;
  if (!loadError && !actionFeedback && requests.length === 0) return null;

  return (
    <div className="w-full flex flex-col gap-3 mb-2">
      {loadError && (
        <div role="alert" className="bg-surface border border-surface-variant rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-sm text-gold-accent break-words [overflow-wrap:anywhere]">{loadError}</p>
          <button
            type="button"
            disabled={busy}
            onClick={() => load()}
            className="min-h-11 px-4 py-2 border border-gold-accent rounded-md text-gold-accent font-mono text-xs uppercase tracking-wider shrink-0 disabled:opacity-50"
          >
            Reload requests
          </button>
        </div>
      )}

      {actionFeedback && (
        <div role="alert" className="bg-surface border border-surface-variant rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className={`text-sm break-words [overflow-wrap:anywhere] ${actionFeedback.held ? "text-gold-accent" : "text-error"}`}>
            {actionFeedback.message}
          </p>
          {actionFeedback.held && (
            <button
              type="button"
              disabled={busy}
              onClick={() => { setActionFeedback(null); load(); if (onDelegated) onDelegated(); }}
              className="min-h-11 px-4 py-2 border border-gold-accent rounded-md text-gold-accent font-mono text-xs uppercase tracking-wider shrink-0 disabled:opacity-50"
            >
              Reload requests
            </button>
          )}
        </div>
      )}

      {requests.length > 0 && (
        <>
          <div className="flex items-center justify-between">
            <h3 className="font-working-title text-base text-on-surface">Operator Requests</h3>
            <span className="bg-gold-accent/10 text-gold-accent font-label-caps text-[12px] px-2 py-1 rounded-sm tracking-wider">
              {requests.length} PENDING
            </span>
          </div>

          {requests.map((req) => (
            <div key={req.dealId} className="bg-surface border border-surface-variant rounded-lg p-5">
              <div className="flex items-center justify-between mb-2">
                <span className="font-label-caps text-[12px] tracking-widest text-gold-accent uppercase">
                  Incoming Handshake
                </span>
                <span className="text-[12px] text-text-muted font-working-title">
                  {new Date(req.createdAt).toLocaleDateString()}
                </span>
              </div>
              <p className="text-sm text-on-surface mb-1 break-words [overflow-wrap:anywhere]">
                <span className="text-gold-accent font-bold">{req.operatorDisplayName}</span>{" "}
                {req.requestedUnitName
                  ? `wants to operate unit "${req.requestedUnitName}" in this building.`
                  : "wants to operate units in this building."}
              </p>
              {req.message && <p className="text-xs text-text-secondary mb-3 break-words [overflow-wrap:anywhere]">{req.message}</p>}

              {activeDealId !== req.dealId ? (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy || reviewRequired}
                    className="min-h-11 bg-gold-accent text-background font-working-title font-bold px-5 py-2 rounded hover:opacity-90 transition-opacity disabled:opacity-50 text-sm"
                    onClick={() => {
                      setSelectedUnitIds(new Set());
                      setActiveDealId(req.dealId);
                    }}
                  >
                    Accept &amp; Pick Units
                  </button>
                  <button
                    type="button"
                    disabled={busy || reviewRequired}
                    className="min-h-11 border border-surface-variant text-text-secondary hover:text-error hover:border-error px-5 py-2 rounded transition text-sm font-working-title disabled:opacity-50"
                    onClick={() => respond(req.dealId, "decline")}
                  >
                    Decline
                  </button>
                </div>
              ) : (
                <div className="border-t border-surface-variant pt-3 mt-2">
                  <p className="text-xs text-text-secondary mb-2">
                    Select which units to hand over to {req.operatorDisplayName}. Units already delegated elsewhere are not shown.
                  </p>
                  {availableUnits.length === 0 ? (
                    <p className="text-xs text-text-muted italic">No undelegated units available on this property yet.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2 mb-3">
                      {availableUnits.map((u) => (
                        <label
                          key={u.id}
                          className={`flex items-center gap-2 min-h-[44px] px-3 py-2 rounded border text-xs cursor-pointer transition ${
                            selectedUnitIds.has(u.id)
                              ? "border-gold-accent bg-gold-accent/10 text-gold-accent"
                              : "border-surface-variant text-text-secondary hover:border-gold-accent/40"
                          }`}
                        >
                          <input
                            type="checkbox"
                            className="accent-gold-accent"
                            checked={selectedUnitIds.has(u.id)}
                            onChange={() => toggleUnit(u.id)}
                          />
                          {u.name || "Unnamed unit"}
                        </label>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy || reviewRequired || selectedUnitIds.size === 0}
                      className="min-h-11 bg-gold-accent text-background font-working-title font-bold px-5 py-2 rounded hover:opacity-90 transition-opacity disabled:opacity-50 text-sm"
                      onClick={() => respond(req.dealId, "accept", [...selectedUnitIds])}
                    >
                      Confirm Delegation ({selectedUnitIds.size})
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      className="min-h-11 border border-surface-variant text-text-secondary hover:text-on-surface px-5 py-2 rounded transition text-sm font-working-title disabled:opacity-50"
                      onClick={() => { setActiveDealId(null); setSelectedUnitIds(new Set()); }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
