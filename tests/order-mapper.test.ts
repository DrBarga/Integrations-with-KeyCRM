import { describe, expect, it } from "vitest";
import { mapSiteOrderToKeycrm, mapSiteOrderToKeycrmUpdate } from "../src/site/site-mappers.js";

describe("site order mapper", () => {
  it("maps site order to KeyCRM create payload", () => {
    const payload = mapSiteOrderToKeycrm(
      {
        id: "site-42",
        number: "42",
        createdAt: "2026-04-26T19:00:00.000Z",
        customer: { name: "Bohdan", email: "b@example.com", phone: "+380991112233" },
        comment: "Call before delivery",
        items: [{ sku: "heel-37", name: "Heels 37", quantity: 1, price: 1200, attributes: { Size: "37" } }],
        payment: { method: "Card", amount: 1200, status: "paid" }
      },
      7
    );

    expect(payload.source_id).toBe(7);
    expect(payload.source_uuid).toBe("site-42");
    expect(payload.ordered_at).toBe("2026-04-26 19:00:00");
    expect(payload.products[0]?.sku).toBe("heel-37");
    expect(payload.products[0]?.properties).toEqual([{ name: "Size", value: "37" }]);
  });

  it("maps status, payment summary and shipping for updates", () => {
    const payload = mapSiteOrderToKeycrmUpdate(
      {
        id: "site-42",
        number: "42",
        createdAt: "2026-04-26T19:00:00.000Z",
        status: "shipped",
        customer: {},
        delivery: { service: "Nova Poshta", city: "Kyiv", trackingCode: "TTN" },
        payment: { method: "Card", amount: 1200, status: "paid" },
        items: []
      },
      { shipped: 4 }
    );

    expect(payload.status_id).toBe(4);
    expect(payload.manager_comment).toContain("Payment status: paid");
    expect(payload.shipping?.tracking_code).toBe("TTN");
  });
});
