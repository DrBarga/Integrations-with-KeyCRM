import { HttpClient } from "../http/http-client.js";
import type {
  KeycrmCreateOrderPayload,
  KeycrmOffer,
  KeycrmOrder,
  KeycrmPaginatedResponse,
  KeycrmStock,
  KeycrmUpdateOrderPayload
} from "./keycrm-types.js";

export class KeycrmClient {
  constructor(private readonly http: HttpClient) {}

  static create(apiUrl: string, apiToken: string): KeycrmClient {
    return new KeycrmClient(
      new HttpClient({
        baseUrl: apiUrl,
        token: apiToken,
        retryCount: 3,
        minIntervalMs: 1100
      })
    );
  }

  async getOffersBySkus(skus: string[]): Promise<KeycrmOffer[]> {
    if (skus.length === 0) {
      return [];
    }

    const offers: KeycrmOffer[] = [];

    // Large SKU filters can exceed URL limits, especially with the full site catalog.
    for (const chunk of chunks(skus, 100)) {
      offers.push(
        ...(await this.getAllPages<KeycrmOffer>("/offers", {
          include: "product",
          "filter[sku]": chunk.join(",")
        }))
      );
    }

    return offers;
  }

  async getStocksBySkus(skus?: string[]): Promise<KeycrmStock[]> {
    if (!skus?.length) {
      return this.getAllPages<KeycrmStock>("/offers/stocks", {
        "filter[details]": "true"
      });
    }

    const stocks: KeycrmStock[] = [];

    // Keep the same chunking strategy for stock lookups as for offer lookups.
    for (const chunk of chunks(skus, 100)) {
      stocks.push(
        ...(await this.getAllPages<KeycrmStock>("/offers/stocks", {
          "filter[details]": "true",
          "filter[offers_sku]": chunk.join(",")
        }))
      );
    }

    return stocks;
  }

  async updateWarehouseStocks(
    warehouseId: number,
    stocks: Array<{ sku: string; quantity: number }>
  ): Promise<void> {
    if (stocks.length === 0) {
      return;
    }

    await this.http.put("/offers/stocks", {
      warehouse_id: warehouseId,
      stocks
    });
  }

  async findOrderBySourceUuid(sourceUuid: string): Promise<KeycrmOrder | null> {
    const orders = await this.getAllPages<KeycrmOrder>("/order", {
      limit: 1,
      "filter[source_uuid]": sourceUuid
    });

    return orders[0] ?? null;
  }

  async createOrder(payload: KeycrmCreateOrderPayload): Promise<KeycrmOrder> {
    return this.http.post<KeycrmOrder>("/order", payload);
  }

  async updateOrder(orderId: number, payload: KeycrmUpdateOrderPayload): Promise<KeycrmOrder> {
    return this.http.put<KeycrmOrder>(`/order/${orderId}`, payload);
  }

  private async getAllPages<T>(
    path: string,
    query: Record<string, string | number | boolean> = {}
  ): Promise<T[]> {
    const result: T[] = [];
    let page = 1;
    let hasNext = true;

    while (hasNext) {
      const response = await this.http.get<KeycrmPaginatedResponse<T>>(path, {
        limit: 50,
        ...query,
        page
      });

      result.push(...response.data);
      hasNext = Boolean(response.next_page_url) || (response.last_page !== undefined && page < response.last_page);
      page += 1;
    }

    return result;
  }
}

function chunks<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];

  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }

  return result;
}
