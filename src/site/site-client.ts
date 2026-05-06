import { HttpClient } from "../http/http-client.js";
import type { SiteOrder, SiteProduct, SiteStockUpdate } from "./site-types.js";
import { normalizeSku } from "../integration/sku.js";

interface SiteListResponse<T> {
  data?: T[];
  items?: T[];
  nextPage?: number | null;
  meta?: {
    page?: number;
    pages?: number;
    total?: number;
  };
}

export interface SiteClientPaths {
  productsPath: string;
  stocksPath: string;
  ordersPath: string;
  orderSyncPath: string;
  warehouseId: string;
}

interface AdminGroup {
  _id: string;
  groupId?: string;
  title?: LocalizedText;
  slug?: string;
}

interface AdminOffer {
  _id: string;
  sku?: string;
  optionKey?: string;
  stocks?: SiteStockRow[];
}

interface SiteStockRow {
  warehouseId: string;
  onHand: number;
  reserved: number;
}

interface InventoryItem {
  offerId: string;
  groupId?: string;
  sku?: string;
  warehouses?: SiteStockRow[];
}

interface AdminOrderListItem {
  _id: string;
}

interface AdminOrderDetail {
  item?: AdminOrder;
}

interface AdminOrder {
  _id: string;
  orderNumber?: number;
  order_number?: string;
  createdAt?: string;
  updatedAt?: string;
  status?: string;
  adminComment?: string;
  customer?: {
    lastName?: string;
    firstName?: string;
    middleName?: string;
    customerPhone?: string;
    customerEmail?: string;
  };
  delivery?: {
    deliveryMethod?: string;
    deliveryProvince?: string;
    deliveryCity?: string;
    deliveryPostOffice?: string;
  };
  paymentInfo?: {
    payment?: string;
    paymentStatus?: "paid" | "pending" | "unpaid" | "canceled" | "refunded";
  };
  pricing?: {
    totalToPay?: number;
    finalPrice?: number;
    adminDiscount?: number;
  };
  items?: Array<{
    sku?: string;
    titleSnapshot?: LocalizedText;
    imgSnapshot?: string;
    qty?: number;
    pricePerUnit?: number;
    subtotal?: number;
  }>;
}

type LocalizedText = Record<string, string | undefined>;

export class SiteClient {
  constructor(
    private readonly http: HttpClient,
    private readonly paths: SiteClientPaths
  ) {}

  static create(apiUrl: string, apiToken: string, paths: SiteClientPaths): SiteClient {
    return new SiteClient(
      new HttpClient({
        baseUrl: apiUrl,
        token: apiToken,
        retryCount: 3
      }),
      paths
    );
  }

  async getProducts(): Promise<SiteProduct[]> {
    // The site stores product groups separately from offers; internally we treat offers as variants.
    const groups = await this.getAllPages<AdminGroup>(this.paths.productsPath, { limit: 100 });
    const products: SiteProduct[] = [];

    for (const group of groups) {
      const groupId = group._id ?? group.groupId;
      if (!groupId) {
        continue;
      }

      const offers = await this.getAllPages<AdminOffer>(
        `/catalog/admin/catalog/groups/${encodeURIComponent(groupId)}/offers`,
        { compact: true, limit: 200 }
      );

      products.push({
        id: groupId,
        name: localized(group.title) ?? group.slug ?? group._id,
        variants: offers
          .filter((offer) => offer.sku?.trim())
          .map((offer) => ({
            id: offer._id,
            sku: offer.sku as string,
            name: offer.optionKey ?? offer.sku
          }))
      });
    }

    return products;
  }

  async updateStocks(items: SiteStockUpdate[]): Promise<void> {
    for (const item of items) {
      const offer = await this.findOfferBySku(item.sku);
      if (!offer) {
        continue;
      }

      const warehouseId = this.paths.warehouseId || offer.warehouses?.[0]?.warehouseId;
      if (!warehouseId) {
        continue;
      }

      // The endpoint replaces the whole stock array, so keep other warehouses untouched.
      const stocks = mergeStockRows(offer.warehouses ?? [], {
        warehouseId,
        onHand: item.quantity,
        reserved: 0
      });

      await this.http.patch(this.paths.stocksPath.replace(":id", encodeURIComponent(offer.offerId)), { stocks });
      await this.http.patch(`/catalog/admin/catalog/offers/${encodeURIComponent(offer.offerId)}/availability`, {
        available: item.quantity > 0
      });
    }
  }

  async getOrdersForSync(sinceIso: string): Promise<SiteOrder[]> {
    const since = new Date(sinceIso);
    const dateFrom = since.toISOString().slice(0, 10);
    const orderRows = await this.getAllPages<AdminOrderListItem>(this.paths.ordersPath, {
      dateFrom,
      sort: "createdAt_asc",
      limit: 100
    });
    const orders: SiteOrder[] = [];

    for (const row of orderRows) {
      const detail = await this.http.get<AdminOrderDetail>(`${this.paths.ordersPath}/${encodeURIComponent(row._id)}`);
      const order = detail.item;
      if (!order) {
        continue;
      }

      const updatedAt = order.updatedAt ? new Date(order.updatedAt) : null;
      if (updatedAt && updatedAt < since) {
        continue;
      }

      orders.push(mapAdminOrder(order));
    }

    return orders;
  }

  async getOrderById(orderId: string): Promise<SiteOrder | null> {
    const detail = await this.http.get<AdminOrderDetail>(`${this.paths.ordersPath}/${encodeURIComponent(orderId)}`);
    return detail.item ? mapAdminOrder(detail.item) : null;
  }

  async markOrderSynced(siteOrderId: string, keycrmOrderId: number): Promise<void> {
    if (!this.paths.orderSyncPath) {
      return;
    }

    const path = this.paths.orderSyncPath.replace(":id", encodeURIComponent(siteOrderId));
    await this.http.post(path, { keycrmOrderId });
  }

  private async findOfferBySku(sku: string): Promise<InventoryItem | null> {
    const normalized = normalizeSku(sku);
    // Inventory search finds the offer quickly; the offer endpoint gives the current stock rows.
    const items = await this.getAllPages<InventoryItem>("/inventory/admin/inventory", {
      q: sku,
      limit: 20
    });

    const inventoryItem = items.find((item) => item.sku && normalizeSku(item.sku) === normalized) ?? null;
    if (!inventoryItem?.groupId) {
      return inventoryItem;
    }

    const offers = await this.getAllPages<AdminOffer>(
      `/catalog/admin/catalog/groups/${encodeURIComponent(inventoryItem.groupId)}/offers`,
      { sku, compact: true, limit: 20 }
    );
    const offer = offers.find((item) => item.sku && normalizeSku(item.sku) === normalized);

    return offer
      ? {
          offerId: offer._id,
          groupId: inventoryItem.groupId,
          sku: offer.sku,
          warehouses: offer.stocks
        }
      : inventoryItem;
  }

  private async getAllPages<T>(
    path: string,
    query: Record<string, string | number | boolean> = {}
  ): Promise<T[]> {
    const result: T[] = [];
    let page = 1;

    while (true) {
      const response = await this.http.get<SiteListResponse<T>>(path, {
        ...query,
        page,
        limit: 100
      });

      result.push(...(response.items ?? response.data ?? []));

      if (response.nextPage) {
        page = response.nextPage;
        continue;
      }

      if (!response.meta?.pages || page >= response.meta.pages) {
        return result;
      }

      page += 1;
    }
  }
}

function mergeStockRows(existing: SiteStockRow[], next: SiteStockRow): SiteStockRow[] {
  const rows = existing.filter((row) => row.warehouseId !== next.warehouseId);
  return [...rows, next];
}

function localized(value?: LocalizedText): string | undefined {
  return value?.ua ?? value?.en ?? Object.values(value ?? {}).find(Boolean);
}

function mapAdminOrder(order: AdminOrder): SiteOrder {
  const fullName = [
    order.customer?.lastName,
    order.customer?.firstName,
    order.customer?.middleName
  ].filter(Boolean).join(" ");

  return {
    id: order._id,
    number: order.order_number ?? String(order.orderNumber ?? order._id),
    createdAt: order.createdAt ?? new Date().toISOString(),
    updatedAt: order.updatedAt,
    status: order.status,
    customer: {
      name: fullName || null,
      phone: order.customer?.customerPhone ?? null,
      email: order.customer?.customerEmail ?? null
    },
    delivery: {
      service: order.delivery?.deliveryMethod ?? null,
      region: order.delivery?.deliveryProvince ?? null,
      city: order.delivery?.deliveryCity ?? null,
      receivePoint: order.delivery?.deliveryPostOffice ?? null
    },
    payment: {
      method: order.paymentInfo?.payment ?? null,
      amount: order.pricing?.totalToPay ?? order.pricing?.finalPrice,
      status: mapPaymentStatus(order.paymentInfo?.paymentStatus)
    },
    comment: order.adminComment ?? null,
    totalDiscount: order.pricing?.adminDiscount,
    items: (order.items ?? [])
      .filter((item) => item.sku?.trim())
      .map((item) => ({
        sku: item.sku as string,
        name: localized(item.titleSnapshot) ?? item.sku as string,
        quantity: item.qty ?? 1,
        price: item.pricePerUnit ?? item.subtotal ?? 0,
        imageUrl: item.imgSnapshot ?? null
      }))
  };
}

function mapPaymentStatus(status: "paid" | "pending" | "unpaid" | "canceled" | "refunded" | undefined) {
  if (status === "paid") {
    return "paid";
  }

  if (status === "canceled") {
    return "canceled";
  }

  return "not_paid";
}
