export function mergePropertyEditPatch(base = {}, incoming = {}) {
  const safeBase = base && typeof base === "object" && !Array.isArray(base) ? base : {};
  const safeIncoming = incoming && typeof incoming === "object" && !Array.isArray(incoming) ? incoming : {};
  const baseDetails =
    safeBase.details && typeof safeBase.details === "object" && !Array.isArray(safeBase.details)
      ? safeBase.details
      : null;
  const incomingDetails =
    safeIncoming.details && typeof safeIncoming.details === "object" && !Array.isArray(safeIncoming.details)
      ? safeIncoming.details
      : null;

  const merged = { ...safeBase, ...safeIncoming };
  if (baseDetails || incomingDetails) {
    merged.details = { ...(baseDetails || {}), ...(incomingDetails || {}) };
  }
  return merged;
}

/**
 * Coalesces rapid successive edits per propertyId into bounded commits while
 * letting edits to distinct properties proceed independently in parallel.
 */
export function createPropertyEditCoalescer({ commit, delayMs = 350 } = {}) {
  if (typeof commit !== "function") {
    throw new TypeError("createPropertyEditCoalescer requires a commit callback");
  }

  const queues = new Map();

  function getEntry(propertyId) {
    let entry = queues.get(propertyId);
    if (!entry) {
      entry = {
        patch: null,
        timer: null,
        waiters: [],
        silent: undefined,
        returnReceipt: false,
        expectedUpdatedAt: undefined,
        inFlight: false,
      };
      queues.set(propertyId, entry);
    }
    return entry;
  }

  function clearTimer(entry) {
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
  }

  async function runBatch(propertyId) {
    const entry = queues.get(propertyId);
    if (!entry || entry.inFlight || !entry.patch) return;

    clearTimer(entry);
    const patch = entry.patch;
    const waiters = entry.waiters.splice(0);
    const meta = {
      silent: entry.silent === true,
      returnReceipt: entry.returnReceipt,
      ...(entry.expectedUpdatedAt !== undefined ? { expectedUpdatedAt: entry.expectedUpdatedAt } : {}),
    };

    entry.patch = null;
    entry.silent = undefined;
    entry.returnReceipt = false;
    entry.expectedUpdatedAt = undefined;
    entry.inFlight = true;

    let outcome;
    let thrown = null;
    try {
      outcome = await commit(propertyId, patch, meta);
    } catch (error) {
      thrown = error;
    } finally {
      entry.inFlight = false;
    }

    for (const waiter of waiters) {
      if (thrown) {
        waiter.reject(thrown);
      } else {
        const result = waiter.returnReceipt ? outcome : outcome?.ok === true;
        waiter.resolve(result);
      }
    }

    // Abort any trailing queued edits on conflict/hold so a follow-up batch does
    // not silently retry over an unconfirmed state.
    const commitFailed = Boolean(thrown) || outcome?.ok === false;
    if (commitFailed && entry.waiters.length > 0) {
      clearTimer(entry);
      const remaining = entry.waiters.splice(0);
      entry.patch = null;
      for (const waiter of remaining) {
        if (thrown) {
          waiter.reject(thrown);
        } else {
          waiter.resolve(waiter.returnReceipt ? outcome : false);
        }
      }
      queues.delete(propertyId);
      return;
    }

    if (entry.patch) {
      void runBatch(propertyId);
    } else if (entry.waiters.length === 0) {
      queues.delete(propertyId);
    }
  }

  function schedule(propertyId, patch, options = {}) {
    if (!propertyId) {
      return Promise.resolve(options.returnReceipt ? { ok: false } : false);
    }

    const entry = getEntry(propertyId);
    entry.patch = entry.patch ? mergePropertyEditPatch(entry.patch, patch) : mergePropertyEditPatch({}, patch);
    if (options.silent === true) {
      if (entry.silent === undefined) entry.silent = true;
    } else {
      entry.silent = false;
    }
    if (options.returnReceipt === true) entry.returnReceipt = true;
    if (options.expectedUpdatedAt !== undefined && entry.expectedUpdatedAt === undefined) {
      entry.expectedUpdatedAt = options.expectedUpdatedAt;
    }

    return new Promise((resolve, reject) => {
      entry.waiters.push({
        resolve,
        reject,
        returnReceipt: options.returnReceipt === true,
      });

      if (!entry.inFlight) {
        clearTimer(entry);
        if (delayMs <= 0) {
          void runBatch(propertyId);
        } else {
          entry.timer = setTimeout(() => {
            entry.timer = null;
            void runBatch(propertyId);
          }, delayMs);
        }
      }
    });
  }

  async function flush(propertyId) {
    const entry = queues.get(propertyId);
    if (!entry) return;
    clearTimer(entry);
    if (!entry.inFlight && entry.patch) {
      await runBatch(propertyId);
    }
  }

  function dispose() {
    for (const entry of queues.values()) {
      clearTimer(entry);
      const waiters = entry.waiters.splice(0);
      for (const waiter of waiters) {
        waiter.resolve(waiter.returnReceipt ? { ok: false, aborted: true } : false);
      }
    }
    queues.clear();
  }

  function pendingCount(propertyId) {
    const entry = queues.get(propertyId);
    if (!entry) return 0;
    return entry.waiters.length;
  }

  return { schedule, flush, dispose, pendingCount };
}
