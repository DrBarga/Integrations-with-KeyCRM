import type { Logger } from "pino";
import type { KeycrmClient } from "../keycrm/keycrm-client.js";
import type { SiteClient } from "../site/site-client.js";
import { mapSiteOrderToKeycrm, mapSiteOrderToKeycrmUpdate } from "../site/site-mappers.js";
import type { StateStore } from "../storage/state-store.js";

export class OrderSyncService {
  constructor(
    private readonly site: SiteClient,
    private readonly keycrm: KeycrmClient,
    private readonly stateStore: StateStore,
    private readonly sourceId: number,
    private readonly statusMap: Record<string, number>,
    private readonly logger: Logger
  ) {}

  async syncOrders(sinceIso: string): Promise<{ created: number; updated: number; skipped: number; failed: number }> {
    const state = await this.stateStore.getState();
    const orders = await this.site.getOrdersForSync(state.lastOrderSyncAt ?? sinceIso);
    let created = 0;
    let updated = 0;
    let skipped = 0;
    const failedOrderIds = new Set(state.failedOrderIds);

    for (const order of orders) {
      try {
        // Idempotency is checked locally first, then against KeyCRM by source_uuid.
        const knownKeycrmOrderId = state.orderIdToKeycrmOrderId[order.id] ?? order.keycrmOrderId ?? null;

        if (knownKeycrmOrderId) {
          await this.keycrm.updateOrder(knownKeycrmOrderId, mapSiteOrderToKeycrmUpdate(order, this.statusMap));
          state.orderIdToKeycrmOrderId[order.id] = knownKeycrmOrderId;
          await this.site.markOrderSynced(order.id, knownKeycrmOrderId);
          failedOrderIds.delete(order.id);
          updated += 1;
          continue;
        }

        const existing = await this.keycrm.findOrderBySourceUuid(order.id);
        if (existing) {
          state.orderIdToKeycrmOrderId[order.id] = existing.id;
          await this.keycrm.updateOrder(existing.id, mapSiteOrderToKeycrmUpdate(order, this.statusMap));
          await this.site.markOrderSynced(order.id, existing.id);
          failedOrderIds.delete(order.id);
          updated += 1;
          continue;
        }

        const createdOrder = await this.keycrm.createOrder(mapSiteOrderToKeycrm(order, this.sourceId));
        state.orderIdToKeycrmOrderId[order.id] = createdOrder.id;
        await this.site.markOrderSynced(order.id, createdOrder.id);
        failedOrderIds.delete(order.id);
        created += 1;
      } catch (error) {
        // Failed orders stay in the retry queue, so a temporary API issue does not lose data.
        failedOrderIds.add(order.id);
        this.logger.error({ error, siteOrderId: order.id }, "order sync failed and was left in retry queue");
        skipped += 1;
      }
    }

    if (failedOrderIds.size === 0) {
      // Advance the cursor only when the whole batch was processed cleanly.
      state.lastOrderSyncAt = new Date().toISOString();
    }
    state.failedOrderIds = [...failedOrderIds].sort();
    await this.stateStore.saveState(state);
    this.logger.info({ created, updated, skipped, failed: state.failedOrderIds.length }, "orders synced to KeyCRM");

    return { created, updated, skipped, failed: state.failedOrderIds.length };
  }
}
