import type { Logger } from "pino";
import type { KeycrmClient } from "../keycrm/keycrm-client.js";
import type { KeycrmStockWebhookItem } from "../keycrm/keycrm-types.js";
import type { SiteClient } from "../site/site-client.js";
import type { SiteStockUpdate } from "../site/site-types.js";
import { normalizeSku } from "./sku.js";

export class StockSyncService {
  constructor(
    private readonly site: SiteClient,
    private readonly keycrm: KeycrmClient,
    private readonly logger: Logger
  ) {}

  async syncAllStocks(): Promise<number> {
    const stocks = await this.keycrm.getStocksBySkus();
    const updates = stocks
      .filter((stock) => stock.sku)
      .map((stock) => ({
        sku: normalizeSku(stock.sku as string),
        keycrmOfferId: stock.id,
        quantity: sellableQuantity(stock.quantity, stock.reserve)
      }));

    await this.site.updateStocks(updates);
    this.logger.info({ count: updates.length }, "all stocks synced from KeyCRM");
    return updates.length;
  }

  async handleKeycrmWebhook(payload: KeycrmStockWebhookItem[]): Promise<number> {
    const updates: SiteStockUpdate[] = payload
      .filter((item) => item.sku?.trim())
      .map((item) => ({
        sku: normalizeSku(item.sku),
        keycrmOfferId: item.offer_id,
        quantity: sellableQuantity(item.in_stock, item.in_reserve)
      }));

    await this.site.updateStocks(updates);
    this.logger.info({ count: updates.length }, "stock webhook processed");
    return updates.length;
  }
}

export function sellableQuantity(inStock: number, inReserve: number): number {
  // Reserved items are already promised to orders, so customers should not see them as available.
  return Math.max(0, inStock - inReserve);
}
