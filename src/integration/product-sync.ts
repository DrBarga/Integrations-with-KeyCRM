import type { Logger } from "pino";
import type { KeycrmClient } from "../keycrm/keycrm-client.js";
import type { SiteClient } from "../site/site-client.js";
import type { StateStore } from "../storage/state-store.js";
import { findDuplicateSkus, flattenSiteSkus, normalizeSku } from "./sku.js";

export class ProductSyncService {
  constructor(
    private readonly site: SiteClient,
    private readonly keycrm: KeycrmClient,
    private readonly stateStore: StateStore,
    private readonly logger: Logger
  ) {}

  async syncMappings(): Promise<{ matched: number; missingInKeycrm: string[]; duplicates: string[] }> {
    const products = await this.site.getProducts();
    const siteItems = flattenSiteSkus(products);
    const duplicates = findDuplicateSkus(siteItems);
    const uniqueSkus = [...new Set(siteItems.map((item) => item.sku))];
    // SKU is the integration contract; missing items are reported instead of guessed.
    const offers = await this.keycrm.getOffersBySkus(uniqueSkus);

    const offerBySku = new Map(
      offers
        .filter((offer) => offer.sku)
        .map((offer) => [normalizeSku(offer.sku as string), offer.id])
    );

    const missingInKeycrm = uniqueSkus.filter((sku) => !offerBySku.has(sku)).sort();
    const matched = await this.stateStore.withStateLock(async (state, transaction) => {
      state.productSkuToKeycrmOfferId = {};

      for (const sku of uniqueSkus) {
        const offerId = offerBySku.get(sku);
        if (offerId) {
          state.productSkuToKeycrmOfferId[sku] = offerId;
        }
      }

      await transaction.appendJournal({
        type: "product.mapping.synced",
        details: {
          matched: Object.keys(state.productSkuToKeycrmOfferId).length,
          missingCount: missingInKeycrm.length,
          duplicateCount: duplicates.length
        }
      });
      await transaction.save(state);
      return Object.keys(state.productSkuToKeycrmOfferId).length;
    });

    this.logger.info({ matched, missingInKeycrm, duplicates }, "product mapping synced");

    return {
      matched,
      missingInKeycrm,
      duplicates
    };
  }
}
