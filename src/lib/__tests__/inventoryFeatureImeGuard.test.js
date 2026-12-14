import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { shouldSubmitOnEnter } from "@/lib/imeKeyGuard";

describe("A-146 — InventoryGridManager IME Enter composition guard", () => {
  it("ignores Enter while a multilingual IME is composing text", () => {
    expect(shouldSubmitOnEnter({ key: "Enter", isComposing: true })).toBe(false);
    expect(shouldSubmitOnEnter({ key: "Enter", nativeEvent: { isComposing: true } })).toBe(false);
    expect(shouldSubmitOnEnter({ key: "Enter", keyCode: 229 })).toBe(false);
    expect(shouldSubmitOnEnter({ key: "Enter", nativeEvent: { keyCode: 229 } })).toBe(false);
  });

  it("allows deliberate Enter after composition ends and ignores other keys", () => {
    expect(
      shouldSubmitOnEnter({
        key: "Enter",
        isComposing: false,
        keyCode: 13,
        nativeEvent: { isComposing: false, keyCode: 13 },
      }),
    ).toBe(true);
    expect(shouldSubmitOnEnter({ key: "Escape", isComposing: false })).toBe(false);
    expect(shouldSubmitOnEnter(null)).toBe(false);
  });

  it("wires shouldSubmitOnEnter to both feature inputs in InventoryGridManager", () => {
    const src = readFileSync(join(process.cwd(), "src/components/dashboard/InventoryGridManager.js"), "utf8");
    const matches = src.match(/shouldSubmitOnEnter\(e\)/g) || [];
    expect(matches).toHaveLength(2);
    expect(src).not.toContain('e.key === "Enter"');
  });
});
