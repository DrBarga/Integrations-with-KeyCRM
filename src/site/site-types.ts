export interface SiteProductVariant {
  id: string;
  sku: string;
  name?: string;
}

export interface SiteProduct {
  id: string;
  sku?: string | null;
  name: string;
  variants?: SiteProductVariant[];
}

export interface SiteStockUpdate {
  sku: string;
  quantity: number;
  keycrmOfferId?: number;
}

export interface SiteOrder {
  id: string;
  number: string;
  createdAt: string;
  updatedAt?: string;
  status?: string;
  keycrmOrderId?: number | null;
  customer: {
    name?: string | null;
    email?: string | null;
    phone?: string | null;
  };
  delivery?: {
    service?: string | null;
    city?: string | null;
    region?: string | null;
    address?: string | null;
    receivePoint?: string | null;
    trackingCode?: string | null;
    recipientName?: string | null;
    recipientPhone?: string | null;
  };
  payment?: {
    method?: string | null;
    amount?: number;
    status?: "paid" | "not_paid" | "canceled";
  };
  comment?: string | null;
  totalDiscount?: number;
  items: Array<{
    sku: string;
    name: string;
    quantity: number;
    price: number;
    discountAmount?: number;
    imageUrl?: string | null;
    attributes?: Record<string, string>;
  }>;
}
