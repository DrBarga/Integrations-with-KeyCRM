export interface KeycrmPaginatedResponse<T> {
  data: T[];
  current_page?: number;
  last_page?: number;
  next_page_url?: string | null;
}

export interface KeycrmOffer {
  id: number;
  sku: string | null;
  product_id?: number;
  price?: number;
  product?: {
    id: number;
    name: string;
  };
}

export interface KeycrmStock {
  id: number;
  sku: string | null;
  quantity: number;
  reserve: number;
}

export interface KeycrmStockWebhookItem {
  offer_id: number;
  sku: string;
  in_stock: number;
  in_reserve: number;
}

export interface KeycrmOrderProduct {
  sku: string;
  name: string;
  quantity: number;
  price: number;
  discount_amount?: number;
  picture?: string | null;
  properties?: Array<{ name: string; value: string }>;
}

export interface KeycrmCreateOrderPayload {
  source_id: number;
  source_uuid: string;
  ordered_at?: string;
  buyer_comment?: string | null;
  manager_comment?: string | null;
  buyer: {
    full_name?: string | null;
    email?: string | null;
    phone?: string | null;
  };
  shipping?: Record<string, unknown>;
  marketing?: Record<string, unknown>;
  products: KeycrmOrderProduct[];
  payments?: Array<{
    payment_method?: string;
    amount: number;
    status?: "paid" | "not_paid" | "canceled";
    payment_date?: string;
  }>;
  custom_fields?: Array<{ uuid: string; value: string }>;
}

export interface KeycrmOrder {
  id: number;
  source_uuid?: string | null;
}

export interface KeycrmUpdateOrderPayload {
  buyer_comment?: string | null;
  manager_comment?: string | null;
  status_id?: number;
  shipping?: Record<string, unknown>;
  custom_fields?: Array<{ uuid: string; value: string }>;
}
