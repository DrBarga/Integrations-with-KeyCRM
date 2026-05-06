import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OrderSyncService } from "../src/integration/order-sync.js";
import type { KeycrmClient } from "../src/keycrm/keycrm-client.js";
import type { SiteClient } from "../src/site/site-client.js";
import type { SiteOrder } from "../src/site/site-types.js";
import { StateStore } from "../src/storage/state-store.js";

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "keycrm-order-sync-"));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe("OrderSyncService", () => {
  it("retries failed orders by id even when they are outside the fresh date window", async () => {
    const store = new StateStore(join(tempDir, "state.json"));
    await store.saveState({
      productSkuToKeycrmOfferId: {},
      orderIdToKeycrmOrderId: {},
      failedOrderIds: ["old-order"],
      failedOrders: {
        "old-order": {
          orderId: "old-order",
          attempts: 1,
          failedAt: "2026-04-29T00:00:00.000Z"
        }
      }
    });
    const order = makeOrder("old-order");
    const site = makeSiteClient({
      getOrdersForSync: vi.fn().mockResolvedValue([]),
      getOrderById: vi.fn().mockResolvedValue(order)
    });
    const keycrm = makeKeycrmClient({
      findOrderBySourceUuid: vi.fn().mockResolvedValue(null),
      createOrder: vi.fn().mockResolvedValue({ id: 555 })
    });

    const result = await makeService(site, keycrm, store).syncOrders("2026-05-01T00:00:00.000Z");
    const state = await store.getState();

    expect(site.getOrderById).toHaveBeenCalledWith("old-order");
    expect(keycrm.createOrder).toHaveBeenCalledTimes(1);
    expect(result.created).toBe(1);
    expect(state.failedOrderIds).toEqual([]);
    expect(state.orderIdToKeycrmOrderId["old-order"]).toBe(555);
  });

  it("persists the KeyCRM id immediately if a follow-up site update fails", async () => {
    const store = new StateStore(join(tempDir, "state.json"));
    const order = makeOrder("site-order-1");
    const markOrderSynced = vi
      .fn()
      .mockRejectedValueOnce(new Error("site is temporarily unavailable"))
      .mockResolvedValueOnce(undefined);
    const site = makeSiteClient({
      getOrdersForSync: vi.fn().mockResolvedValue([order]),
      getOrderById: vi.fn().mockResolvedValue(order),
      markOrderSynced
    });
    const keycrm = makeKeycrmClient({
      findOrderBySourceUuid: vi.fn().mockResolvedValue(null),
      createOrder: vi.fn().mockResolvedValue({ id: 777 }),
      updateOrder: vi.fn().mockResolvedValue({ id: 777 })
    });

    const firstRun = await makeService(site, keycrm, store).syncOrders("2026-05-01T00:00:00.000Z");
    const stateAfterFailure = await store.getState();

    expect(firstRun.failed).toBe(1);
    expect(stateAfterFailure.orderIdToKeycrmOrderId["site-order-1"]).toBe(777);
    expect(stateAfterFailure.failedOrderIds).toEqual(["site-order-1"]);

    await makeService(site, keycrm, store).syncOrders("2026-05-01T00:00:00.000Z");
    const finalState = await store.getState();

    expect(keycrm.createOrder).toHaveBeenCalledTimes(1);
    expect(keycrm.updateOrder).toHaveBeenCalledWith(777, expect.any(Object));
    expect(markOrderSynced).toHaveBeenCalledTimes(2);
    expect(finalState.failedOrderIds).toEqual([]);
  });
});

function makeOrder(id: string): SiteOrder {
  return {
    id,
    number: id,
    createdAt: "2026-05-01T10:00:00.000Z",
    status: "new",
    customer: {
      name: "Test Customer",
      email: "test@example.com",
      phone: "+380991112233"
    },
    items: [
      {
        sku: "PROFESSIONAL-010-01",
        name: "Test Heels",
        quantity: 1,
        price: 1000
      }
    ]
  };
}

function makeService(site: SiteClient, keycrm: KeycrmClient, store: StateStore): OrderSyncService {
  return new OrderSyncService(site, keycrm, store, 1, { new: 1 }, {
    info: vi.fn(),
    error: vi.fn()
  } as never);
}

function makeSiteClient(overrides: Partial<SiteClient>): SiteClient {
  return {
    getOrdersForSync: vi.fn().mockResolvedValue([]),
    getOrderById: vi.fn().mockResolvedValue(null),
    markOrderSynced: vi.fn().mockResolvedValue(undefined),
    ...overrides
  } as unknown as SiteClient;
}

function makeKeycrmClient(overrides: Partial<KeycrmClient>): KeycrmClient {
  return {
    findOrderBySourceUuid: vi.fn().mockResolvedValue(null),
    createOrder: vi.fn(),
    updateOrder: vi.fn(),
    ...overrides
  } as unknown as KeycrmClient;
}
