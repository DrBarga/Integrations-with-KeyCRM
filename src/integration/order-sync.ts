import type { Logger } from "pino";
import type { KeycrmClient } from "../keycrm/keycrm-client.js";
import type { SiteClient } from "../site/site-client.js";
import { mapSiteOrderToKeycrm, mapSiteOrderToKeycrmUpdate } from "../site/site-mappers.js";
import type { SiteOrder } from "../site/site-types.js";
import type { IntegrationState, StateStore, StateTransaction } from "../storage/state-store.js";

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
    return this.stateStore.withStateLock(async (state, transaction) => {
      const syncStartedAt = new Date().toISOString();
      const freshOrders = await this.site.getOrdersForSync(state.lastOrderSyncAt ?? sinceIso);
      const retryOrders = await this.loadFailedOrders(state, transaction, freshOrders);
      const orders = mergeOrders([...retryOrders, ...freshOrders]);
      let created = 0;
      let updated = 0;
      let skipped = 0;

      for (const order of orders) {
        try {
          const result = await this.syncOneOrder(order, state, transaction);
          if (result === "created") {
            created += 1;
          } else if (result === "updated") {
            updated += 1;
          } else {
            skipped += 1;
          }
        } catch (error) {
          await this.markFailed(order.id, error, state, transaction);
          skipped += 1;
        }
      }

      state.lastOrderSyncAt = syncStartedAt;
      await transaction.save(state);
      this.logger.info({ created, updated, skipped, failed: state.failedOrderIds.length }, "orders synced to KeyCRM");

      return { created, updated, skipped, failed: state.failedOrderIds.length };
    });
  }

  private async syncOneOrder(
    order: SiteOrder,
    state: IntegrationState,
    transaction: StateTransaction
  ): Promise<"created" | "updated" | "skipped"> {
    // Idempotency is checked locally first, then against KeyCRM by source_uuid.
    const knownKeycrmOrderId = state.orderIdToKeycrmOrderId[order.id] ?? order.keycrmOrderId ?? null;

    if (knownKeycrmOrderId) {
      await this.keycrm.updateOrder(knownKeycrmOrderId, mapSiteOrderToKeycrmUpdate(order, this.statusMap));
      state.orderIdToKeycrmOrderId[order.id] = knownKeycrmOrderId;
      this.clearFailed(order.id, state);
      await transaction.appendJournal({
        type: "order.updated",
        siteOrderId: order.id,
        keycrmOrderId: knownKeycrmOrderId
      });
      await transaction.save(state);
      await this.site.markOrderSynced(order.id, knownKeycrmOrderId);
      return "updated";
    }

    const existing = await this.keycrm.findOrderBySourceUuid(order.id);
    if (existing) {
      state.orderIdToKeycrmOrderId[order.id] = existing.id;
      await this.keycrm.updateOrder(existing.id, mapSiteOrderToKeycrmUpdate(order, this.statusMap));
      this.clearFailed(order.id, state);
      await transaction.appendJournal({
        type: "order.recovered_existing",
        siteOrderId: order.id,
        keycrmOrderId: existing.id
      });
      await transaction.save(state);
      await this.site.markOrderSynced(order.id, existing.id);
      return "updated";
    }

    await transaction.appendJournal({
      type: "order.create_requested",
      siteOrderId: order.id
    });

    const createdOrder = await this.keycrm.createOrder(mapSiteOrderToKeycrm(order, this.sourceId));
    state.orderIdToKeycrmOrderId[order.id] = createdOrder.id;
    this.clearFailed(order.id, state);

    await transaction.appendJournal({
      type: "order.created",
      siteOrderId: order.id,
      keycrmOrderId: createdOrder.id
    });
    // Save immediately after KeyCRM creation, before any follow-up call can fail.
    await transaction.save(state);
    await this.site.markOrderSynced(order.id, createdOrder.id);
    return "created";
  }

  private async loadFailedOrders(
    state: IntegrationState,
    transaction: StateTransaction,
    freshOrders: SiteOrder[]
  ): Promise<SiteOrder[]> {
    const freshOrderIds = new Set(freshOrders.map((order) => order.id));
    const retryOrders: SiteOrder[] = [];

    for (const orderId of state.failedOrderIds) {
      if (freshOrderIds.has(orderId)) {
        continue;
      }

      try {
        const order = await this.site.getOrderById(orderId);
        if (order) {
          retryOrders.push(order);
        }
      } catch (error) {
        await transaction.appendJournal({
          type: "order.retry_load_failed",
          siteOrderId: orderId,
          details: { error: errorMessage(error) }
        });
      }
    }

    return retryOrders;
  }

  private async markFailed(
    orderId: string,
    error: unknown,
    state: IntegrationState,
    transaction: StateTransaction
  ): Promise<void> {
    // Failed orders stay in the retry queue, so a temporary API issue does not lose data.
    const previous = state.failedOrders[orderId];
    state.failedOrders[orderId] = {
      orderId,
      attempts: (previous?.attempts ?? 0) + 1,
      failedAt: new Date().toISOString(),
      lastError: errorMessage(error)
    };
    state.failedOrderIds = [...new Set([...state.failedOrderIds, orderId])].sort();

    await transaction.appendJournal({
      type: "order.failed",
      siteOrderId: orderId,
      details: {
        attempts: state.failedOrders[orderId].attempts,
        error: state.failedOrders[orderId].lastError
      }
    });
    await transaction.save(state);
    this.logger.error({ error, siteOrderId: orderId }, "order sync failed and was left in retry queue");
  }

  private clearFailed(orderId: string, state: IntegrationState): void {
    delete state.failedOrders[orderId];
    state.failedOrderIds = state.failedOrderIds.filter((failedOrderId) => failedOrderId !== orderId);
  }
}

function mergeOrders(orders: SiteOrder[]): SiteOrder[] {
  const byId = new Map<string, SiteOrder>();

  for (const order of orders) {
    byId.set(order.id, order);
  }

  return [...byId.values()];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
