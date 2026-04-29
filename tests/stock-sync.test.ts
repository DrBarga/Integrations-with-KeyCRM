import { describe, expect, it } from "vitest";
import { sellableQuantity } from "../src/integration/stock-sync.js";

describe("stock sync", () => {
  it("subtracts reserve from stock", () => {
    expect(sellableQuantity(16, 3)).toBe(13);
  });

  it("never sends negative availability", () => {
    expect(sellableQuantity(1, 5)).toBe(0);
  });
});
