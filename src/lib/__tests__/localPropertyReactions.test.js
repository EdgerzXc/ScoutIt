import { describe, it, expect, beforeEach, vi } from "vitest";
import { PROPERTY_REACTIONS_EVENT, reconcilePropertyReaction, migrateLocalPropertyReaction, readLocalPropertyReactions, writeLocalPropertyReactions } from "@/lib/localPropertyReactions";

beforeEach(() => localStorage.clear());

describe("canonical device Board identity", () => {
  it("preserves an older directory save when opening its canonical briefing", () => {
    const other = { property_id: "another-space", reaction_type: "Save", timestamp: 1 };
    const legacy = { property_id: "rec123", property_title: "A space", reaction_type: "Interested", timestamp: 1 };
    const migrated = reconcilePropertyReaction([other, legacy], "rec123", "a-space");
    expect(migrated).toEqual([other, { ...legacy, property_id: "a-space" }]);
    expect(reconcilePropertyReaction(migrated, "rec123", "a-space")).toBe(migrated);
  });

  it("merges duplicate identities using the latest reaction without touching broker saves", () => {
    const broker = { property_id: "rec123", is_broker: true, reaction_type: "Save" };
    const items = [broker, { property_id: "rec123", reaction_type: "Save", timestamp: 1 }, { property_id: "a-space", reaction_type: "Potential Fit", timestamp: 2 }];
    expect(reconcilePropertyReaction(items, "rec123", "a-space")).toEqual([broker, items[2]]);
    expect(reconcilePropertyReaction(items, undefined, "a-space")).toBe(items);
  });

  it("notifies other controls only after a confirmed write", () => {
    const listener = vi.fn(() => expect(readLocalPropertyReactions()).toEqual([{ property_id: "a-space" }]));
    window.addEventListener(PROPERTY_REACTIONS_EVENT, listener);
    try {
      writeLocalPropertyReactions([{ property_id: "a-space" }]);
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(PROPERTY_REACTIONS_EVENT, listener);
    }
  });

  it("does not announce success when storage refuses a write", () => {
    const listener = vi.fn();
    window.addEventListener(PROPERTY_REACTIONS_EVENT, listener);
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Quota exceeded"); });
    try {
      expect(() => writeLocalPropertyReactions([])).toThrow("Quota exceeded");
      expect(listener).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      window.removeEventListener(PROPERTY_REACTIONS_EVENT, listener);
    }
  });

  it("migrates storage once and preserves timestamps and unrelated entries", () => {
    const legacy = { property_id: "rec123", timestamp: 10, reaction_type: "Inspired Me" };
    localStorage.setItem("scoutit_reactions", JSON.stringify([legacy]));
    const listener = vi.fn();
    window.addEventListener(PROPERTY_REACTIONS_EVENT, listener);
    try {
      migrateLocalPropertyReaction("rec123", "a-space");
      migrateLocalPropertyReaction("rec123", "a-space");
      expect(readLocalPropertyReactions()).toEqual([{ ...legacy, property_id: "a-space" }]);
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(PROPERTY_REACTIONS_EVENT, listener);
    }
  });
});
