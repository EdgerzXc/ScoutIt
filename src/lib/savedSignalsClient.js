/**
 * Client-side Storage & Synchronization for Saved Signals (Follow-up List)
 *
 * SCOUTIT ARCHITECTURAL RULE:
 * Saved follow-ups belong in:
 * 1. The Dashboard Workplace (/dashboard) for authenticated users.
 * 2. "Your Board" (/wishlist, Layer 06) for unauthenticated / offline users (and unified board).
 *
 * Signals should NEVER be stranded in a dead-end auth-gate inside Layer 02 Stratosphere.
 * When an unauthenticated visitor bookmarks a signal on Stratosphere Radar or feed,
 * it is safely stored in localStorage under `scoutit_saved_signals`. When they sign in,
 * it synchronizes cleanly to their account.
 */

export const SAVED_SIGNALS_STORAGE_KEY = "scoutit_saved_signals";

/**
 * Retrieve all signals saved locally on this browser / device.
 * @returns {Array<object>}
 */
export function getLocalSavedSignals() {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(SAVED_SIGNALS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => {
      if (!item || typeof item !== "object") return item;
      const resolvedType = item.signalType || item.signal_type || "looking_for";
      return {
        ...item,
        signalType: resolvedType,
        signal_type: resolvedType,
      };
    });
  } catch (err) {
    console.warn("[savedSignalsClient] Error reading local saved signals:", err);
    return [];
  }
}

/**
 * Check if a signal is currently bookmarked locally.
 * @param {string} signalId
 * @returns {boolean}
 */
export function isSignalSavedLocally(signalId) {
  if (!signalId) return false;
  const list = getLocalSavedSignals();
  return list.some((s) => s.id === signalId);
}

/**
 * Save a signal snapshot locally on this browser / device.
 * Emits 'scoutit:signal-saved-changed' so all active views update reactively.
 * @param {object} signal
 * @returns {Array<object>} updated list
 */
export function saveSignalLocally(signal) {
  if (typeof window === "undefined" || !signal?.id) return [];
  try {
    const list = getLocalSavedSignals();
    const existingIndex = list.findIndex((s) => s.id === signal.id);

    const resolvedType = signal.signalType || signal.signal_type || "looking_for";
    const snapshot = {
      id: signal.id,
      title: signal.title || "Untitled Signal",
      signalType: resolvedType,
      signal_type: resolvedType,
      category: signal.category || "commercial",
      city: signal.city || "",
      district: signal.district || "",
      building_name: signal.building_name || signal.buildingName || "",
      radiusKm: typeof signal.radiusKm === "number" ? signal.radiusKm : 0,
      requirements: signal.requirements || {},
      author_account_id: signal.author_account_id || null,
      author_scout_id: signal.author_scout_id || signal.authorScoutId || "SCOUT-????",
      trustTierLabel: signal.trustTierLabel || "",
      behavioralBadge: signal.behavioralBadge || "",
      behavioralScore: signal.behavioralScore ?? null,
      isAnonymous: Boolean(signal.isAnonymous),
      saved_at: new Date().toISOString(),
    };

    let updated;
    if (existingIndex >= 0) {
      updated = [...list];
      updated[existingIndex] = { ...updated[existingIndex], ...snapshot };
    } else {
      updated = [snapshot, ...list];
    }

    localStorage.setItem(SAVED_SIGNALS_STORAGE_KEY, JSON.stringify(updated));
    window.dispatchEvent(
      new CustomEvent("scoutit:signal-saved-changed", {
        detail: { signalId: signal.id, isSaved: true, signal: snapshot, offline: true },
      })
    );
    return updated;
  } catch (err) {
    console.warn("[savedSignalsClient] Error saving signal locally:", err);
    return getLocalSavedSignals();
  }
}

/**
 * Remove a signal bookmark locally on this browser / device.
 * Emits 'scoutit:signal-saved-changed' so all active views update reactively.
 * @param {string} signalId
 * @returns {Array<object>} updated list
 */
export function removeSignalLocally(signalId) {
  if (typeof window === "undefined" || !signalId) return [];
  try {
    const list = getLocalSavedSignals();
    const updated = list.filter((s) => s.id !== signalId);
    localStorage.setItem(SAVED_SIGNALS_STORAGE_KEY, JSON.stringify(updated));
    window.dispatchEvent(
      new CustomEvent("scoutit:signal-saved-changed", {
        detail: { signalId, isSaved: false, offline: true },
      })
    );
    return updated;
  } catch (err) {
    console.warn("[savedSignalsClient] Error removing local saved signal:", err);
    return getLocalSavedSignals();
  }
}

export async function syncOfflineSignalsToAccount(accessToken, signals = getLocalSavedSignals()) {
  const confirmedSignalIds = [];
  let error = null;
  let signInRequired = false;

  for (const sig of signals) {
    try {
      const headers = { "Content-Type": "application/json" };
      if (accessToken) {
        headers["Authorization"] = `Bearer ${accessToken}`;
      }
      const res = await fetch(`/api/community/signals/${encodeURIComponent(sig.id)}/save`, {
        method: "POST",
        headers,
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.ok === true && json.saved === true) {
        confirmedSignalIds.push(sig.id);
        continue;
      }
      error ??= json.error || "Couldn't sync a follow-up signal.";
      signInRequired = res.status === 401;
      if (signInRequired || res.status === 429) break;
    } catch (err) {
      error ??= err.message || "Couldn't reach ScoutIt.";
    }
  }

  return {
    syncedCount: confirmedSignalIds.length,
    confirmedSignalIds,
    error,
    signInRequired,
  };
}
