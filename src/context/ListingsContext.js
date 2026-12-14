"use client";

import { createContext, useContext, useMemo, createElement } from "react";

export const ListingsContext = createContext(null);

export const DEFAULT_MAP_CENTER = [121.0215, 14.5547];

export const DEFAULT_LISTINGS_VALUE = {
  listings: [],
  catalogue: [],
  intel: [],
  isLoading: false,
  isInventoryLoading: false,
  inventoryError: false,
  inventoryStats: null,
  publicationHold: null,
  isRecoveringHold: false,
  publicationRecoveryMessage: null,
  refetchInventory: () => {},
  refreshPublicationHold: async () => null,
  recoverPublicationHold: async () => ({ ok: false }),
  clearPublicationRecoveryMessage: () => {},
  searchByRadius: async () => {},
  updateListing: async () => false,
  closeListing: async () => false,
  permanentlyRemoveListing: async () => false,
  publishListing: async () => false,
  addListing: async () => {},
  bulkAddListings: async () => ({ error: "Your dashboard is still loading. Try again." }),
  addConciergeListing: async () => false,
  DEFAULT_MAP_CENTER,
};

export function useListings() {
  const context = useContext(ListingsContext);
  return context || DEFAULT_LISTINGS_VALUE;
}

export function ListingsProvider({
  children,
  value,
}) {
  const memoizedValue = useMemo(() => value || DEFAULT_LISTINGS_VALUE, [value]);

  return createElement(ListingsContext.Provider, { value: memoizedValue }, children);
}
