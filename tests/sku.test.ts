import { describe, expect, it } from "vitest";
import { findDuplicateSkus, flattenSiteSkus, normalizeSku } from "../src/integration/sku.js";

describe("SKU helpers", () => {
  it("normalizes SKU consistently", () => {
    expect(normalizeSku(" abc-123 ")).toBe("ABC-123");
  });

  it("flattens variants and simple products", () => {
    const result = flattenSiteSkus([
      { id: "p1", name: "Simple", sku: "s-1" },
      {
        id: "p2",
        name: "Variable",
        variants: [
          { id: "v1", sku: "v-1", name: "37" },
          { id: "v2", sku: " ", name: "38" }
        ]
      }
    ]);

    expect(result).toEqual([
      { id: "p1", sku: "S-1", title: "Simple" },
      { id: "v1", sku: "V-1", title: "Variable / 37" }
    ]);
  });

  it("detects duplicate SKUs", () => {
    expect(
      findDuplicateSkus([
        { id: "1", sku: "A", title: "One" },
        { id: "2", sku: "B", title: "Two" },
        { id: "3", sku: "A", title: "Three" }
      ])
    ).toEqual(["A"]);
  });
});
