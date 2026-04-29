import helmet from "@fastify/helmet";
import Fastify from "fastify";
import { z } from "zod";
import type { AppConfig } from "./config.js";
import { KeycrmClient } from "./keycrm/keycrm-client.js";
import { SiteClient } from "./site/site-client.js";
import { StateStore } from "./storage/state-store.js";
import { ProductSyncService } from "./integration/product-sync.js";
import { StockSyncService } from "./integration/stock-sync.js";
import { OrderSyncService } from "./integration/order-sync.js";
import type { createLogger } from "./logger.js";

const stockWebhookSchema = z.array(
  z.object({
    offer_id: z.number(),
    sku: z.string(),
    in_stock: z.number(),
    in_reserve: z.number()
  })
);

export function buildApp(config: AppConfig, logger: ReturnType<typeof createLogger>) {
  const app = Fastify({ loggerInstance: logger });

  const services = buildServices(config, logger);

  app.register(helmet);

  app.get("/health", async () => ({
    ok: true,
    service: "keycrm-integration"
  }));

  app.post("/webhooks/keycrm/stocks", async (request, reply) => {
    const secret = (request.query as { secret?: string }).secret ?? request.headers["x-webhook-secret"];
    if (secret !== config.webhookSecret) {
      return reply.code(401).send({ error: "Invalid webhook secret" });
    }

    const payload = stockWebhookSchema.parse(request.body);
    const updated = await services.stockSync.handleKeycrmWebhook(payload);
    return { updated };
  });

  app.post("/sync/products", async () => services.productSync.syncMappings());
  app.post("/sync/stocks", async () => ({ updated: await services.stockSync.syncAllStocks() }));
  app.post("/sync/orders", async () => services.orderSync.syncOrders(config.syncOrdersSince));

  return app;
}

export function buildServices(config: AppConfig, logger: ReturnType<typeof createLogger>) {
  const keycrm = KeycrmClient.create(config.keycrm.apiUrl, config.keycrm.apiToken);
  const site = SiteClient.create(config.site.apiUrl, config.site.apiToken, {
    productsPath: config.site.productsPath,
    stocksPath: config.site.stocksPath,
    ordersPath: config.site.ordersPath,
    orderSyncPath: config.site.orderSyncPath,
    warehouseId: config.site.warehouseId
  });
  const stateStore = new StateStore(config.stateFile);

  return {
    keycrm,
    site,
    stateStore,
    productSync: new ProductSyncService(site, keycrm, stateStore, logger),
    stockSync: new StockSyncService(site, keycrm, logger),
    orderSync: new OrderSyncService(site, keycrm, stateStore, config.keycrm.sourceId, config.keycrm.statusMap, logger)
  };
}
